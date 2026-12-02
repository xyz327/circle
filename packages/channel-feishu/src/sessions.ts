import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FEISHU_APP_LOCAL_ID } from "./types.ts";

/**
 * Rewrite pre-multi-app session keys (`grp_*` / `p2p_*`) onto `feishu:<app>:…`
 * when this install still has exactly one app. Skips Chat (`p2p_stdio`) and
 * the global shared key. No-op once keys are already prefixed.
 */
export function migrateLegacySessionKeys(stateDir: string, appLocalId: string): number {
  if (!FEISHU_APP_LOCAL_ID.test(appLocalId)) return 0;
  const file = join(stateDir, "sessions-map.json");
  if (!existsSync(file)) return 0;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return 0;
  }
  if (!raw || typeof raw !== "object") return 0;
  const body = raw as { version?: unknown; keys?: unknown };
  if (body.version !== 2 || !body.keys || typeof body.keys !== "object") return 0;
  const keys = body.keys as Record<string, unknown>;
  const moves: Array<[string, string]> = [];
  for (const key of Object.keys(keys)) {
    if (!legacyFeishuKey(key, keys[key])) continue;
    const next = `feishu:${appLocalId}:${key}`;
    if (keys[next]) continue;
    moves.push([key, next]);
  }
  if (moves.length === 0) return 0;
  for (const [from, to] of moves) {
    keys[to] = keys[from];
    delete keys[from];
  }
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(body, null, 2) + "\n", "utf8");
  renameSync(tmp, file);
  return moves.length;
}

function legacyFeishuKey(key: string, value: unknown): boolean {
  if (key === "p2p_stdio" || key === "shared" || key.startsWith("feishu:")) return false;
  if (!/^(p2p_|grp_)/.test(key)) return false;
  if (!value || typeof value !== "object") return true;
  const from = (value as { from?: { channel?: string } }).from;
  if (from?.channel === "stdio") return false;
  return true;
}
