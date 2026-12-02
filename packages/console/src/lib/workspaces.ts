export type WorkspaceSummary = {
  exists: boolean;
  isGit: boolean;
  hasCircleConfig: boolean;
  hasPiSettings: boolean;
  hasPiMcp: boolean;
  hasAgentsMd: boolean;
  skillsCount: number;
  mcpCount: number;
};

export type Workspace = {
  id: string;
  name: string;
  path: string;
  summary?: WorkspaceSummary;
};

export type WorkspaceCatalog = {
  defaultId: string;
  workspaces: Workspace[];
};

export type WorkspaceCircleConfig = {
  exists: boolean;
  path: string;
  rawJson: string;
  parsed: Record<string, unknown>;
  error?: string;
};

export type WorkspacePiSettings = {
  exists: boolean;
  path: string;
  rawJson: string;
  parsed: Record<string, unknown>;
  error?: string;
};

export type WorkspaceMcpServerItem = {
  name: string;
  type: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
  exposure?: "direct" | "codemode" | "deferred" | "hidden";
  description?: string;
};

export type WorkspacePiMcp = {
  exists: boolean;
  path: string;
  rawJson: string;
  servers: WorkspaceMcpServerItem[];
  error?: string;
  source?: "pi" | "root";
};

export type WorkspaceSkillItem = {
  name: string;
  description: string;
  filePath: string;
  baseDir: string;
  disableModelInvocation: boolean;
  source: "project";
  content: string;
};

export type WorkspaceAgentsMd = {
  exists: boolean;
  path: string;
  content: string;
};

export type WorkspaceConfigDetail = {
  workspace: Workspace & { exists: boolean; isGit: boolean };
  circle: WorkspaceCircleConfig;
  pi: {
    settings: WorkspacePiSettings;
    mcp: WorkspacePiMcp;
    skills: WorkspaceSkillItem[];
    agentsMd: WorkspaceAgentsMd;
  };
};

export type StoredSession = {
  id: string;
  file?: string;
  name?: string;
  createdAt: number;
};

export type SessionOrigin = {
  channel: string;
  kind: "dm" | "group" | "topic" | "stdio";
  title: string;
  id?: string;
  chatId?: string;
  threadId?: string;
};

export type SessionRow = {
  key: string;
  currentId?: string;
  workspaceId?: string;
  workspace?: Workspace;
  sessions?: StoredSession[];
  from?: SessionOrigin;
  /** Bot that owns this session, when the channel hosts more than one app. */
  app?: { id: string; name: string };
  /** True while this key is executing a Pi turn. */
  running?: boolean;
  /** Messages waiting behind the in-flight turn. */
  queued?: number;
  /** Clipped prompt of the in-flight turn. */
  prompt?: string;
  createdAt?: number;
  updatedAt?: number;
  mode?: "triage" | "remediation";
  model?: string;
  fallbackModels?: string[];
};

export type HistoryToolCall = {
  name: string;
  id: string;
  args: Record<string, unknown>;
  result?: unknown;
  status: "running" | "success" | "error";
};

export type HistoryImage = {
  mimeType: string;
  data: string;
};

export type HistoryTurn = {
  role: "user" | "assistant";
  text: string;
  timestamp?: string;
  thought?: string;
  tools?: HistoryToolCall[];
  provider?: string;
  model?: string;
  images?: HistoryImage[];
};

export type ThreadContextTurn = {
  id: string;
  timestamp: number;
  appId: string;
  appName: string;
  userPrompt: string;
  replyText: string;
};

export type ThreadContext = {
  chatId: string;
  threadId?: string;
  turns: ThreadContextTurn[];
};

export function isGroupKey(key: string): boolean {
  const scope = key.replace(/^feishu:[A-Za-z0-9_-]+:/, "");
  return scope.startsWith("grp_");
}

export const HOME_WORKSPACE_ID = "home";

const KIND_LABEL: Record<SessionOrigin["kind"], string> = {
  dm: "私聊",
  group: "群",
  topic: "话题",
  stdio: "Chat",
};

export function shortOriginId(id: string): string {
  return id.length > 10 ? id.slice(-8) : id;
}

export function sessionIntentTitle(row: SessionRow): string {
  const currentSess =
    row.sessions?.find((s) => s.id === row.currentId) ?? row.sessions?.[row.sessions.length - 1];
  const name = currentSess?.name?.trim();
  if (name) {
    const match = /^\[([^\]]+)\]\s*(.+)$/.exec(name);
    if (match && match[2]?.trim()) {
      return match[2].trim();
    }
    if (!name.startsWith("[")) {
      return name;
    }
  }
  if (row.prompt?.trim()) {
    return row.prompt.trim();
  }
  return row.from?.title?.trim() || row.key;
}

export function sessionFullTitle(row: SessionRow): string {
  const currentSess =
    row.sessions?.find((s) => s.id === row.currentId) ?? row.sessions?.[row.sessions.length - 1];
  const name = currentSess?.name?.trim();
  if (name) return name;
  const origin = row.from?.title?.trim();
  const intent = row.prompt?.trim();
  if (origin && intent) return `[${origin}] ${intent}`;
  if (origin) return `[${origin}]`;
  return intent || row.key;
}

export function originTitle(row: Pick<SessionRow, "key" | "from">): string {
  return row.from?.title?.trim() || row.key;
}

export function originKindLabel(kind?: SessionOrigin["kind"]): string | undefined {
  return kind ? KIND_LABEL[kind] : undefined;
}

export function originChannelLabel(channel?: string): string | undefined {
  if (!channel) return undefined;
  if (channel === "feishu") return "飞书";
  if (channel === "stdio") return "Chat";
  return channel;
}

export function formatTimeAgo(ts?: number | string): string {
  if (!ts) return "";
  const time = typeof ts === "string" ? new Date(ts).getTime() : ts;
  if (!time || isNaN(time)) return "";
  const now = Date.now();
  const diffSec = Math.floor((now - time) / 1000);

  if (diffSec < 45) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;

  const d = new Date(time);
  const nowD = new Date(now);
  const isSameDay =
    d.getFullYear() === nowD.getFullYear() &&
    d.getMonth() === nowD.getMonth() &&
    d.getDate() === nowD.getDate();

  const hhmm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  if (isSameDay) return hhmm;

  const yesterday = new Date(now - 86400000);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (isYesterday) return `昨天 ${hhmm}`;

  const isSameYear = d.getFullYear() === nowD.getFullYear();
  const monthDay = `${d.getMonth() + 1}/${d.getDate()}`;
  return isSameYear ? `${monthDay} ${hhmm}` : `${d.getFullYear()}/${monthDay}`;
}
