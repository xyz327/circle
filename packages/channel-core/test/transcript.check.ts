/**
 * Runnable self-check for Pi JSONL transcripts.
 * Run: node --experimental-strip-types test/transcript.check.ts
 */
import assert from "node:assert/strict";
import { appendFileSync, copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "channel-transcript-"));
const file = join(dir, "s.jsonl");
writeFileSync(
  file,
  [
    JSON.stringify({
      type: "session",
      version: 3,
      id: "sess1",
      timestamp: "2026-08-25T12:00:00.000Z",
      cwd: "/tmp",
    }),
    JSON.stringify({
      type: "message",
      id: "m1",
      parentId: null,
      timestamp: "2026-08-25T12:00:01.000Z",
      message: {
        role: "user",
        content: [
          { type: "text", text: "你好" },
          { type: "image", mimeType: "image/png", data: "fake_png_base64" },
        ],
      },
    }),
    JSON.stringify({
      type: "message",
      id: "m2",
      parentId: "m1",
      timestamp: "2026-08-25T12:00:02.000Z",
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "hi" },
          { type: "toolCall", id: "call_1", name: "bash", args: { command: "ls -la" } },
          { type: "text", text: "你好，需要什么？" },
        ],
      },
    }),
    JSON.stringify({
      type: "message",
      id: "m3",
      parentId: "m2",
      timestamp: "2026-08-25T12:00:03.000Z",
      message: {
        role: "toolResult",
        toolCallId: "call_1",
        toolName: "bash",
        content: [{ type: "text", text: "total 0" }],
        isError: false,
      },
    }),
    JSON.stringify({
      type: "message",
      id: "m4",
      parentId: "m3",
      timestamp: "2026-08-25T12:00:04.000Z",
      message: {
        role: "assistant",
        content: [
          { type: "toolCall", id: "call_2", name: "find", arguments: { pattern: "*.ts" } },
        ],
      },
    }),
    JSON.stringify({
      type: "message",
      id: "m5",
      parentId: "m4",
      timestamp: "2026-08-25T12:00:05.000Z",
      message: {
        role: "toolResult",
        toolCallId: "call_2",
        toolName: "find",
        content: [{ type: "text", text: "src/index.ts" }],
        isError: false,
      },
    }),
  ].join("\n") + "\n",
);

const { readTranscript } = await import("../src/transcript.ts");

const turns = readTranscript(file);
assert.equal(turns.length, 3, "user + assistant + assistant");
assert.equal(turns[0]?.role, "user");
assert.equal(turns[0]?.text, "你好");
assert.equal(turns[0]?.images?.length, 1);
assert.equal(turns[0]?.images?.[0]?.mimeType, "image/png");
assert.equal(turns[0]?.images?.[0]?.data, "fake_png_base64");
assert.equal(turns[1]?.role, "assistant");
assert.equal(turns[1]?.text, "你好，需要什么？");
assert.equal(turns[1]?.thought, "hi");
assert.equal(turns[1]?.tools?.length, 1);
assert.equal(turns[1]?.tools?.[0]?.name, "bash");
assert.equal(turns[1]?.tools?.[0]?.status, "success");
assert.equal(turns[1]?.tools?.[0]?.result, "total 0");
assert.equal(turns[2]?.tools?.length, 1);
assert.equal(turns[2]?.tools?.[0]?.name, "find");
assert.deepEqual(turns[2]?.tools?.[0]?.args, { pattern: "*.ts" });
assert.equal(turns[2]?.tools?.[0]?.status, "success");
assert.equal(turns[2]?.tools?.[0]?.result, "src/index.ts");

assert.deepEqual(readTranscript("/no/such.jsonl"), [], "missing file is empty");
assert.deepEqual(readTranscript(undefined), [], "undefined file is empty");

// Incremental cache: an appended line is folded in without re-reading from the top,
// and the result matches a cold read of the same bytes.
appendFileSync(
  file,
  JSON.stringify({
    type: "message",
    id: "m6",
    parentId: "m5",
    timestamp: "2026-08-25T12:00:06.000Z",
    message: { role: "user", content: [{ type: "text", text: "继续" }] },
  }) + "\n",
);
const appended = readTranscript(file);
assert.equal(appended.length, 4, "appended user turn appears");
assert.equal(appended[3]?.text, "继续");

const coldFile = join(dir, "cold.jsonl");
copyFileSync(file, coldFile);
assert.deepEqual(appended, readTranscript(coldFile), "incremental read matches a cold read");
assert.deepEqual(readTranscript(file), readTranscript(coldFile), "cached read is stable");


const { extractAssistantCleanText } = await import("../src/util.ts");

// 1. Preamble before thinking/tools is stripped, keeping final conclusion
const interleaved = [
  { type: "text", text: "先按网赚任务排查" },
  { type: "thinking", thinking: "reading file..." },
  { type: "text", text: "\n\n" },
  { type: "text", text: "正在核对库状态" },
  { type: "thinking", thinking: "executing query..." },
  { type: "text", text: "\n\n" },
  { type: "text", text: "**结论：局数任务已恢复正常**" },
];
assert.equal(
  extractAssistantCleanText(interleaved),
  "**结论：局数任务已恢复正常**",
  "intermediate preambles stripped from conclusion",
);

// 2. Pure conversation without tools preserves full text
const pure = [
  { type: "text", text: "你好！" },
  { type: "text", text: "需要什么帮助？" },
];
assert.equal(
  extractAssistantCleanText(pure),
  "你好！需要什么帮助？",
  "pure text preserved",
);

// 3. Fallback when run is aborted before emitting final conclusion
const aborted = [
  { type: "text", text: "正在排查中..." },
  { type: "toolCall", id: "c1", name: "bash" },
];
assert.equal(
  extractAssistantCleanText(aborted),
  "正在排查中...",
  "fallback to all text when aborted before conclusion",
);

console.log("transcript check: PASS");
