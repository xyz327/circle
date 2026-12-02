import assert from "node:assert/strict";
import { extractCardParts, extractInbound, extractPostParts, flattenPost, formatQuoteBlock } from "../src/inbound.ts";

const textOnly = extractInbound({
  message_type: "text",
  content: JSON.stringify({ text: "hello @_user_1" }),
}, [{ key: "@_user_1" }]);
assert.equal(textOnly.text, "hello");
assert.deepEqual(textOnly.imageKeys, []);

const imageOnly = extractInbound({
  message_type: "image",
  content: JSON.stringify({ image_key: "img_1" }),
});
assert.equal(imageOnly.text, "");
assert.deepEqual(imageOnly.imageKeys, [{ key: "img_1", source: "image" }]);

const post = {
  zh_cn: {
    title: "title",
    content: [
      [{ tag: "text", text: "see " }, { tag: "img", image_key: "img_a" }, { tag: "a", href: "https://example.com" }],
      [{ tag: "at", user_id: "ou_1" }, { tag: "text", text: " please" }],
    ],
  },
};
const parts = extractPostParts(post);
assert.equal(parts.text, "title\nsee https://example.com\n please");
assert.deepEqual(parts.imageKeys, ["img_a"]);
assert.equal(flattenPost(post), parts.text);

const mixed = extractInbound({
  message_type: "post",
  content: JSON.stringify(post),
});
assert.equal(mixed.text, parts.text);
assert.deepEqual(mixed.imageKeys, [{ key: "img_a", source: "post" }]);

// Interactive card extraction test
const cardPayload = {
  header: {
    title: { tag: "plain_text", content: "排查完成" },
    subtitle: { tag: "plain_text", content: "耗时 12s" },
  },
  elements: [
    { tag: "markdown", content: "### 诊断结论\n服务存在空指针异常" },
    {
      tag: "div",
      text: { tag: "plain_text", content: "关联日志 ID: 12345" },
      fields: [
        { text: { tag: "plain_text", content: "机器 IP: 10.0.0.1" } },
      ],
    },
    {
      tag: "button",
      text: { tag: "plain_text", content: "取消" },
      type: "danger",
    },
  ],
};

const cardParts = extractCardParts(cardPayload);
assert.ok(cardParts.text.includes("排查完成"));
assert.ok(cardParts.text.includes("耗时 12s"));
assert.ok(cardParts.text.includes("诊断结论"));
assert.ok(cardParts.text.includes("服务存在空指针异常"));
assert.ok(cardParts.text.includes("关联日志 ID: 12345"));
assert.ok(cardParts.text.includes("机器 IP: 10.0.0.1"));
assert.ok(!cardParts.text.includes("取消")); // button text ignored

// Generic status title in card should be omitted
const genericCard = {
  header: {
    title: { tag: "plain_text", content: "完成" },
  },
  elements: [
    { tag: "markdown", content: "分析完毕，没有发现异常" },
  ],
};
const genericParts = extractCardParts(genericCard);
assert.equal(genericParts.text, "分析完毕，没有发现异常");

// extractInbound with API item response shape (msg_type, body.content)
const apiCardItem = {
  msg_type: "interactive",
  body: {
    content: JSON.stringify(genericCard),
  },
};
const extractedApiCard = extractInbound(apiCardItem);
assert.equal(extractedApiCard.text, "分析完毕，没有发现异常");

// Card 1.0 built by the Larksuite Go SDK with SwitchLocale: blocks live under
// i18n_elements and the header title only has localized text.
const i18nCardItem = {
  msg_type: "interactive",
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
            fields: [{ text: { tag: "lark_md", content: "页面加载很卡" } }],
          },
          { tag: "note", elements: [{ tag: "lark_md", content: "来自客户端反馈" }] },
        ],
      },
    }),
  },
};
const i18nCardText = extractInbound(i18nCardItem).text;
assert.ok(i18nCardText.includes("Feedback From Alice"));
assert.ok(i18nCardText.includes("Comments"));
assert.ok(i18nCardText.includes("页面加载很卡"));
assert.ok(i18nCardText.includes("来自客户端反馈"));

// Degraded card content the API returns when the original card JSON is not
// requested: { title, elements: [[{ tag: "text", text }]] }
const degradedCard = extractInbound({
  msg_type: "interactive",
  body: {
    content: JSON.stringify({
      title: "卡片标题",
      elements: [
        [{ tag: "text", text: "第一行" }],
        [{ tag: "hr" }],
        [{ tag: "text", text: "第二行" }],
      ],
    }),
  },
});
assert.ok(degradedCard.text.includes("卡片标题"));
assert.ok(degradedCard.text.includes("第一行"));
assert.ok(degradedCard.text.includes("第二行"));

// Media types
assert.equal(extractInbound({ msg_type: "audio", content: "{}" }).text, "[语音]");
assert.equal(extractInbound({ msg_type: "file", content: JSON.stringify({ file_name: "test.log" }) }).text, "[文件: test.log]");
assert.equal(extractInbound({ msg_type: "video", content: "{}" }).text, "[视频]");
assert.equal(extractInbound({ msg_type: "media", content: "{}" }).text, "[视频]");
assert.equal(extractInbound({ msg_type: "sticker", content: "{}" }).text, "[表情]");
assert.equal(extractInbound({ msg_type: "system", content: "{}" }).text, "[系统消息]");
assert.equal(extractInbound({ msg_type: "share_chat", content: "{}" }).text, "[群名片]");
assert.equal(extractInbound({ msg_type: "merge_forward", content: "{}" }).text, "[合并转发消息]");

// formatQuoteBlock tests
const quoteWithName = formatQuoteBlock("张三", "第一行\n第二行");
assert.equal(quoteWithName, "[引用 张三 的消息]:\n> 第一行\n> 第二行");

const quoteWithoutName = formatQuoteBlock(undefined, "单行消息");
assert.equal(quoteWithoutName, "[引用消息]:\n> 单行消息");

assert.equal(formatQuoteBlock("李四", ""), "");
assert.equal(formatQuoteBlock(undefined, "   "), "");

console.log("inbound check: PASS");
