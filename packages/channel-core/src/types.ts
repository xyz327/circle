export type Language = "zh" | "en";

/**
 * How inbound messages map onto Pi sessions:
 *   - "global":   every chat shares ONE Pi session; all messages run serially.
 *   - "parallel": every DM/group/topic gets its own Pi session; different chats
 *     run in parallel while turns inside one chat stay serial.
 */
export type RunType = "global" | "parallel";

/** Lifecycle phase reflected in a live reply (card / message edit / …). */
export type ReplyPhase = "processing" | "done" | "error";

/** Channel-agnostic fields shared by every IM bridge. */
export interface CoreConfig {
  language: Language;
  debug: boolean;
  autoStart: boolean;
  runType: RunType;
  /** Hard timeout (seconds) for a Pi turn. 0 = no hard timeout. */
  replyTimeoutSec: number;
  /** Minimum interval (ms) between live reply updates while streaming. */
  replyUpdateMs: number;
  /** Model pattern for the in-process Pi session. Empty = inherit Pi's default. */
  model: string;
  /** Fallback model patterns tried sequentially when primary model fails. */
  fallbackModels: string[];
  /** Max actual sessions kept per logicalKey in the persisted list. */
  sessionHistoryLimit: number;
  /**
   * User turns kept in a plain group model context: the current prompt plus this
   * many earlier turns. Older turns stay on disk but are not sent to the model.
   * Topics (threads) and DMs always replay the full context. 0 = unlimited.
   */
  groupHistoryTurns: number;
  /** Max live AgentSession objects kept in memory (LRU-evicted). */
  maxLiveSessions: number;
  /** Idle seconds after which a live AgentSession is disposed. 0 = never by TTL. */
  sessionIdleTtlSec: number;
  /** Max Pi turns running concurrently across all chats. */
  maxConcurrentTurns: number;
  /** Max inbound images kept for one turn. */
  maxImagesPerMessage: number;
  /** Max bytes accepted for a single inbound image. */
  maxImageBytes: number;
  /** MIME types accepted for inbound images. */
  allowedImageMimeTypes: string[];
  /** Allowed path prefixes or globs for write/edit tools in triage (read-only) mode. */
  allowedWritePaths: string[];
  /**
   * Path prefixes or globs a writable-blacklist session may never change.
   * The default list lives here, in config, rather than in the bash checker, so
   * it can be read and overridden from ~/.circle/config.json or a workspace's
   * .circle/config.json without touching code.
   */
  protectedWritePaths: string[];
  /** Public base URL for external access (e.g. Cloudflare tunnel https://circle.example.com). */
  publicBaseUrl: string;
  /** Minimum character threshold for a normal reply to attach a Markdown download button. */
  downloadMinChars: number;
  /** Download link TTL in hours (defaults to 24 hours). */
  downloadTokenTtlHours?: number;
  /** Auth mode for downloading files: "signed_token" or "feishu_oauth". */
  downloadAuthMode?: DownloadAuthMode;
  /** Dedicated Feishu app ID for download OAuth SSO. */
  downloadOauthAppId?: string;
  /** Dedicated Feishu app secret for download OAuth SSO. */
  downloadOauthAppSecret?: string;
}

export type DownloadAuthMode = "signed_token" | "feishu_oauth";

export const DEFAULT_CORE_CONFIG: CoreConfig = {
  language: "zh",
  debug: false,
  autoStart: true,
  runType: "parallel",
  replyTimeoutSec: 0,
  replyUpdateMs: 1000,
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
  downloadTokenTtlHours: 24,
  downloadAuthMode: "signed_token",
  downloadOauthAppId: "",
  downloadOauthAppSecret: "",
};

/** Channel-agnostic origin of an Endpoint / Session, filled by the IM Channel. */
export type SessionOriginKind = "dm" | "group" | "topic" | "stdio";

export interface SessionOrigin {
  /** Channel plugin name, e.g. `feishu`, `stdio`. */
  channel: string;
  kind: SessionOriginKind;
  /** Human title: DM counterpart, group name, "Chat", … */
  title: string;
  /** Vendor id (open_id / chat_id) when useful to show or copy. */
  id?: string;
  /** Group chat id. Separate from `id` because a topic origin may use the thread id there. */
  chatId?: string;
  /** Group topic id, when this origin is a topic. */
  threadId?: string;
  /** Local bot id when one channel hosts several apps. */
  app?: string;
}

export type ToolPermissionPreset = "default" | "readonly" | "full" | "custom" | "triage" | "remediation";
export type MutatingPolicy = "deny" | "allow" | "approval";
/**
 * strict: skills-only lockdown (group chats historically). Diagnostic probes
 *   such as curl, ps and git log are refused.
 * diagnostic: read-only probes allowed, mutating commands refused. The triage
 *   default for DMs and groups.
 * writable: blacklist mode. Reads and writes run freely except into protected
 *   directories and except destructive/remote binaries. For a group that is
 *   trusted to edit its own tree without touching protected folders.
 * unrestricted: no command whitelist; mutating tools still follow mutatingPolicy.
 * disabled: bash is refused outright.
 */
export type BashPolicy = "strict" | "diagnostic" | "writable" | "unrestricted" | "disabled";

export interface BindingToolsPolicy {
  preset?: ToolPermissionPreset;
  tools?: string[];
  excludeTools?: string[];
  mutatingPolicy?: MutatingPolicy;
  bashPolicy?: BashPolicy;
  allowMutating?: boolean;
  /**
   * Extra top-level commands allowed beside the skill-script whitelist.
   * Used by the custom preset. Dangerous commands stay denied.
   */
  allowedBashCommands?: string[];
  /**
   * Allowed path prefixes or globs for write/edit tools in triage (read-only) mode.
   * Configurable per binding/workspace/global policy to avoid hardcoding directories.
   */
  allowedWritePaths?: string[];
  /**
   * Protected path prefixes or globs for writable-blacklist mode. Writes into
   * any of these are refused even when bashPolicy is "writable". When unset,
   * writable mode falls back to the core config's protectedWritePaths.
   */
  protectedWritePaths?: string[];
}

/** Channel-agnostic inbound image attachment. */
export interface IncomingImage {
  /** Stable id within the turn, e.g. `${messageId}:0`. */
  id: string;
  /** Normalized MIME type such as image/png. */
  mimeType: string;
  /** Raw image bytes. Adapters must download before handing to core. */
  bytes: Uint8Array;
  width?: number;
  height?: number;
  name?: string;
  /** Optional provenance hint for debugging; core does not branch on it. */
  source?: "image" | "post" | "file";
}

/** Quoted or replied message metadata attached to an inbound message. */
export interface QuotedMessage {
  messageId: string;
  senderId?: string;
  senderName?: string;
  text: string;
}

/** A normalized inbound message handed to the runner. */
export interface IncomingMessage {
  messageId: string;
  chatId: string;
  chatType: "p2p" | "group";
  senderOpenId: string;
  text: string;
  /** Optional image attachments already downloaded by the channel adapter. */
  images?: IncomingImage[];
  /** Present for group-topic messages; used to isolate a per-topic Pi session. */
  threadId?: string;
  /** Present when this message is a reply/quote to a parent message. */
  parentId?: string;
  /** Quoted message details if resolved by the channel. */
  quote?: QuotedMessage;
  /** True when the bot was @-mentioned in this message. */
  mentionedBot: boolean;
  /**
   * Where this Endpoint lives. Channels set this (Feishu: group/DM name).
   * Core persists it on the logicalKey so Console can label Sessions.
   */
  from?: SessionOrigin;
  /**
   * Channel-local app id. Included in the session key so two bots in one
   * group do not share a Pi session.
   */
  app?: string;
  /**
   * Workspace to mount before this turn. Set by a channel binding.
   * Ignored when runType is global.
   */
  workspaceId?: string;
  /**
   * Optional system prompt / persona for this turn and session from a channel binding.
   */
  systemPrompt?: string;
  /**
   * Optional binding-specific capability profile directory containing skills/, mcp.json, etc.
   */
  profileDir?: string;
  /**
   * Optional additional skill directories for this turn and session from a channel binding.
   */
  additionalSkillPaths?: string[];
  /**
   * Optional private MCP servers for this turn and session from a channel binding.
   */
  mcpServers?: Record<string, unknown>;
  /**
   * Optional tool permission policy overriding default tool allowances.
   */
  toolsPolicy?: BindingToolsPolicy;
  /**
   * Optional private model configured for this binding. If set, this binding uses it instead of global model.
   */
  model?: string;
  /**
   * Optional fallback models configured for this binding.
   */
  fallbackModels?: string[];
}

/** Where a reply should be delivered. */
export interface ReplyTarget {
  chatId: string;
  messageId: string;
  threadId?: string;
  /** Which bot connection should send this reply. */
  app?: string;
}

/** Snapshot pushed to a live Reply during streaming. */
export interface ReplyState {
  phase: ReplyPhase;
  status: string;
  markdown: string;
  /** Optional subtitle (e.g. Feishu card header subtitle / keepalive clock). */
  subtitle?: string;
}

/** Channel-agnostic chart (no vendor chart_spec / Card JSON). */
export interface ChartBlock {
  type: "chart";
  title?: string;
  chartType: "line" | "bar" | "pie";
  categories: string[];
  series: { name: string; values: number[] }[];
}

/** Channel-agnostic table. */
export interface TableBlock {
  type: "table";
  title?: string;
  columns: { key: string; label: string; align?: "left" | "center" | "right" }[];
  rows: Record<string, string | number | null>[];
}

/** Reserved KPI strip; channels may ignore until mapped. */
export interface KpiBlock {
  type: "kpi";
  items: { label: string; value: string; delta?: string; tone?: "up" | "down" | "neutral" }[];
}

/** Neutral rich reply blocks. Channel mappers own vendor shapes. */
export type RichBlock = ChartBlock | TableBlock | KpiBlock;
