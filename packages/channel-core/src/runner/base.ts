import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Channel, Reply } from "../channel.ts";
import { createT, type Translate } from "../i18n.ts";
import type { DebugLogger } from "../logger.ts";
import { type AgentSession, createConversation, GROUP_ALLOWED_TOOLS, MUTATING_TOOLS, READ_TOOLS, resolveCliModel } from "../pi_sdk.ts";
import { canAllowBashCommand, validateDiagnosticBashCommand, validateGroupBashCommandWith, validateGroupWritableBashCommand } from "./group_bash.ts";
import { bashBlocksPath, recordBashBlock } from "./bash_blocks.ts";
import {
  extractPathFromArgs,
  isPathAllowed,
  loadGlobalToolsPolicy,
  loadWorkspaceToolsPolicy,
  normalizeBindingToolsPolicy,
  resolveEffectiveToolsPolicy,
} from "./tools_policy.ts";
import { CircuitBreaker } from "./circuit_breaker.ts";
import { SessionStore } from "../session_store.ts";
import { readTranscript, type TranscriptTurn } from "../transcript.ts";
import type { BindingToolsPolicy, CoreConfig, IncomingImage, IncomingMessage, ReplyPhase, ReplyTarget, RichBlock } from "../types.ts";
import { appendImageUnsupportedNote, clampIncomingImages, modelAcceptsImages, toPiImages } from "../images.ts";
import { extractRichBlockFromToolEnd } from "../rich_block.ts";
import { historyCaseFromText, historyCaseFromTool } from "../archive.ts";
import { advanceBlackboardCursor, appendBlackboardTurn, blackboardScope, readBlackboardDelta, recentBlackboardTurns, type BlackboardDelta, type BlackboardTurn } from "../blackboard.ts";
import { extractAssistantCleanText, extractIntentTitle, isGroupSessionKey, isTopicSessionKey, prefixSessionName, sleep } from "../util.ts";
import { TurnJournal, type TurnLease } from "../turn_journal.ts";
import { planRecovery, type RecoveryToolResult } from "../turn_recovery.ts";

/** Resolves a workspace id to an absolute cwd. Gateway owns the catalog. */
export interface WorkspaceResolver {
  readonly defaultId: string;
  pathOf(id: string): string | undefined;
}

export interface RunnerDeps {
  config: CoreConfig;
  logger: DebugLogger;
  cwd: string;
  /** Runtime state dir for sessions-map.json (e.g. ~/.pi/agent/pi_feishu). */
  stateDir: string;
  hostModel?: unknown;
  channel: Channel;
  /** Local CLI Channel; replies for chatId stdio go here. */
  stdio?: Channel;
  approvalTimeoutMs?: number;
  workspaces: WorkspaceResolver;
  circuitBreaker?: CircuitBreaker;
}

export interface QueueItem {
  prompt: string;
  images?: IncomingImage[];
  target: ReplyTarget;
  chatType: IncomingMessage["chatType"];
  chatId: string;
  threadId?: string;
  app?: string;
  appName?: string;
}

export interface Runner {
  enqueue(msg: IncomingMessage, target: ReplyTarget): void;
  /** Enqueue a prompt for an explicit logicalKey (Console prompting any Session). */
  enqueueTo(key: string, msg: IncomingMessage, target: ReplyTarget): void;
  stopAll(): void;
  /** Resume turns whose delivery did not finish before the process stopped. */
  recover(): Promise<void>;
  /** Drop in-memory AgentSessions so the next turn reloads skills/extensions. */
  resetLive(): void;
  /** Drop one key's live AgentSession; next turn reopens the current transcript. */
  resetLiveKey(key: string): boolean;
  /** Start a fresh Pi session for this key (same as Feishu `/new`). */
  startNew(key: string, name?: string): Promise<{ ok: true; id: string; name?: string } | { ok: false; error: string }>;
  attach(fromKey: string, toKey: string): boolean;
  /** Bind a logicalKey to a workspace so the next turn uses that cwd. */
  mount(key: string, workspaceId: string, systemPrompt?: string): boolean;
  /** Point a logicalKey at one of its stored sessions and drop the live AgentSession. */
  resume(key: string, sessionId: string): boolean;
  history(key: string, sessionId?: string): { id?: string; name?: string; messages: TranscriptTurn[] };
  /** Recent shared replies for the group or topic behind a session key. */
  threadContext(key: string): { chatId: string; threadId?: string; turns: BlackboardTurn[] };
  listSessions(): SessionListRow[];
  getMode(key: string): "triage" | "remediation";
  setMode(key: string, mode: "triage" | "remediation"): boolean;
  rollback(key: string): Promise<{ ok: boolean; message: string }>;
  getCircuitBreaker?(): CircuitBreaker;
  readonly activeCount: number;
  readonly sessionCount: number;
}

/** Persisted session row plus in-flight turn state for Console. */
export type SessionListRow = ReturnType<SessionStore["list"]>[number] & {
  running: boolean;
  queued: number;
  prompt?: string;
  createdAt?: number;
  updatedAt?: number;
  mode?: "triage" | "remediation";
};

interface LiveEntry {
  session: AgentSession;
  lastUsed: number;
}

interface ChatState {
  queue: QueueItem[];
  running: boolean;
}

function parseNewCommand(text: string): { name?: string } | null {
  const m = /^\/new(?:\s+(.*))?$/i.exec(text.trim());
  if (!m) return null;
  const name = (m[1] ?? "").trim();
  return { name: name || undefined };
}

function parseAttachCommand(text: string): { toKey: string } | null {
  const m = /^\/attach(?:\s+(\S+))?$/i.exec(text.trim());
  if (!m) return null;
  const toKey = (m[1] ?? "").trim();
  if (!toKey) return null;
  return { toKey };
}

/** A DM can switch itself to remediation mode, so the refusal says so. */
const DM_BASH_GUIDANCE = "如需执行，请先切换至处置模式 (/mode fix) 或开启写入权限";

/**
 * A group chat is locked to triage mode, so `/mode fix` is not an option there.
 * Point at the two routes that do work instead.
 */
const GROUP_BASH_GUIDANCE =
  "群聊会话受安全策略保护，无法切换至处置模式；如需执行请在私聊中进行，或请管理员在控制台将该命令加入放行清单";

function parseModeCommand(text: string): { mode?: "triage" | "remediation" | "status" } | null {
  const trimmed = text.trim();
  const m = /^\/mode(?:\s+(\S+))?$/i.exec(trimmed);
  if (m) {
    const arg = (m[1] ?? "").toLowerCase();
    if (!arg || arg === "status") return { mode: "status" };
    if (arg === "triage" || arg === "readonly" || arg === "read") return { mode: "triage" };
    if (arg === "remediation" || arg === "fix" || arg === "full" || arg === "write") return { mode: "remediation" };
    return { mode: "status" };
  }
  if (/^\/elevate$/i.test(trimmed)) return { mode: "remediation" };
  return null;
}

function parseRollbackCommand(text: string): boolean {
  return /^\/(rollback|undo)$/i.test(text.trim());
}

export { READ_TOOLS, MUTATING_TOOLS };

/**
 * Drives Pi via the in-process SDK. Subclasses only implement `keyOf()`.
 */
export function loadProfileCapabilities(profileDir?: string): {
  additionalSkillPaths?: string[];
  mcpServers?: Record<string, unknown>;
  systemPrompt?: string;
  toolsPolicy?: BindingToolsPolicy;
} {
  if (!profileDir || !existsSync(profileDir)) return {};
  const skillsDir = join(profileDir, "skills");
  const additionalSkillPaths = existsSync(skillsDir) ? [skillsDir] : undefined;
  let mcpServers: Record<string, unknown> | undefined;
  const mcpFile = join(profileDir, "mcp.json");
  if (existsSync(mcpFile)) {
    try {
      const raw = JSON.parse(readFileSync(mcpFile, "utf-8"));
      if (raw && typeof raw === "object" && raw.mcpServers && typeof raw.mcpServers === "object") {
        mcpServers = raw.mcpServers as Record<string, unknown>;
      }
    } catch {}
  }
  let systemPrompt: string | undefined;
  const promptFile = join(profileDir, "system-prompt.md");
  if (existsSync(promptFile)) {
    try {
      const text = readFileSync(promptFile, "utf-8").trim();
      if (text) systemPrompt = text;
    } catch {}
  }
  let toolsPolicy: BindingToolsPolicy | undefined;
  const toolsFile = join(profileDir, "tools.json");
  if (existsSync(toolsFile)) {
    try {
      const raw = JSON.parse(readFileSync(toolsFile, "utf-8"));
      toolsPolicy = normalizeBindingToolsPolicy(raw);
    } catch {}
  }
  return { additionalSkillPaths, mcpServers, systemPrompt, toolsPolicy };
}

/**
 * Tools the channel itself provides as SDK customTools (see pi_sdk.ts:
 * `presentTools` and `createAskUserQuestionTool`). Pi treats the `tools`
 * option as a hard allowlist for built-in and custom tools, so a custom tool
 * whose name is not listed here is dropped from the registry.
 *
 * MCP tools are the exception: an allowlist keeps them registered for
 * codemode and tool search unless it is empty or an entry starts with
 * `mcp__`. Do not add `mcp__*` here just to expose a server — that switches
 * on MCP filtering and hides every other server.
 */
export const CHANNEL_NATIVE_TOOLS = ["present_chart", "present_table", "ask_user_question"] as const;

export function resolveToolsSelection(
  group: boolean,
  toolsPolicy?: BindingToolsPolicy,
): { tools?: string[]; excludeTools?: string[]; isRemediation: boolean } {
  const preset = toolsPolicy?.preset;
  const isRemediation =
    preset === "full" ||
    preset === "remediation" ||
    toolsPolicy?.allowMutating === true;

  let tools: string[] | undefined;
  if (toolsPolicy?.tools && Array.isArray(toolsPolicy.tools)) {
    tools = [...toolsPolicy.tools];
  } else if (preset === "readonly") {
    tools = ["read", "grep", "find", "ls"];
  } else if (isRemediation) {
    tools = group
      ? ["read", "grep", "find", "ls", "bash", "codemode"]
      : ["read", "grep", "find", "ls", "bash", "write", "edit", "codemode"];
  } else {
    // Default for troubleshooting assistant: safe readonly diagnostics (no write/edit) + codemode
    tools = ["read", "grep", "find", "ls", "bash", "codemode"];
  }

  // Every preset above lists built-in tools only; keep the channel native ones
  // visible unless the policy explicitly excludes them.
  if (tools) {
    const excluded = new Set(toolsPolicy?.excludeTools ?? []);
    tools = [
      ...tools,
      ...CHANNEL_NATIVE_TOOLS.filter((name) => !tools!.includes(name) && !excluded.has(name)),
    ];
  }

  const excludeTools =
    toolsPolicy?.excludeTools && Array.isArray(toolsPolicy.excludeTools) && toolsPolicy.excludeTools.length > 0
      ? [...toolsPolicy.excludeTools]
      : undefined;

  return { tools, excludeTools, isRemediation };
}

export abstract class BaseRunner implements Runner {
  protected t: Translate;
  protected store: SessionStore;
  protected deps: RunnerDeps;
  protected circuitBreaker: CircuitBreaker;

  private live = new Map<string, LiveEntry>();
  private chats = new Map<string, ChatState>();
  private active = 0;
  private pending: string[] = [];
  private sweeper: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private recoveryStarted = false;
  private currentTurn = new Map<string, QueueItem>();
  private journal: TurnJournal;

  constructor(deps: RunnerDeps) {
    this.deps = deps;
    this.t = createT(deps.config.language);
    this.store = new SessionStore(
      () => deps.workspaces.defaultId,
      deps.config.sessionHistoryLimit,
      deps.stateDir,
    );
    this.circuitBreaker = deps.circuitBreaker ?? new CircuitBreaker();
    this.journal = new TurnJournal(deps.stateDir);
    const ttl = Math.max(0, deps.config.sessionIdleTtlSec);
    if (ttl > 0) this.sweeper = setInterval(() => this.sweep(), 60_000);
  }

  protected abstract keyOf(msg: IncomingMessage): string;

  get activeCount(): number {
    return this.active;
  }

  get sessionCount(): number {
    return this.live.size;
  }

  enqueue(msg: IncomingMessage, target: ReplyTarget): void {
    this.enqueueForKey(this.keyOf(msg), msg, target);
  }

  enqueueTo(key: string, msg: IncomingMessage, target: ReplyTarget): void {
    const trimmed = key.trim();
    if (trimmed) this.enqueueForKey(trimmed, msg, target);
  }

  private enqueueForKey(key: string, msg: IncomingMessage, target: ReplyTarget): void {
    if (this.stopped) return;
    this.applyWorkspaceHint(key, msg);
    this.applySystemPromptHint(key, msg);
    this.applyProfileHint(key, msg);
    this.applyModelHint(key, msg);
    if (msg.from) this.store.setOrigin(key, msg.from);
    const cmd = parseNewCommand(msg.text);
    if (cmd) {
      void this.handleNew(key, target, cmd.name);
      return;
    }
    const attach = parseAttachCommand(msg.text);
    if (attach) {
      void this.handleAttach(msg, key, target, attach.toKey);
      return;
    }
    const modeCmd = parseModeCommand(msg.text);
    if (modeCmd) {
      void this.handleMode(msg, key, target, modeCmd.mode);
      return;
    }
    const rollback = parseRollbackCommand(msg.text);
    if (rollback) {
      void this.handleRollback(key, target);
      return;
    }
    const state = this.chatState(key);
    const images = clampIncomingImages(msg.images, this.deps.config);
    const item: QueueItem = {
      prompt: msg.text,
      ...(images ? { images } : {}),
      target,
      chatType: msg.chatType,
      chatId: msg.chatId,
      threadId: msg.threadId,
      app: msg.app,
      appName: msg.from?.title,
    };
    this.journal.begin({
      logicalKey: key,
      target,
      chatType: msg.chatType,
      prompt: msg.text,
      images,
    });
    state.queue.push(item);
    void this.drain(key);
  }

  async recover(): Promise<void> {
    if (this.stopped || this.recoveryStarted) return;
    this.recoveryStarted = true;
    try {
      const pruned = this.journal.prune();
      if (pruned.done || pruned.expired) {
        this.deps.logger.log("pruned turn leases", pruned);
      }
      const leases = this.journal.list().filter((lease) => lease.status !== "done");
      const groups = new Map<string, TurnLease[]>();
      for (const lease of leases) {
        const rows = groups.get(lease.logicalKey) ?? [];
        rows.push(lease);
        groups.set(lease.logicalKey, rows);
      }
      for (const [key, rows] of groups) {
        for (const lease of rows) {
          if (lease.attempt >= 1) {
            await this.expireLease(lease, "自动恢复已尝试一次，不再重试。");
            continue;
          }
          this.journal.update(lease.target.messageId, { attempt: lease.attempt + 1, status: "streaming" });
          const item = this.itemFromLease(lease);
          const state = this.chatState(key);
          state.running = true;
          this.active++;
          this.currentTurn.set(key, item);
          try {
            const session = await this.getSession(key, item.prompt);
            await this.executeTurn(session, item, key);
          } catch (err) {
            this.deps.logger.log("recover turn error", { key, err: String(err) });
            await this.reply(item.target, "error", `${this.t("error.runFail")}: ${formatRunError(err)}`);
            this.journal.markDone(item.target.messageId);
          } finally {
            this.currentTurn.delete(key);
            state.running = false;
            this.active--;
          }
        }
      }
    } finally {
      for (const key of this.chats.keys()) void this.drain(key);
    }
  }

  attach(fromKey: string, toKey: string): boolean {
    if (isGroupSessionKey(toKey)) return false;
    this.resetLiveKey(fromKey);
    return this.store.attach(fromKey, toKey);
  }

  mount(key: string, workspaceId: string, systemPrompt?: string): boolean {
    if (!this.deps.workspaces.pathOf(workspaceId)) return false;
    this.store.setWorkspace(key, workspaceId);
    if (systemPrompt !== undefined) {
      this.store.setSystemPrompt(key, systemPrompt);
    }
    this.resetLiveKey(key);
    return true;
  }

  resume(key: string, sessionId: string): boolean {
    if (!this.store.setCurrent(key, sessionId)) return false;
    this.resetLiveKey(key);
    for (const row of this.store.list()) {
      if (row.key === key) continue;
      if (!row.sessions.some((s) => s.id === sessionId)) continue;
      this.store.setCurrent(row.key, sessionId);
      this.resetLiveKey(row.key);
    }
    return true;
  }

  history(key: string, sessionId?: string): { id?: string; name?: string; messages: TranscriptTurn[] } {
    const row = this.store.list().find((r) => r.key === key);
    const sess = sessionId
      ? row?.sessions.find((s) => s.id === sessionId)
      : this.store.current(key);
    return { id: sess?.id, name: sess?.name, messages: readTranscript(sess?.file) };
  }

  threadContext(key: string): { chatId: string; threadId?: string; turns: BlackboardTurn[] } {
    const from = this.store.origin(key);
    const chatId = from?.chatId || "";
    if (!chatId || (from?.kind !== "group" && from?.kind !== "topic")) return { chatId: "", turns: [] };
    return {
      chatId,
      threadId: from.threadId,
      turns: recentBlackboardTurns(chatId, from.threadId, 8, this.deps.stateDir),
    };
  }

  listSessions(): SessionListRow[] {
    const rows = this.store.list();
    const seen = new Set(rows.map((r) => r.key));
    const extra: ReturnType<SessionStore["list"]> = [];
    for (const [key, state] of this.chats) {
      if (seen.has(key) || (!state.running && state.queue.length === 0)) continue;
      extra.push({
        key,
        currentId: "",
        sessions: [],
        workspaceId: this.store.workspaceId(key),
        from: this.store.origin(key),
      });
    }
    return [...rows, ...extra].map((row) => {
      const state = this.chats.get(row.key);
      const turn = this.currentTurn.get(row.key);
      const prompt = clipPrompt(turn?.prompt ?? "");

      let createdAt = 0;
      let updatedAt = 0;
      for (const s of row.sessions || []) {
        if (s.createdAt && (!createdAt || s.createdAt < createdAt)) createdAt = s.createdAt;
        if (s.createdAt && s.createdAt > updatedAt) updatedAt = s.createdAt;
        if (s.file) {
          try {
            if (existsSync(s.file)) {
              const mtime = statSync(s.file).mtimeMs;
              if (mtime > updatedAt) updatedAt = mtime;
            }
          } catch {}
        }
      }
      if (state?.running) {
        updatedAt = Math.max(updatedAt, Date.now());
      }

      return {
        ...row,
        running: Boolean(state?.running),
        queued: state?.queue.length ?? 0,
        createdAt: createdAt || undefined,
        updatedAt: updatedAt || undefined,
        mode: this.getMode(row.key),
        ...(prompt ? { prompt } : {}),
      };
    });
  }

  resetLive(): void {
    for (const entry of this.live.values()) this.disposeSession(entry.session);
    this.live.clear();
  }

  resetLiveKey(key: string): boolean {
    const hit = this.live.get(key);
    if (!hit) return false;
    this.disposeSession(hit.session);
    this.live.delete(key);
    return true;
  }

  getCircuitBreaker(): CircuitBreaker {
    return this.circuitBreaker;
  }

  /**
   * Deduplicated candidate models starting with primary, followed by fallbacks.
   * If a binding has configured a private model, it takes precedence; otherwise falls back to global candidates.
   */
  getModelCandidates(key?: string): string[] {
    const boundModel = key ? this.store.model(key) : undefined;
    const boundFallbacks = key ? this.store.fallbackModels(key) : undefined;

    if (boundModel) {
      const all = [boundModel, ...(boundFallbacks || [])];
      const seen = new Set<string>();
      const out: string[] = [];
      for (const m of all) {
        const trimmed = (m || "").trim();
        if (trimmed && !seen.has(trimmed)) {
          seen.add(trimmed);
          out.push(trimmed);
        }
      }
      if (out.length > 0) return out;
    }

    const primary = (this.deps.config.model || "").trim();
    const fallbacks = (this.deps.config.fallbackModels || [])
      .map((m) => (typeof m === "string" ? m.trim() : ""))
      .filter(Boolean);
    const all = [primary, ...fallbacks];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of all) {
      if (!seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
    return out.length > 0 ? out : [""];
  }

  /**
   * Selects the initial model for a turn based on circuit breaker status.
   * Prefers the first untripped model in the candidate list.
   * If all candidates are tripped, selects the one whose cooldown will expire soonest.
   */
  selectInitialModel(key?: string): { model: string; isFallback: boolean } {
    const candidates = this.getModelCandidates(key);
    if (candidates.length <= 1) {
      return { model: candidates[0] ?? "", isFallback: false };
    }
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!this.circuitBreaker.isOpen(c)) {
        return { model: c, isFallback: i > 0 };
      }
    }
    let best = candidates[0];
    let minRemaining = Infinity;
    for (const c of candidates) {
      const rem = this.circuitBreaker.getRemainingCooldownMs(c);
      if (rem < minRemaining) {
        minRemaining = rem;
        best = c;
      }
    }
    return { model: best, isFallback: best !== candidates[0] };
  }

  /**
   * Ensures the session is configured with the target model.
   * Empty string leaves the session on its current model or Pi's default.
   */
  private async ensureSessionModel(session: AgentSession, targetModelName?: string): Promise<boolean> {
    const target = (targetModelName ?? "").trim();
    if (!target) return true;

    const current = session.model;
    if (current) {
      const targetLower = target.toLowerCase();
      const currentId = current.id.toLowerCase();
      const currentName = (current.name || "").toLowerCase();
      const currentSlash = `${current.provider}/${current.id}`.toLowerCase();
      const currentColon = `${current.provider}:${current.id}`.toLowerCase();

      const exactMatch =
        currentId === targetLower ||
        currentName === targetLower ||
        currentSlash === targetLower ||
        currentColon === targetLower;

      const isAutoAlias =
        (targetLower === "auto" || targetLower === "default") &&
        (currentId === "auto" ||
          currentName === "auto" ||
          currentId === "group/auto" ||
          currentId === "default" ||
          currentName === "default");

      if (exactMatch || isAutoAlias) return true;
    }

    try {
      const resolved = resolveCliModel({ cliModel: target, modelRuntime: session.modelRuntime });
      if (resolved.error || !resolved.model) {
        this.deps.logger.log("resolve model failed", { target, err: resolved.error });
        return false;
      }
      await session.setModel(resolved.model);
      return true;
    } catch (err) {
      this.deps.logger.log("session setModel failed", { target, err: String(err) });
      return false;
    }
  }

  async startNew(
    key: string,
    name?: string,
  ): Promise<{ ok: true; id: string; name?: string } | { ok: false; error: string }> {
    const hit = this.live.get(key);
    if (hit) {
      this.disposeSession(hit.session);
      this.live.delete(key);
    }
    const group = isGroupSessionKey(key);
    // Topics are already narrow (one thread), so only plain groups trim replay.
    const groupHistoryTurns = group && !isTopicSessionKey(key) ? this.deps.config.groupHistoryTurns : undefined;
    const profileDir = this.store.profileDir(key);
    const profile = loadProfileCapabilities(profileDir);
    const toolsPolicy = this.effectiveToolsPolicy(key, profile.toolsPolicy);
    const { tools, excludeTools } = resolveToolsSelection(group, toolsPolicy);
    const onToolCall = this.buildToolCallGuard(key, group);
    const initial = this.selectInitialModel(key);
    const model = initial.model || undefined;
    const prompt = this.store.systemPrompt(key) || profile.systemPrompt;
    let session: AgentSession;
    try {
      session = await createConversation({
        cwd: this.cwdFor(key),
        model,
        hostModel: this.deps.hostModel,
        tools,
        excludeTools,
        onToolCall,
        onAskUserQuestion: this.buildQuestionHandler(key),
        appendSystemPrompt: prompt ? [prompt] : undefined,
        additionalSkillPaths: profile.additionalSkillPaths,
        mcpServers: profile.mcpServers,
        historyTurns: groupHistoryTurns,
      });
    } catch (err) {
      this.deps.logger.log("new session failed", { key, err: String(err) });
      return { ok: false, error: this.t("error.newFail") };
    }
    const label = this.applyOriginPrefix(key, session, name);
    this.store.appendNew(key, session.sessionId, session.sessionFile, label);
    this.live.set(key, { session, lastUsed: Date.now() });
    this.evictIfNeeded(key);
    return { ok: true, id: session.sessionId, name: label };
  }

  /**
   * A channel binding pins the cwd for this key. Global mode ignores it
   * because every chat shares one session. A missing workspace falls through
   * to the key's current mount.
   */
  private applyWorkspaceHint(key: string, msg: IncomingMessage): void {
    if (this.deps.config.runType === "global") return;
    const id = msg.workspaceId?.trim();
    if (!id || !this.deps.workspaces.pathOf(id)) return;
    const row = this.store.list().find((r) => r.key === key);
    if (row?.workspaceId === id) return;
    this.store.setWorkspace(key, id);
    if (row) this.resetLiveKey(key);
  }

  private applySystemPromptHint(key: string, msg: IncomingMessage): void {
    if (this.deps.config.runType === "global") return;
    if (!msg.app) return;
    const nextPrompt = msg.systemPrompt?.trim() || undefined;
    const prevPrompt = this.store.systemPrompt(key);
    if (nextPrompt !== prevPrompt) {
      this.store.setSystemPrompt(key, nextPrompt);
      if (this.live.has(key)) {
        this.resetLiveKey(key);
      }
    }
  }
  private applyProfileHint(key: string, msg: IncomingMessage): void {
    if (this.deps.config.runType === "global") return;
    if (!msg.app) return;
    const nextProfile = msg.profileDir?.trim() || undefined;
    const prevProfile = this.store.profileDir(key);
    let changed = false;
    if (nextProfile !== prevProfile) {
      this.store.setProfileDir(key, nextProfile);
      changed = true;
    }
    if (msg.toolsPolicy !== undefined) {
      const prevPolicy = JSON.stringify(this.store.toolsPolicy(key));
      const nextPolicy = JSON.stringify(msg.toolsPolicy);
      if (prevPolicy !== nextPolicy) {
        this.store.setToolsPolicy(key, msg.toolsPolicy);
        changed = true;
      }
    }
    if (changed && this.live.has(key)) {
      this.resetLiveKey(key);
    }
  }

  private applyModelHint(key: string, msg: IncomingMessage): void {
    if (this.deps.config.runType === "global") return;
    if (!msg.app) return;
    const nextModel = msg.model?.trim() || undefined;
    const prevModel = this.store.model(key);
    const nextFallbacks = msg.fallbackModels;
    const prevFallbacks = this.store.fallbackModels(key);
    let changed = false;
    if (nextModel !== prevModel) {
      this.store.setModel(key, nextModel);
      changed = true;
    }
    if (JSON.stringify(nextFallbacks) !== JSON.stringify(prevFallbacks)) {
      this.store.setFallbackModels(key, nextFallbacks);
      changed = true;
    }
    if (changed && this.live.has(key)) {
      this.resetLiveKey(key);
    }
  }


  private cwdFor(key: string): string {
    const id = this.store.workspaceId(key);
    const path = this.deps.workspaces.pathOf(id) ?? this.deps.cwd;
    mkdirSync(path, { recursive: true });
    return path;
  }

  stopAll(): void {
    this.stopped = true;
    if (this.sweeper) {
      clearInterval(this.sweeper);
      this.sweeper = null;
    }
    for (const entry of this.live.values()) this.disposeSession(entry.session);
    this.live.clear();
    this.chats.clear();
    this.active = 0;
    this.pending = [];
  }

  private chatState(key: string): ChatState {
    let state = this.chats.get(key);
    if (!state) {
      state = { queue: [], running: false };
      this.chats.set(key, state);
    }
    return state;
  }

  private disposeSession(session: AgentSession): void {
    try {
      session.dispose();
    } catch {
      /* ignore */
    }
  }

  /**
   * Write Pi's session title as `[origin] existing`. Empty title uses the first
   * 50 chars of this turn, then the origin prefix. stdio is not prefixed.
   */
  private updateSessionIntentTitle(key: string, session: AgentSession, prompt: string): void {
    const origin = this.store.origin(key);
    const originTitle = origin?.channel && origin.channel !== "stdio" ? origin.title : undefined;
    const currentStored = this.store.current(key);
    const currentName = currentStored?.name ?? session.sessionName;

    const tag = originTitle ? `[${originTitle}]` : "";
    const hasIntent = currentName && (tag ? currentName.trim() !== tag : currentName.trim().length > 0);

    if (!hasIntent && prompt?.trim()) {
      const intent = extractIntentTitle(prompt);
      if (intent) {
        const nextTitle = prefixSessionName(originTitle, undefined, intent);
        if (nextTitle) {
          try {
            session.setSessionName(nextTitle);
          } catch {}
          this.store.updateSessionName(key, session.sessionId, nextTitle);
        }
      }
    }
  }

  private applyOriginPrefix(
    key: string,
    session: AgentSession,
    explicit?: string,
    snippet?: string,
  ): string | undefined {
    const origin = this.store.origin(key);
    const current = explicit ?? session.sessionName;
    const originTitle = origin?.channel && origin.channel !== "stdio" ? origin.title : undefined;
    const next = prefixSessionName(originTitle, current, snippet);
    if (next && next !== session.sessionName) {
      try {
        session.setSessionName(next);
      } catch {
        /* ignore */
      }
    }
    return next;
  }

  private async getSession(key: string, snippet?: string): Promise<AgentSession> {
    const initial = this.selectInitialModel(key);
    const initialModel = initial.model || undefined;
    const hit = this.live.get(key);
    if (hit) {
      hit.lastUsed = Date.now();
      await this.ensureSessionModel(hit.session, initialModel);
      return hit.session;
    }
    const hostModel = this.deps.hostModel;
    const stored = this.store.current(key);
    const group = isGroupSessionKey(key);
    // Topics are already narrow (one thread), so only plain groups trim replay.
    const groupHistoryTurns = group && !isTopicSessionKey(key) ? this.deps.config.groupHistoryTurns : undefined;
    const profileDir = this.store.profileDir(key);
    const profile = loadProfileCapabilities(profileDir);
    const toolsPolicy = this.effectiveToolsPolicy(key, profile.toolsPolicy);
    const { tools, excludeTools } = resolveToolsSelection(group, toolsPolicy);
    const onToolCall = this.buildToolCallGuard(key, group);
    const cwd = this.cwdFor(key);
    const prompt = this.store.systemPrompt(key) || profile.systemPrompt;
    const appendSystemPrompt = prompt ? [prompt] : undefined;
    let session: AgentSession;
    try {
      session = await createConversation({
        cwd,
        sessionFile: stored?.file,
        model: initialModel,
        hostModel,
        tools,
        excludeTools,
        onToolCall,
        onAskUserQuestion: this.buildQuestionHandler(key),
        appendSystemPrompt,
        additionalSkillPaths: profile.additionalSkillPaths,
        mcpServers: profile.mcpServers,
        historyTurns: groupHistoryTurns,
      });
      if (!stored) {
        const label = this.applyOriginPrefix(key, session, undefined, snippet);
        this.store.appendNew(key, session.sessionId, session.sessionFile, label);
      }
    } catch (err) {
      this.deps.logger.log("session reopen failed", { key, err: String(err) });
      session = await createConversation({
        cwd,
        model: initialModel,
        hostModel,
        tools,
        excludeTools,
        onToolCall,
        onAskUserQuestion: this.buildQuestionHandler(key),
        appendSystemPrompt,
        additionalSkillPaths: profile.additionalSkillPaths,
        mcpServers: profile.mcpServers,
        historyTurns: groupHistoryTurns,
      });
      this.store.appendNew(
        key,
        session.sessionId,
        session.sessionFile,
        this.applyOriginPrefix(key, session, undefined, snippet),
      );
    }
    this.live.set(key, { session, lastUsed: Date.now() });
    this.evictIfNeeded(key);
    return session;
  }


  /**
   * Session /mode and the binding tools.json override the Pi-wide default.
   * `binding` is passed when the caller already loaded the profile.
   */
  private effectiveToolsPolicy(key: string, binding?: BindingToolsPolicy): BindingToolsPolicy | undefined {
    const session = normalizeBindingToolsPolicy(this.store.toolsPolicy(key));
    const profile = binding ?? loadProfileCapabilities(this.store.profileDir(key)).toolsPolicy;
    const wsPolicy = loadWorkspaceToolsPolicy(this.cwdFor(key));
    return resolveEffectiveToolsPolicy(session, wsPolicy, profile, loadGlobalToolsPolicy());
  }

  /**
   * Build tool-call guard for session turns.
   * Policy is read on each call so a Pi-wide default change applies without recreating the session.
   * Group strict mode still only allows skill scripts; unrestricted bash skips that whitelist.
   */
  private buildToolCallGuard(
    key: string,
    group: boolean,
  ): (toolName: string, args: unknown) => Promise<{ block: boolean; reason?: string } | void> {
    return async (toolName: string, args: unknown) => {
      const cwd = this.cwdFor(key);
      const toolsPolicy = this.effectiveToolsPolicy(key);
      const preset = toolsPolicy?.preset;
      const isRemediation =
        preset === "full" ||
        preset === "remediation" ||
        toolsPolicy?.allowMutating === true;

      const bashPolicy =
        toolsPolicy?.bashPolicy ??
        (preset === "readonly"
          ? "disabled"
          : preset === "full" || isRemediation
            ? (group ? "diagnostic" : "unrestricted")
            : "diagnostic");

      // Writable-blacklist mode lets a group change files except protected
      // dirs, so its mutating tools must be allowed rather than denied by
      // default. Without this, write/edit would hit the triage "deny" below
      // and the mode would never actually write.
      const writable = bashPolicy === "writable";

      const mutatingPolicy =
        toolsPolicy?.mutatingPolicy ??
        (writable
          ? "allow"
          : preset === "readonly"
            ? "deny"
            : preset === "full"
              ? (group ? "deny" : "allow")
              : isRemediation
                ? (group ? "deny" : "approval")
                : "deny");

      const allowedWritePaths = [
        ...(toolsPolicy?.allowedWritePaths ?? []),
        ...(this.deps.config.allowedWritePaths ?? []),
      ];
      // A binding's list replaces the config's; with none set, the core config's
      // protectedWritePaths (from ~/.circle/config.json or its default) applies.
      const protectedWritePaths =
        toolsPolicy?.protectedWritePaths && toolsPolicy.protectedWritePaths.length > 0
          ? toolsPolicy.protectedWritePaths
          : this.deps.config.protectedWritePaths ?? [];

      if (toolName === "bash") {
        if (bashPolicy === "disabled") {
          return { block: true, reason: "当前策略已禁用 bash 命令行工具" };
        }
        if (bashPolicy === "writable") {
          const cmd =
            typeof args === "object" && args && "command" in args
              ? String((args as any).command)
              : typeof args === "string"
                ? args
                : "";
          // Writable-blacklist mode: a trusted group edits freely except into
          // protected directories and except destructive/remote binaries.
          const check = validateGroupWritableBashCommand(cmd, protectedWritePaths, cwd, toolsPolicy?.allowedBashCommands ?? []);
          if (!check.safe) {
            this.deps.logger.log("bash blocked by writable policy", { key, cmd: cmd.slice(0, 100), reason: check.reason });
            recordBashBlock(
              {
                key,
                command: cmd,
                blocked: check.command || cmd.trim().split(/\s+/)[0] || "bash",
                reason: check.reason || "安全策略拦截",
                scope: group ? "group" : "dm",
                allowable: canAllowBashCommand(check.command || cmd.trim().split(/\s+/)[0] || ""),
              },
              bashBlocksPath(this.deps.stateDir),
            );
            return { block: true, reason: check.reason || "安全策略拦截：群聊可写模式仅拦受保护目录与高危命令" };
          }
          return;
        }
        if (bashPolicy === "strict" || bashPolicy === "diagnostic") {
          const cmd =
            typeof args === "object" && args && "command" in args
              ? String((args as any).command)
              : typeof args === "string"
                ? args
                : "";
          // "strict" is the skills-only lockdown; "diagnostic" is the read-only
          // probe check. A group binding can still opt into the lockdown.
          // Both honour allowedBashCommands, so a blocked probe has a way out
          // that does not cost the session its other read-only commands.
          const check = bashPolicy === "strict"
            ? validateGroupBashCommandWith(cmd, toolsPolicy?.allowedBashCommands ?? [], allowedWritePaths, cwd)
            : validateDiagnosticBashCommand(
                cmd,
                allowedWritePaths,
                cwd,
                toolsPolicy?.allowedBashCommands ?? [],
                group ? GROUP_BASH_GUIDANCE : DM_BASH_GUIDANCE,
              );
          if (!check.safe) {
            this.deps.logger.log("bash blocked by strict policy", { key, cmd: cmd.slice(0, 100), reason: check.reason });
            recordBashBlock(
              {
                key,
                command: cmd,
                blocked: check.command || cmd.trim().split(/\s+/)[0] || "bash",
                reason: check.reason || "安全策略拦截",
                scope: group ? "group" : "dm",
                allowable: canAllowBashCommand(check.command || cmd.trim().split(/\s+/)[0] || ""),
              },
              bashBlocksPath(this.deps.stateDir),
            );
            return {
              block: true,
              reason: this.bashBlockReason(check.reason, group),
            };
          }
          // The strict checker already accepted this as a diagnostic command.
          // Falling through treats every bash call as a file mutation and blocks CLS skills.
          return;
        }
        // Group chats cannot approve a shell card, so bashPolicy is the whole
        // decision there: a passed command must not be judged again as a file
        // mutation. Unrestricted DM bash still falls through so remediation
        // mode can raise an approval card.
        if (group) return;
      }

      const isMutating = (MUTATING_TOOLS as readonly string[]).includes(toolName);
      if (isMutating) {
        // In writable-blacklist mode a write into a protected directory is
        // refused before the mutating-policy allow/deny decision: it must not
        // reach the filesystem whatever the general posture is.
        if (bashPolicy === "writable") {
          const filePath = extractPathFromArgs(args);
          if (filePath && isPathAllowed(filePath, protectedWritePaths, cwd)) {
            return {
              block: true,
              reason: `群聊安全限制：禁止对受保护目录执行变更 (${filePath})`,
            };
          }
        }

        if (allowedWritePaths.length > 0) {
          const filePath = extractPathFromArgs(args);
          if (filePath && isPathAllowed(filePath, allowedWritePaths, cwd)) {
            return;
          }
        }

        if (mutatingPolicy === "deny") {
          return {
            block: true,
            reason: "当前处于排查模式 (Triage Mode · 只读)，禁止修改文件系统。如需变更，请发送 /mode fix 切换至处置模式",
          };
        }
        if (mutatingPolicy === "allow") {
          return;
        }
        if (mutatingPolicy === "approval") {
          const turn = this.currentTurn.get(key);
          if (!turn || turn.chatId === "stdio") return;
          const request = this.deps.channel.requestApproval;
          if (!request) return;
          const timeout = this.deps.approvalTimeoutMs ?? 5 * 60 * 1000;
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), timeout);
          const ok = await Promise.race([
            request(turn.target, toolName, args, ac.signal),
            new Promise<boolean>((resolve) => ac.signal.addEventListener("abort", () => resolve(false))),
          ]).finally(() => clearTimeout(timer));
          if (!ok) return { block: true, reason: "approval denied or timed out" };
        }
      }
    };
  }

  /**
   * The reason shown when a bash command is refused. A group session can never
   * switch to remediation mode, so pointing at `/mode fix` there is advice the
   * operator cannot take.
   */
  private bashBlockReason(reason: string | undefined, group: boolean): string {
    const fallback = "安全策略拦截：排查模式仅放行安全排查与诊断指令";
    return reason || fallback;
  }

  private buildQuestionHandler(key: string) {
    return async (params: any) => {
      const turn = this.currentTurn.get(key);
      if (!turn || turn.chatId === "stdio") {
        return { cancelled: true, reason: "No interactive chat for questionnaire" };
      }
      const request = this.deps.channel.requestQuestion;
      if (!request) {
        return { cancelled: true, reason: "Channel does not support questionnaire" };
      }
      const timeout = this.deps.approvalTimeoutMs ?? 5 * 60 * 1000;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), timeout);
      try {
        return await Promise.race([
          request(turn.target, params, ac.signal),
          sleep(timeout).then(() => ({ cancelled: true, reason: "Question timeout" })),
        ]);
      } finally {
        clearTimeout(timer);
      }
    };
  }

  getMode(key: string): "triage" | "remediation" {
    const policy = this.effectiveToolsPolicy(key);
    const isRem = policy?.preset === "full" || policy?.preset === "remediation" || policy?.allowMutating === true;
    return isRem ? "remediation" : "triage";
  }

  setMode(key: string, mode: "triage" | "remediation"): boolean {
    const isGroup = isGroupSessionKey(key);
    if (mode === "remediation" && isGroup) return false;
    const current = this.store.toolsPolicy(key);
    if (mode === "remediation") {
      this.store.setToolsPolicy(key, {
        ...current,
        preset: "remediation",
        allowMutating: true,
        mutatingPolicy: "approval",
        bashPolicy: "unrestricted",
      });
    } else {
      this.store.setToolsPolicy(key, {
        ...current,
        preset: "triage",
        allowMutating: false,
        mutatingPolicy: "deny",
        bashPolicy: "diagnostic",
      });
    }
    this.resetLiveKey(key);
    return true;
  }

  async rollback(key: string): Promise<{ ok: boolean; message: string }> {
    const hit = this.live.get(key);
    let session = hit?.session;
    if (!session) {
      try {
        session = await this.getSession(key);
      } catch (err: any) {
        return { ok: false, message: `无法加载会话: ${err?.message || String(err)}` };
      }
    }
    try {
      const branch = session.sessionManager.getBranch();
      let userIdx = -1;
      for (let i = branch.length - 1; i >= 0; i--) {
        const entry = branch[i];
        if (entry.type === "message" && (entry as any).message?.role === "user") {
          userIdx = i;
          break;
        }
      }
      if (userIdx === -1 || branch.length === 0) {
        return { ok: false, message: "当前会话尚无历史轮次可回退" };
      }
      if (userIdx === 0) {
        session.sessionManager.resetLeaf();
      } else {
        const targetEntry = branch[userIdx - 1];
        session.sessionManager.branch(targetEntry.id);
      }
      session.refreshContext();
      return { ok: true, message: "已成功回退上一步排查推演" };
    } catch (err: any) {
      return { ok: false, message: `回退失败: ${err?.message || String(err)}` };
    }
  }

  private async handleMode(
    msg: IncomingMessage,
    key: string,
    target: ReplyTarget,
    reqMode?: "triage" | "remediation" | "status",
  ): Promise<void> {
    const isGroup = msg.chatType === "group" || isGroupSessionKey(key);
    const currentPolicy = this.store.toolsPolicy(key);
    const isRemediation =
      currentPolicy?.preset === "full" ||
      currentPolicy?.preset === "remediation" ||
      currentPolicy?.allowMutating === true;

    if (!reqMode || reqMode === "status") {
      const modeDesc = isRemediation
        ? "⚡ **处置模式 (Remediation Mode · 允许写入)**\n- 已开启 `write` / `edit` 工具与自由命令行\n- 变更操作仍受审批卡片保护"
        : "🛡️ **排查模式 (Triage Mode · 默认只读)**\n- 仅开启只读与诊断排查探针 (`read`, `grep`, `find`, `ls`, `bash`)\n- 严禁擅自修改业务代码或配置文件";
      await this.reply(
        target,
        "done",
        `当前会话模式：${modeDesc}\n\n切换模式：\n- 切换到排查只读模式：\`/mode triage\`\n- 切换到处置修改模式：\`/mode fix\``,
      );
      return;
    }

    if (reqMode === "remediation") {
      if (isGroup) {
        await this.reply(target, "error", "群聊会话受安全策略保护，严禁开启处置/写入模式。请在私聊中使用。");
        return;
      }
      this.setMode(key, "remediation");
      await this.reply(
        target,
        "done",
        "已切换至 **⚡ 处置模式 (Remediation Mode)**。\n- 已开放 `write`、`edit` 与自由命令行工具。\n- 写文件操作仍需经由审批卡片确认。若要恢复排查只读模式，请发送 `/mode triage`。",
      );
      return;
    }

    if (reqMode === "triage") {
      this.setMode(key, "triage");
      await this.reply(
        target,
        "done",
        "已切换至 **🛡️ 排查模式 (Triage Mode · 默认只读)**。\n- 写入类工具已下线，仅保留安全排查探针。\n- 命令行执行受严格安全校验保护。",
      );
      return;
    }
  }

  private async handleRollback(key: string, target: ReplyTarget): Promise<void> {
    const result = await this.rollback(key);
    if (!result.ok) {
      await this.reply(target, "done", result.message);
      return;
    }
    await this.reply(target, "done", `⏪ **${result.message}**\n已剔除上轮提问及产生的分析/工具调用记录，上下文已恢复至上一决策节点。`);
  }

  private async handleNew(key: string, target: ReplyTarget, name?: string): Promise<void> {
    const out = await this.startNew(key, name);
    if (!out.ok) {
      await this.reply(target, "error", out.error);
      return;
    }
    await this.reply(
      target,
      "done",
      name ? this.t("new.doneNamed", { name }) : this.t("new.done"),
    );
  }

  private async handleAttach(
    msg: IncomingMessage,
    fromKey: string,
    target: ReplyTarget,
    toKey: string,
  ): Promise<void> {
    if (msg.chatType === "group") {
      await this.reply(target, "error", this.t("attach.groupForbidden"));
      return;
    }
    if (isGroupSessionKey(toKey)) {
      await this.reply(target, "error", this.t("attach.notCoding"));
      return;
    }
    const ok = this.attach(fromKey, toKey);
    if (!ok) {
      await this.reply(target, "error", this.t("attach.missing", { key: toKey }));
      return;
    }
    await this.reply(target, "done", this.t("attach.done", { key: toKey }));
  }

  private async reply(target: ReplyTarget, phase: ReplyPhase, markdown: string): Promise<void> {
    const r = await this.replyChannel(target.chatId).createReply(target);
    await r.finish(phase, markdown);
    this.journal.markDone(target.messageId);
  }

  private prepareRecoveryPrompt(session: AgentSession, item: QueueItem): PreparedRecovery {
    const lease = this.journal.list().find((row) => row.target.messageId === item.target.messageId);
    if (!lease || lease.attempt === 0) return { kind: "prompt" };
    const plan = planRecovery(session.sessionFile, item.prompt);
    if (plan.type === "replay") return { kind: "prompt" };
    if (plan.type === "continue") return { kind: "continue" };
    if (plan.type === "deliver") return { kind: "prompt", deliver: { text: plan.text, isError: plan.isError } };
    return { kind: "tool_results", messages: syntheticToolResults(plan.results) };
  }

  private itemFromLease(lease: TurnLease): QueueItem {
    const images = this.journal.loadImages(lease);
    return {
      prompt: lease.prompt,
      ...(images ? { images } : {}),
      target: lease.target,
      chatType: lease.chatType,
      chatId: lease.target.chatId,
      threadId: lease.target.threadId,
      app: lease.target.app,
    };
  }

  private async expireLease(lease: TurnLease, reason: string): Promise<void> {
    try {
      const reply = await this.openReply(this.itemFromLease(lease), undefined);
      await reply.finish("error", reason);
    } catch (err) {
      this.deps.logger.log("expire turn lease failed", { messageId: lease.target.messageId, err: String(err) });
    } finally {
      this.journal.markDone(lease.target.messageId);
    }
  }

  private async openReply(item: QueueItem, cancel: (() => void) | undefined): Promise<Reply> {
    const channel = this.replyChannel(item.target.chatId);
    const lease = this.journal.list().find((row) => row.target.messageId === item.target.messageId);
    if (lease?.deliveryHandle && channel.resumeReply) {
      const resumed = await channel.resumeReply(item.target, lease.deliveryHandle, cancel);
      if (resumed) return resumed;
    }
    return channel.createReply(item.target, cancel);
  }


  private prepareBlackboard(item: QueueItem): BlackboardDelta | undefined {
    if (!blackboardScope(item.chatType, item.chatId, item.threadId, item.app)) return undefined;
    try {
      const delta = readBlackboardDelta(item.chatId, item.threadId, item.app!, this.deps.stateDir);
      if (delta) {
        this.deps.logger.log("blackboard:delta", {
          chatId: item.chatId,
          threadId: item.threadId,
          app: item.app,
          sources: delta.sourceApps,
          turns: delta.turns.length,
          chars: delta.chars,
        });
      }
      return delta;
    } catch (err) {
      this.deps.logger.log("blackboard read failed", { err: String(err) });
      return undefined;
    }
  }

  private recordBlackboard(item: QueueItem, replyText: string, delta?: BlackboardDelta): void {
    if (!blackboardScope(item.chatType, item.chatId, item.threadId, item.app)) return;
    const text = replyText.trim();
    if (!text) return;
    try {
      if (delta) advanceBlackboardCursor(item.chatId, item.threadId, item.app!, delta.cursor, this.deps.stateDir);
      appendBlackboardTurn(item.chatId, item.threadId, {
        appId: item.app!,
        appName: item.appName || item.app!,
        userPrompt: item.prompt,
        replyText: text,
      }, this.deps.stateDir);
    } catch (err) {
      this.deps.logger.log("blackboard append failed", { err: String(err) });
    }
  }

  private replyChannel(chatId: string): Channel {
    if (chatId === "stdio" && this.deps.stdio) return this.deps.stdio;
    return this.deps.channel;
  }

  private evictIfNeeded(protectKey?: string): void {
    const max = Math.max(1, this.deps.config.maxLiveSessions);
    if (this.live.size <= max) return;
    const idle = [...this.live.entries()]
      .filter(([k]) => k !== protectKey && !this.chats.get(k)?.running)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (this.live.size > max && idle.length) {
      const [k, entry] = idle.shift()!;
      this.disposeSession(entry.session);
      this.live.delete(k);
    }
  }

  private sweep(): void {
    const ttl = Math.max(0, this.deps.config.sessionIdleTtlSec) * 1000;
    if (ttl <= 0) return;
    const now = Date.now();
    for (const [key, entry] of [...this.live.entries()]) {
      if (this.chats.get(key)?.running) continue;
      if (now - entry.lastUsed > ttl) {
        this.disposeSession(entry.session);
        this.live.delete(key);
      }
    }
  }

  private async drain(key: string): Promise<void> {
    if (this.stopped) return;
    const state = this.chats.get(key);
    if (!state || state.running || state.queue.length === 0) return;

    const max = Math.max(1, this.deps.config.maxConcurrentTurns);
    if (this.active >= max) {
      if (!this.pending.includes(key)) this.pending.push(key);
      return;
    }

    state.running = true;
    this.active++;
    const item = state.queue.shift()!;
    this.currentTurn.set(key, item);
    try {
      const session = await this.getSession(key, item.prompt);
      this.journal.update(item.target.messageId, {
        sessionId: session.sessionId,
        sessionFile: session.sessionFile,
        status: "streaming",
      });
      await this.executeTurn(session, item, key);
    } catch (err) {
      this.deps.logger.log("turn error", { key, err: String(err) });
      await this.reply(item.target, "error", `${this.t("error.runFail")}: ${formatRunError(err)}`);
    } finally {
      this.currentTurn.delete(key);
      state.running = false;
      this.active--;
    }

    void this.drain(key);
    const next = this.pending.shift();
    if (next) void this.drain(next);
  }

  protected executeTurn(session: AgentSession, item: QueueItem, key: string): Promise<void> {
    const { deps } = this;
    const t = this.t;
    const cfg = deps.config;

    return new Promise<void>((resolve) => {
      void (async () => {
        let done = false;
        let cancelled = false;
        const cancel = () => {
          if (done) return;
          cancelled = true;
          void session.abort();
        };
        const reply = await this.openReply(item, cancel);

        let liveText = "";
        let status = t("run.queued");
        const mode = this.getMode(key);
        // A resumed turn re-enters executeTurn with the lease's attempt already
        // bumped, so the mark shows on the resumed card and on a fresh one.
        const resumed = this.journal.list().some(
          (lease) => lease.target.messageId === item.target.messageId && lease.attempt > 0,
        );
        const formatSubtitle = (d = new Date()) => {
          const modePrefix = mode === "remediation" ? "⚡ 处置提权" : "🛡️ 只读排查";
          const resumeMark = resumed ? " · ↩️ 中断恢复" : "";
          return `${modePrefix}${resumeMark} · ${formatClock(d)}`;
        };
        let subtitle = formatSubtitle();
        let dirty = false;
        let patching = false;
        const blocks: RichBlock[] = [];
        const pendingToolArgs = new Map<string, { toolName: string; args: unknown }>();
        let archivedCase: string | undefined;

        await reply.render({ phase: "processing", status, markdown: "", subtitle });
        const handle = reply.deliveryHandle?.();
        if (handle) this.journal.update(item.target.messageId, { deliveryHandle: handle });

        const flush = async () => {
          if (done || !dirty || patching) return;
          patching = true;
          dirty = false;
          await reply.render({ phase: "processing", markdown: liveText, status, subtitle });
          patching = false;
        };
        // Sole flusher — paced by replyUpdateMs (content + heartbeat both go through here).
        const ticker = setInterval(() => void flush(), Math.max(300, cfg.replyUpdateMs));
        // Keepalive: bump subtitle clock and mark dirty; do not bypass the rate limit.
        const heartbeat = setInterval(() => {
          subtitle = formatSubtitle();
          dirty = true;
        }, 3_000);

        const finalize = async (phase: ReplyPhase, markdown: string) => {
          if (done) return;
          done = true;
          clearInterval(ticker);
          clearInterval(heartbeat);
          for (let i = 0; patching && i < 20; i++) await sleep(50);
          const allowedMarks = [
            ...(this.effectiveToolsPolicy(key)?.allowedWritePaths ?? []),
            ...(this.deps.config.allowedWritePaths ?? []),
          ];
          const caseId = archivedCase || (phase === "done" ? historyCaseFromText(markdown, allowedMarks) : undefined);
          const meta = {
            caseId: phase === "done" && caseId ? caseId : undefined,
            workspacePath: phase === "done" && caseId ? this.cwdFor(key) : undefined,
            subtitle: formatSubtitle(),
            contextNote: blackboard ? contextNote(blackboard) : undefined,
          };
          if (phase === "done") this.recordBlackboard(item, markdown, blackboard);
          this.journal.update(item.target.messageId, { status: "delivering" });
          await reply.finish(phase, markdown, blocks.length ? blocks : undefined, meta);
          this.journal.markDone(item.target.messageId);
          resolve();
        };

        let timedOut = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        if (cfg.replyTimeoutSec > 0) {
          timer = setTimeout(() => {
            timedOut = true;
            void session.abort();
          }, cfg.replyTimeoutSec * 1000);
        }

        const candidates = this.getModelCandidates(key);
        const initial = this.selectInitialModel(key);
        const queue: string[] = [initial.model];
        for (const c of candidates) {
          if (!queue.includes(c)) queue.push(c);
        }

        const recovery = this.prepareRecoveryPrompt(session, item);
        if (recovery.deliver) {
          await finalize(recovery.deliver.isError ? "error" : "done", recovery.deliver.text || t("content.empty"));
          return;
        }

        const blackboard = this.prepareBlackboard(item);
        const prompt = blackboard ? `${blackboard.prompt}

${item.prompt}` : item.prompt;

        try {
          for (let attemptIdx = 0; attemptIdx < queue.length; attemptIdx++) {
            if (cancelled || timedOut) break;
            const currentCandidate = queue[attemptIdx];

            if (currentCandidate) {
              const ok = await this.ensureSessionModel(session, currentCandidate);
              if (!ok) {
                this.circuitBreaker.recordFailure(currentCandidate, "Model resolution or switch failed");
                continue;
              }
            }

            const activeModelName = session.model
              ? `${session.model.provider}:${session.model.id}`
              : currentCandidate || "(pi default)";

            let mutatingToolExecuted = false;
            let eventError: string | null = null;
            const leafBeforePrompt = session.sessionManager.getLeafId();

            const unsub = session.subscribe((evt: any) => {
              if (evt?.errorMessage) eventError = String(evt.errorMessage);
              if (evt?.finalError) eventError = String(evt.finalError);

              switch (evt?.type) {
                case "agent_start":
                  status = t("run.started");
                  dirty = true;
                  break;
                case "turn_start":
                  status = t("run.thinking");
                  dirty = true;
                  break;
                case "message_start":
                  if (evt.message?.role === "assistant") {
                    liveText = "";
                    status = t("run.replying");
                    dirty = true;
                  }
                  break;
                case "message_update": {
                  const ame = evt.assistantMessageEvent;
                  if (ame?.type === "text_delta" && typeof ame.delta === "string") {
                    liveText += ame.delta;
                    dirty = true;
                  } else if (
                    (ame?.type === "thinking_start" ||
                      ame?.type === "thinking_delta" ||
                      ame?.type === "toolcall_start" ||
                      ame?.type === "toolcall_delta") &&
                    liveText.trim()
                  ) {
                    const preamble = liveText.trim();
                    status = clipPrompt(preamble.split("\n")[0] || preamble, 60) || status;
                    liveText = "";
                    dirty = true;
                  }
                  if (ame?.type === "error" && ame.error) {
                    eventError = typeof ame.error === "string" ? ame.error : JSON.stringify(ame.error);
                  }
                  break;
                }
                case "tool_execution_start": {
                  if ((MUTATING_TOOLS as readonly string[]).includes(evt.toolName)) {
                    mutatingToolExecuted = true;
                  }
                  const preamble = liveText.trim();
                  if (preamble) {
                    status = `${t("run.tool", { name: evt.toolName })} · ${clipPrompt(preamble.split("\n")[0] || preamble, 50)}`;
                    liveText = "";
                  } else {
                    status = t("run.tool", { name: evt.toolName });
                  }
                  dirty = true;
                  if (evt.toolCallId) pendingToolArgs.set(evt.toolCallId, { toolName: evt.toolName, args: evt.args });
                  break;
                }
                case "tool_execution_end": {
                  if ((MUTATING_TOOLS as readonly string[]).includes(evt.toolName)) {
                    mutatingToolExecuted = true;
                  }
                  status = t("run.toolDone", { name: evt.toolName });
                  dirty = true;
                  const started = evt.toolCallId ? pendingToolArgs.get(evt.toolCallId) : undefined;
                  if (evt.toolCallId) pendingToolArgs.delete(evt.toolCallId);
                  if (started && !evt.isError) {
                    const allowedMarks = [
                      ...(this.effectiveToolsPolicy(key)?.allowedWritePaths ?? []),
                      ...(this.deps.config.allowedWritePaths ?? []),
                    ];
                    const hit = historyCaseFromTool(started.toolName, started.args, allowedMarks);
                    if (hit) archivedCase = hit;
                  }
                  const block = extractRichBlockFromToolEnd(evt);
                  if (block) blocks.push(block);
                  break;
                }
              }
            });

            let promptError: unknown = null;
            try {
              const rawImages = item.images;
              const acceptsImages = modelAcceptsImages(session.model as { input?: readonly string[] } | null | undefined);
              let turnPrompt = prompt;
              let piImages = acceptsImages ? toPiImages(rawImages, this.deps.config) : undefined;
              if (rawImages?.length && !acceptsImages) {
                turnPrompt = appendImageUnsupportedNote(prompt, rawImages.length);
              }
              if (attemptIdx === 0 && recovery.kind === "continue") {
                await session.agent.continue();
              } else if (attemptIdx === 0 && recovery.kind === "tool_results" && recovery.messages) {
                await session.agent.prompt(recovery.messages as never);
              } else if (!(attemptIdx === 0 && recovery.kind !== "prompt")) {
                await session.prompt(turnPrompt, {
                  expandPromptTemplates: false,
                  ...(piImages ? { images: piImages } : {}),
                });
              }
            } catch (err) {
              promptError = err;
            } finally {
              try {
                unsub();
              } catch {
                /* ignore */
              }
            }

            if (cancelled) {
              const result = safeAssistantResult(session, liveText);
              await finalize("error", `${result.text}\n\n> ${t("run.cancelled")}`.trim());
              return;
            }
            if (timedOut) {
              const result = safeAssistantResult(session, liveText);
              await finalize("error", `${result.text}\n\n> ${t("error.timeout")}`.trim());
              return;
            }

            const result = safeAssistantResult(session, liveText);
            const rawErr = promptError || result.errorMessage || eventError;
            const isFailure = Boolean(promptError || result.isError || rawErr);

            if (!isFailure) {
              this.circuitBreaker.recordSuccess(currentCandidate);
              if (session.model) {
                this.circuitBreaker.recordSuccess(session.model.id);
                this.circuitBreaker.recordSuccess(`${session.model.provider}:${session.model.id}`);
              }
              this.updateSessionIntentTitle(key, session, item.prompt);
              await finalize("done", result.text || t("content.empty"));
              return;
            }

            const errDetail = formatRunError(rawErr || "模型调用异常中断");
            // One decision for the model, then mirrored onto the aliases a later
            // lookup might use. A context overflow or a first rate limit must not
            // take the model out of rotation.
            const disposition = this.circuitBreaker.recordFailure(currentCandidate, errDetail);
            if (disposition === "trip" && session.model) {
              this.circuitBreaker.recordFailure(session.model.id, errDetail);
              this.circuitBreaker.recordFailure(`${session.model.provider}:${session.model.id}`, errDetail);
            }
            deps.logger.log(
              disposition === "trip" ? "model turn error, tripped 5m circuit breaker" : "model turn error, not tripped",
              { model: activeModelName, error: errDetail, disposition },
            );

            const nextCandidate = queue[attemptIdx + 1];
            const canFallback = Boolean(nextCandidate) && !mutatingToolExecuted && recovery.kind === "prompt";

            if (canFallback) {
              try {
                if (leafBeforePrompt) {
                  session.sessionManager.branch(leafBeforePrompt);
                } else {
                  session.sessionManager.resetLeaf();
                }
                session.refreshContext();
              } catch (revertErr) {
                deps.logger.log("failed to revert session leaf for fallback", { err: String(revertErr) });
              }

              const briefError = clipPrompt(errDetail.split("\n")[0] || "error", 60);
              const fallbackNotice = `⚠️ 模型 \`${activeModelName}\` 异常已熔断5分钟 (${briefError})，正在回落至 \`${nextCandidate}\` 重试...`;
              status = t("run.fallback", { model: nextCandidate });
              liveText = fallbackNotice;
              blocks.length = 0;
              dirty = true;
              await reply.render({
                phase: "processing",
                status,
                markdown: liveText,
                subtitle: formatSubtitle(),
              });
              continue;
            }

            let suffix = "";
            if (mutatingToolExecuted && nextCandidate) {
              suffix = "\n\n*(已执行写文件或系统命令等修改类操作，为避免重复执行已停止自动回落)*";
            }
            const replyText = result.text
              ? `${result.text}\n\n⚠️ **${t("error.runFail")}**: ${errDetail}${suffix}`
              : `⚠️ **${t("error.runFail")}**: ${errDetail}${suffix}`;
            await finalize("error", replyText);
            return;
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      })();
    });
  }
}


function contextNote(delta: BlackboardDelta): string {
  const names = delta.sourceApps.map((name) => `「${name}」`).join("");
  return `🔗 已关联${names}前序结论`;
}
function formatRunError(err: unknown): string {
  const s = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
  if (!/No API key found/i.test(s)) return s;
  return [
    "没有找到当前模型的 API key。",
    "Circle 在 Gateway 进程里嵌入 Pi SDK，不会另开 `pi` 命令。凭证读 ~/.pi/agent/auth.json，和本机 `pi` 是同一份。",
    "请在终端运行 pi，执行 /login；或打开 Console 的 Pi 页查看已登录的 provider。Chat 里输入 /login 不会打开 Pi TUI。",
  ].join("\n");
}

interface AssistantResult {
  text: string;
  errorMessage?: string;
  isError: boolean;
}


interface PreparedRecovery {
  kind: "prompt" | "continue" | "tool_results";
  messages?: unknown[];
  deliver?: { text: string; isError: boolean };
}


function syntheticToolResults(results: RecoveryToolResult[]): unknown[] {
  const now = Date.now();
  return results.map((result) => ({
    role: "toolResult" as const,
    toolCallId: result.toolCallId,
    toolName: result.toolName,
    content: [{ type: "text" as const, text: result.text }],
    isError: true,
    timestamp: now,
  }));
}

function safeAssistantResult(session: AgentSession, liveText = ""): AssistantResult {
  try {
    const msgs = (session as any).messages as any[] | undefined;
    const lastAssistant = msgs
      ?.slice()
      ?.reverse()
      ?.find((m) => m && m.role === "assistant");

    let text = (session.getLastAssistantText?.() ?? "").trim();
    if (!text && lastAssistant?.content) {
      text = extractAssistantCleanText(lastAssistant.content);
    }
    if (!text && liveText) {
      text = liveText.trim();
    }

    const errorMessage = lastAssistant?.errorMessage || (lastAssistant?.stopReason === "error" ? "Model execution stopped with error" : undefined);
    const isError = Boolean(errorMessage || lastAssistant?.stopReason === "error");

    return {
      text,
      errorMessage,
      isError,
    };
  } catch {
    return {
      text: liveText.trim(),
      isError: false,
    };
  }
}

/** Local HH:mm:ss for card subtitle keepalive. */
function formatClock(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function clipPrompt(text: string, max = 80): string | undefined {
  const s = text.trim().replace(/\s+/g, " ");
  if (!s) return undefined;
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
