/**
 * Runnable self-check for Feishu quote/reply message recognition and fetching.
 * Run: node --experimental-strip-types test/quote.check.ts
 */
import assert from "node:assert/strict";
import type { IncomingMessage } from "@circle/channel-core";
import { FeishuBridge } from "../src/bridge.ts";
import { DEFAULT_FEISHU_CONFIG } from "../src/types.ts";

const received: IncomingMessage[] = [];

const bridge = new FeishuBridge({
  config: { ...DEFAULT_FEISHU_CONFIG },
  app: {
    id: "test",
    name: "测试机器人",
    appId: "cli_test",
    appSecret: "sec_test",
    domain: "feishu",
    enabled: true,
  },
  logger: {
    log: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  } as any,
  onMessage: (msg) => {
    received.push(msg);
  },
});

// Set bot open id on private property for testing
(bridge as any).botOpenId = "ou_bot_123";

// Mock client.im.v1.message.get to return parent message
const mockMessages: Record<string, any> = {
  // 1. Bot's interactive card message
  om_bot_card_1: {
    message_id: "om_bot_card_1",
    msg_type: "interactive",
    sender: {
      id: "ou_bot_123",
      sender_type: "app",
    },
    body: {
      content: JSON.stringify({
        header: {
          title: { tag: "plain_text", content: "完成" },
        },
        elements: [
          { tag: "markdown", content: "当前系统各项指标正常，CPU使用率 15%" },
        ],
      }),
    },
  },
  // 2. User's text message
  om_user_msg_2: {
    message_id: "om_user_msg_2",
    msg_type: "text",
    sender: {
      id: "ou_user_456",
      sender_type: "user",
    },
    body: {
      content: JSON.stringify({ text: "错误日志: ECONNREFUSED 127.0.0.1:8080" }),
    },
  },
  // 3. Notification bot card built with the Larksuite Go SDK (SwitchLocale):
  // blocks live under i18n_elements, header title is localized only.
  om_notify_i18n_card: {
    message_id: "om_notify_i18n_card",
    msg_type: "interactive",
    sender: {
      id: "cli_notify",
      sender_type: "app",
      sender_name: "系统通知",
    },
    body: {
      content: JSON.stringify({
        config: { wide_screen_mode: true },
        header: { title: { tag: "lark_md", i18n: { zh_cn: "**Feedback From Alice**" } } },
        i18n_elements: {
          zh_cn: [
            { tag: "hr" },
            {
              tag: "div",
              text: { tag: "lark_md", content: "**Comments**" },
              fields: [{ is_short: false, text: { tag: "lark_md", content: "页面加载很卡" } }],
            },
          ],
        },
      }),
    },
  },
  // 4. User's post (rich text: text + image)
  om_post_with_img: {
    message_id: "om_post_with_img",
    msg_type: "post",
    sender: {
      id: "ou_user_456",
      sender_type: "user",
    },
    body: {
      content: JSON.stringify({
        zh_cn: {
          title: "线上异常日志",
          content: [
            [{ tag: "text", text: "发现一个未知错误：" }],
            [{ tag: "img", image_key: "img_post_999" }],
          ],
        },
      }),
    },
  },
};

const getParamsSeen: any[] = [];

(bridge as any).client = {
  im: {
    v1: {
      message: {
        get: async ({ path, params }: { path: { message_id: string }; params?: any }) => {
          getParamsSeen.push(params);
          const item = mockMessages[path.message_id];
          return item ? { data: { items: [item] } } : { data: { items: [] } };
        },
        reply: async () => ({ data: { message_id: "om_reply_new" } }),
      },
      messageResource: {
        get: async ({ path }: any) => {
          if (path.file_key === "img_post_999") {
            return {
              headers: { "content-type": "image/png" },
              getReadableStream: () => {
                return (async function* () {
                  yield Buffer.from("fake_png_data");
                })();
              },
            };
          }
          return null;
        },
      },
      messageReaction: {
        create: async () => {},
      },
    },
  },
  request: async ({ url }: { url: string }) => {
    if (url.includes("ou_user_456")) {
      return { data: { user: { name: "李四" } } };
    }
    return {};
  },
};

// Case 1: Group chat user quotes/replies to bot card WITHOUT @-mention
// Expected: Recognized as replying to bot, mentionedBot=true, quote fetched & formatted
await (bridge as any).handleReceive({
  message: {
    message_id: "om_reply_to_bot",
    chat_id: "oc_group_1",
    chat_type: "group",
    message_type: "text",
    content: JSON.stringify({ text: "内存使用率呢？" }),
    parent_id: "om_bot_card_1",
    mentions: [],
  },
  sender: {
    sender_id: { open_id: "ou_user_456" },
  },
});

assert.equal(received.length, 1, "reply to bot in group should not be dropped");
const msg1 = received[0];
assert.equal(msg1.messageId, "om_reply_to_bot");
assert.equal(msg1.mentionedBot, true);
assert.equal(msg1.parentId, "om_bot_card_1");
assert.ok(msg1.quote);
assert.equal(msg1.quote?.senderName, "测试机器人");
assert.ok(msg1.quote?.text.includes("当前系统各项指标正常"));
assert.ok(msg1.text.includes("[引用 测试机器人 的消息]:"));
assert.ok(msg1.text.includes("> 当前系统各项指标正常"));
assert.ok(msg1.text.endsWith("内存使用率呢？"));

// Case 2: Group chat user quotes another user WITHOUT @-mention
// Expected: NOT replying to bot, dropped by groupPolicy=mention
await (bridge as any).handleReceive({
  message: {
    message_id: "om_reply_user_no_at",
    chat_id: "oc_group_1",
    chat_type: "group",
    message_type: "text",
    content: JSON.stringify({ text: "我也看到了" }),
    parent_id: "om_user_msg_2",
    mentions: [],
  },
  sender: {
    sender_id: { open_id: "ou_user_789" },
  },
});
assert.equal(received.length, 1, "reply between users in group without @ should be dropped");

// Case 3: Group chat user quotes another user WITH @-mention
// Expected: Processed, quote fetched with user's name
await (bridge as any).handleReceive({
  message: {
    message_id: "om_reply_user_with_at",
    chat_id: "oc_group_1",
    chat_type: "group",
    message_type: "text",
    content: JSON.stringify({ text: "@_user_1 请帮看下这个报错" }),
    parent_id: "om_user_msg_2",
    mentions: [{ id: { open_id: "ou_bot_123" }, key: "@_user_1" }],
  },
  sender: {
    sender_id: { open_id: "ou_user_789" },
  },
});
assert.equal(received.length, 2, "reply to user with @bot should be processed");
const msg3 = received[1];
assert.equal(msg3.parentId, "om_user_msg_2");
assert.equal(msg3.quote?.senderName, "李四");
assert.ok(msg3.quote?.text.includes("ECONNREFUSED"));
assert.ok(msg3.text.includes("[引用 李四 的消息]:"));
assert.ok(msg3.text.includes("> 错误日志: ECONNREFUSED"));
assert.ok(msg3.text.endsWith("请帮看下这个报错"));

// Case 4: User quotes message with empty new text (only @bot or pure quote)
// Expected: Not dropped as empty message; quote block becomes text
await (bridge as any).handleReceive({
  message: {
    message_id: "om_pure_quote",
    chat_id: "oc_p2p_1",
    chat_type: "p2p",
    message_type: "text",
    content: JSON.stringify({ text: "" }),
    parent_id: "om_user_msg_2",
    mentions: [],
  },
  sender: {
    sender_id: { open_id: "ou_user_456" },
  },
});
assert.equal(received.length, 3, "pure quote with empty text should be processed");
const msg4 = received[2];
assert.equal(msg4.parentId, "om_user_msg_2");
assert.equal(msg4.text, "[引用 李四 的消息]:\n> 错误日志: ECONNREFUSED 127.0.0.1:8080");

// Case 5: User quotes rich-text message with text + image
// Expected: Quoted text extracted, parent message image automatically downloaded into msg.images
await (bridge as any).handleReceive({
  message: {
    message_id: "om_reply_post_img",
    chat_id: "oc_group_1",
    chat_type: "group",
    message_type: "text",
    content: JSON.stringify({ text: "@_user_1 分析下这张截图" }),
    parent_id: "om_post_with_img",
    mentions: [{ id: { open_id: "ou_bot_123" }, key: "@_user_1" }],
  },
  sender: {
    sender_id: { open_id: "ou_user_789" },
  },
});

assert.equal(received.length, 4, "reply to post with text + image should be processed");
const msg5 = received[3];
assert.equal(msg5.parentId, "om_post_with_img");
assert.ok(msg5.text.includes("[引用 李四 的消息]:"));
assert.ok(msg5.text.includes("> 线上异常日志\n> 发现一个未知错误："));
assert.ok(msg5.text.endsWith("分析下这张截图"));
assert.equal(msg5.images?.length, 1, "image from quoted post message should be downloaded");
assert.equal(msg5.images?.[0].mimeType, "image/png");
assert.equal(msg5.images?.[0].id, "om_post_with_img:img_post_999");
assert.equal(Buffer.from(msg5.images![0].bytes).toString(), "fake_png_data");

// Case 6: User quotes another bot's notification card (i18n card, Go SDK shape)
// Expected: Original card JSON is requested, text read from i18n_elements, and
// the quoted sender is labelled by with_sender_name instead of this bot's name.
await (bridge as any).handleReceive({
  message: {
    message_id: "om_reply_notify_card",
    chat_id: "oc_group_1",
    chat_type: "group",
    message_type: "text",
    content: JSON.stringify({ text: "@_user_1 看下这个卡顿反馈" }),
    parent_id: "om_notify_i18n_card",
    mentions: [{ id: { open_id: "ou_bot_123" }, key: "@_user_1" }],
  },
  sender: {
    sender_id: { open_id: "ou_user_789" },
  },
});

assert.equal(received.length, 5, "reply to another bot's card should be processed");
const msg6 = received[4];
assert.equal(msg6.parentId, "om_notify_i18n_card");
assert.equal(msg6.quote?.senderName, "系统通知");
assert.ok(msg6.quote?.text.includes("Feedback From Alice"));
assert.ok(msg6.quote?.text.includes("页面加载很卡"));
assert.ok(msg6.text.includes("[引用 系统通知 的消息]:"));
assert.ok(!msg6.text.includes("[消息]"));
assert.ok(
  getParamsSeen.every((params) => params?.card_msg_content_type === "user_card_content"),
  "message.get must request the original card JSON",
);

console.log("feishu quote check: PASS");
