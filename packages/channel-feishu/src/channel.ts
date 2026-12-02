import type {
  AskQuestionParams,
  AskQuestionResult,
  Channel,
  DebugLogger,
  IncomingMessage,
  Reply,
  ReplyTarget,
  SessionOrigin,
} from "@circle/channel-core";
import { FeishuBridge, type FeishuHealthStatus } from "./bridge.ts";
import { appReady, boundFallbackModels, boundModel, boundProfileDir, boundSystemPrompt, boundToolsPolicy, boundWorkspace } from "./config.ts";
import { FeishuReply } from "./reply.ts";
import type { FeishuAppConfig, FeishuConfig } from "./types.ts";

export interface FeishuChannelDeps {
  config: FeishuConfig;
  logger: DebugLogger;
}

export interface FeishuAppHealth extends FeishuHealthStatus {
  id: string;
  name: string;
}

export interface FeishuChatSummary {
  id: string;
  name: string;
  avatar?: string;
  description?: string;
  app: string;
}

export interface FeishuEntityResolved {
  id: string;
  name?: string;
  kind: "dm" | "group";
}

/**
 * One Feishu channel, one connection per enabled app.
 * Replies go back through the bridge that received the message.
 */
export class FeishuChannel implements Channel {
  readonly name = "feishu";
  private bridges = new Map<string, FeishuBridge>();
  private messageHandler: ((msg: IncomingMessage, target: ReplyTarget) => void) | null = null;
  private deps: FeishuChannelDeps;

  constructor(deps: FeishuChannelDeps) {
    this.deps = deps;
  }

  get isRunning(): boolean {
    for (const bridge of this.bridges.values()) {
      if (bridge.isRunning) return true;
    }
    return false;
  }

  getHealth(): { apps: FeishuAppHealth[] } {
    const apps: FeishuAppHealth[] = [];
    for (const app of this.deps.config.apps) {
      const bridge = this.bridges.get(app.id);
      const health = bridge?.getHealth() ?? { state: "disconnected" as const };
      apps.push({ id: app.id, name: app.name, ...health });
    }
    return { apps };
  }

  onMessage(cb: (msg: IncomingMessage, target: ReplyTarget) => void): void {
    this.messageHandler = cb;
  }

  async start(): Promise<void> {
    const targets = this.deps.config.apps.filter(appReady);
    if (targets.length === 0) return;
    const failures: string[] = [];
    for (const app of targets) {
      const bridge = this.bridgeForApp(app);
      this.bridges.set(app.id, bridge);
      try {
        await bridge.start();
      } catch (err) {
        failures.push(`${app.id}: ${String(err)}`);
        this.deps.logger.log("app start failed", { app: app.id, err: String(err) });
      }
    }
    if (![...this.bridges.values()].some((bridge) => bridge.isRunning)) {
      throw new Error(failures.join("; ") || "no feishu app connected");
    }
  }

  stop(): void {
    for (const bridge of this.bridges.values()) bridge.stop();
    this.bridges.clear();
  }

  async createReply(target: ReplyTarget, cancel?: () => void): Promise<Reply> {
    const bridge = this.requireBridge(target.app);
    return new FeishuReply(bridge, target, cancel);
  }

  async resumeReply(target: ReplyTarget, handle: string, cancel?: () => void): Promise<Reply | null> {
    const bridge = this.bridgeForTarget(target.app);
    if (!bridge || !(await bridge.cardExists(handle))) return null;
    await bridge.reactResume(target.messageId);
    return FeishuReply.resume(bridge, target, handle, cancel);
  }

  async requestApproval(target: ReplyTarget, toolName: string, args: unknown, signal?: AbortSignal): Promise<boolean> {
    const bridge = target.app ? this.bridges.get(target.app) : undefined;
    if (!bridge) return false;
    return bridge.requestApproval(target, toolName, args, signal);
  }

  async requestQuestion(target: ReplyTarget, params: AskQuestionParams, signal?: AbortSignal): Promise<AskQuestionResult> {
    const bridge = target.app ? this.bridges.get(target.app) : undefined;
    if (!bridge) return { cancelled: true, reason: "No bridge available for target app" };
    return bridge.requestQuestion(target, params, signal);
  }

  async listChats(appId?: string): Promise<FeishuChatSummary[]> {
    const results: FeishuChatSummary[] = [];
    const seen = new Set<string>();
    const appsToQuery = appId
      ? this.deps.config.apps.filter((a) => a.id === appId)
      : this.deps.config.apps;

    for (const app of appsToQuery) {
      const bridge = this.bridges.get(app.id) ?? this.bridgeForApp(app);
      const list = await bridge.listChats();
      for (const item of list) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          results.push({ ...item, app: app.id });
        }
      }
    }
    return results;
  }

  async resolveEntity(id: string, appId?: string): Promise<FeishuEntityResolved | undefined> {
    if (appId) {
      const bridge = this.bridges.get(appId) ?? (
        this.deps.config.apps.some((a) => a.id === appId)
          ? this.bridgeForApp(this.deps.config.apps.find((a) => a.id === appId)!)
          : undefined
      );
      if (!bridge) return undefined;
      const res = await bridge.resolveEntity(id);
      return res ? { id, ...res } : undefined;
    }
    for (const bridge of this.bridges.values()) {
      const res = await bridge.resolveEntity(id);
      if (res?.name) return { id, ...res };
    }
    // If not found in running bridges, try with configured apps
    for (const app of this.deps.config.apps) {
      if (this.bridges.has(app.id)) continue;
      const bridge = this.bridgeForApp(app);
      const res = await bridge.resolveEntity(id);
      if (res?.name) return { id, ...res };
    }
    return undefined;
  }

  private bridgeForTarget(appId: string | undefined): FeishuBridge | undefined {
    if (!appId) return undefined;
    const existing = this.bridges.get(appId);
    if (existing) return existing;
    const app = this.deps.config.apps.find((item) => item.id === appId);
    if (!app || !appReady(app)) return undefined;
    const bridge = this.bridgeForApp(app);
    this.bridges.set(app.id, bridge);
    return bridge;
  }

  private bridgeForApp(app: FeishuAppConfig): FeishuBridge {
    return new FeishuBridge({
      config: this.deps.config,
      app,
      logger: this.deps.logger,
      onMessage: (msg) => this.deliver(app, msg),
    });
  }

  private deliver(app: FeishuAppConfig, msg: IncomingMessage): void {
    const workspaceId = boundWorkspace(this.deps.config, app.id, msg.chatId);
    const systemPrompt = boundSystemPrompt(this.deps.config, app.id, msg.chatId);
    const profileDir = boundProfileDir(this.deps.config, app.id, msg.chatId);
    const toolsPolicy = boundToolsPolicy(this.deps.config, app.id, msg.chatId);
    const model = boundModel(this.deps.config, app.id, msg.chatId);
    const fallbackModels = boundFallbackModels(this.deps.config, app.id, msg.chatId);
    const from: SessionOrigin | undefined = msg.from ? { ...msg.from, app: app.id } : undefined;
    const stamped: IncomingMessage = {
      ...msg,
      app: app.id,
      from,
      ...(workspaceId ? { workspaceId } : {}),
      ...(systemPrompt ? { systemPrompt } : {}),
      ...(toolsPolicy ? { toolsPolicy } : {}),
      ...(model ? { model } : {}),
      ...(fallbackModels && fallbackModels.length > 0 ? { fallbackModels } : {}),
      profileDir,
    };
    const target: ReplyTarget = {
      chatId: msg.chatId,
      messageId: msg.messageId,
      threadId: msg.threadId,
      app: app.id,
    };
    this.messageHandler?.(stamped, target);
  }

  private requireBridge(app: string | undefined): FeishuBridge {
    if (app) {
      const bridge = this.bridges.get(app);
      if (bridge) return bridge;
    }
    if (this.bridges.size === 1) return [...this.bridges.values()][0]!;
    throw new Error(`no feishu bridge for app ${app ?? ""}`);
  }
}
