/**
 * Durable lease for one in-flight channel turn.
 * The Pi transcript remains the conversation; this file only records how to
 * deliver or resume the turn after the process stops.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingImage, ReplyTarget } from "./types.ts";

export type TurnLeaseStatus = "queued" | "streaming" | "delivering" | "done";

export interface TurnLeaseImage {
  id: string;
  mimeType: string;
  file: string;
  width?: number;
  height?: number;
  name?: string;
  source?: IncomingImage["source"];
}

export interface TurnLease {
  v: 1;
  logicalKey: string;
  sessionId?: string;
  sessionFile?: string;
  target: ReplyTarget;
  chatType: "p2p" | "group";
  prompt: string;
  images?: TurnLeaseImage[];
  /** Channel delivery handle, e.g. a Feishu card id. */
  deliveryHandle?: string;
  status: TurnLeaseStatus;
  attempt: number;
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
}

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export class TurnJournal {
  private root: string;

  constructor(stateDir: string) {
    this.root = join(stateDir, "inflight");
  }

  begin(lease: Omit<TurnLease, "v" | "status" | "attempt" | "createdAt" | "updatedAt" | "images"> & { images?: IncomingImage[] }): TurnLease {
    const now = Date.now();
    const stored = this.persistImages(lease.target.messageId, lease.images);
    const next: TurnLease = {
      v: 1,
      logicalKey: lease.logicalKey,
      sessionId: lease.sessionId,
      sessionFile: lease.sessionFile,
      target: lease.target,
      chatType: lease.chatType,
      prompt: lease.prompt,
      ...(stored?.length ? { images: stored } : {}),
      deliveryHandle: lease.deliveryHandle,
      status: "queued",
      attempt: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.write(next);
    return next;
  }

  update(messageId: string, patch: Partial<Omit<TurnLease, "v" | "target" | "createdAt">>): TurnLease | undefined {
    const current = this.read(messageId);
    if (!current) return undefined;
    if (current.status === "done" && patch.status !== "done") return current;
    const next: TurnLease = {
      ...current,
      ...patch,
      target: current.target,
      updatedAt: patch.updatedAt ?? Date.now(),
    };
    this.write(next);
    return next;
  }

  markDone(messageId: string): void {
    const current = this.read(messageId);
    if (!current) return;
    const now = Date.now();
    this.write({ ...current, status: "done", finishedAt: now, updatedAt: now });
    this.remove(messageId);
  }

  /** Delete a completed lease left behind by an earlier failed unlink. */
  remove(messageId: string): void {
    rmSync(this.file(messageId), { force: true });
    rmSync(this.imageDir(messageId), { recursive: true, force: true });
  }

  list(): TurnLease[] {
    if (!existsSync(this.root)) return [];
    const out: TurnLease[] = [];
    for (const name of readdirSync(this.root)) {
      if (!name.endsWith(".json")) continue;
      const lease = this.readFile(join(this.root, name));
      if (lease) out.push(lease);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || a.target.messageId.localeCompare(b.target.messageId));
  }

  /** Drop completed leftovers and leases that are too old to resume safely. */
  prune(now = Date.now()): { done: number; expired: number } {
    let done = 0;
    let expired = 0;
    for (const lease of this.list()) {
      if (lease.status === "done") {
        this.remove(lease.target.messageId);
        done++;
      } else if (now - lease.updatedAt > MAX_AGE_MS) {
        this.remove(lease.target.messageId);
        expired++;
      }
    }
    return { done, expired };
  }

  loadImages(lease: TurnLease): IncomingImage[] | undefined {
    if (!lease.images?.length) return undefined;
    const out: IncomingImage[] = [];
    for (const image of lease.images) {
      if (!existsSync(image.file)) continue;
      out.push({
        id: image.id,
        mimeType: image.mimeType,
        bytes: new Uint8Array(readFileSync(image.file)),
        width: image.width,
        height: image.height,
        name: image.name,
        source: image.source,
      });
    }
    return out.length ? out : undefined;
  }

  private persistImages(messageId: string, images: IncomingImage[] | undefined): TurnLeaseImage[] | undefined {
    if (!images?.length) return undefined;
    const dir = this.imageDir(messageId);
    mkdirSync(dir, { recursive: true });
    return images.map((image, index) => {
      const file = join(dir, `${index}`);
      writeFileSync(file, image.bytes);
      return {
        id: image.id,
        mimeType: image.mimeType,
        file,
        width: image.width,
        height: image.height,
        name: image.name,
        source: image.source,
      };
    });
  }

  private read(messageId: string): TurnLease | undefined {
    const lease = this.readFile(this.file(messageId));
    return lease?.target.messageId === messageId ? lease : undefined;
  }

  private readFile(path: string): TurnLease | undefined {
    if (!existsSync(path)) return undefined;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as TurnLease;
      if (parsed?.v !== 1 || !parsed.target?.messageId) return undefined;
      return parsed;
    } catch {
      return undefined;
    }
  }

  private write(lease: TurnLease): void {
    mkdirSync(this.root, { recursive: true });
    const path = this.file(lease.target.messageId);
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(lease), "utf8");
    renameSync(tmp, path);
  }

  private file(messageId: string): string {
    return join(this.root, `${leaseName(messageId)}.json`);
  }

  private imageDir(messageId: string): string {
    return join(this.root, "images", leaseName(messageId));
  }
}

function leaseName(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}
