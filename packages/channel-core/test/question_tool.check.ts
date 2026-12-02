/**
 * Runnable self-check for ask_user_question tool and schema.
 */
import assert from "node:assert/strict";
import { createAskUserQuestionTool } from "../src/question_tool.ts";
import type { AskQuestionParams, AskQuestionResult } from "../src/channel.ts";

let receivedParams: AskQuestionParams | null = null;
let simulatedResult: AskQuestionResult = {
  selectedOption: "重启连接池",
  answers: [{ question: "是否需要重启连接池？", selected: "重启连接池" }],
};

const tool = createAskUserQuestionTool(async (params) => {
  receivedParams = params;
  return simulatedResult;
});

assert.equal(tool.name, "ask_user_question");

// Test execution with answer
const res = await tool.execute(
  "call_1",
  {
    questions: [
      {
        question: "是否需要重启连接池？",
        header: "连接池确认",
        options: [
          { label: "重启连接池", description: "关闭全部空闲连接并重新拉起" },
          { label: "仅抓取线程栈", description: "只收集现场堆栈日志，不改变进程状态" },
        ],
      },
    ],
  },
  undefined,
  undefined,
  {} as any,
);

assert.equal((receivedParams as any)?.questions?.length, 1);
assert.match(String((res.content as any)[0].text), /User has answered your questions/);
assert.match(String((res.content as any)[0].text), /重启连接池/);
assert.equal((res.details as any).answered, true);

// Test execution when user declines or times out
simulatedResult = { cancelled: true, reason: "用户在飞书端主动取消或超时" };
const resDeclined = await tool.execute(
  "call_2",
  {
    questions: [
      {
        question: "继续排查？",
        options: [{ label: "是" }, { label: "否" }],
      },
    ],
  },
  undefined,
  undefined,
  {} as any,
);

assert.match(String((resDeclined.content as any)[0].text), /User declined to answer/);
assert.equal((resDeclined.details as any).cancelled, true);

console.log("question_tool.check.ts: ok");
