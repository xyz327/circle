import { defineTool, type AgentToolResult } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { AskQuestionParams, AskQuestionResult } from "./channel.ts";

export const AskUserQuestionParams = Type.Object({
  questions: Type.Array(
    Type.Object({
      question: Type.String({ description: "向用户提出的核心排查确认问题（单句）" }),
      header: Type.Optional(Type.String({ description: "问题短标签（<= 16 字）" })),
      multiSelect: Type.Optional(Type.Boolean({ description: "是否允许多选（默认 false）" })),
      options: Type.Array(
        Type.Object({
          label: Type.String({ description: "选项显示文本（1-5 词）" }),
          description: Type.Optional(Type.String({ description: "该选项的含义或排查推论解释" })),
        }),
        { minItems: 2, maxItems: 6, description: "供用户选择的选项列表" },
      ),
    }),
    { minItems: 1, maxItems: 4, description: "问询问题列表" },
  ),
});

export function createAskUserQuestionTool(
  handler: (params: AskQuestionParams) => Promise<AskQuestionResult>,
) {
  return defineTool({
    name: "ask_user_question",
    label: "Ask User Question",
    description:
      "向现场排查/Oncall 工程师发起结构化问诊选择题。当遇到二义性假设、多条排查分支或需要人工确认关键现象时调用。",
    promptSnippet: "向用户发起单选/多选排查确认题，获取现场排查人员的明确指示",
    promptGuidelines: [
      "遇到多种排查假设或排查分支时，调用 ask_user_question 向用户求证，而不是盲目猜测或反复尝试无关命令。",
      "选项应当互斥且表意清晰，提供 2-4 个选项，每个选项附带明确的排查推论解释。",
    ],
    parameters: AskUserQuestionParams,
    execute: async (_toolCallId, params): Promise<AgentToolResult<{ cancelled: boolean; answered: boolean; result?: AskQuestionResult }>> => {
      const result = await handler(params as AskQuestionParams);
      if (result.cancelled) {
        return {
          content: [
            {
              type: "text",
              text: `User declined to answer questions: ${result.reason || "cancelled or timed out"}`,
            },
          ],
          details: { cancelled: true, answered: false },
        };
      }
      const answersText =
        result.answers && result.answers.length > 0
          ? result.answers.map((a) => `- ${a.question} -> 选择了: [${a.selected}]`).join("\n")
          : `用户选择了: [${result.selectedOption || "已确认"}]`;

      return {
        content: [
          {
            type: "text",
            text: `User has answered your questions:\n${answersText}\nYou can now continue with the user's answers in mind.`,
          },
        ],
        details: { answered: true, cancelled: false, result },
      };
    },
  });
}
