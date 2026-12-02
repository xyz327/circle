/**
 * Runnable self-check for group model-context trimming.
 * Run: node --experimental-strip-types test/context_window.check.ts
 */
import assert from "node:assert/strict";
import { trimContextHistory } from "../src/context_window.ts";

type Msg = { role: string; content: string };

const sys: Msg = { role: "system", content: "system prompt" };

function user(n: number): Msg {
  return { role: "user", content: `q${n}` };
}
function assistant(n: number): Msg {
  return { role: "assistant", content: `a${n}` };
}
function toolCall(n: number): Msg {
  return { role: "assistant", content: `toolCall${n}` };
}
function toolResult(n: number): Msg {
  return { role: "toolResult", content: `result${n}` };
}

// Under the limit: nothing to do.
const short = [sys, user(1), assistant(1), user(2)];
assert.equal(trimContextHistory(short, 3), undefined, "within limit keeps the transcript as is");

// -1 = unlimited.
assert.equal(trimContextHistory([...short, user(3)], -1), undefined, "-1 disables trimming");

// 0 = off (keep only the current prompt).
const zeroTrimmed = trimContextHistory(short, 0);
assert.ok(zeroTrimmed, "0 trims prior history turns");
assert.deepEqual(
  zeroTrimmed!.map((m) => m.content),
  ["system prompt", "q2"],
  "0 keeps system prompt and only the current prompt",
);

// Over the limit: keep the current prompt plus the last 3 earlier turns.
const history: Msg[] = [sys];
for (let i = 1; i <= 6; i++) history.push(user(i), assistant(i));
const trimmed = trimContextHistory(history, 3);
assert.ok(trimmed, "long history is trimmed");
assert.deepEqual(
  trimmed!.map((m) => m.content),
  ["system prompt", "q3", "a3", "q4", "a4", "q5", "a5", "q6", "a6"],
  "keeps system prompt and the newest 3 prior turns + current prompt",
);

// A cut always lands on a user message, so tool calls keep their results.
const withTools: Msg[] = [
  sys,
  user(1),
  toolCall(1),
  toolResult(1),
  assistant(1),
  user(2),
  assistant(2),
  user(3),
  toolCall(3),
  toolResult(3),
  assistant(3),
  user(4),
  assistant(4),
];
const cut = trimContextHistory(withTools, 1);
assert.ok(cut);
assert.equal(cut!.find((m) => m.role === "toolResult")?.content, "result3", "drops tool results of removed turns");
assert.equal(cut![0]?.role, "system");
assert.equal(cut![1]?.content, "q3", "starts at the oldest retained user turn");
assert.equal(
  cut!.filter((m) => m.role === "toolResult").length,
  1,
  "no orphaned tool results after the cut",
);

// Negative / non-finite input is ignored.
assert.equal(trimContextHistory(history, -1), undefined);
assert.equal(trimContextHistory(history, Number.NaN), undefined);

console.log("context window check: PASS");
