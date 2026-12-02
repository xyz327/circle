/**
 * Model-context window trimming.
 *
 * Group chats accumulate every operator's question in one Pi session; replaying
 * all of them makes answers drift toward older, unrelated cases. This keeps the
 * transcript on disk intact and only shortens what one provider request sees.
 */

/** Structural view of a provider-facing message; keeps this module dependency-free. */
export interface ContextMessageLike {
  role?: string;
}

/**
 * Keep the current prompt plus `historyTurns` earlier user turns; drop older ones.
 *
 * Always cuts at a user-message boundary so an assistant tool call never loses
 * the tool results that follow it. System messages that came before the cut are
 * kept in order. Returns undefined when nothing needs trimming.
 *
 * Convention:
 *   -1: unlimited (trimming disabled)
 *    0: off / no history (keep current prompt only)
 *   >0: keep current prompt plus N earlier user turns
 */
export function trimContextHistory<T extends ContextMessageLike>(
  messages: T[],
  historyTurns: number,
): T[] | undefined {
  if (!Number.isFinite(historyTurns) || historyTurns < 0) return undefined; // -1 = unlimited
  const keepUsers = Math.floor(historyTurns) + 1; // 0 = keep current prompt only (off)
  const userIdx: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]?.role === "user") userIdx.push(i);
  }
  if (userIdx.length <= keepUsers) return undefined;
  const start = userIdx[userIdx.length - keepUsers];
  const head = messages.slice(0, start).filter((m) => m?.role === "system");
  return [...head, ...messages.slice(start)];
}
