/**
 * Runnable self-check: group replies open one topic per triggering message.
 * Run: node --experimental-strip-types test/thread_reply.check.ts
 */
import assert from "node:assert/strict";
import type { ReplyTarget } from "@circle/channel-core";
import { FeishuBridge } from "../src/bridge.ts";
import { DEFAULT_FEISHU_CONFIG, type ReplyStyle } from "../src/types.ts";

type ReplyCall = { messageId: string; msgType: string; replyInThread: boolean | undefined };

function bridgeWith(replyStyle: ReplyStyle, calls: ReplyCall[]): FeishuBridge {
  const bridge = new FeishuBridge({
    config: { ...DEFAULT_FEISHU_CONFIG, replyStyle },
    app: {
      id: "test",
      name: "测试机器人",
      appId: "cli_test",
      appSecret: "sec_test",
      domain: "feishu",
      enabled: true,
    },
    logger: { log() {}, info() {}, warn() {}, error() {}, debug() {} } as any,
    onMessage: () => {},
  });
  let n = 0;
  (bridge as any).client = {
    im: {
      v1: {
        message: {
          async reply(payload: any) {
            calls.push({
              messageId: payload.path.message_id,
              msgType: payload.data.msg_type,
              replyInThread: payload.data.reply_in_thread,
            });
            n += 1;
            return {
              data: {
                message_id: `om_reply_${n}`,
                thread_id: payload.data.reply_in_thread ? `omt_topic_${n}` : undefined,
              },
            };
          },
        },
      },
    },
  };
  return bridge;
}

const group: ReplyTarget = { chatId: "oc_group", messageId: "om_user", app: "test" };
const topic: ReplyTarget = { ...group, messageId: "om_in_topic", threadId: "omt_existing" };

const threaded: ReplyCall[] = [];
const threadBridge = bridgeWith("thread", threaded);
const cardId = await threadBridge.createCard(group, "thinking");
assert.equal(cardId, "om_reply_1", "the live card id comes back");
await threadBridge.sendCard(group, "done", "follow up");
await threadBridge.sendCard(topic, "done", "inside");

assert.deepEqual(
  threaded,
  [
    { messageId: "om_user", msgType: "interactive", replyInThread: true },
    // A later card for the same message joins the topic the first reply opened.
    { messageId: "om_reply_1", msgType: "interactive", replyInThread: undefined },
    // A message already inside a topic stays there; no second topic is opened.
    { messageId: "om_in_topic", msgType: "interactive", replyInThread: undefined },
  ],
  "thread style opens exactly one topic per group message",
);

const quoted: ReplyCall[] = [];
const quoteBridge = bridgeWith("quote", quoted);
await quoteBridge.sendCard(group, "done", "plain");
await quoteBridge.createCard(group, "thinking");
assert.deepEqual(
  quoted.map((call) => call.replyInThread),
  [undefined, undefined],
  "quote style replies in the chat timeline",
);
assert.deepEqual(
  quoted.map((call) => call.messageId),
  ["om_user", "om_user"],
  "quote style keeps replying to the triggering message",
);

console.log("thread_reply.check.ts: ok");
