/**
 * Recovery follows the persisted Pi transcript, never a partial assistant message.
 * Run: node --experimental-strip-types test/turn_recovery.check.ts
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planRecovery } from "../src/turn_recovery.ts";

const dir = mkdtempSync(join(tmpdir(), "turn-recovery-"));
const file = join(dir, "session.jsonl");
const prompt = "check the service";

function entry(id: string, parentId: string | null, message: unknown): string {
  return JSON.stringify({
    type: "message",
    id,
    parentId,
    timestamp: "2026-10-26T00:00:00.000Z",
    message,
  });
}

const header = JSON.stringify({
  type: "session",
  version: 3,
  id: "sess",
  timestamp: "2026-10-26T00:00:00.000Z",
  cwd: "/tmp",
});
const user = entry("u", null, { role: "user", content: [{ type: "text", text: prompt }], timestamp: 1 });

writeFileSync(file, `${header}\n${user}\n`);
assert.equal(planRecovery(file, prompt).type, "continue");

const toolCall = entry("a", "u", {
  role: "assistant",
  content: [{ type: "toolCall", id: "call_1", name: "bash", arguments: { command: "ls" } }],
  stopReason: "toolUse",
  api: "test",
  provider: "test",
  model: "test",
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  timestamp: 2,
});
writeFileSync(file, `${header}\n${user}\n${toolCall}\n`);
const missing = planRecovery(file, prompt);
assert.equal(missing.type, "tool_results");
if (missing.type === "tool_results") assert.equal(missing.results[0]?.toolCallId, "call_1");

const toolResult = entry("r", "a", {
  role: "toolResult",
  toolCallId: "call_1",
  toolName: "bash",
  content: [{ type: "text", text: "ok" }],
  isError: false,
  timestamp: 3,
});
writeFileSync(file, `${header}\n${user}\n${toolCall}\n${toolResult}\n`);
assert.equal(planRecovery(file, prompt).type, "continue");

const done = entry("d", "r", {
  role: "assistant",
  content: [{ type: "text", text: "service is healthy" }],
  stopReason: "stop",
  api: "test",
  provider: "test",
  model: "test",
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  timestamp: 4,
});
writeFileSync(file, `${header}\n${user}\n${toolCall}\n${toolResult}\n${done}\n`);
const deliver = planRecovery(file, prompt);
assert.deepEqual(deliver, { type: "deliver", text: "service is healthy", isError: false });

const wrapped = entry("w", null, {
  role: "user",
  content: [{ type: "text", text: `earlier context\n\n${prompt}\n\n[image note]` }],
  timestamp: 1,
});
writeFileSync(file, `${header}\n${wrapped}\n`);
assert.equal(planRecovery(file, prompt).type, "continue", "context around the prompt still belongs to this turn");

writeFileSync(file, `${header}\n`);
assert.equal(planRecovery(file, prompt).type, "replay");

console.log("turn recovery check: PASS");
