/**
 * Runnable self-check for question card generation, answer collection and
 * subtitle persistence.
 */
import assert from "node:assert/strict";
import { FeishuBridge } from "../src/bridge.ts";
import { DEFAULT_FEISHU_CONFIG } from "../src/types.ts";
import {
  buildQuestionCard,
  buildQuestionAnsweredCard,
  QUESTION_ANSWER_ACTION,
  QUESTION_CONFIRM_ACTION,
} from "../src/card.ts";

const t = (k: string, params?: Record<string, any>) => {
  if (k === "card.title.question") return "📋 诊断问询确认";
  if (k === "card.title.questionAnswered") return "✅ 诊断问询已确认";
  if (k === "question.tip") return "已将确认选项回传给排查助手，正在继续推演分析…";
  return k;
};

// 1. Test buildQuestionCard
const cardJson = buildQuestionCard(
  t as any,
  [
    {
      question: "当前网关延迟上升，是网络抖动还是下游满载？",
      header: "根因分流",
      options: [
        { label: "网络丢包抖动", description: "查看跨可用区 ping 与 traceroute 统计" },
        { label: "下游服务满载", description: "抓取服务 CPU 与活跃连接池" },
      ],
    },
  ],
  "🛡️ 只读排查 · 15:30:00",
);

const parsed = JSON.parse(cardJson);
assert.equal(parsed.schema, "2.0");
assert.equal(parsed.header.template, "indigo");
assert.equal(parsed.header.title.content, "📋 诊断问询确认");
assert.equal(parsed.header.subtitle.content, "🛡️ 只读排查 · 15:30:00");

// Check buttons
const buttons = parsed.body.elements.filter((e: any) => e.tag === "button");
assert.equal(buttons.length, 2);
assert.equal(buttons[0].value.action, QUESTION_ANSWER_ACTION);
assert.equal(buttons[0].value.label, "网络丢包抖动");
assert.equal(buttons[0].value.questionIndex, 0);
assert.equal(buttons[0].value.questionCount, 1);
assert.equal(buttons[0].value.multiSelect, false);
assert.equal(buttons[0].type, "primary", "a single question answers on its first option");
assert.equal(buttons[1].value.label, "下游服务满载");
assert.ok(buttons.every((b: any) => b.value.action !== QUESTION_CONFIRM_ACTION));

// A second question and a multi-select are stamped so the bridge can tell
// when the card is complete instead of resolving on the first tap.
const multiJson = buildQuestionCard(t as any, [
  {
    question: "影响范围？",
    multiSelect: true,
    options: [{ label: "下单" }, { label: "支付" }],
  },
  {
    question: "从何时开始？",
    options: [{ label: "今日" }, { label: "昨日" }],
  },
]);
const multiButtons = JSON.parse(multiJson).body.elements.filter((e: any) => e.tag === "button");
assert.equal(multiButtons.length, 5);
assert.equal(multiButtons[0].value.multiSelect, true);
assert.equal(multiButtons[0].type, "default", "options stay toggleable when a confirm button submits");
assert.equal(multiButtons[0].value.questionCount, 2);
assert.equal(multiButtons[2].value.questionIndex, 1);
assert.equal(multiButtons[2].value.multiSelect, false);
assert.equal(multiButtons[4].value.action, QUESTION_CONFIRM_ACTION);
assert.equal(multiButtons[4].type, "primary");

// 2. Test buildQuestionAnsweredCard
const answeredJson = buildQuestionAnsweredCard(
  t as any,
  "当前网关延迟上升，是网络抖动还是下游满载？",
  "网络丢包抖动",
  "Alice",
  "🛡️ 只读排查 · 15:30:05",
);

const parsedAnswered = JSON.parse(answeredJson);
assert.equal(parsedAnswered.header.template, "green");
assert.equal(parsedAnswered.header.title.content, "✅ 诊断问询已确认");
assert.equal(parsedAnswered.header.subtitle.content, "🛡️ 只读排查 · 15:30:05");
assert.match(parsedAnswered.body.elements[0].content, /网络丢包抖动/);

// 4. Answer collection. The bridge resolves only once every question has a
// choice; a multi-select toggles and a timeout drops the pending tap.
const bridge = new FeishuBridge({
  config: { ...DEFAULT_FEISHU_CONFIG },
  app: { id: "test", name: "测试机器人", appId: "cli_test", appSecret: "sec_test", domain: "feishu", enabled: true },
  logger: { log() {}, info() {}, warn() {}, error() {}, debug() {} } as any,
  onMessage() {},
});

const tap = (cardId: string, value: Record<string, unknown>) =>
  (bridge as any).handleCardAction({ action: { value }, context: { open_message_id: cardId } });

const twoQuestions = new Promise((resolve) => (bridge as any).questions.set("card_two", resolve));
const first = await tap("card_two", {
  action: QUESTION_ANSWER_ACTION, question: "影响范围？", label: "下单", questionIndex: 0, questionCount: 2,
});
assert.equal(first.card, undefined, "the first of two questions must not resolve the card");
assert.match(first.toast.content, /1\/2/);
const second = await tap("card_two", {
  action: QUESTION_ANSWER_ACTION, question: "从何时开始？", label: "今日", questionIndex: 1, questionCount: 2,
});
assert.equal(second.card, undefined, "answering the last question still waits for confirm");
const confirmed = await tap("card_two", { action: QUESTION_CONFIRM_ACTION });
assert.ok(confirmed.card, "confirm resolves and locks the card");
const collected = await twoQuestions as { answers: Array<{ question: string; selected: string }> };
assert.deepEqual(
  collected.answers.map((row) => row.selected),
  ["下单", "今日"],
);

const multi = new Promise((resolve) => (bridge as any).questions.set("card_multi", resolve));
let settled = false;
void multi.then(() => { settled = true; });
const toggled = await tap("card_multi", {
  action: QUESTION_ANSWER_ACTION, question: "影响范围？", label: "下单",
  questionIndex: 0, questionCount: 1, multiSelect: true,
});
assert.equal(toggled.card, undefined, "a multi-select tap only toggles");
await tap("card_multi", {
  action: QUESTION_ANSWER_ACTION, question: "影响范围？", label: "支付",
  questionIndex: 0, questionCount: 1, multiSelect: true,
});
await tap("card_multi", {
  action: QUESTION_ANSWER_ACTION, question: "影响范围？", label: "下单",
  questionIndex: 0, questionCount: 1, multiSelect: true,
});
assert.equal(settled, false, "toggling must not answer the question by itself");
(bridge as any).questions.set("card_empty", () => {});
const nothingSelected = await tap("card_empty", { action: QUESTION_CONFIRM_ACTION });
assert.equal(nothingSelected.card, undefined, "confirm with no selection does not submit");
assert.match(nothingSelected.toast.content, /没有选择/);
const submitted = await tap("card_multi", { action: QUESTION_CONFIRM_ACTION });
assert.ok(submitted.card, "confirm submits the toggled selection");
const multiResult = await multi as { answers: Array<{ selected: string }> };
assert.deepEqual(multiResult.answers.map((row) => row.selected), ["支付"]);

(bridge as any).client = {
  im: { v1: { message: { reply: async () => ({ data: { message_id: "card_timeout" } }) } } },
};
const ac = new AbortController();
const timed = bridge.requestQuestion(
  { chatId: "oc_test", messageId: "om_test" },
  { questions: [{ question: "影响范围？", options: [{ label: "下单" }, { label: "支付" }] }] },
  ac.signal,
);
await new Promise((resolve) => setImmediate(resolve));
assert.equal((bridge as any).questions.has("card_timeout"), true, "requestQuestion registers a pending card");
ac.abort();
const timedOut = await timed;
assert.equal(timedOut.cancelled, true);
assert.equal(timedOut.reason, "Question timeout");
assert.equal((bridge as any).questions.has("card_timeout"), false, "timing out drops the pending answer");
const late = await tap("card_timeout", {
  action: QUESTION_ANSWER_ACTION, question: "影响范围？", label: "下单", questionIndex: 0, questionCount: 1,
});
assert.equal(late.card, undefined, "a tap after timeout must not resolve anything");

console.log("card_question.check.ts: ok");
