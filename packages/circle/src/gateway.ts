import { mkdirSync } from "node:fs";
import { bashBlocksPath, bootChannel, circleStateRoot, isGroupSessionKey, loadDownloadAudits, readBashBlocks, type AuditQuery, type BashBlockRecord, type BindingToolsPolicy, type BootedChannel, type DownloadAuditRecord, type IncomingMessage, type ReplyTarget } from "@circle/channel-core";
import {
  bindingChatIds,
  createFeishuPlugin,
  defaultFeishuBindingProfileDir,
  FEISHU_APP_LOCAL_ID,
  FeishuChannel,
  migrateLegacySessionKeys,
  type FeishuAppConfig,
  type FeishuBinding,
  type FeishuConfig,
  type FeishuDomain,
} from "@circle/channel-feishu";
import {
  type BindingProfileDetail,
  ensureBindingProfileDir,
  inspectBindingProfile,
  removeBindingMcp,
  removeBindingSkill,
  saveBindingMcp,
  saveBindingSkill,
  toggleBindingMcp,
  toggleBindingSkill,
  saveBindingToolsPolicy,
} from "./binding_profile.ts";
import { readLogTail } from "./dispatch.ts";
import { consoleUrl, homeWorkspace, httpHost, httpPort, mcpHost, mcpImplementUrl, mcpPort, mcpSubmitUrl } from "./paths.ts";
import {
  piInstall,
  piRemove,
  piSnapshot,
  piUpdateSettings,
  piSetAuth,
  piRemoveAuth,
  piSaveSkill,
  piRemoveSkill,
  piToggleSkill,
  piSaveMcp,
  piToggleMcp,
  piRemoveMcp,
  piSaveCustomProvider,
  piRemoveCustomProvider,
  piUpdateModelsJson,
} from "./pi_agent.ts";
import { StdioChannel, STDIO_CHAT_ID } from "./stdio_channel.ts";
import {
  addWorkspace,
  createWorkspaceDir,
  HOME_WORKSPACE_ID,
  inspectWorkspaceConfig,
  loadWorkspaceCatalog,
  loadWorkspaces,
  removeWorkspace,
  removeWorkspaceAgentsMd,
  removeWorkspaceCircleConfig,
  removeWorkspacePiMcp,
  removeWorkspacePiSettings,
  removeWorkspaceSkill,
  renameWorkspace,
  saveWorkspaces,
  saveWorkspaceAgentsMd,
  saveWorkspaceCircleConfig,
  saveWorkspacePiMcp,
  saveWorkspacePiSettings,
  saveWorkspaceSkill,
  setDefaultWorkspace,
  syncWorkspaceRootMcp,
  toggleWorkspacePiMcp,
  toggleWorkspaceSkill,
  workspaceResolver,
  type WorkspaceCatalog,
  type WorkspaceConfigDetail,
} from "./workspaces.ts";
import { addJob, loadJobs, loadRuns, removeJob, updateJob, type Job, type JobInput, type JobRun, type RunQuery } from "./jobs.ts";
import {
  TaskStore,
  type CreateTaskInput,
  type ListedTask,
  type Task,
  type TaskQuery,
} from "@circle/mcp";
import { Scheduler } from "./scheduler.ts";

export interface CorePublicConfig {
  language: string;
  debug: boolean;
  model: string;
  fallbackModels: string[];
  runType: string;
  /** User turns replayed to the model in a plain group session; 0 = unlimited. */
  groupHistoryTurns: number;
  publicBaseUrl: string;
  downloadMinChars: number;
  downloadTokenTtlHours: number;
  downloadAuthMode: string;
  downloadOauthAppId: string;
  downloadOauthAppSecret: string;
}

export interface FeishuAppPublic {
  id: string;
  name: string;
  appId: string;
  appSecretSet: boolean;
  domain: string;
  enabled: boolean;
}

export interface FeishuBindingPublic {
  id: string;
  name?: string;
  app: string;
  chatId: string;
  /** Every group this binding applies to; empty = the bot's default binding. */
  chatIds: string[];
  workspaceId: string;
  workspaceMissing: boolean;
  systemPrompt?: string;
  profileDir?: string;
  profilePath?: string;
  skillsCount?: number;
  mcpCount?: number;
  toolsPolicy?: BindingToolsPolicy;
  model?: string;
  fallbackModels?: string[];
  enableDownload?: boolean;
}

export interface FeishuPublicConfig {
  name: string;
  configured: boolean;
  apps: FeishuAppPublic[];
  bindings: FeishuBindingPublic[];
  groupPolicy: string;
  replyStyle: string;
  reactEmoji: string;
  resumeEmoji: string;
  doneEmoji: string;
  whitelistP2p: string;
  whitelistGroup: string;
}

export interface PublicConfig {
  path: string;
  core: CorePublicConfig;
  channels: {
    feishu: FeishuPublicConfig;
  };
}

export interface Gateway {
  start(): Promise<void>;
  stop(): void;
  status(): Record<string, unknown>;
  logs(n?: number): string[];
  prompt(text: string, key?: string): Promise<string>;
  cancelPrompt(): { ok: boolean; error?: string };
  attach(toKey: string): { ok: boolean; error?: string };
  sessions(): unknown;
  mount(key: string, workspaceId: string, systemPrompt?: string): { ok: boolean; error?: string };
  history(key: string, sessionId?: string): { id?: string; name?: string; messages: unknown };
  resume(key: string, sessionId: string): { ok: boolean; error?: string };
  /** Drop one key's live AgentSession; next message reopens the current transcript. */
  reloadSession(key: string): { ok: boolean; error?: string; wasLive?: boolean };
  /** Start a fresh Pi session for a key (Feishu `/new`). */
  newSession(key: string, name?: string): Promise<{ ok: boolean; error?: string; id?: string; name?: string }>;
  /** Drop every live AgentSession (e.g. after pi install). */
  resetLive(): { ok: boolean; error?: string };
  getSessionMode(key: string): { mode: "triage" | "remediation"; isGroup: boolean };
  setSessionMode(key: string, mode: "triage" | "remediation"): { ok: boolean; mode: "triage" | "remediation"; error?: string };
  rollbackSession(key: string): Promise<{ ok: boolean; message: string }>;
  getWorkspaces(): WorkspaceCatalog;
  addWorkspace(name: string, path: string): WorkspaceCatalog;
  removeWorkspace(id: string): WorkspaceCatalog;
  setDefaultWorkspace(id: string): WorkspaceCatalog;
  renameWorkspace(id: string, name: string): WorkspaceCatalog;
  createWorkspaceDir(id: string): WorkspaceCatalog;
  getWorkspaceConfig(id: string): WorkspaceConfigDetail;
  saveWorkspaceCircleConfig(id: string, payload: { rawJson?: string; config?: Record<string, unknown> }): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  removeWorkspaceCircleConfig(id: string): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  saveWorkspacePiSettings(id: string, payload: { rawJson?: string; settings?: Record<string, unknown> }): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  removeWorkspacePiSettings(id: string): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  saveWorkspacePiMcp(id: string, name: string, config: Record<string, unknown>): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  toggleWorkspacePiMcp(id: string, name: string, enabled: boolean): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  removeWorkspacePiMcp(id: string, name: string): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  syncWorkspaceRootMcp(id: string): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  saveWorkspaceSkill(id: string, name: string, content: string, description?: string, disableModelInvocation?: boolean): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  removeWorkspaceSkill(id: string, name: string): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  toggleWorkspaceSkill(id: string, name: string, disableModelInvocation: boolean): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  saveWorkspaceAgentsMd(id: string, content: string): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  removeWorkspaceAgentsMd(id: string): Promise<{ message: string; detail: WorkspaceConfigDetail }>;
  getBindingProfile(app: string, chatId?: string, customDir?: string): Promise<BindingProfileDetail>;
  saveBindingMcp(app: string, chatId: string, name: string, config: Record<string, unknown>, customDir?: string): Promise<{ message: string; detail: BindingProfileDetail }>;
  toggleBindingMcp(app: string, chatId: string, name: string, enabled: boolean, customDir?: string): Promise<{ message: string; detail: BindingProfileDetail }>;
  removeBindingMcp(app: string, chatId: string, name: string, customDir?: string): Promise<{ message: string; detail: BindingProfileDetail }>;
  saveBindingSkill(app: string, chatId: string, name: string, content: string, description?: string, disableModelInvocation?: boolean, customDir?: string): Promise<{ message: string; detail: BindingProfileDetail }>;
  removeBindingSkill(app: string, chatId: string, name: string, customDir?: string): Promise<{ message: string; detail: BindingProfileDetail }>;
  toggleBindingSkill(app: string, chatId: string, name: string, disableModelInvocation: boolean, customDir?: string): Promise<{ message: string; detail: BindingProfileDetail }>;
  ensureBindingProfileDir(app: string, chatId?: string, customDir?: string): Promise<{ profilePath: string }>;
  saveBindingToolsPolicy(app: string, chatId: string, policy: BindingToolsPolicy, customDir?: string): Promise<{ message: string; detail: BindingProfileDetail }>;

  getConfig(): PublicConfig;
  setConfig(patch: Record<string, unknown>): Promise<{ message: string; config: PublicConfig }>;
  piGet(): Promise<unknown>;
  bashBlocks(limit?: number): BashBlockRecord[];
  piInstall(source: string): Promise<unknown>;
  piRemove(source: string): Promise<unknown>;
  piUpdateSettings(patch: Record<string, unknown>): Promise<unknown>;
  piSetAuth(providerId: string, apiKey: string, type?: string): Promise<unknown>;
  piRemoveAuth(providerId: string): Promise<unknown>;
  piSaveSkill(name: string, content: string, description?: string, disableModelInvocation?: boolean): Promise<unknown>;
  piRemoveSkill(name: string): Promise<unknown>;
  piToggleSkill(name: string, disableModelInvocation: boolean): Promise<unknown>;
  piSaveMcp(name: string, config: Record<string, unknown>): Promise<unknown>;
  piToggleMcp(name: string, enabled: boolean): Promise<unknown>;
  piRemoveMcp(name: string): Promise<unknown>;
  piSaveCustomProvider(provider: Record<string, unknown>): Promise<unknown>;
  piRemoveCustomProvider(providerId: string): Promise<unknown>;
  piUpdateModelsJson(rawJson: string): Promise<unknown>;
  feishuListChats(appId?: string): Promise<Array<{ id: string; name: string; avatar?: string; description?: string; app: string }>>;
  feishuResolveEntities(ids: string[], appId?: string): Promise<Record<string, { id: string; name: string; kind: "dm" | "group" }>>;
  getJobs(): Job[];
  addJob(input: JobInput): Job;
  updateJob(id: string, input: JobInput): Job;
  removeJob(id: string): { ok: boolean };
  /** Run a job immediately, ahead of its schedule. */
  runJob(id: string): Promise<JobRun>;
  /** Recent runs from the daily history files, newest first. */
  jobRuns(query: RunQuery): JobRun[];
  /** Recent download audit records, newest first. */
  downloadAudits(query: AuditQuery): DownloadAuditRecord[];
  /** Feishu app credentials for download OAuth authentication. */
  getDownloadOauthCredentials(): { appId: string; appSecret: string; domain: string };
  listTasks(query?: TaskQuery): ListedTask[];
  createTask(input: CreateTaskInput): Task;
  claimTask(id: string, claimedBy: string): Task;
  closeTask(id: string, actor: string, outcome: "done" | "dropped", resolution?: string): Task;
  subscribeEvents(listener: (event: { event: string; data: unknown }) => void): () => void;
}

function csv(v: unknown): string[] {
  return String(v ?? "")
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function domainOf(value: unknown, fallback: FeishuDomain): FeishuDomain {
  return value === "lark" || value === "feishu" ? value : fallback;
}

function parseApps(raw: unknown, current: FeishuAppConfig[]): FeishuAppConfig[] {
  if (raw === undefined) return current;
  if (!Array.isArray(raw)) throw new Error("feishu apps must be a list");
  const prev = new Map(current.map((app) => [app.id, app]));
  const apps = raw.map((item, index) => {
    const row = obj(item);
    const id = String(row.id ?? "").trim();
    const old = prev.get(id);
    const secret = String(row.appSecret ?? "").trim();
    return {
      id,
      name: String(row.name ?? "").trim() || old?.name || id || `app${index}`,
      appId: row.appId !== undefined ? String(row.appId).trim() : (old?.appId ?? ""),
      appSecret: secret || old?.appSecret || "",
      domain: domainOf(row.domain, old?.domain ?? "feishu"),
      enabled: row.enabled === undefined ? (old?.enabled ?? true) : row.enabled === true || row.enabled === "true",
    };
  });
  const ids = new Set<string>();
  const vendor = new Set<string>();
  for (const app of apps) {
    if (!FEISHU_APP_LOCAL_ID.test(app.id)) throw new Error(`invalid feishu app id: ${app.id || "(empty)"}`);
    if (ids.has(app.id)) throw new Error(`duplicate feishu app id: ${app.id}`);
    ids.add(app.id);
    if (!app.appId) continue;
    if (vendor.has(app.appId)) throw new Error(`duplicate feishu App ID: ${app.appId}`);
    vendor.add(app.appId);
  }
  return apps;
}

function parseChatIds(row: Record<string, unknown>): string[] {
  const raw = Array.isArray(row.chatIds) ? row.chatIds : [row.chatId];
  const ids: string[] = [];
  for (const value of raw) {
    const id = String(value ?? "").trim();
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

function parseBindings(raw: unknown, current: FeishuBinding[], apps: FeishuAppConfig[]): FeishuBinding[] {
  if (raw === undefined) return current;
  if (!Array.isArray(raw)) throw new Error("feishu bindings must be a list");
  const ids = new Set(apps.map((app) => app.id));
  const known = new Set(loadWorkspaceCatalog().workspaces.map((workspace) => workspace.id));
  const seen = new Set<string>();
  const bindings: FeishuBinding[] = [];
  for (const item of raw) {
    const row = obj(item);
    const id = typeof row.id === "string" && row.id.trim() ? row.id.trim() : `rule_${Math.random().toString(36).slice(2, 10)}`;
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : undefined;
    const app = String(row.app ?? "").trim();
    const chatIds = parseChatIds(row);
    const chatId = chatIds[0] ?? "";
    const workspaceId = String(row.workspaceId ?? "").trim();
    if (!app || !workspaceId) throw new Error("binding requires app and workspace");
    if (!ids.has(app)) throw new Error(`binding app is not configured: ${app}`);
    if (!known.has(workspaceId)) throw new Error(`unknown workspace ${workspaceId}`);
    const systemPrompt =
      typeof row.systemPrompt === "string" && row.systemPrompt.trim() ? row.systemPrompt.trim() : undefined;
    const profileDir =
      typeof row.profileDir === "string" && row.profileDir.trim() ? row.profileDir.trim() : undefined;
    const model =
      typeof row.model === "string" && row.model.trim() ? row.model.trim() : undefined;
    const fallbackModels =
      Array.isArray(row.fallbackModels)
        ? row.fallbackModels.map(String).map((s) => s.trim()).filter(Boolean)
        : typeof row.fallbackModels === "string" && row.fallbackModels.trim()
          ? row.fallbackModels.split(",").map((s) => s.trim()).filter(Boolean)
          : undefined;
    for (const id of chatIds.length > 0 ? chatIds : [""]) {
      const key = `${app}\0${id}`;
      if (seen.has(key)) {
        throw new Error(id ? `duplicate binding for ${app} ${id}` : `duplicate default binding for ${app}`);
      }
      seen.add(key);
    }
    bindings.push({
      id,
      ...(name ? { name } : {}),
      app,
      chatId,
      ...(chatIds.length > 1 ? { chatIds } : {}),
      workspaceId,
      ...(systemPrompt ? { systemPrompt } : {}),
      ...(profileDir ? { profileDir } : {}),
      ...(model ? { model } : {}),
      ...(fallbackModels && fallbackModels.length > 0 ? { fallbackModels } : {}),
      ...(typeof row.enableDownload === "boolean" ? { enableDownload: row.enableDownload } : row.enableDownload === "true" ? { enableDownload: true } : {}),
    });
  }
  return bindings;
}

export async function createGateway(): Promise<Gateway> {
  mkdirSync(homeWorkspace(), { recursive: true });
  mkdirSync(circleStateRoot(), { recursive: true });
  saveWorkspaces(loadWorkspaceCatalog());

  const plugin = createFeishuPlugin();
  const stdio = new StdioChannel();
  const eventListeners = new Set<(event: { event: string; data: unknown }) => void>();
  /** Console prompts enqueued on a non-stdio Session still reply through stdio. */
  const consoleTurnKeys = new Map<string, string>();

  const broadcastEvent = (event: string, data: unknown) => {
    for (const listener of eventListeners) {
      try {
        listener({ event, data });
      } catch {
        /* ignore */
      }
    }
  };

  stdio.onStream((streamEvent) => {
    const key = consoleTurnKeys.get(streamEvent.messageId) ?? chatKey();
    broadcastEvent("stdio.stream", streamEvent);
    broadcastEvent("session.stream", { key, ...streamEvent });
    if (streamEvent.type === "finish") consoleTurnKeys.delete(streamEvent.messageId);
  });

  const feishu: BootedChannel<FeishuConfig> = bootChannel(plugin, {
    cwd: homeWorkspace(),
    stdio,
    workspaces: workspaceResolver(),
  });

  const taskStore = new TaskStore();
  const scheduler = new Scheduler({
    workspaces: workspaceResolver(),
    log: (message) => feishu.getLogger()?.log(message),
    onRun: (job, run) => broadcastEvent("job.run", { id: job.id, name: job.name, run }),
  });

  feishu.getLogger()?.onLog?.((line, level) => {
    broadcastEvent("log.tail", { line, level, timestamp: Date.now() });
  });

  function chatKey(): string {
    return feishu.config.runType === "global" ? "shared" : `p2p_${STDIO_CHAT_ID}`;
  }

  function sessions() {
    const cat = loadWorkspaceCatalog();
    const byId = Object.fromEntries(cat.workspaces.map((w) => [w.id, w]));
    return (feishu.getRunner()?.listSessions() ?? []).map((row) => ({
      ...row,
      app: appOf(row.key),
      workspace: byId[row.workspaceId] ?? {
        id: row.workspaceId,
        name: row.workspaceId,
        path: "",
      },
    }));
  }

  function appOf(key: string): { id: string; name: string } | undefined {
    const match = /^feishu:([A-Za-z0-9_-]+):/.exec(key);
    if (!match) return undefined;
    const app = feishu.config.apps.find((item) => item.id === match[1]);
    return { id: match[1], name: app?.name || match[1] };
  }

  function migrateSessions(): void {
    const apps = feishu.config.apps;
    if (apps.length !== 1) return;
    const count = migrateLegacySessionKeys(plugin.config.stateDir, apps[0].id);
    if (count > 0) feishu.getLogger().log("migrated session keys", { app: apps[0].id, count });
  }

  function catalog(): WorkspaceCatalog {
    // Not polled: the workspaces view needs each workspace's summary here.
    return loadWorkspaces();
  }

  function remountOrphans(removedId: string): void {
    const runner = feishu.getRunner();
    if (!runner) return;
    for (const row of runner.listSessions()) {
      if (row.workspaceId === removedId) runner.mount(row.key, HOME_WORKSPACE_ID);
    }
  }

  function publicConfig(): PublicConfig {
    const c = feishu.config;
    const known = new Set(loadWorkspaceCatalog().workspaces.map((w) => w.id));
    return {
      path: plugin.config.globalPath,
      core: {
        language: c.language,
        debug: c.debug,
        model: c.model,
        fallbackModels: c.fallbackModels ?? [],
        runType: c.runType,
        groupHistoryTurns: c.groupHistoryTurns,
        publicBaseUrl: c.publicBaseUrl ?? "",
        downloadMinChars: c.downloadMinChars ?? 200,
        downloadTokenTtlHours: c.downloadTokenTtlHours ?? 24,
        downloadAuthMode: c.downloadAuthMode ?? "signed_token",
        downloadOauthAppId: c.downloadOauthAppId ?? "",
        downloadOauthAppSecret: c.downloadOauthAppSecret ? "••••••" : "",
      },
      channels: {
        feishu: {
          name: "Feishu",
          configured: plugin.isConfigured(c),
          apps: c.apps.map((app) => ({
            id: app.id,
            name: app.name,
            appId: app.appId,
            appSecretSet: Boolean(app.appSecret),
            domain: app.domain,
            enabled: app.enabled,
          })),
          bindings: c.bindings.map((binding, idx) => {
            const profile = inspectBindingProfile(binding.app, binding.chatId, binding.profileDir);
            const id = binding.id ?? `rule_${idx + 1}`;
            return {
              ...binding,
              id,
              name: binding.name,
              chatIds: bindingChatIds(binding),
              workspaceMissing: !known.has(binding.workspaceId),
              profilePath: profile.profilePath,
              skillsCount: profile.skills.length,
              mcpCount: profile.mcp.servers.length,
              toolsPolicy: profile.toolsPolicy ?? binding.toolsPolicy,
              model: binding.model,
              fallbackModels: binding.fallbackModels,
              enableDownload: binding.enableDownload ?? false,
            };
          }),
          groupPolicy: c.groupPolicy,
          replyStyle: c.replyStyle,
          reactEmoji: c.reactEmoji,
          resumeEmoji: c.resumeEmoji,
          doneEmoji: c.doneEmoji,
          whitelistP2p: c.whitelist.p2p.join(", "),
          whitelistGroup: c.whitelist.group.join(", "),
        },
      },
    };
  }

  return {
    async start() {
      migrateSessions();
      const msg = await feishu.start();
      scheduler.start();
      console.error(`[circle] ${msg}`);
    },
    stop() {
      scheduler.stop();
      stdio.stop();
      feishu.stop();
    },
    status() {
      const runner = feishu.getRunner();
      const cat = loadWorkspaceCatalog();
      const defaultWs = cat.workspaces.find((w) => w.id === cat.defaultId);
      const ch = feishu.getChannel();
      const health = ch instanceof FeishuChannel ? ch.getHealth() : { apps: [] };
      const healthById = new Map(health.apps.map((app) => [app.id, app]));
      const feishuApps = feishu.config.apps.map((app) => ({
        id: app.id,
        name: app.name,
        enabled: app.enabled,
        state: healthById.get(app.id)?.state ?? "disconnected",
        ...(healthById.get(app.id)?.error ? { error: healthById.get(app.id)?.error } : {}),
      }));
      return {
        home: homeWorkspace(),
        state: circleStateRoot(),
        feishu: feishuApps.some((app) => app.state === "connected"),
        feishuApps,
        configured: plugin.isConfigured(feishu.config),
        sessions: runner?.sessionCount ?? 0,
        active: runner?.activeCount ?? 0,
        http: { host: httpHost(), port: httpPort(), console: consoleUrl() },
        mcp: {
          host: mcpHost(),
          port: mcpPort(),
          submit: mcpSubmitUrl(),
          implement: mcpImplementUrl(),
        },
        chatKey: chatKey(),
        defaultWorkspace: defaultWs ?? { id: HOME_WORKSPACE_ID, name: "Home", path: homeWorkspace() },
      };
    },
    logs(n = 80) {
      const ring = feishu.getLogger().tail(n);
      if (ring.length) return ring;
      return readLogTail(n);
    },
    async prompt(text: string, key?: string) {
      const targetKey = (key ?? "").trim();
      feishu.getLogger().log("prompt", text.slice(0, 200), targetKey ? { key: targetKey } : undefined);
      // The stdio endpoint (and global mode) keeps the original behavior.
      if (!targetKey || targetKey === chatKey()) return stdio.prompt(text);

      const runner = feishu.getRunner();
      if (!runner) throw new Error("gateway not running");
      const row = runner.listSessions().find((item) => item.key === targetKey);
      if (!row) throw new Error(`unknown session: ${targetKey}`);
      const origin = row.from;
      if (!origin?.chatId) throw new Error(`session ${targetKey} has no channel origin`);

      const messageId = `console-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const msg: IncomingMessage = {
        messageId,
        chatId: origin.chatId,
        chatType: origin.kind === "group" || origin.kind === "topic" ? "group" : "p2p",
        senderOpenId: "operator",
        text,
        ...(origin.threadId ? { threadId: origin.threadId } : {}),
        mentionedBot: true,
        from: origin,
        ...(origin.app ? { app: origin.app } : {}),
      };
      // Reply through the stdio Channel: the Console sees the stream, while the
      // turn still runs against the selected Session's transcript and policy.
      const target: ReplyTarget = {
        chatId: "stdio",
        messageId,
        ...(origin.threadId ? { threadId: origin.threadId } : {}),
      };

      consoleTurnKeys.set(messageId, targetKey);
      const done = stdio.awaitTurn(messageId);
      try {
        runner.enqueueTo(targetKey, msg, target);
      } catch (err) {
        consoleTurnKeys.delete(messageId);
        stdio.releaseTurn(messageId);
        throw err;
      }
      return done;
    },
    cancelPrompt() {
      return stdio.cancel() ? { ok: true } : { ok: false, error: "nothing to cancel" };
    },
    attach(toKey: string) {
      const runner = feishu.getRunner();
      if (!runner) return { ok: false, error: "gateway not running" };
      if (isGroupSessionKey(toKey)) return { ok: false, error: "cannot attach onto a group session" };
      const ok = runner.attach(chatKey(), toKey);
      return ok ? { ok: true } : { ok: false, error: `no session for ${toKey}` };
    },
    sessions,
    mount(key: string, workspaceId: string, systemPrompt?: string) {
      const runner = feishu.getRunner();
      if (!runner) return { ok: false, error: "gateway not running" };
      const id = key.trim() || chatKey();
      const ok = runner.mount(id, workspaceId, systemPrompt);
      return ok ? { ok: true } : { ok: false, error: `unknown workspace ${workspaceId}` };
    },
    history(key: string, sessionId?: string) {
      const runner = feishu.getRunner();
      if (!runner) return { messages: [] };
      const id = key.trim() || chatKey();
      const history = runner.history(id, sessionId);
      const context = runner.threadContext?.(id);
      return context?.chatId ? { ...history, threadContext: context } : history;
    },
    resume(key: string, sessionId: string) {
      const runner = feishu.getRunner();
      if (!runner) return { ok: false, error: "gateway not running" };
      const id = key.trim() || chatKey();
      if (!runner.resume(id, sessionId)) return { ok: false, error: `no session ${sessionId}` };
      if (!isGroupSessionKey(id)) runner.attach(chatKey(), id);
      return { ok: true };
    },
    reloadSession(key: string) {
      const runner = feishu.getRunner();
      if (!runner) return { ok: false, error: "gateway not running" };
      const id = key.trim();
      if (!id) return { ok: false, error: "missing key" };
      const wasLive = runner.resetLiveKey(id);
      return { ok: true, wasLive };
    },
    async newSession(key: string, name?: string) {
      const runner = feishu.getRunner();
      if (!runner) return { ok: false, error: "gateway not running" };
      const id = key.trim();
      if (!id) return { ok: false, error: "missing key" };
      const out = await runner.startNew(id, name);
      if (!out.ok) return { ok: false, error: out.error };
      return { ok: true, id: out.id, name: out.name };
    },
    resetLive() {
      const runner = feishu.getRunner();
      if (!runner) return { ok: false, error: "gateway not running" };
      runner.resetLive();
      return { ok: true };
    },
    getSessionMode(key: string) {
      const runner = feishu.getRunner();
      const mode = runner ? runner.getMode(key) : "triage";
      const isGroup = isGroupSessionKey(key);
      return { mode, isGroup };
    },
    setSessionMode(key: string, mode: "triage" | "remediation") {
      const runner = feishu.getRunner();
      if (!runner) return { ok: false, mode: "triage", error: "gateway not running" };
      const ok = runner.setMode(key, mode);
      if (!ok) return { ok: false, mode: runner.getMode(key), error: "群聊会话受安全保护，无法开启处置修改模式" };
      return { ok: true, mode };
    },
    async rollbackSession(key: string) {
      const runner = feishu.getRunner();
      if (!runner) return { ok: false, message: "gateway not running" };
      return await runner.rollback(key);
    },
    getWorkspaces: catalog,
    addWorkspace(name: string, path: string) {
      addWorkspace(name, path);
      return catalog();
    },
    removeWorkspace(id: string) {
      removeWorkspace(id);
      remountOrphans(id);
      return catalog();
    },
    setDefaultWorkspace(id: string) {
      setDefaultWorkspace(id);
      return catalog();
    },
    renameWorkspace(id: string, name: string) {
      renameWorkspace(id, name);
      return catalog();
    },
    createWorkspaceDir(id: string) {
      createWorkspaceDir(id);
      return catalog();
    },
    getWorkspaceConfig(id: string) {
      return inspectWorkspaceConfig(id);
    },
    async saveWorkspaceCircleConfig(id: string, payload: { rawJson?: string; config?: Record<string, unknown> }) {
      const detail = saveWorkspaceCircleConfig(id, payload);
      feishu.getRunner()?.resetLive();
      return { message: "已保存工作区 Circle 配置", detail };
    },
    async removeWorkspaceCircleConfig(id: string) {
      const detail = removeWorkspaceCircleConfig(id);
      feishu.getRunner()?.resetLive();
      return { message: "已移除工作区 Circle 配置", detail };
    },
    async saveWorkspacePiSettings(id: string, payload: { rawJson?: string; settings?: Record<string, unknown> }) {
      const detail = saveWorkspacePiSettings(id, payload);
      feishu.getRunner()?.resetLive();
      return { message: "已保存工作区 Pi 设置", detail };
    },
    async removeWorkspacePiSettings(id: string) {
      const detail = removeWorkspacePiSettings(id);
      feishu.getRunner()?.resetLive();
      return { message: "已移除工作区 Pi 设置", detail };
    },
    async saveWorkspacePiMcp(id: string, name: string, config: Record<string, unknown>) {
      const detail = saveWorkspacePiMcp(id, name, config);
      feishu.getRunner()?.resetLive();
      return { message: `已保存工作区 MCP 服务 [${name}]`, detail };
    },
    async toggleWorkspacePiMcp(id: string, name: string, enabled: boolean) {
      const detail = toggleWorkspacePiMcp(id, name, enabled);
      feishu.getRunner()?.resetLive();
      return { message: `已${enabled ? "启用" : "停用"} MCP 服务 [${name}]`, detail };
    },
    async removeWorkspacePiMcp(id: string, name: string) {
      const detail = removeWorkspacePiMcp(id, name);
      feishu.getRunner()?.resetLive();
      return { message: `已移除 MCP 服务 [${name}]`, detail };
    },
    async syncWorkspaceRootMcp(id: string) {
      const detail = syncWorkspaceRootMcp(id);
      feishu.getRunner()?.resetLive();
      return { message: "已将根目录 .mcp.json 同步至 .pi/mcp.json", detail };
    },
    async saveWorkspaceSkill(id: string, name: string, content: string, description?: string, disableModelInvocation?: boolean) {
      const detail = saveWorkspaceSkill(id, name, content, description, disableModelInvocation);
      feishu.getRunner()?.resetLive();
      return { message: `已保存工作区技能 [${name}]`, detail };
    },
    async removeWorkspaceSkill(id: string, name: string) {
      const detail = removeWorkspaceSkill(id, name);
      feishu.getRunner()?.resetLive();
      return { message: `已删除工作区技能 [${name}]`, detail };
    },
    async toggleWorkspaceSkill(id: string, name: string, disableModelInvocation: boolean) {
      const detail = toggleWorkspaceSkill(id, name, disableModelInvocation);
      feishu.getRunner()?.resetLive();
      return { message: `已更新技能 [${name}]`, detail };
    },
    async saveWorkspaceAgentsMd(id: string, content: string) {
      const detail = saveWorkspaceAgentsMd(id, content);
      feishu.getRunner()?.resetLive();
      return { message: "已保存工作区 AGENTS.md 指令", detail };
    },
    async removeWorkspaceAgentsMd(id: string) {
      const detail = removeWorkspaceAgentsMd(id);
      feishu.getRunner()?.resetLive();
      return { message: "已删除工作区 AGENTS.md 指令", detail };
    },
    async getBindingProfile(app: string, chatId?: string, customDir?: string) {
      return inspectBindingProfile(app, chatId, customDir);
    },
    async saveBindingMcp(app: string, chatId: string, name: string, config: Record<string, unknown>, customDir?: string) {
      const detail = saveBindingMcp(app, chatId, name, config, customDir);
      feishu.getRunner()?.resetLive();
      return { message: `MCP 服务 [${name}] 已保存至绑定专属私有目录`, detail };
    },
    async toggleBindingMcp(app: string, chatId: string, name: string, enabled: boolean, customDir?: string) {
      const detail = toggleBindingMcp(app, chatId, name, enabled, customDir);
      feishu.getRunner()?.resetLive();
      return { message: `已${enabled ? "启用" : "停用"}绑定专属 MCP 服务 [${name}]`, detail };
    },
    async removeBindingMcp(app: string, chatId: string, name: string, customDir?: string) {
      const detail = removeBindingMcp(app, chatId, name, customDir);
      feishu.getRunner()?.resetLive();
      return { message: `已移除绑定专属 MCP 服务 [${name}]`, detail };
    },
    async saveBindingSkill(app: string, chatId: string, name: string, content: string, description?: string, disableModelInvocation?: boolean, customDir?: string) {
      const detail = saveBindingSkill(app, chatId, name, content, description, disableModelInvocation, customDir);
      feishu.getRunner()?.resetLive();
      return { message: `私有技能 [${name}] 已保存至绑定专属目录`, detail };
    },
    async removeBindingSkill(app: string, chatId: string, name: string, customDir?: string) {
      const detail = removeBindingSkill(app, chatId, name, customDir);
      feishu.getRunner()?.resetLive();
      return { message: `已移除私有技能 [${name}]`, detail };
    },
    async toggleBindingSkill(app: string, chatId: string, name: string, disableModelInvocation: boolean, customDir?: string) {
      const detail = toggleBindingSkill(app, chatId, name, disableModelInvocation, customDir);
      feishu.getRunner()?.resetLive();
      return { message: `已更新私有技能 [${name}] 的模型调用设置`, detail };
    },
    async saveBindingToolsPolicy(app: string, chatId: string, policy: BindingToolsPolicy, customDir?: string) {
      const detail = saveBindingToolsPolicy(app, chatId, policy, customDir);
      feishu.getRunner()?.resetLive();
      return { message: "工具权限策略已保存至绑定专属目录", detail };
    },
    async ensureBindingProfileDir(app: string, chatId?: string, customDir?: string) {
      const profilePath = ensureBindingProfileDir(app, chatId, customDir);
      return { profilePath };
    },
    getConfig() {
      return publicConfig();
    },
    async setConfig(patch: Record<string, unknown>) {
      migrateSessions();
      const cur = plugin.config.load(homeWorkspace());
      const core = obj(patch.core);
      const feishuPatch = obj(obj(patch.channels).feishu);
      const apps = parseApps(feishuPatch.apps, cur.apps);
      const fallbackModels =
        core.fallbackModels !== undefined
          ? Array.isArray(core.fallbackModels)
            ? core.fallbackModels.map(String).map((s) => s.trim()).filter(Boolean)
            : typeof core.fallbackModels === "string"
            ? core.fallbackModels.split(",").map((s) => s.trim()).filter(Boolean)
            : cur.fallbackModels
          : cur.fallbackModels;
      const next: FeishuConfig = {
        ...cur,
        language: core.language === "en" ? "en" : core.language === "zh" ? "zh" : cur.language,
        debug: core.debug === undefined ? cur.debug : core.debug === true || core.debug === "true",
        model: core.model !== undefined ? String(core.model) : cur.model,
        fallbackModels,
        runType: core.runType === "global" ? "global" : core.runType === "parallel" ? "parallel" : cur.runType,
        groupHistoryTurns:
          core.groupHistoryTurns !== undefined && Number.isFinite(Number(core.groupHistoryTurns))
            ? Math.max(-1, Math.floor(Number(core.groupHistoryTurns)))
            : cur.groupHistoryTurns,
        publicBaseUrl:
          core.publicBaseUrl !== undefined ? String(core.publicBaseUrl).trim() : (cur.publicBaseUrl ?? ""),
        downloadMinChars:
          core.downloadMinChars !== undefined && Number.isFinite(Number(core.downloadMinChars))
            ? Math.max(0, Math.floor(Number(core.downloadMinChars)))
            : (cur.downloadMinChars ?? 200),
        downloadTokenTtlHours:
          core.downloadTokenTtlHours !== undefined && Number.isFinite(Number(core.downloadTokenTtlHours))
            ? Math.max(1, Math.floor(Number(core.downloadTokenTtlHours)))
            : (cur.downloadTokenTtlHours ?? 24),
        downloadAuthMode:
          core.downloadAuthMode === "feishu_oauth" ? "feishu_oauth" : "signed_token",
        downloadOauthAppId:
          core.downloadOauthAppId !== undefined ? String(core.downloadOauthAppId).trim() : (cur.downloadOauthAppId ?? ""),
        downloadOauthAppSecret:
          core.downloadOauthAppSecret !== undefined && String(core.downloadOauthAppSecret).trim() !== "••••••"
            ? String(core.downloadOauthAppSecret).trim()
            : (cur.downloadOauthAppSecret ?? ""),
        apps,
        bindings: parseBindings(feishuPatch.bindings, cur.bindings, apps),
        groupPolicy:
          feishuPatch.groupPolicy === "all" || feishuPatch.groupPolicy === "mention"
            ? feishuPatch.groupPolicy
            : cur.groupPolicy,
        replyStyle:
          feishuPatch.replyStyle === "quote" || feishuPatch.replyStyle === "thread"
            ? feishuPatch.replyStyle
            : cur.replyStyle,
        reactEmoji: feishuPatch.reactEmoji !== undefined ? String(feishuPatch.reactEmoji) : cur.reactEmoji,
        resumeEmoji: feishuPatch.resumeEmoji !== undefined ? String(feishuPatch.resumeEmoji) : cur.resumeEmoji,
        doneEmoji: feishuPatch.doneEmoji !== undefined ? String(feishuPatch.doneEmoji) : cur.doneEmoji,
        whitelist: {
          p2p: feishuPatch.whitelistP2p !== undefined ? csv(feishuPatch.whitelistP2p) : cur.whitelist.p2p,
          group: feishuPatch.whitelistGroup !== undefined ? csv(feishuPatch.whitelistGroup) : cur.whitelist.group,
        },
      };
      plugin.config.save(plugin.config.globalPath, next);
      feishu.stop();
      feishu.reload();
      migrateSessions();
      const message = await feishu.start();
      return { message, config: publicConfig() };
    },
    bashBlocks(limit?: number) {
      // The runner records beside its own state, so read from the same file.
      return readBashBlocks(limit, bashBlocksPath(plugin.config.stateDir));
    },
    getJobs() {
      return loadJobs();
    },
    addJob(input: JobInput) {
      const job = addJob(input);
      scheduler.poke();
      return job;
    },
    updateJob(id: string, input: JobInput) {
      const job = updateJob(id, input);
      scheduler.poke();
      return job;
    },
    removeJob(id: string) {
      removeJob(id);
      scheduler.poke();
      return { ok: true };
    },
    runJob(id: string) {
      return scheduler.runNow(id);
    },
    jobRuns(query: RunQuery) {
      return loadRuns(query);
    },
    downloadAudits(query: AuditQuery) {
      return loadDownloadAudits(query);
    },
    getDownloadOauthCredentials() {
      const c = feishu.config;
      const appId = c.downloadOauthAppId?.trim() || c.apps?.[0]?.appId || "";
      const appSecret = c.downloadOauthAppSecret?.trim() || c.apps?.find((a) => a.appId === appId)?.appSecret || "";
      const domain = c.apps?.find((a) => a.appId === appId)?.domain || "feishu";
      return { appId, appSecret, domain };
    },
    listTasks(query?: TaskQuery) {
      return taskStore.list(query);
    },
    createTask(input: CreateTaskInput) {
      return taskStore.create(input);
    },
    claimTask(id: string, claimedBy: string) {
      return taskStore.claim(id, claimedBy);
    },
    closeTask(id: string, actor: string, outcome: "done" | "dropped", resolution?: string) {
      return taskStore.close(id, actor, outcome, resolution);
    },
    piGet() {
      return piSnapshot();
    },
    async piInstall(source: string) {
      const out = await piInstall(source, (msg) => feishu.getLogger().log(msg));
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piRemove(source: string) {
      const out = await piRemove(source, (msg) => feishu.getLogger().log(msg));
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piUpdateSettings(patch: Record<string, unknown>) {
      const out = await piUpdateSettings(patch);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piSetAuth(providerId: string, apiKey: string, type?: string) {
      const out = await piSetAuth(providerId, apiKey, type);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piRemoveAuth(providerId: string) {
      const out = await piRemoveAuth(providerId);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piSaveSkill(name: string, content: string, description?: string, disableModelInvocation?: boolean) {
      const out = await piSaveSkill(name, content, description, disableModelInvocation);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piRemoveSkill(name: string) {
      const out = await piRemoveSkill(name);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piToggleSkill(name: string, disableModelInvocation: boolean) {
      const out = await piToggleSkill(name, disableModelInvocation);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piSaveMcp(name: string, config: Record<string, unknown>) {
      const out = await piSaveMcp(name, config);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piToggleMcp(name: string, enabled: boolean) {
      const out = await piToggleMcp(name, enabled);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piRemoveMcp(name: string) {
      const out = await piRemoveMcp(name);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piSaveCustomProvider(provider: Record<string, unknown>) {
      const out = await piSaveCustomProvider(provider as any);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piRemoveCustomProvider(providerId: string) {
      const out = await piRemoveCustomProvider(providerId);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async piUpdateModelsJson(rawJson: string) {
      const out = await piUpdateModelsJson(rawJson);
      feishu.getRunner()?.resetLive();
      return out;
    },
    async feishuListChats(appId?: string) {
      const ch = feishu.getChannel();
      if (!(ch instanceof FeishuChannel)) return [];
      return ch.listChats(appId);
    },
    async feishuResolveEntities(ids: string[], appId?: string) {
      const result: Record<string, { id: string; name: string; kind: "dm" | "group" }> = {};
      const missing: string[] = [];
      const runner = feishu.getRunner();
      const sessions = runner?.listSessions() ?? [];
      for (const raw of ids) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const found = sessions.find((s) => s.from?.id === trimmed || s.key.includes(trimmed));
        if (found?.from?.title && !found.from.title.startsWith("私聊 ") && !found.from.title.startsWith("群 ")) {
          result[trimmed] = {
            id: trimmed,
            name: found.from.title,
            kind: found.from.kind === "group" || found.from.kind === "topic" ? "group" : "dm",
          };
        } else {
          missing.push(trimmed);
        }
      }
      if (missing.length === 0) return result;
      const ch = feishu.getChannel();
      if (!(ch instanceof FeishuChannel)) return result;
      for (const id of missing) {
        try {
          const resolved = await ch.resolveEntity(id, appId);
          if (resolved?.name) {
            result[id] = {
              id,
              name: resolved.name,
              kind: resolved.kind,
            };
          }
        } catch {
          /* ignore error */
        }
      }
      return result;
    },
    subscribeEvents(listener: (event: { event: string; data: unknown }) => void) {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
  };
}
