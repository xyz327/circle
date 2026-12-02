import type { IncomingMessage } from "./types.ts";

/** Extract plain text from a Pi/assistant message `content` array. */
export function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b: any) => b?.type === "text" && typeof b.text === "string")
    .map((b: any) => b.text)
    .join("");
}

/**
 * Extract clean assistant reply text from a message `content` array,
 * stripping interim tool preambles / status announcements that occurred
 * prior to tool executions or thinking phases.
 */
export function extractAssistantCleanText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";

  // 1. Find the last index of any tool call or tool-activity / thinking block
  let lastNonTextIdx = -1;
  for (let i = 0; i < content.length; i++) {
    const b = content[i];
    if (!b || typeof b !== "object") continue;
    const btype = (b as any).type;
    if (
      btype === "toolCall" ||
      btype === "tool_call" ||
      btype === "tool" ||
      btype === "thinking" ||
      btype === "thought"
    ) {
      lastNonTextIdx = i;
    }
  }

  // 2. If there are tool calls or thinking blocks, take trailing text after the last one
  if (lastNonTextIdx >= 0) {
    let trailing = "";
    for (let i = lastNonTextIdx + 1; i < content.length; i++) {
      const b = content[i];
      if (b && typeof b === "object" && (b as any).type === "text" && typeof (b as any).text === "string") {
        trailing += (b as any).text;
      }
    }
    const cleanTrailing = trailing.trim();
    if (cleanTrailing) return cleanTrailing;
  }

  // 3. Fallback: concatenate all text blocks
  let allText = "";
  for (const b of content) {
    if (b && typeof b === "object" && (b as any).type === "text" && typeof (b as any).text === "string") {
      allText += (b as any).text;
    }
  }
  return allText.trim();
}

/**
 * Stable per-chat key used to isolate Pi sessions:
 *   - DM:              p2p_<chatId>
 *   - group:           grp_<chatId>
 *   - group topic:     grp_<chatId>_<threadId>
 * When `app` is set the key is `feishu:<app>:<scope>` so two bots in one
 * group stay on separate sessions.
 */
export function chatKey(msg: Pick<IncomingMessage, "chatType" | "chatId" | "threadId" | "app">): string {
  const scope =
    msg.chatType === "p2p"
      ? `p2p_${msg.chatId}`
      : msg.threadId
        ? `grp_${msg.chatId}_${msg.threadId}`
        : `grp_${msg.chatId}`;
  return msg.app ? `feishu:${msg.app}:${scope}` : scope;
}

/** True for a group or group-topic session, including `feishu:<app>:grp_…` keys. */
export function isGroupSessionKey(key: string): boolean {
  const scope = key.replace(/^feishu:[A-Za-z0-9_-]+:/, "");
  return scope.startsWith("grp_");
}

/**
 * True for a topic (thread) session inside a group: `grp_<chatId>_<threadId>`.
 * A group root stays `grp_<chatId>`, so the two differ by one extra segment.
 */
export function isTopicSessionKey(key: string): boolean {
  const scope = key.replace(/^feishu:[A-Za-z0-9_-]+:/, "");
  return /^grp_[^_]+_[^_]+_.+$/.test(scope);
}

/** Sanitize a chat key into a filesystem/CLI-safe session id. */
export function sessionIdFromKey(key: string): string {
  return key.replace(/[^A-Za-z0-9_-]/g, "_");
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Pi session display name: keep the existing title, prefix `[origin]`.
 * Empty current → first 50 chars of this turn's text, then prefix.
 * Already prefixed → unchanged.
 */
export const SESSION_TITLE_SNIPPET_LEN = 50;

/**
 * Extract a concise intent title from a prompt.
 * Strips leading @mentions, greetings, command words, markdown artifacts.
 */
export function extractIntentTitle(text: string | undefined, max = 36): string {
  if (!text) return "";
  let s = text.trim();
  s = s.replace(/```[\s\S]*?```/g, "").replace(/^>.*$/gm, "").trim();
  s = s.replace(/@\S+/g, "").trim();
  s = s.replace(/^(?:(?:\s*[,，!！?？:：]*\s*)*(?:你好|您好|hi|hello|hey|请问|请帮我|帮我|麻烦|能否|能不能|可以帮我|想问下|想请教|协助一下))+[\s,，!！?？:：]*/i, "");
  s = s.replace(/\s+/g, " ").trim();
  if (!s) return titleSnippet(text, max);
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max).join("") + "…";
}


export function titleSnippet(text: string | undefined, max = SESSION_TITLE_SNIPPET_LEN): string {
  const s = (text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max).join("");
}

export function prefixSessionName(
  originTitle: string | undefined,
  current: string | undefined,
  snippet?: string,
): string | undefined {
  const title = originTitle?.trim();
  let base = current?.trim();
  const tag = title ? `[${title}]` : "";
  if (tag && base === tag) {
    base = "";
  } else if (tag && base?.startsWith(tag)) {
    const rest = base.slice(tag.length).trim();
    if (rest) base = rest;
    else base = "";
  }
  if (!base && snippet) {
    base = titleSnippet(snippet);
  }
  if (!title) return base || undefined;
  if (!base) return tag;
  return `${tag} ${base}`;
}
