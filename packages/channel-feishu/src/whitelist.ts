import type { Whitelist } from "./types.ts";

export function passesWhitelist(
  chatType: "p2p" | "group",
  openId: string,
  chatId: string,
  list: Whitelist,
): boolean {
  if (chatType === "p2p") return list.p2p.length === 0 || list.p2p.includes(openId);
  return list.group.length === 0 || list.group.includes(chatId);
}

/** Groups: only explain when @-mentioned so a non-listed chat is not flooded. */
export function shouldExplainWhitelistDeny(chatType: "p2p" | "group", mentionedBot: boolean): boolean {
  return chatType === "p2p" || mentionedBot;
}
