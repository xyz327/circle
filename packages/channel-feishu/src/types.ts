import type { BindingToolsPolicy, CoreConfig } from "@circle/channel-core";

export type FeishuDomain = "feishu" | "lark";
export type GroupPolicy = "all" | "mention";
/**
 * How a group reply is attached to the triggering message.
 * `quote` replies in the chat timeline (the quote bubble); `thread` opens a topic.
 */
export type ReplyStyle = "quote" | "thread";

/** Local id of the app created from a legacy single-app config. */
export const FEISHU_DEFAULT_APP_ID = "default";

export const FEISHU_APP_LOCAL_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export interface Whitelist {
  p2p: string[];
  group: string[];
}

/** One Feishu/Lark bot. `id` is Circle's stable name; `appId` is the vendor id. */
export interface FeishuAppConfig {
  id: string;
  name: string;
  appId: string;
  appSecret: string;
  domain: FeishuDomain;
  enabled: boolean;
}

/**
 * Workspace for one bot. No group ids is that bot's default (groups, topics, and DMs).
 * A binding with group ids overrides the default for those groups and their topics.
 */
export interface FeishuBinding {
  /** Unique identifier for this binding rule. */
  id?: string;
  /** User-defined display name / alias for this binding rule. */
  name?: string;
  app: string;
  /** Primary group chat id (`oc_…`), always the first of `chatIds`. Empty = this bot's default workspace. */
  chatId: string;
  /**
   * Group chat ids this binding applies to. When set, `chatId` mirrors the first entry.
   * Omitted or empty = this bot's default workspace.
   */
  chatIds?: string[];
  workspaceId: string;
  /** Optional system prompt / persona injected for this binding. */
  systemPrompt?: string;
  /** Optional custom capability profile directory (contains skills/, mcp.json, etc.). */
  profileDir?: string;
  /** Optional tool permission policy overriding default tool allowances. */
  toolsPolicy?: BindingToolsPolicy;
  /** Optional private model configured for this binding. If set, this binding uses it instead of global model. */
  model?: string;
  /** Optional fallback models configured for this binding. */
  fallbackModels?: string[];
  /** Whether to attach Markdown file download action on finished turn cards. Defaults to false. */
  enableDownload?: boolean;
}

/**
 * Effective Feishu config = core fields + Feishu-specific fields.
 * JSON still uses `cardUpdateMs` (mapped to core `replyUpdateMs` on load/save).
 */
export interface FeishuConfig extends CoreConfig {
  apps: FeishuAppConfig[];
  bindings: FeishuBinding[];
  groupPolicy: GroupPolicy;
  /**
   * How the bot answers in a group. `quote` replies in the chat timeline;
   * `thread` answers inside a topic (one topic per triggering message).
   * A message that already belongs to a topic is always answered inside it.
   * Private chats are unaffected.
   */
  replyStyle: ReplyStyle;
  /** Reaction on the user message when it is received. Empty = off. */
  reactEmoji: string;
  /** Reaction on the user's original message when a stopped turn resumes. Empty = off. */
  resumeEmoji: string;
  /** Reaction on the user's original message when the reply finishes. Empty = off. */
  doneEmoji: string;
  whitelist: Whitelist;
  allowedMsgTypes: string[];
  /** Wire name for replyUpdateMs (compat with existing config files). */
  cardUpdateMs: number;
}

export const DEFAULT_FEISHU_CONFIG: FeishuConfig = {
  apps: [],
  bindings: [],
  groupPolicy: "mention",
  replyStyle: "thread",
  language: "zh",
  debug: false,
  autoStart: true,
  runType: "parallel",
  reactEmoji: "Typing",
  resumeEmoji: "OnIt",
  doneEmoji: "DONE",
  replyTimeoutSec: 0,
  replyUpdateMs: 1000,
  cardUpdateMs: 1000,
  whitelist: { p2p: [], group: [] },
  allowedMsgTypes: ["text", "post", "image"],
  model: "",
  fallbackModels: [],
  sessionHistoryLimit: 20,
  groupHistoryTurns: 3,
  maxLiveSessions: 50,
  sessionIdleTtlSec: 900,
  maxConcurrentTurns: 4,
  maxImagesPerMessage: 4,
  maxImageBytes: 8 * 1024 * 1024,
  allowedImageMimeTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
  allowedWritePaths: [],
  protectedWritePaths: [
    ".git/",
    ".agents/skills/",
    ".agents/circle/",
    "skills/",
    "node_modules/",
    ".circle/",
    ".pi/",
  ],
  publicBaseUrl: "",
  downloadMinChars: 200,
};
