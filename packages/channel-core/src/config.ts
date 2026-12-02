import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { DEFAULT_CORE_CONFIG, type CoreConfig } from "./types.ts";

/**
 * Config precedence (highest wins):
 *   process.env (via fromEnv)  >  project  >  global  >  defaults
 *
 * Circle state lives under ~/.circle (override with CIRCLE_STATE_DIR).
 */

export function circleStateRoot(): string {
  return process.env.CIRCLE_STATE_DIR || join(homedir(), ".circle");
}

export function channelStateDir(dirName: string): string {
  return join(circleStateRoot(), dirName);
}

export function globalConfigPath(_dirName?: string): string {
  return join(circleStateRoot(), "config.json");
}

export function projectConfigPath(cwd: string, _dirName?: string, _configDirName?: string): string {
  return join(cwd, ".circle", "config.json");
}

function readRaw(path: string): Record<string, unknown> {
  try {
    if (!existsSync(path)) return {};
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const CORE_KEYS = new Set(Object.keys(DEFAULT_CORE_CONFIG));

export interface ChannelConfigSpec<T extends CoreConfig> {
  /**
   * Channel key nesting the channel-specific fields in the config file, e.g.
   * `"feishu"` → `{ ...coreFields, feishu: { appId, ... } }`.
   */
  name: string;
  /** State directory name under Circle state root (logs, sessions-map). */
  dirName: string;
  /** Unused; kept so copied channel specs still typecheck. */
  projectConfigDirName?: string;
  defaults: T;
  fromEnv: () => Partial<T>;
  /** Optional deep-merge for nested fields (whitelist, arrays, …). */
  merge?: (args: {
    defaults: T;
    global: Partial<T>;
    project: Partial<T>;
    env: Partial<T>;
  }) => T;
}

export interface ChannelConfigAPI<T extends CoreConfig> {
  dirName: string;
  defaults: T;
  globalPath: string;
  projectPath: (cwd: string) => string;
  stateDir: string;
  load: (cwd: string) => T;
  save: (path: string, config: T) => void;
  fromEnv: () => Partial<T>;
}

export function defineChannelConfig<T extends CoreConfig>(spec: ChannelConfigSpec<T>): ChannelConfigAPI<T> {
  const stateDir = channelStateDir(spec.dirName);
  const globalPath = globalConfigPath();

  /**
   * Nested file → flat layer: hoist the `[spec.name]` section over the
   * top-level (core) fields. Legacy flat files (channel fields at top level)
   * still load since unknown top-level keys pass through.
   */
  const flatten = (raw: Record<string, unknown>): Partial<T> => {
    const { [spec.name]: nested, ...top } = raw;
    const channel = nested && typeof nested === "object" ? (nested as Partial<T>) : {};
    return { ...(top as Partial<T>), ...channel };
  };

  const defaultMerge = (args: {
    defaults: T;
    global: Partial<T>;
    project: Partial<T>;
    env: Partial<T>;
  }): T =>
    ({
      ...args.defaults,
      ...args.global,
      ...args.project,
      ...args.env,
    }) as T;

  return {
    dirName: spec.dirName,
    defaults: spec.defaults,
    globalPath,
    projectPath: (cwd: string) => projectConfigPath(cwd),
    stateDir,
    fromEnv: spec.fromEnv,
    load(cwd: string): T {
      const global = flatten(readRaw(globalPath));
      const project = flatten(readRaw(projectConfigPath(cwd)));
      const env = spec.fromEnv();
      const merge = spec.merge ?? defaultMerge;
      return merge({ defaults: spec.defaults, global, project, env });
    },
    save(path: string, config: T): void {
      const core: Record<string, unknown> = {};
      const channel: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(config)) {
        (CORE_KEYS.has(k) ? core : channel)[k] = v;
      }
      const nested = { ...core, [spec.name]: channel };
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(nested, null, 2) + "\n", "utf8");
    },
  };
}

/** Human-readable summary of the channel-agnostic (core) config fields. */
export function describeCoreConfig(config: CoreConfig): string {
  const fallbacks = config.fallbackModels?.length
    ? ` (fallback: ${config.fallbackModels.join(", ")})`
    : "";
  return [
    `language:     ${config.language}`,
    `debug:        ${config.debug}`,
    `autoStart:    ${config.autoStart}`,
    `runType:      ${config.runType} (${config.runType === "parallel" ? "per-chat isolated" : "shared/serial"})`,
    `replyTimeout: ${config.replyTimeoutSec}s`,
    `model:        ${config.model || "(pi default)"}${fallbacks}`,
    `sessionPool:  live<=${config.maxLiveSessions}, idle=${config.sessionIdleTtlSec}s, history<=${config.sessionHistoryLimit}, groupTurns=${config.groupHistoryTurns === -1 ? "all" : config.groupHistoryTurns === 0 ? "off" : config.groupHistoryTurns}, concurrency=${config.maxConcurrentTurns}`,
    `images:       max=${config.maxImagesPerMessage}, bytes<=${config.maxImageBytes}, mime=${config.allowedImageMimeTypes.join(",")}`,
  ].join("\n");
}

/** Core-only env overrides (channels layer their own FEISHU_* etc. on top). */
export function coreEnvOverrides(): Partial<CoreConfig> {
  const e = process.env;
  const out: Partial<CoreConfig> = {};
  if (e.FEISHU_LANGUAGE === "zh" || e.FEISHU_LANGUAGE === "en") out.language = e.FEISHU_LANGUAGE;
  if (e.FEISHU_DEBUG != null) out.debug = e.FEISHU_DEBUG === "1" || e.FEISHU_DEBUG === "true";
  if (e.FEISHU_AUTO_START != null) out.autoStart = e.FEISHU_AUTO_START === "1" || e.FEISHU_AUTO_START === "true";
  if (e.FEISHU_RUN_TYPE === "global" || e.FEISHU_RUN_TYPE === "parallel") out.runType = e.FEISHU_RUN_TYPE;
  if (e.FEISHU_REPLY_TIMEOUT_SEC != null) out.replyTimeoutSec = Number(e.FEISHU_REPLY_TIMEOUT_SEC) || 0;
  if (e.FEISHU_CARD_UPDATE_MS != null) out.replyUpdateMs = Number(e.FEISHU_CARD_UPDATE_MS) || 1000;
  if (e.FEISHU_MODEL != null) out.model = e.FEISHU_MODEL;
  if (e.FEISHU_FALLBACK_MODELS != null)
    out.fallbackModels = e.FEISHU_FALLBACK_MODELS.split(",").map((s) => s.trim()).filter(Boolean);
  if (e.FEISHU_SESSION_HISTORY_LIMIT != null)
    out.sessionHistoryLimit = Number(e.FEISHU_SESSION_HISTORY_LIMIT) || DEFAULT_CORE_CONFIG.sessionHistoryLimit;
  if (e.FEISHU_GROUP_HISTORY_TURNS != null) {
    const turns = Number(e.FEISHU_GROUP_HISTORY_TURNS);
    if (Number.isFinite(turns) && turns >= -1) out.groupHistoryTurns = Math.floor(turns);
  }
  if (e.FEISHU_MAX_LIVE_SESSIONS != null)
    out.maxLiveSessions = Number(e.FEISHU_MAX_LIVE_SESSIONS) || DEFAULT_CORE_CONFIG.maxLiveSessions;
  if (e.FEISHU_SESSION_IDLE_TTL_SEC != null)
    out.sessionIdleTtlSec = Number(e.FEISHU_SESSION_IDLE_TTL_SEC) || 0;
  if (e.FEISHU_MAX_CONCURRENT_TURNS != null)
    out.maxConcurrentTurns = Number(e.FEISHU_MAX_CONCURRENT_TURNS) || DEFAULT_CORE_CONFIG.maxConcurrentTurns;
  if (e.CIRCLE_ALLOWED_WRITE_PATHS != null)
    out.allowedWritePaths = e.CIRCLE_ALLOWED_WRITE_PATHS.split(",").map((s) => s.trim()).filter(Boolean);
  if (e.CIRCLE_PROTECTED_WRITE_PATHS != null)
    out.protectedWritePaths = e.CIRCLE_PROTECTED_WRITE_PATHS.split(",").map((s) => s.trim()).filter(Boolean);
  if (e.CIRCLE_PUBLIC_BASE_URL != null) out.publicBaseUrl = e.CIRCLE_PUBLIC_BASE_URL.trim();
  if (e.CIRCLE_DOWNLOAD_MIN_CHARS != null) {
    const minChars = Number(e.CIRCLE_DOWNLOAD_MIN_CHARS);
    if (Number.isFinite(minChars) && minChars >= 0) out.downloadMinChars = Math.floor(minChars);
  }
  return out;
}

export { DEFAULT_CORE_CONFIG };
