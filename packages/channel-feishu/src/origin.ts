import type { SessionOrigin, SessionOriginKind } from "@circle/channel-core";

export function feishuOriginKind(
  chatType: "p2p" | "group",
  threadId?: string,
): SessionOriginKind {
  if (chatType === "p2p") return "dm";
  return threadId ? "topic" : "group";
}

export function shortOriginId(id: string): string {
  return id.length > 10 ? id.slice(-8) : id;
}

/** Used when chat/user APIs fail or time out. Not cached, so the next message can retry. */
export function feishuFallbackOrigin(
  chatType: "p2p" | "group",
  chatId: string,
  senderOpenId: string,
  threadId?: string,
): SessionOrigin {
  const kind = feishuOriginKind(chatType, threadId);
  const id = chatType === "p2p" ? senderOpenId || chatId : chatId;
  const short = shortOriginId(id);
  const title = kind === "dm" ? `私聊 ${short}` : kind === "topic" ? `话题 ${short}` : `群 ${short}`;
  return {
    channel: "feishu",
    kind,
    title,
    id,
    chatId,
    ...(threadId ? { threadId } : {}),
  };
}
