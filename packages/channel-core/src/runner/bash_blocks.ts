import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { circleStateRoot } from "../config.ts";

export interface BashBlockRecord {
  at: string;
  key: string;
  command: string;
  blocked: string;
  reason: string;
  scope: "group" | "dm";
  /** Whether a command-name allowlist entry can actually clear this block. */
  allowable?: boolean;
  /** True when the audit record holds only a prefix of the command. */
  commandTruncated?: boolean;
}

const MAX_RECORDS = 200;
const MAX_COMMAND_CHARS = 16_000;

export function bashBlocksPath(stateRoot = circleStateRoot()): string {
  return join(stateRoot, "bash-blocks.jsonl");
}

export function recordBashBlock(
  record: Omit<BashBlockRecord, "at"> & { at?: string },
  file = bashBlocksPath(),
): void {
  const commandTruncated = record.command.length > MAX_COMMAND_CHARS;
  const row: BashBlockRecord = {
    at: record.at ?? new Date().toISOString(),
    key: record.key,
    command: record.command.slice(0, MAX_COMMAND_CHARS),
    blocked: record.blocked.slice(0, 80),
    reason: record.reason.slice(0, 300),
    scope: record.scope,
    ...(record.allowable !== undefined ? { allowable: record.allowable } : {}),
    ...(commandTruncated ? { commandTruncated: true } : {}),
  };
  mkdirSync(join(file, ".."), { recursive: true });
  appendFileSync(file, JSON.stringify(row) + "\n", "utf8");
}

export function readBashBlocks(limit = 50, file = bashBlocksPath()): BashBlockRecord[] {
  if (!existsSync(file)) return [];
  const cap = Math.max(1, Math.min(limit, MAX_RECORDS));
  try {
    const lines = readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
    const parsed: BashBlockRecord[] = [];
    for (const line of lines.slice(-cap).reverse()) {
      try {
        const row = JSON.parse(line) as BashBlockRecord;
        if (row && typeof row.command === "string" && typeof row.reason === "string") parsed.push(row);
      } catch {
        // Skip a torn line rather than hiding the rest of the audit.
      }
    }
    return parsed;
  } catch {
    return [];
  }
}
