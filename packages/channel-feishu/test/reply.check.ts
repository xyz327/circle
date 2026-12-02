/**
 * Runnable self-check: live-card finish patches in place (no second message).
 */
import assert from "node:assert/strict";
import type { ReplyFinishMeta, ReplyPhase, ReplyTarget, RichBlock } from "@circle/channel-core";
import { FeishuReply, type FeishuCardClient } from "../src/reply.ts";

const target: ReplyTarget = { chatId: "oc_1", messageId: "om_user" };
const blocks: RichBlock[] = [
  {
    type: "table",
    columns: [{ key: "a", label: "A" }],
    rows: [{ a: "1" }],
  },
];

type Call = { op: string; args: unknown[] };

function mockClient(createId: string | null = "om_card"): FeishuCardClient & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    async createCard(...args) {
      calls.push({ op: "createCard", args });
      return createId;
    },
    async updateCard(...args) {
      calls.push({ op: "updateCard", args });
    },
    async finishCard(...args) {
      calls.push({ op: "finishCard", args });
    },
    async sendCard(...args) {
      calls.push({ op: "sendCard", args });
    },
  };
}

const live = mockClient();
const reply = new FeishuReply(live, target, () => {});
await reply.render({ phase: "processing", status: "thinking", markdown: "", subtitle: "12:00:00" });
const meta: ReplyFinishMeta = { caseId: ".circle/cases/server/foo.md", workspacePath: "/tmp/ws" };
await reply.finish("done", "hello", blocks, meta);
assert.deepEqual(
  live.calls.map((c) => c.op),
  ["createCard", "finishCard"],
  "live finish must not send a second card",
);
assert.deepEqual(live.calls[1]!.args, ["om_card", target, "done", "hello", blocks, meta]);

const cold = mockClient();
const short = new FeishuReply(cold, target);
await short.finish("done", "/new ok");
assert.deepEqual(
  cold.calls.map((c) => c.op),
  ["sendCard"],
  "finish without a live card still sends one message",
);

const failed = mockClient(null);
const orphan = new FeishuReply(failed, target);
await orphan.render({ phase: "processing", status: "thinking", markdown: "" });
await orphan.finish("error" as ReplyPhase, "boom");
assert.equal(failed.calls.at(-1)?.op, "sendCard", "createCard miss falls back to sendCard");


const resumedClient = mockClient();
const resumed = FeishuReply.resume(resumedClient, target, "om_old", () => {});
assert.equal(resumed.deliveryHandle(), "om_old");
await resumed.render({ phase: "processing", status: "resuming", markdown: "back" });
assert.deepEqual(resumedClient.calls.map((call) => call.op), ["updateCard"], "resume patches the saved card");

console.log("reply.check.ts: ok");
