/**
 * Decide how an interrupted turn can continue from the persisted Pi transcript.
 * A partial assistant message is not resumed in place: Pi can only continue
 * from a user message or a tool result.
 */
import { existsSync, readFileSync } from "node:fs";
import {
  buildSessionContext,
  parseSessionEntries,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { extractAssistantCleanText, textFromContent } from "./util.ts";

export type RecoveryAction =
  | { type: "replay" }
  | { type: "continue" }
  | { type: "tool_results"; results: RecoveryToolResult[] }
  | { type: "deliver"; text: string; isError: boolean };

export interface RecoveryToolResult {
  toolCallId: string;
  toolName: string;
  text: string;
}

const INTERRUPTION = "进程重启时工具结果未保存。请先核对当前文件和现场，不要重复执行写操作。";

export function planRecovery(sessionFile: string | undefined, prompt: string): RecoveryAction {
  const messages = readContext(sessionFile);
  const turn = messages.slice(lastUserIndex(messages, prompt));
  const user = turn.find((message) => message.role === "user");
  if (!user) return { type: "replay" };

  const assistantIndexes = turn
    .map((message, index) => (message.role === "assistant" ? index : -1))
    .filter((index) => index >= 0);
  if (assistantIndexes.length === 0) return { type: "continue" };

  const lastAssistantIndex = assistantIndexes[assistantIndexes.length - 1]!;
  const assistant = turn[lastAssistantIndex]!;
  if (assistant.role !== "assistant") return { type: "replay" };
  const calls = toolCalls(assistant);
  const results = new Set(
    turn
      .slice(lastAssistantIndex + 1)
      .filter((message) => message.role === "toolResult")
      .map((message) => message.toolCallId),
  );
  const missing = calls.filter((call) => !results.has(call.id));
  if (missing.length > 0) {
    return {
      type: "tool_results",
      results: missing.map((call) => ({
        toolCallId: call.id,
        toolName: call.name,
        text: INTERRUPTION,
      })),
    };
  }

  const stopReason = assistant.stopReason;
  if (stopReason === "toolUse" || stopReason === "pending") return { type: "continue" };
  return {
    type: "deliver",
    text: extractAssistantCleanText(assistant.content).trim(),
    isError: stopReason === "error" || stopReason === "aborted",
  };
}

function readContext(file: string | undefined): any[] {
  if (!file || !existsSync(file)) return [];
  try {
    const parsed = parseSessionEntries(readFileSync(file, "utf8"));
    const entries = parsed.filter((entry): entry is SessionEntry => entry.type !== "session");
    return buildSessionContext(entries).messages;
  } catch {
    return [];
  }
}

function lastUserIndex(messages: any[], prompt: string): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role === "user" && matchesPrompt(textFromContent(message.content), prompt)) return i;
  }
  return messages.length;
}

/** Blackboard context is prepended and image fallback notes are appended. */
function matchesPrompt(text: string, prompt: string): boolean {
  const actual = text.trim();
  const expected = prompt.trim();
  if (!expected) return actual.length === 0;
  if (actual === expected) return true;
  const gap = String.fromCharCode(10, 10);
  return actual.split(gap).includes(expected);
}

function toolCalls(message: any): Array<{ id: string; name: string }> {
  if (message.role !== "assistant" || !Array.isArray(message.content)) return [];
  const calls: Array<{ id: string; name: string }> = [];
  for (const block of message.content) {
    if (block?.type === "toolCall" && block.id) {
      calls.push({ id: String(block.id), name: String(block.name || "tool") });
    }
  }
  return calls;
}
