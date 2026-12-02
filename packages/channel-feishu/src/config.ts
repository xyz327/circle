import { join } from "node:path";
import { channelStateDir, coreEnvOverrides, defineChannelConfig, normalizeBindingToolsPolicy } from "@circle/channel-core";
import type { ReplyStyle } from "./types.ts";
import {
  DEFAULT_FEISHU_CONFIG,
  FEISHU_APP_LOCAL_ID,
  FEISHU_DEFAULT_APP_ID,
  type FeishuAppConfig,
  type FeishuBinding,
  type FeishuConfig,
  type FeishuDomain,
  type Whitelist,
} from "./types.ts";

const DIR_NAME = "feishu";

type AppFields = {
  id?: string;
  name?: string;
  appId?: string;
  appSecret?: string;
  domain?: FeishuDomain;
  enabled?: boolean;
};

type LooseLayer = Partial<FeishuConfig> & {
  appId?: unknown;
  appSecret?: unknown;
  domain?: unknown;
  apps?: unknown;
  bindings?: unknown;
};

function normalizeWhitelist(w: unknown): Whitelist | undefined {
  if (!w || typeof w !== "object") return undefined;
  const obj = w as Record<string, unknown>;
  const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  return { p2p: arr(obj.p2p), group: arr(obj.group) };
}

function normalizeFallbackModels(v: unknown): string[] | undefined {
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
  return undefined;
}

/** Map disk `cardUpdateMs` ↔ runtime `replyUpdateMs`. */
function syncUpdateMs<T extends { cardUpdateMs?: number; replyUpdateMs?: number }>(c: T): T {
  const card = c.cardUpdateMs;
  const reply = c.replyUpdateMs;
  if (card != null && reply == null) return { ...c, replyUpdateMs: card, cardUpdateMs: card };
  if (reply != null) return { ...c, replyUpdateMs: reply, cardUpdateMs: reply };
  return c;
}

function safeLocalId(id: string, index: number): string {
  const t = id.trim();
  if (FEISHU_APP_LOCAL_ID.test(t)) return t;
  return `app${index}`;
}

function readAppFields(raw: unknown): AppFields | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const fields: AppFields = {};
  if (typeof o.id === "string") fields.id = o.id.trim();
  if (typeof o.name === "string") fields.name = o.name;
  if (typeof o.appId === "string") fields.appId = o.appId;
  if (typeof o.appSecret === "string") fields.appSecret = o.appSecret;
  if (o.domain === "feishu" || o.domain === "lark") fields.domain = o.domain;
  if (typeof o.enabled === "boolean") fields.enabled = o.enabled;
  return fields;
}

function readLegacy(layer: LooseLayer): AppFields | undefined {
  const fields: AppFields = { id: FEISHU_DEFAULT_APP_ID };
  let any = false;
  if (typeof layer.appId === "string") {
    fields.appId = layer.appId;
    any = true;
  }
  if (typeof layer.appSecret === "string") {
    fields.appSecret = layer.appSecret;
    any = true;
  }
  if (layer.domain === "feishu" || layer.domain === "lark") {
    fields.domain = layer.domain;
    any = true;
  }
  return any ? fields : undefined;
}

/** Empty secret / omitted credential keeps the previous value so layered files can override appId alone. */
function mergeApp(prev: FeishuAppConfig | undefined, patch: AppFields, index: number): FeishuAppConfig | undefined {
  const id = safeLocalId(patch.id || prev?.id || FEISHU_DEFAULT_APP_ID, index);
  const appId = patch.appId !== undefined ? patch.appId.trim() : (prev?.appId ?? "");
  const appSecret = patch.appSecret ? patch.appSecret : (prev?.appSecret ?? "");
  if (!prev && !appId && !appSecret && patch.domain === undefined && patch.enabled === undefined && patch.name === undefined) {
    return undefined;
  }
  if (!prev && !appId && !appSecret) return undefined;
  return {
    id,
    name: patch.name?.trim() || prev?.name || "Feishu",
    appId,
    appSecret,
    domain: patch.domain ?? prev?.domain ?? "feishu",
    enabled: patch.enabled ?? prev?.enabled ?? true,
  };
}

function applyAppList(prev: FeishuAppConfig[], list: unknown[]): FeishuAppConfig[] {
  const prevById = new Map(prev.map((a) => [a.id, a]));
  const out = new Map<string, FeishuAppConfig>();
  list.forEach((raw, index) => {
    const fields = readAppFields(raw);
    if (!fields) return;
    const id = safeLocalId(fields.id || FEISHU_DEFAULT_APP_ID, index);
    const merged = mergeApp(prevById.get(id), { ...fields, id }, index);
    if (merged) out.set(merged.id, merged);
  });
  return [...out.values()];
}

function applyApps(prev: FeishuAppConfig[], layer: LooseLayer): FeishuAppConfig[] {
  let apps = Array.isArray(layer.apps) ? applyAppList(prev, layer.apps) : prev.slice();
  const legacy = readLegacy(layer);
  if (!legacy) return apps;
  const idx = apps.findIndex((a) => a.id === FEISHU_DEFAULT_APP_ID);
  const merged = mergeApp(idx >= 0 ? apps[idx] : undefined, legacy, 0);
  if (!merged) return apps;
  if (idx >= 0) apps[idx] = merged;
  else apps = [merged, ...apps];
  return apps;
}

function normalizeChatIds(chatIds: unknown, chatId: unknown): string[] {
  const raw = Array.isArray(chatIds) ? chatIds : typeof chatId === "string" ? chatId.split(",") : [];
  const out: string[] = [];
  for (const id of raw) {
    const t = String(id ?? "").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Group ids a binding applies to; empty means the bot's default workspace. */
export function bindingChatIds(binding: Pick<FeishuBinding, "chatId" | "chatIds">): string[] {
  const ids = normalizeChatIds(binding.chatIds, undefined);
  if (ids.length > 0) return ids;
  return normalizeChatIds(undefined, binding.chatId);
}

function readBindings(layer: LooseLayer): FeishuBinding[] | undefined {
  if (!Array.isArray(layer.bindings)) return undefined;
  const map = new Map<string, FeishuBinding>();
  for (const raw of layer.bindings as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const id = typeof o.id === "string" && o.id.trim() ? o.id.trim() : undefined;
    const name = typeof o.name === "string" && o.name.trim() ? o.name.trim() : undefined;
    const app = typeof o.app === "string" ? o.app.trim() : "";
    const chatIds = normalizeChatIds(o.chatIds, o.chatId);
    const chatId = chatIds[0] ?? "";
    const workspaceId = typeof o.workspaceId === "string" ? o.workspaceId.trim() : "";
    const systemPrompt =
      typeof o.systemPrompt === "string" && o.systemPrompt.trim() ? o.systemPrompt.trim() : undefined;
    const profileDir =
      typeof o.profileDir === "string" && o.profileDir.trim() ? o.profileDir.trim() : undefined;
    // A hand-edited binding policy goes through the same gate as the console's.
    const toolsPolicy = normalizeBindingToolsPolicy(o.toolsPolicy);
    const model =
      typeof o.model === "string" && o.model.trim() ? o.model.trim() : undefined;
    const fallbackModels =
      Array.isArray(o.fallbackModels)
        ? o.fallbackModels.map(String).map((s) => s.trim()).filter(Boolean)
        : typeof o.fallbackModels === "string" && o.fallbackModels.trim()
          ? o.fallbackModels.split(",").map((s) => s.trim()).filter(Boolean)
          : undefined;
    if (!app || !workspaceId) continue;
    map.set(`${app}\0${chatId}`, {
      ...(id ? { id } : {}),
      ...(name ? { name } : {}),
      app,
      chatId,
      ...(chatIds.length > 1 ? { chatIds } : {}),
      workspaceId,
      ...(systemPrompt ? { systemPrompt } : {}),
      ...(profileDir ? { profileDir } : {}),
      ...(toolsPolicy ? { toolsPolicy } : {}),
      ...(model ? { model } : {}),
      ...(fallbackModels && fallbackModels.length > 0 ? { fallbackModels } : {}),
      ...(typeof o.enableDownload === "boolean" ? { enableDownload: o.enableDownload } : o.enableDownload === "true" ? { enableDownload: true } : {}),
    });
  }
  return [...map.values()];
}

function feishuEnvOverrides(): Partial<FeishuConfig> {
  const e = process.env;
  const out: Partial<FeishuConfig> & Record<string, unknown> = { ...coreEnvOverrides() };
  if (e.FEISHU_APP_ID) out.appId = e.FEISHU_APP_ID;
  if (e.FEISHU_APP_SECRET) out.appSecret = e.FEISHU_APP_SECRET;
  if (e.FEISHU_DOMAIN === "feishu" || e.FEISHU_DOMAIN === "lark") out.domain = e.FEISHU_DOMAIN;
  if (e.FEISHU_GROUP_POLICY === "all" || e.FEISHU_GROUP_POLICY === "mention")
    out.groupPolicy = e.FEISHU_GROUP_POLICY;
  if (e.FEISHU_REPLY_STYLE === "quote" || e.FEISHU_REPLY_STYLE === "thread")
    out.replyStyle = e.FEISHU_REPLY_STYLE;
  if (e.FEISHU_REACT_EMOJI != null) out.reactEmoji = e.FEISHU_REACT_EMOJI;
  if (e.FEISHU_RESUME_EMOJI != null) out.resumeEmoji = e.FEISHU_RESUME_EMOJI;
  if (e.FEISHU_DONE_EMOJI != null) out.doneEmoji = e.FEISHU_DONE_EMOJI;
  if (e.FEISHU_CARD_UPDATE_MS != null) {
    const n = Number(e.FEISHU_CARD_UPDATE_MS) || 1000;
    out.replyUpdateMs = n;
    out.cardUpdateMs = n;
  }
  return out as Partial<FeishuConfig>;
}

export const configApi = defineChannelConfig<FeishuConfig>({
  name: "feishu",
  dirName: DIR_NAME,
  defaults: DEFAULT_FEISHU_CONFIG,
  fromEnv: feishuEnvOverrides,
  merge: ({ defaults, global, project, env }) => {
    const g = syncUpdateMs(global as LooseLayer);
    const p = syncUpdateMs(project as LooseLayer);
    const e = syncUpdateMs(env as LooseLayer);
    const apps = applyApps(applyApps(applyApps(defaults.apps, g), p), e);
    const bindings = readBindings(p) ?? readBindings(g) ?? readBindings(e) ?? defaults.bindings;
    const merged = {
      ...defaults,
      ...g,
      ...p,
      ...e,
      apps,
      bindings,
      fallbackModels:
        normalizeFallbackModels(p.fallbackModels) ??
        normalizeFallbackModels(g.fallbackModels) ??
        normalizeFallbackModels(e.fallbackModels) ??
        defaults.fallbackModels,
      whitelist:
        normalizeWhitelist(p.whitelist) ??
        normalizeWhitelist(g.whitelist) ??
        defaults.whitelist,
      allowedMsgTypes: p.allowedMsgTypes ?? g.allowedMsgTypes ?? defaults.allowedMsgTypes,
    } as FeishuConfig;
    delete (merged as { appId?: unknown }).appId;
    delete (merged as { appSecret?: unknown }).appSecret;
    delete (merged as { domain?: unknown }).domain;
    return syncUpdateMs(merged) as FeishuConfig;
  },
});

export function isConfigured(config: FeishuConfig): boolean {
  return config.apps.some((app) => app.enabled && app.appId && app.appSecret);
}

export function appReady(app: FeishuAppConfig): boolean {
  return Boolean(app.enabled && app.appId && app.appSecret);
}

/**
 * Finds the matching binding for an app and chat.
 * A binding matches when its group ids include this chat. A binding with no group ids
 * is the bot default when this chat has no exact binding. Later rows win within the same kind.
 */
export function boundBinding(
  config: Pick<FeishuConfig, "bindings">,
  app: string,
  chatId: string,
): FeishuBinding | undefined {
  let specific: FeishuBinding | undefined;
  let fallback: FeishuBinding | undefined;
  for (const binding of config.bindings) {
    if (binding.app !== app) continue;
    const chatIds = bindingChatIds(binding);
    if (chatIds.length === 0) fallback = binding;
    else if (chatIds.includes(chatId)) specific = binding;
  }
  return specific ?? fallback;
}

/**
 * Group ids match first. A binding with no group ids is the bot default when this chat
 * has no exact binding. Later rows win within the same kind.
 */
export function boundWorkspace(
  config: Pick<FeishuConfig, "bindings">,
  app: string,
  chatId: string,
): string | undefined {
  return boundBinding(config, app, chatId)?.workspaceId;
}

/**
 * Resolves effective system prompt for an app and chat.
 * Each chat matches exactly one binding (specific group binding overrides default binding).
 * If a binding is matched, its systemPrompt is used directly without multi-layer inheritance.
 */
export function boundSystemPrompt(
  config: Pick<FeishuConfig, "bindings">,
  app: string,
  chatId: string,
): string | undefined {
  return boundBinding(config, app, chatId)?.systemPrompt?.trim() || undefined;
}

export function sanitizeBindingName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, "_");
}

export function defaultFeishuBindingProfileDir(app: string, chatId?: string): string {
  const sub = chatId?.trim() ? sanitizeBindingName(chatId.trim()) : "default";
  return join(channelStateDir(DIR_NAME), "bindings", `${sanitizeBindingName(app)}_${sub}`);
}


export function boundToolsPolicy(
  config: Pick<FeishuConfig, "bindings">,
  app: string,
  chatId: string,
) {
  return boundBinding(config, app, chatId)?.toolsPolicy;
}

export function boundProfileDir(
  config: Pick<FeishuConfig, "bindings">,
  app: string,
  chatId: string,
): string {
  const binding = boundBinding(config, app, chatId);
  if (binding?.profileDir?.trim()) return binding.profileDir.trim();
  // A binding that covers several groups shares one profile, keyed by its first group.
  return defaultFeishuBindingProfileDir(app, binding ? bindingChatIds(binding)[0] : chatId);
}

export function boundModel(
  config: Pick<FeishuConfig, "bindings">,
  app: string,
  chatId: string,
): string | undefined {
  return boundBinding(config, app, chatId)?.model?.trim() || undefined;
}

export function boundEnableDownload(
  config: Pick<FeishuConfig, "bindings">,
  app: string,
  chatId: string,
): boolean {
  return boundBinding(config, app, chatId)?.enableDownload === true;
}

export function boundFallbackModels(
  config: Pick<FeishuConfig, "bindings">,
  app: string,
  chatId: string,
): string[] | undefined {
  const fallbacks = boundBinding(config, app, chatId)?.fallbackModels;
  return fallbacks && fallbacks.length > 0 ? [...fallbacks] : undefined;
}


export function describeConfig(config: FeishuConfig): string {
  const apps = config.apps.length
    ? config.apps
        .map((app) => {
          const secret = app.appSecret ? app.appSecret.slice(0, 4) + "****" : "(unset)";
          const flag = app.enabled ? "on" : "off";
          return `  ${app.id} (${app.name}) ${flag} appId=${app.appId || "(unset)"} secret=${secret} domain=${app.domain}`;
        })
        .join("\n")
    : "  (none)";
  const bindings = config.bindings.length
    ? config.bindings
        .map((b) => {
          const prompt = b.systemPrompt ? ` [prompt: ${b.systemPrompt.trim().replace(/\s+/g, " ").slice(0, 25)}…]` : "";
          const model = b.model ? ` [model: ${b.model}]` : "";
          return `  ${b.app} ${bindingChatIds(b).join(",") || "(all)"} → ${b.workspaceId}${prompt}${model}`;
        })
        .join("\n")
    : "  (none)";
  return [
    "apps:",
    apps,
    "bindings:",
    bindings,
    `groupPolicy:  ${config.groupPolicy}`,
    `replyStyle:   ${config.replyStyle}`,
    `reactEmoji:   ${config.reactEmoji || "(off)"}`,
    `resumeEmoji:  ${config.resumeEmoji || "(off)"}`,
    `doneEmoji:    ${config.doneEmoji || "(off)"}`,
    `cardUpdate:   ${config.cardUpdateMs}ms`,
    `whitelist.p2p:   ${config.whitelist.p2p.length ? config.whitelist.p2p.join(", ") : "(all)"}`,
    `whitelist.group: ${config.whitelist.group.length ? config.whitelist.group.join(", ") : "(all)"}`,
    `allowedMsgTypes: ${config.allowedMsgTypes.join(", ")}`,
  ].join("\n");
}
