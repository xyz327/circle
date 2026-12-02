/**
 * Persistent map from a stable logicalKey to the Pi sessions it has used.
 * Stored under `<stateDir>/sessions-map.json`.
 *
 * v2 is flat (key → state) and records which workspace the key is mounted on.
 * v1 grouped keys by project cwd; load() flattens that into v2.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BindingToolsPolicy, SessionOrigin } from "./types.ts";

export interface StoredSession {
  id: string;
  file?: string;
  name?: string;
  createdAt: number;
}

export interface KeyState {
  currentId: string;
  sessions: StoredSession[];
  workspaceId: string;
  from?: SessionOrigin;
  systemPrompt?: string;
  profileDir?: string;
  toolsPolicy?: BindingToolsPolicy;
  model?: string;
  fallbackModels?: string[];
}

type V2File = { version: 2; keys: Record<string, KeyState> };

export class SessionStore {
  private keys: Record<string, KeyState> = {};
  private defaultWorkspaceId: string | (() => string);
  private historyLimit: number;
  private file: string;

  constructor(defaultWorkspaceId: string | (() => string), historyLimit: number, stateDir: string) {
    this.defaultWorkspaceId = defaultWorkspaceId;
    this.historyLimit = historyLimit;
    this.file = join(stateDir, "sessions-map.json");
    this.load();
  }

  private defaultId(): string {
    return typeof this.defaultWorkspaceId === "function" ? this.defaultWorkspaceId() : this.defaultWorkspaceId;
  }

  private load(): void {
    try {
      if (!existsSync(this.file)) {
        this.keys = {};
        return;
      }
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
      this.keys = migrate(raw, this.defaultId());
    } catch {
      this.keys = {};
    }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    const body: V2File = { version: 2, keys: this.keys };
    writeFileSync(tmp, JSON.stringify(body, null, 2) + "\n", "utf8");
    renameSync(tmp, this.file);
  }

  origin(key: string): SessionOrigin | undefined {
    return this.keys[key]?.from;
  }

  /**
   * Record where this Endpoint lives. First non-stdio origin wins over later
   * stdio prompts (so Attach-to-Chat still shows the Feishu group/DM name).
   */
  setOrigin(key: string, from: SessionOrigin): void {
    const st = this.keys[key];
    const prev = st?.from;
    if (prev && prev.channel !== "stdio" && from.channel === "stdio") return;
    if (prev && sameOrigin(prev, from)) return;
    if (!st) {
      this.keys[key] = { currentId: "", sessions: [], workspaceId: this.defaultId(), from };
    } else {
      st.from = from;
    }
    this.save();
  }

  workspaceId(key: string): string {
    return this.keys[key]?.workspaceId || this.defaultId();
  }

  setWorkspace(key: string, workspaceId: string): void {
    const st = this.keys[key];
    if (!st) {
      this.keys[key] = { currentId: "", sessions: [], workspaceId };
    } else {
      st.workspaceId = workspaceId;
    }
    this.save();
  }

  systemPrompt(key: string): string | undefined {
    return this.keys[key]?.systemPrompt;
  }
  profileDir(key: string): string | undefined {
    return this.keys[key]?.profileDir;
  }

  setProfileDir(key: string, profileDir?: string): void {
    const trimmed = profileDir?.trim() || undefined;
    const st = this.keys[key];
    if (!st) {
      this.keys[key] = { currentId: "", sessions: [], workspaceId: this.defaultId(), profileDir: trimmed };
    } else {
      if (st.profileDir === trimmed) return;
      st.profileDir = trimmed;
    }
    this.save();
  }
  toolsPolicy(key: string): BindingToolsPolicy | undefined {
    return this.keys[key]?.toolsPolicy;
  }

  setToolsPolicy(key: string, toolsPolicy?: BindingToolsPolicy): void {
    const st = this.keys[key];
    if (!st) {
      this.keys[key] = { currentId: "", sessions: [], workspaceId: this.defaultId(), toolsPolicy };
    } else {
      st.toolsPolicy = toolsPolicy;
    }
    this.save();
  }

  model(key: string): string | undefined {
    return this.keys[key]?.model;
  }

  setModel(key: string, model?: string): void {
    const trimmed = model?.trim() || undefined;
    const st = this.keys[key];
    if (!st) {
      this.keys[key] = { currentId: "", sessions: [], workspaceId: this.defaultId(), model: trimmed };
    } else {
      if (st.model === trimmed) return;
      st.model = trimmed;
    }
    this.save();
  }

  fallbackModels(key: string): string[] | undefined {
    return this.keys[key]?.fallbackModels;
  }

  setFallbackModels(key: string, fallbackModels?: string[]): void {
    const normalized = fallbackModels
      ?.map((m) => String(m).trim())
      .filter(Boolean);
    const val = normalized && normalized.length > 0 ? normalized : undefined;
    const st = this.keys[key];
    if (!st) {
      this.keys[key] = { currentId: "", sessions: [], workspaceId: this.defaultId(), fallbackModels: val };
    } else {
      if (JSON.stringify(st.fallbackModels) === JSON.stringify(val)) return;
      st.fallbackModels = val;
    }
    this.save();
  }



  setSystemPrompt(key: string, systemPrompt?: string): void {
    const trimmed = systemPrompt?.trim() || undefined;
    const st = this.keys[key];
    if (!st) {
      this.keys[key] = { currentId: "", sessions: [], workspaceId: this.defaultId(), systemPrompt: trimmed };
    } else {
      if (st.systemPrompt === trimmed) return;
      st.systemPrompt = trimmed;
    }
    this.save();
  }

  current(key: string): StoredSession | undefined {
    const st = this.keys[key];
    if (!st || !st.currentId) return undefined;
    return st.sessions.find((s) => s.id === st.currentId);
  }

  list(): Array<{ key: string } & KeyState> {
    return Object.entries(this.keys).map(([key, st]) => ({ key, ...st }));
  }

  /**
   * Point `fromKey` at the same current Session as `toKey`, including workspace.
   * Group keys cannot be attach *targets* from this helper; caller enforces policy.
   */
  attach(fromKey: string, toKey: string): boolean {
    const target = this.keys[toKey];
    if (!target || !target.currentId) return false;
    this.keys[fromKey] = {
      currentId: target.currentId,
      workspaceId: target.workspaceId,
      sessions: target.sessions.map((s) => ({ ...s })),
      from: target.from,
      systemPrompt: target.systemPrompt,
      profileDir: target.profileDir,
      toolsPolicy: target.toolsPolicy,
      model: target.model,
      fallbackModels: target.fallbackModels ? [...target.fallbackModels] : undefined,
    };
    this.save();
    return true;
  }

  /** Point `key` at an existing session in its history list. */
  setCurrent(key: string, id: string): boolean {
    const st = this.keys[key];
    if (!st || !st.sessions.some((s) => s.id === id)) return false;
    st.currentId = id;
    this.save();
    return true;
  }

  updateSessionName(key: string, id: string, name: string): boolean {
    const st = this.keys[key];
    if (!st) return false;
    const sess = st.sessions.find((s) => s.id === id);
    if (!sess) return false;
    if (sess.name === name) return false;
    sess.name = name;
    this.save();
    return true;
  }

  appendNew(key: string, id: string, file: string | undefined, name?: string): void {
    const st = (this.keys[key] ??= {
      currentId: id,
      sessions: [],
      workspaceId: this.defaultId(),
    });
    st.sessions.push({ id, file, name, createdAt: Date.now() });
    st.currentId = id;
    if (!st.workspaceId) st.workspaceId = this.defaultId();
    const overflow = st.sessions.length - Math.max(1, this.historyLimit);
    if (overflow > 0) st.sessions.splice(0, overflow);
    this.save();
  }

  size(): number {
    return Object.keys(this.keys).length;
  }
}

function migrate(raw: unknown, defaultWorkspaceId: string): Record<string, KeyState> {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  if (obj.version === 2 && obj.keys && typeof obj.keys === "object") {
    const keys: Record<string, KeyState> = {};
    for (const [key, value] of Object.entries(obj.keys as Record<string, KeyState>)) {
      keys[key] = {
        currentId: value.currentId ?? "",
        sessions: Array.isArray(value.sessions) ? value.sessions : [],
        workspaceId: value.workspaceId || defaultWorkspaceId,
        from: asOrigin(value.from),
        systemPrompt: typeof value.systemPrompt === "string" && value.systemPrompt.trim() ? value.systemPrompt.trim() : undefined,
        profileDir: typeof value.profileDir === "string" && value.profileDir.trim() ? value.profileDir.trim() : undefined,
        toolsPolicy: value.toolsPolicy && typeof value.toolsPolicy === "object" ? (value.toolsPolicy as BindingToolsPolicy) : undefined,
      };
    }
    return keys;
  }
  const keys: Record<string, KeyState> = {};
  for (const proj of Object.values(obj)) {
    if (!proj || typeof proj !== "object") continue;
    for (const [key, value] of Object.entries(proj as Record<string, KeyState>)) {
      keys[key] = {
        currentId: value.currentId ?? "",
        sessions: Array.isArray(value.sessions) ? value.sessions : [],
        workspaceId: value.workspaceId || defaultWorkspaceId,
        from: asOrigin(value.from),
      };
    }
  }
  return keys;
}

const ORIGIN_KINDS = new Set(["dm", "group", "topic", "stdio"]);

function sameOrigin(a: SessionOrigin, b: SessionOrigin): boolean {
  return a.channel === b.channel && a.kind === b.kind && a.title === b.title && a.id === b.id && a.chatId === b.chatId && a.threadId === b.threadId && a.app === b.app;
}

function asOrigin(raw: unknown): SessionOrigin | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.channel !== "string" || typeof o.title !== "string") return undefined;
  if (typeof o.kind !== "string" || !ORIGIN_KINDS.has(o.kind)) return undefined;
  const from: SessionOrigin = {
    channel: o.channel,
    kind: o.kind as SessionOrigin["kind"],
    title: o.title,
  };
  if (typeof o.id === "string" && o.id) from.id = o.id;
  if (typeof o.chatId === "string" && o.chatId) from.chatId = o.chatId;
  if (typeof o.threadId === "string" && o.threadId) from.threadId = o.threadId;
  if (typeof o.app === "string" && o.app) from.app = o.app;
  return from;
}
