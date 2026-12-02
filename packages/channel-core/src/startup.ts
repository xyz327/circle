import { join } from "node:path";
import type { Channel } from "./channel.ts";
import { describeCoreConfig, type ChannelConfigAPI } from "./config.ts";
import { createT, loadChannelDicts, type Translate } from "./i18n.ts";
import { DebugLogger } from "./logger.ts";
import type { Runner, RunnerDeps, WorkspaceResolver } from "./runner/base.ts";
import { GlobalRunner } from "./runner/global.ts";
import { ParallelRunner } from "./runner/parallel.ts";
import type { CoreConfig } from "./types.ts";

export interface ConfigEditContext<C extends CoreConfig> {
  config: C;
  t: Translate;
  reload(cwd: string): void;
  save(config: C, scope: "project" | "global", cwd: string): string;
}

/**
 * Everything a concrete channel supplies. Transport + config; core owns runner
 * selection, inbound wiring, and lifecycle. No Pi extension host.
 */
export interface ChannelPlugin<C extends CoreConfig = CoreConfig> {
  name: string;
  i18nDir: string;
  config: ChannelConfigAPI<C>;
  isConfigured(config: C): boolean;
  describeConfig(config: C): string;
  createChannel(deps: { config: C; logger: DebugLogger }): Channel;
}

export interface BootedChannel<C extends CoreConfig = CoreConfig> {
  start(): Promise<string>;
  stop(): string;
  reload(): void;
  getChannel(): Channel | null;
  getRunner(): Runner | null;
  getLogger(): DebugLogger;
  describe(): string;
  readonly config: C;
}

interface State<C extends CoreConfig> {
  cwd: string;
  config: C;
  logger: DebugLogger;
  channel: Channel | null;
  runner: Runner | null;
}

const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

function fallbackWorkspaces(cwd: string): WorkspaceResolver {
  return {
    defaultId: "home",
    pathOf() {
      return cwd;
    },
  };
}

export function bootChannel<C extends CoreConfig>(
  plugin: ChannelPlugin<C>,
  opts: { cwd: string; stateDir?: string; stdio?: Channel; workspaces?: WorkspaceResolver },
): BootedChannel<C> {
  const stateDir = opts.stateDir ?? plugin.config.stateDir;
  const cwd = opts.cwd;
  const config = plugin.config.load(cwd);
  const state: State<C> = {
    cwd,
    config,
    logger: new DebugLogger(config.debug, stateDir),
    channel: null,
    runner: null,
  };
  let t: Translate = createT(config.language, loadChannelDicts(plugin.i18nDir));

  function reload(): void {
    state.config = plugin.config.load(state.cwd);
    state.logger.enabled = state.config.debug;
    t = createT(state.config.language, loadChannelDicts(plugin.i18nDir));
  }

  function logReturn(msg: string): string {
    state.logger.log(msg);
    return msg;
  }

  async function start(): Promise<string> {
    if (state.runner) return logReturn(t("bridge.alreadyRunning"));

    const channel = plugin.createChannel({ config: state.config, logger: state.logger });
    const deps: RunnerDeps = {
      config: state.config,
      logger: state.logger,
      cwd: state.cwd,
      stateDir,
      channel,
      stdio: opts.stdio,
      approvalTimeoutMs: APPROVAL_TIMEOUT_MS,
      workspaces: opts.workspaces ?? fallbackWorkspaces(state.cwd),
    };
    const runner: Runner =
      state.config.runType === "global" ? new GlobalRunner(deps) : new ParallelRunner(deps);

    channel.onMessage((msg, target) => runner.enqueue(msg, target));
    opts.stdio?.onMessage((msg, target) => runner.enqueue(msg, target));
    if (opts.stdio) await opts.stdio.start();

    state.channel = channel;
    state.runner = runner;

    if (!plugin.isConfigured(state.config)) {
      await runner.recover();
      return logReturn(t("bridge.notConfigured", { path: plugin.config.globalPath }));
    }

    try {
      await channel.start();
      void runner.recover().catch((err) => state.logger.log("recover turns failed", String(err)));
      return logReturn(t("bridge.started"));
    } catch (err) {
      state.logger.log("startBridge error", String(err));
      return logReturn(t("bridge.startFailed", { err: String(err) }));
    }
  }

  function stop(): string {
    const running = Boolean(state.channel?.isRunning);
    state.channel?.stop();
    state.runner?.stopAll();
    state.channel = null;
    state.runner = null;
    return running ? t("bridge.stopped") : t("bridge.notRunning");
  }

  return {
    start,
    stop,
    reload,
    getChannel: () => state.channel,
    getRunner: () => state.runner,
    getLogger: () => state.logger,
    describe: () => `${plugin.describeConfig(state.config)}\n${describeCoreConfig(state.config)}`,
    get config() {
      return state.config;
    },
  };
}

// Keep path join available for plugins that stored logs next to the agent dir.
export function defaultPluginStateDir(pluginName: string): string {
  return join(stateRootFallback(), pluginName);
}

function stateRootFallback(): string {
  return process.env.CIRCLE_STATE_DIR || join(process.env.HOME || ".", ".circle");
}
