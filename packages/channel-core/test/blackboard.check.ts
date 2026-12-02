import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  advanceBlackboardCursor,
  appendBlackboardTurn,
  readBlackboardDelta,
} from "../src/blackboard.ts";

const dir = mkdtempSync(join(tmpdir(), "circle-blackboard-"));
const chat = "oc_group";
const thread = "omt_topic";

appendBlackboardTurn(chat, thread, {
  appId: "frontend",
  appName: "客户端助手",
  userPrompt: "查列表为什么是空的",
  replyText: "前端等待后端返回 SeatList。",
}, dir);

const first = readBlackboardDelta(chat, thread, "backend", dir);
assert.ok(first, "another app receives the prior reply");
assert.equal(first.sourceApps.join(","), "客户端助手");
assert.match(first.prompt, /SeatList/);
assert.equal(readBlackboardDelta(chat, thread, "frontend", dir), undefined, "the author does not inject its own turn");

advanceBlackboardCursor(chat, thread, "backend", first.cursor, dir);
appendBlackboardTurn(chat, thread, {
  appId: "backend",
  appName: "后端助手",
  userPrompt: "看看 SeatList 的实现",
  replyText: "RPC 目前返回空列表。",
}, dir);

assert.equal(readBlackboardDelta(chat, thread, "backend", dir), undefined, "consecutive turns stay local");
const back = readBlackboardDelta(chat, thread, "frontend", dir);
assert.ok(back, "switching back receives only the other app delta");
assert.equal(back.turns.length, 1);
assert.equal(back.turns[0].appId, "backend");

const staleDir = mkdtempSync(join(tmpdir(), "circle-blackboard-stale-"));
appendBlackboardTurn(chat, thread, {
  timestamp: Date.now() - 25 * 60 * 60 * 1000,
  appId: "frontend",
  appName: "客户端助手",
  userPrompt: "昨天的问题",
  replyText: "过期结论",
}, staleDir);
assert.equal(readBlackboardDelta(chat, thread, "backend", staleDir), undefined, "turns older than 24h are ignored");

rmSync(dir, { recursive: true, force: true });
rmSync(staleDir, { recursive: true, force: true });
console.log("blackboard ok");
