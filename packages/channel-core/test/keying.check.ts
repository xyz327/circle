/**
 * Runnable self-check for per-chat session isolation keying + reply extraction.
 * Run: pnpm --filter @circle/channel-core test
 */
import assert from "node:assert/strict";
import {
  chatKey,
  extractIntentTitle,
  isGroupSessionKey,
  isTopicSessionKey,
  prefixSessionName,
  sessionIdFromKey,
  textFromContent,
} from "../src/util.ts";

const dm = chatKey({ chatType: "p2p", chatId: "oc_dm" });
const group = chatKey({ chatType: "group", chatId: "oc_grp" });
const topicA = chatKey({ chatType: "group", chatId: "oc_grp", threadId: "omt_a" });
const topicB = chatKey({ chatType: "group", chatId: "oc_grp", threadId: "omt_b" });

const keys = [dm, group, topicA, topicB];
assert.equal(new Set(keys).size, keys.length, "all scopes must be isolated");
assert.equal(group !== topicA, true, "group root and topic must differ");
assert.equal(topicA !== topicB, true, "two topics in one group must differ");

const botA = chatKey({ chatType: "group", chatId: "oc_grp", app: "repo" });
const botB = chatKey({ chatType: "group", chatId: "oc_grp", app: "ops" });
const botTopic = chatKey({ chatType: "group", chatId: "oc_grp", threadId: "omt_a", app: "repo" });
assert.equal(botA, "feishu:repo:grp_oc_grp");
assert.equal(botB, "feishu:ops:grp_oc_grp");
assert.notEqual(botA, botB, "two bots in one group stay apart");
assert.equal(botTopic, "feishu:repo:grp_oc_grp_omt_a");
assert.equal(isGroupSessionKey(botA), true);
assert.equal(isGroupSessionKey(botTopic), true);
assert.equal(isGroupSessionKey("feishu:repo:p2p_oc_dm"), false);
assert.equal(isGroupSessionKey("p2p_stdio"), false);
assert.equal(isGroupSessionKey(group), true);

// Group root vs topic: only the plain group trims its model context.
assert.equal(isTopicSessionKey("grp_oc_f7f7da1d0f7730935e87e4d0aeee31b1"), false);
assert.equal(isTopicSessionKey("feishu:repo:grp_oc_f7f7da1d0f7730935e87e4d0aeee31b1"), false);
assert.equal(isTopicSessionKey("grp_oc_f7f7da1d0f7730935e87e4d0aeee31b1_omt_19a8229ae8cf1c89"), true);
assert.equal(isTopicSessionKey("feishu:repo:grp_oc_grp_omt_a"), true);
assert.equal(isTopicSessionKey("feishu:repo:p2p_oc_dm"), false);
assert.equal(isTopicSessionKey("p2p_stdio"), false);

assert.match(sessionIdFromKey("grp_oc/1:2 x"), /^[A-Za-z0-9_-]+$/, "session id sanitized");

const text = textFromContent([
  { type: "thinking", text: "ignore me" },
  { type: "text", text: "Hello " },
  { type: "text", text: "world" },
]);
assert.equal(text, "Hello world", "concatenates only text blocks");

assert.equal(prefixSessionName("产品群", undefined), "[产品群]", "origin only when Pi has no title and no snippet");
assert.equal(prefixSessionName("产品群", "fix login"), "[产品群] fix login", "prefix keeps original title");
assert.equal(prefixSessionName("产品群", "[产品群] fix login"), "[产品群] fix login", "idempotent");
assert.equal(prefixSessionName(undefined, "fix login"), "fix login", "no origin leaves title");
assert.equal(prefixSessionName("  ", "fix login"), "fix login", "blank origin leaves title");
assert.equal(
  prefixSessionName("产品群", undefined, "帮我看一下登录失败"),
  "[产品群] 帮我看一下登录失败",
  "empty title uses this turn then prefix",
);
assert.equal(
  prefixSessionName("产品群", "fix login", "ignored snippet"),
  "[产品群] fix login",
  "existing title ignores snippet",
);
const long = "字".repeat(60);
assert.equal(
  prefixSessionName("张三", undefined, long),
  `[张三] ${"字".repeat(50)}`,
  "snippet caps at 50 chars",
);
assert.equal(
  prefixSessionName("群", undefined, "  hello\n\nworld  "),
  "[群] hello world",
  "snippet collapses whitespace",
);


assert.equal(prefixSessionName("产品群", "[产品群]", "帮我看一下登录失败"), "[产品群] 帮我看一下登录失败", "tag only prefix updates with snippet");
assert.equal(extractIntentTitle("@bot 帮我排查一下订单超时的 Bug"), "排查一下订单超时的 Bug");
assert.equal(extractIntentTitle("你好，请帮我写一个飞书多维表格同步脚本"), "写一个飞书多维表格同步脚本");
assert.equal(extractIntentTitle("修复登录鉴权 Token 刷新问题"), "修复登录鉴权 Token 刷新问题");

console.log("keying + extraction check: PASS");
