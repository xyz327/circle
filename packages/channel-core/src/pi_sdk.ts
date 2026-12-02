/**
 * Pi SDK adapter. Same ~/.pi/agent as the `pi` CLI (auth, packages, extensions).
 * Uses createAgentSessionServices so extension providers (e.g. cursor) register
 * before the session picks a model — matching what the TUI does, without spawning `pi`.
 */
import { copyFileSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentSession,
  compact,
  createAgentSessionFromServices,
  createAgentSessionServices,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  getAgentDir,
  ModelRuntime,
  resolveCliModel,
  SessionManager,
  SettingsManager,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { presentTools } from "./present_tools.ts";
import { trimContextHistory, type ContextMessageLike } from "./context_window.ts";
import { createAskUserQuestionTool } from "./question_tool.ts";
import type { AskQuestionParams, AskQuestionResult } from "./channel.ts";

export type { AgentSession };
export { resolveCliModel };

export const READ_TOOLS = ["read", "grep", "find"] as const;
export const MUTATING_TOOLS = ["write", "edit", "bash"] as const;
export const GROUP_ALLOWED_TOOLS = ["read", "grep", "find", "bash", "codemode"] as const;
export const TRIAGE_ALLOWED_TOOLS = ["read", "grep", "find", "ls", "bash", "codemode"] as const;

export const DEFAULT_TRIAGE_SYSTEM_PROMPT = `你是一名专职线上问题排查与诊断助手（Troubleshooting Assistant）。
执行准则：
1. 【只读排查为先】：你的首要任务是借助只读命令、日志检索、调用链分析与系统探针深入排查故障根因。
2. 【弱化写入心智】：除非 Operator 明确发出修改指令或当前已切换至处置模式，严禁主动尝试写文件、修改业务代码或变更系统配置。
3. 【推演验证闭环】：遇到异常现象时提出明确假设并设计无副作用的验证步骤，优先提供结构化排查结论、关键证据链与下一步排查建议。
4. 【主动问询确认】：当排查方向存在分支或需要人工确认现场信息时，调用 ask_user_question 工具向用户发起结构化问询。`;

export const TROUBLESHOOTING_COMPACTION_INSTRUCTIONS = `你是一名线上故障排查专家。请以【故障排查复盘】的专业视角生成上下文压缩摘要，重点保留以下四要素：
1. 【故障现象与影响面】：用户反馈的异常表现、受影响系统/模块、异常发生时间点。
2. 【已排除的假设与原因】：排查过程中已被验证不成立的可能原因、已验证正常的链路或配置（防止后续轮次重复验证）。
3. 【已确认的关键线索与异常证据】：报错日志片段、异常指标数据、异常进程/配置、相关调用链追踪 ID（TraceID）。
4. 【当前排查进度与下一步建议】：尚未完成验证的推测、已制定的下一步探针计划。
避免保留大量无意义的原始命令冗余输出，仅提取支撑排查结论的证据链。`;

let runtimePromise: Promise<ModelRuntime> | null = null;

/**
 * Cached runtime for Console/Pi admin reads (credentials, model list).
 * Conversations must not use this — see createConversation.
 */
export function getModelRuntime(): Promise<ModelRuntime> {
  if (!runtimePromise) {
    const agentDir = getAgentDir();
    runtimePromise = ModelRuntime.create({
      authPath: `${agentDir}/auth.json`,
      modelsPath: `${agentDir}/models.json`,
    });
  }
  return runtimePromise;
}

/** Drop the cached runtime after `pi install` so the next session reloads providers. */
export function resetPiRuntime(): void {
  runtimePromise = null;
}

export interface CreateConversationOptions {
  cwd: string;
  sessionFile?: string;
  model?: string;
  hostModel?: unknown;
  /** Allowlist of built-in tool names. Groups get read-class only. */
  tools?: string[];
  onToolCall?: (toolName: string, args: unknown) => Promise<{ block: boolean; reason?: string } | void>;
  /** Optional interactive questionnaire handler (e.g. Feishu card button questionnaire) */
  onAskUserQuestion?: (params: AskQuestionParams) => Promise<AskQuestionResult>;
  /** Optional system prompt or addendum injected on top of discovered system prompts. */
  appendSystemPrompt?: string | string[];
  /** Optional additional skill directories for this session (e.g. binding private skills) */
  additionalSkillPaths?: string[];
  /** Optional private MCP servers to register for this session */
  mcpServers?: Record<string, unknown>;
  /** Optional denylist of tool names or patterns to disable */
  excludeTools?: string[];
  /**
   * Keep only this many earlier user turns in the model context (plus the
   * current prompt). Used for group chats so one session does not replay the
   * whole group history. 0 / undefined = no trimming.
   */
  historyTurns?: number;
}

/**
 * Build a headless AgentSession for one channel conversation.
 * Loads ~/.pi/agent packages/extensions into ModelRuntime before model selection.
 *
 * Each conversation gets its own ModelRuntime. Cursor's provider registration is
 * per-runtime; sharing one process-wide runtime lets sibling sessions steal the
 * active Cursor binding and fail mid-turn with ownership errors.
 */
export async function createConversation(opts: CreateConversationOptions): Promise<AgentSession> {
  const agentDir = getAgentDir();

  // Auto-bridge root .mcp.json to .pi/mcp.json if missing so Pi SDK native MCP loader picks it up
  const piMcpPath = join(opts.cwd, ".pi", "mcp.json");
  const rootMcpPath = join(opts.cwd, ".mcp.json");
  if (!existsSync(piMcpPath) && existsSync(rootMcpPath)) {
    try {
      mkdirSync(join(opts.cwd, ".pi"), { recursive: true });
      try {
        symlinkSync("../.mcp.json", piMcpPath);
      } catch {
        copyFileSync(rootMcpPath, piMcpPath);
      }
    } catch {}
  }
  const onToolCall = opts.onToolCall;
  const modelRuntime = await ModelRuntime.create({
    authPath: `${agentDir}/auth.json`,
    modelsPath: `${agentDir}/models.json`,
  });
  const appendPrompts: string[] = [DEFAULT_TRIAGE_SYSTEM_PROMPT];
  if (typeof opts.appendSystemPrompt === "string" && opts.appendSystemPrompt.trim()) {
    appendPrompts.push(opts.appendSystemPrompt.trim());
  } else if (Array.isArray(opts.appendSystemPrompt)) {
    for (const p of opts.appendSystemPrompt) {
      if (typeof p === "string" && p.trim()) appendPrompts.push(p.trim());
    }
  }

  const extensionFactories: Array<(pi: ExtensionAPI) => void> = [];

  // Phase 3: QuickJS Codemode for local log filtering and scriptable probe execution
  extensionFactories.push(createCodemodeExtension());
  // Built-in MCP and tool-search extensions are CLI defaults, not auto-loaded by SDK services
  extensionFactories.push(createToolSearchExtension());
  extensionFactories.push(createMcpExtension());

  // Phase 3: Compaction hook with dedicated troubleshooting post-mortem instructions
  extensionFactories.push((pi: ExtensionAPI) => {
    pi.on("session_before_compact", async (event) => {
      try {
        const model = (event.preparation as any).model;
        if (!model) return;
        const result = await compact(
          event.preparation,
          model,
          undefined,
          undefined,
          TROUBLESHOOTING_COMPACTION_INSTRUCTIONS,
          event.signal,
        );
        return { compaction: result };
      } catch {
        // Fall back to default compaction on unexpected model/network issue
      }
    });
  });

  if (onToolCall) {
    extensionFactories.push((pi: ExtensionAPI) => {
      pi.on("tool_call", async (event) => {
        const result = await onToolCall(event.toolName, "input" in event ? event.input : undefined);
        if (result?.block) return { block: true, reason: result.reason };
      });
    });
  }

  // Group chats share one session across operators; cap what the model replays.
  // -1 = unlimited (trimming disabled); 0 = off (keep current prompt only); >0 = keep current + N prior turns.
  const historyTurns = opts.historyTurns ?? -1;
  if (historyTurns >= 0) {
    extensionFactories.push((pi: ExtensionAPI) => {
      pi.on("context", (event) => {
        const trimmed = trimContextHistory(event.messages as ContextMessageLike[], historyTurns);
        if (!trimmed) return;
        return { messages: trimmed as typeof event.messages };
      });
    });
  }
  if (opts.mcpServers && typeof opts.mcpServers === "object") {
    const servers = opts.mcpServers;
    extensionFactories.push((pi: ExtensionAPI) => {
      for (const [name, config] of Object.entries(servers)) {
        if (!name || !config || typeof config !== "object") continue;
        try {
          pi.registerMcpServer(name, config as any);
        } catch {
          // ignore duplicate / invalid config
        }
      }
    });
  }

  const additionalSkillPaths = Array.isArray(opts.additionalSkillPaths) && opts.additionalSkillPaths.length > 0
    ? opts.additionalSkillPaths.filter((p) => typeof p === "string" && p.trim())
    : undefined;

  const services = await createAgentSessionServices({
    cwd: opts.cwd,
    agentDir,
    modelRuntime,
    settingsManager: SettingsManager.create(opts.cwd, agentDir, { projectTrusted: true }),
    resourceLoaderOptions: {
      appendSystemPromptOverride: appendPrompts.length > 0
        ? (base) => [...base, ...appendPrompts]
        : undefined,
      additionalSkillPaths,
      extensionFactories: extensionFactories.length > 0 ? extensionFactories : undefined,
    },
  });

  let model: Parameters<typeof createAgentSessionFromServices>[0]["model"];
  if (opts.model) {
    const resolved = resolveCliModel({ cliModel: opts.model, modelRuntime: services.modelRuntime });
    if (resolved.error) throw new Error(resolved.error);
    model = resolved.model;
  } else if (opts.hostModel) {
    model = opts.hostModel as typeof model;
  }

  const sessionManager = opts.sessionFile
    ? SessionManager.open(opts.sessionFile)
    : SessionManager.create(opts.cwd);

  const customTools: any[] = [...presentTools];
  if (opts.onAskUserQuestion) {
    customTools.push(createAskUserQuestionTool(opts.onAskUserQuestion));
  }

  const { session } = await createAgentSessionFromServices({
    services,
    sessionManager,
    model,
    customTools,
    tools: opts.tools ? [...opts.tools] : undefined,
    excludeTools: opts.excludeTools ? [...opts.excludeTools] : undefined,
  });
  await session.bindExtensions({});
  return session;
}
