import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { circleStateRoot } from "./config.ts";

export interface DownloadAuditRecord {
  id: string;
  at: number;
  timestamp: string;
  status: number;
  type: "case" | "reply" | "unknown";
  targetId: string;
  filename?: string;
  sizeBytes?: number;
  clientIp: string;
  userAgent?: string;
  chatId?: string;
  messageId?: string;
  appId?: string;
  senderId?: string;
  userName?: string;
  userOpenId?: string;
  authMode?: "signed_token" | "feishu_oauth";
  error?: string;
}

export interface AuditQuery {
  days?: number;
  limit?: number;
  type?: string;
  chatId?: string;
}

const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;

export function downloadAuditsDir(): string {
  return join(circleStateRoot(), "download-audits");
}

function dayStamp(ms: number): string {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function recordDownloadAudit(
  input: Omit<DownloadAuditRecord, "id" | "at" | "timestamp"> & { at?: number },
): DownloadAuditRecord {
  const now = input.at ?? Date.now();
  const record: DownloadAuditRecord = {
    id: `aud_${now.toString(36)}_${randomBytes(3).toString("hex")}`,
    at: now,
    timestamp: new Date(now).toISOString(),
    ...input,
  };
  try {
    const dir = downloadAuditsDir();
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    const file = join(dir, `${dayStamp(now)}.jsonl`);
    appendFileSync(file, JSON.stringify(record) + "\n", "utf8");
  } catch {
    // Best-effort write: audit append failure must not break download response
  }
  return record;
}

export function loadDownloadAudits(query: AuditQuery = {}): DownloadAuditRecord[] {
  const days = Math.max(1, query.days ?? 7);
  const limit = Math.max(1, query.limit ?? 200);
  const earliest = new Date();
  earliest.setHours(0, 0, 0, 0);
  earliest.setDate(earliest.getDate() - (days - 1));
  const cutoff = dayStamp(earliest.getTime());

  let names: string[] = [];
  try {
    names = readdirSync(downloadAuditsDir()).filter((name) => DAY_FILE.test(name) && name.slice(0, 10) >= cutoff);
  } catch {
    return [];
  }

  const results: DownloadAuditRecord[] = [];
  for (const name of names.sort().reverse()) {
    let text = "";
    try {
      text = readFileSync(join(downloadAuditsDir(), name), "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n").filter(Boolean).reverse();
    for (const line of lines) {
      try {
        const record = JSON.parse(line) as DownloadAuditRecord;
        if (!record || typeof record.at !== "number" || typeof record.status !== "number") continue;
        if (query.type && record.type !== query.type) continue;
        if (query.chatId && record.chatId !== query.chatId) continue;
        results.push(record);
        if (results.length >= limit) return results;
      } catch {
        // Skip malformed or interrupted line
      }
    }
  }
  return results;
}
