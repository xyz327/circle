import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DefaultPackageManager,
  SettingsManager,
  createAgentSessionServices,
  getAgentDir,
  loadSkills,
} from "@earendil-works/pi-coding-agent";
import { getModelRuntime, normalizeBindingToolsPolicy, resetPiRuntime, type BindingToolsPolicy } from "@circle/channel-core";
import { homeWorkspace } from "./paths.ts";

export interface PiPackageRow {
  source: string;
  scope: "user" | "project";
  installedPath?: string;
}

export interface PiModelInfo {
  provider: string;
  id: string;
  name?: string;
  reasoning?: boolean;
  contextWindow?: number;
}

export interface PiSkillItem {
  name: string;
  description: string;
  filePath: string;
  baseDir: string;
  disableModelInvocation: boolean;
  source: "global" | "project" | "package";
  content?: string;
}

export interface PiMcpServerItem {
  name: string;
  type: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
  exposure: "direct" | "codemode" | "deferred" | "hidden";
  description?: string;
}

export interface PiCustomModelConfig {
  id: string;
  name?: string;
  api?: string;
  baseUrl?: string;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  input?: ("text" | "image")[];
  headers?: Record<string, string>;
}

export interface PiCustomProviderConfig {
  id: string;
  name?: string;
  baseUrl?: string;
  apiKey?: string;
  api?: string;
  headers?: Record<string, string>;
  authHeader?: boolean;
  models?: PiCustomModelConfig[];
}

export interface PiToolItem {
  name: string;
  category: "read" | "mutating" | "custom";
  description: string;
  enabledByDefault: boolean;
}

export interface PiRuntimeSettings {
  defaultProvider?: string;
  defaultModel?: string;
  defaultThinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
  modelThinkingLevels?: Record<string, "off" | "minimal" | "low" | "medium" | "high">;
  defaultTools?: string[];
  /** Circle fallback when a Feishu binding has no tools.json. */
  defaultToolsPolicy?: BindingToolsPolicy;
  enabledModels?: string[];
  extensions?: string[];
  compaction?: {
    enabled?: boolean;
    reserveTokens?: number;
    keepRecentTokens?: number;
  };
  retry?: {
    enabled?: boolean;
    maxRetries?: number;
    baseDelayMs?: number;
  };
  cacheWarming?: "off" | "streaming" | "idle";
  shellPath?: string;
  quietStartup?: boolean | "header";
  rawJson?: string;
}

export interface PiRecommendedPackage {
  name: string;
  source: string;
  category: "troubleshooting" | "collaboration" | "observability" | "security";
  description: string;
  installed: boolean;
}

export const RECOMMENDED_TROUBLESHOOTING_PACKAGES: Array<Omit<PiRecommendedPackage, "installed">> = [
  {
    name: "pi-subagents",
    source: "npm:pi-subagents",
    category: "troubleshooting",
    description: "多智能体并行排查：主 Agent 派发只读子 Agent 并行查日志、查网络、查配置，汇总交叉验证。",
  },
  {
    name: "pi-web-access",
    source: "npm:pi-web-access",
    category: "troubleshooting",
    description: "线上报错与外部知识检索：实时检索报错堆栈、GitHub Issue、CVE 漏洞库与云服务状态。",
  },
  {
    name: "@juicesharp/rpiv-ask-user-question",
    source: "npm:@juicesharp/rpiv-ask-user-question",
    category: "collaboration",
    description: "问诊式结构化选择题：将二义性疑问转为结构化选项，在飞书/Console 中一键点选答复。",
  },
  {
    name: "@juicesharp/rpiv-todo",
    source: "npm:@juicesharp/rpiv-todo",
    category: "troubleshooting",
    description: "排查 SOP 状态看板：将复杂故障排查拆解为可视化 Todo 进度清单，长跑保活。",
  },
  {
    name: "@gotgenes/pi-permission-system",
    source: "npm:@gotgenes/pi-permission-system",
    category: "security",
    description: "细粒度权限管控：限制模型写入仅限于临时沙盒目录，防止意外修改业务代码。",
  },
  {
    name: "@langfuse/pi-observability-plugin",
    source: "npm:@langfuse/pi-observability-plugin",
    category: "observability",
    description: "排查全链路审计：记录所有排查命令执行与模型调用日志，沉淀 Oncall 复盘记录。",
  },
];

export interface PiSnapshot {
  agentDir: string;
  authPath: string;
  settingsPath: string;
  mcpPath: string;
  modelsJsonPath: string;
  modelsRawJson: string;
  modelsError?: string;
  credentials: Array<{ providerId: string; type: string }>;
  packages: PiPackageRow[];
  recommendedPackages: PiRecommendedPackage[];
  defaultProvider: string;
  defaultModel: string;
  defaultThinkingLevel: string;
  availableModels: PiModelInfo[];
  customProviders: PiCustomProviderConfig[];
  skills: PiSkillItem[];
  mcpServers: PiMcpServerItem[];
  tools: PiToolItem[];
  settings: PiRuntimeSettings;
}

export const PI_KNOWN_TOOLS: PiToolItem[] = [
  {
    name: "read",
    category: "read",
    description: "读取文件内容与元数据。属于只读安全白名单，无需审批，群聊可用。",
    enabledByDefault: true,
  },
  {
    name: "grep",
    category: "read",
    description: "基于正则或关键词搜索文件内容。只读权限，无需审批，群聊可用。",
    enabledByDefault: true,
  },
  {
    name: "find",
    category: "read",
    description: "Glob 模式快速搜索文件名。只读权限，无需审批，群聊可用。",
    enabledByDefault: true,
  },
  {
    name: "ls",
    category: "read",
    description: "列出目录结构与文件清单。只读权限，无需审批，群聊可用。",
    enabledByDefault: true,
  },
  {
    name: "bash",
    category: "mutating",
    description: "执行本地 Shell 命令行指令。属于变更类，飞书私聊需审批，群聊阻断。",
    enabledByDefault: true,
  },
  {
    name: "write",
    category: "mutating",
    description: "新建或完全覆写文件。排查助手默认隐藏；在处置模式下经审批卡片授权后方可执行。",
    enabledByDefault: false,
  },
  {
    name: "edit",
    category: "mutating",
    description: "基于代码 Diff 局部增量修改文件。排查助手默认隐藏；在处置模式下经审批卡片授权后方可执行。",
    enabledByDefault: false,
  },
  {
    name: "present_chart",
    category: "custom",
    description: "Circle 交互组件：向通道回复中渲染折线图/柱状图/饼图。",
    enabledByDefault: true,
  },
  {
    name: "present_table",
    category: "custom",
    description: "Circle 交互组件：向通道回复中渲染富数据表格。",
    enabledByDefault: true,
  },
];

function managers(): {
  agentDir: string;
  settings: SettingsManager;
  packages: DefaultPackageManager;
} {
  const agentDir = getAgentDir();
  const cwd = homeWorkspace();
  const settings = SettingsManager.create(cwd, agentDir, { projectTrusted: true });
  const packages = new DefaultPackageManager({ cwd, agentDir, settingsManager: settings });
  return { agentDir, settings, packages };
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function stripJsonComments(input: string): string {
  return input
    .replace(/"(?:\\.|[^"\\\\])*"|\/\/[^\n]*/g, (m) => (m[0] === "\"" ? m : ""))
    .replace(/"(?:\\.|[^"\\\\])*"|,(\s*[}\]])/g, (m, tail) => tail ?? (m[0] === "\"" ? m : ""));
}

export function loadModelsJson(agentDir: string): {
  path: string;
  providers: Record<string, PiCustomProviderConfig>;
  rawJson: string;
  parsedRoot: Record<string, unknown>;
  error?: string;
} {
  const path = join(agentDir, "models.json");
  if (!existsSync(path)) {
    return { path, providers: {}, rawJson: '{\n  "providers": {}\n}', parsedRoot: { providers: {} } };
  }
  let raw = "";
  try {
    raw = readFileSync(path, "utf-8");
    const clean = stripJsonComments(stripBom(raw));
    const parsed = JSON.parse(clean);
    const providers: Record<string, PiCustomProviderConfig> = {};
    if (parsed && typeof parsed === "object" && parsed.providers && typeof parsed.providers === "object") {
      for (const [id, cfg] of Object.entries(parsed.providers)) {
        if (cfg && typeof cfg === "object") {
          providers[id] = { id, ...(cfg as any) };
        }
      }
    }
    return {
      path,
      providers,
      rawJson: raw,
      parsedRoot: (parsed && typeof parsed === "object" ? parsed : { providers }) as Record<string, unknown>,
    };
  } catch (err: any) {
    return {
      path,
      providers: {},
      rawJson: raw || '{\n  "providers": {}\n}',
      parsedRoot: { providers: {} },
      error: err?.message || String(err),
    };
  }
}

export function saveModelsJson(
  agentDir: string,
  data: { providers: Record<string, unknown> } | string,
): void {
  const path = join(agentDir, "models.json");
  const content = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  writeFileSync(path, content, "utf-8");
}

function loadMcpFile(agentDir: string): { mcpServers: Record<string, Record<string, unknown>> } {
  const file = join(agentDir, "mcp.json");
  if (!existsSync(file)) return { mcpServers: {} };
  try {
    const raw = JSON.parse(readFileSync(file, "utf-8"));
    return { mcpServers: raw.mcpServers || {} };
  } catch {
    return { mcpServers: {} };
  }
}

function saveMcpFile(agentDir: string, data: { mcpServers: Record<string, Record<string, unknown>> }): void {
  const file = join(agentDir, "mcp.json");
  writeFileSync(file, JSON.stringify(data, null, 2), "utf-8");
}

function loadAuthFile(agentDir: string): Record<string, { type: string; key: string }> {
  const file = join(agentDir, "auth.json");
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return {};
  }
}

function saveAuthFile(agentDir: string, data: Record<string, { type: string; key: string }>): void {
  const file = join(agentDir, "auth.json");
  writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600, encoding: "utf-8" });
}

function syncCursorKeys(agentDir: string, apiKey: string): void {
  const file = join(agentDir, "provider-keys.json");
  try {
    let obj: any = {};
    if (existsSync(file)) {
      obj = JSON.parse(readFileSync(file, "utf-8"));
    }
    obj.cursor = {
      activeKeyName: "密钥 1",
      keys: [{ name: "密钥 1", apiKey }],
    };
    writeFileSync(file, JSON.stringify(obj, null, 2), "utf-8");
  } catch {}
}

export async function piSnapshot(): Promise<PiSnapshot> {
  const { agentDir, settings, packages } = managers();
  const runtime = await getModelRuntime();
  await createAgentSessionServices({
    cwd: homeWorkspace(),
    agentDir,
    modelRuntime: runtime,
    settingsManager: settings,
  });

  const credentials = (await runtime.listCredentials()).map((c) => ({
    providerId: c.providerId,
    type: c.type,
  }));
  const available = await runtime.getAvailable();

  // Load skills safely
  let skills: PiSkillItem[] = [];
  try {
    const loaded = loadSkills({ cwd: homeWorkspace(), agentDir, skillPaths: [], includeDefaults: true });
    skills = loaded.skills.map((s) => {
      let content = "";
      try {
        if (existsSync(s.filePath)) {
          content = readFileSync(s.filePath, "utf-8");
        }
      } catch {}
      const isGlobal = s.filePath.includes(join(agentDir, "skills"));
      const isPkg = s.filePath.includes("node_modules");
      return {
        name: s.name,
        description: s.description,
        filePath: s.filePath,
        baseDir: s.baseDir,
        disableModelInvocation: Boolean(s.disableModelInvocation),
        source: isGlobal ? "global" : isPkg ? "package" : "project",
        content,
      };
    });
  } catch {}

  // Load MCP servers
  const mcpData = loadMcpFile(agentDir);
  const mcpServers: PiMcpServerItem[] = Object.entries(mcpData.mcpServers).map(([name, cfg]) => ({
    name,
    type: (cfg.type as any) || (cfg.url ? "http" : "stdio"),
    command: typeof cfg.command === "string" ? cfg.command : undefined,
    args: Array.isArray(cfg.args) ? (cfg.args as string[]) : undefined,
    env: cfg.env && typeof cfg.env === "object" ? (cfg.env as Record<string, string>) : undefined,
    url: typeof cfg.url === "string" ? cfg.url : undefined,
    headers: cfg.headers && typeof cfg.headers === "object" ? (cfg.headers as Record<string, string>) : undefined,
    enabled: cfg.enabled !== false,
    exposure: ((cfg.exposure as any) || "codemode"),
    description: typeof cfg.description === "string" ? cfg.description : undefined,
  }));

  const packageRows: PiPackageRow[] = packages.listConfiguredPackages().map((p) => ({
    source: p.source,
    scope: p.scope,
    installedPath: p.installedPath,
  }));
  const installedSources = new Set(packageRows.map((p) => p.source));
  const recommendedPackages: PiRecommendedPackage[] = RECOMMENDED_TROUBLESHOOTING_PACKAGES.map((rec) => ({
    ...rec,
    installed: installedSources.has(rec.source) || installedSources.has(`npm:${rec.name}`),
  }));

  // Load custom providers from models.json
  const modelsInfo = loadModelsJson(agentDir);
  const customProviders: PiCustomProviderConfig[] = Object.values(modelsInfo.providers);

  // Load settings.json
  const settingsFile = join(agentDir, "settings.json");
  let rawJson = "{}";
  let parsedSettings: Record<string, unknown> = {};
  if (existsSync(settingsFile)) {
    try {
      rawJson = readFileSync(settingsFile, "utf-8");
      parsedSettings = JSON.parse(rawJson);
    } catch {}
  }

  const configuredDefaultTools = settings.getDefaultTools();
  const tools: PiToolItem[] = PI_KNOWN_TOOLS.map((t) => ({
    ...t,
    enabledByDefault: !configuredDefaultTools || configuredDefaultTools.length === 0
      ? true
      : configuredDefaultTools.includes(t.name),
  }));

  return {
    agentDir,
    authPath: join(agentDir, "auth.json"),
    settingsPath: settingsFile,
    mcpPath: join(agentDir, "mcp.json"),
    modelsJsonPath: modelsInfo.path,
    modelsRawJson: modelsInfo.rawJson,
    modelsError: modelsInfo.error,
    customProviders,
    credentials,
    packages: packageRows,
    recommendedPackages,
    defaultProvider: settings.getDefaultProvider() ?? "",
    defaultModel: settings.getDefaultModel() ?? "",
    defaultThinkingLevel: (parsedSettings.defaultThinkingLevel as string) ?? "medium",
    availableModels: available
      .map((m) => ({
        provider: String(m.provider),
        id: m.id,
        name: m.name || m.id,
        reasoning: Boolean(m.reasoning),
        contextWindow: m.contextWindow,
      }))
      .sort((a, b) => {
        if (a.provider !== b.provider) return a.provider.localeCompare(b.provider);
        return a.name.localeCompare(b.name);
      }),
    skills,
    mcpServers,
    tools,
    settings: {
      defaultProvider: settings.getDefaultProvider() ?? "",
      defaultModel: settings.getDefaultModel() ?? "",
      defaultThinkingLevel: (parsedSettings.defaultThinkingLevel as any) ?? "medium",
      modelThinkingLevels: (parsedSettings.modelThinkingLevels as any) ?? {},
      defaultTools: configuredDefaultTools,
      defaultToolsPolicy: normalizeBindingToolsPolicy(parsedSettings.defaultToolsPolicy),
      enabledModels: settings.getEnabledModels(),
      extensions: (parsedSettings.extensions as string[]) ?? [],
      compaction: (parsedSettings.compaction as any) ?? {},
      retry: (parsedSettings.retry as any) ?? {},
      cacheWarming: settings.getCacheWarmingMode(),
      shellPath: settings.getShellPath(),
      quietStartup: settings.getQuietStartup(),
      rawJson,
    },
  };
}

export async function piInstall(source: string, log?: (msg: string) => void): Promise<{ message: string }> {
  const spec = source.trim();
  if (!spec) throw new Error("missing package source");
  const { packages, settings } = managers();
  packages.setProgressCallback((ev) => {
    log?.(`${ev.action} ${ev.source}${ev.message ? `: ${ev.message}` : ""}`);
  });
  await packages.installAndPersist(spec);
  await settings.flush();
  resetPiRuntime();
  return { message: `installed ${spec}` };
}

export async function piRemove(source: string, log?: (msg: string) => void): Promise<{ message: string }> {
  const spec = source.trim();
  if (!spec) throw new Error("missing package source");
  const { packages, settings } = managers();
  packages.setProgressCallback((ev) => {
    log?.(`${ev.action} ${ev.source}${ev.message ? `: ${ev.message}` : ""}`);
  });
  const ok = await packages.removeAndPersist(spec);
  await settings.flush();
  if (!ok) throw new Error(`no matching package: ${spec}`);
  resetPiRuntime();
  return { message: `removed ${spec}` };
}

export async function piUpdateSettings(patch: Record<string, unknown>): Promise<{ message: string }> {
  const agentDir = getAgentDir();
  const settingsFile = join(agentDir, "settings.json");
  let current: Record<string, unknown> = {};
  if (existsSync(settingsFile)) {
    try {
      current = JSON.parse(readFileSync(settingsFile, "utf-8"));
    } catch {}
  }

  if (typeof patch.rawJson === "string") {
    try {
      current = JSON.parse(patch.rawJson);
    } catch (e: any) {
      throw new Error(`JSON 格式无效: ${e?.message || e}`);
    }
  } else {
    if (patch.defaultProvider !== undefined) current.defaultProvider = patch.defaultProvider;
    if (patch.defaultModel !== undefined) current.defaultModel = patch.defaultModel;
    if (patch.defaultThinkingLevel !== undefined) current.defaultThinkingLevel = patch.defaultThinkingLevel;
    if (patch.defaultTools !== undefined) current.defaultTools = patch.defaultTools;
    if (patch.defaultToolsPolicy !== undefined) {
      if (patch.defaultToolsPolicy === null) {
        delete current.defaultToolsPolicy;
      } else {
        const normalized = normalizeBindingToolsPolicy(patch.defaultToolsPolicy);
        if (!normalized) throw new Error("全局工具策略无效");
        current.defaultToolsPolicy = normalized;
      }
    }
    if (patch.enabledModels !== undefined) current.enabledModels = patch.enabledModels;
    if (patch.extensions !== undefined) current.extensions = patch.extensions;
    if (patch.compaction !== undefined) current.compaction = patch.compaction;
    if (patch.retry !== undefined) current.retry = patch.retry;
    if (patch.cacheWarming !== undefined) current.cacheWarming = patch.cacheWarming;
    if (patch.shellPath !== undefined) current.shellPath = patch.shellPath;
    if (patch.modelThinkingLevels !== undefined) current.modelThinkingLevels = patch.modelThinkingLevels;
  }

  writeFileSync(settingsFile, JSON.stringify(current, null, 2), "utf-8");
  resetPiRuntime();
  return { message: "已更新并保存 Pi 运行时配置" };
}

export async function piSetAuth(
  providerId: string,
  apiKey: string,
  type = "api_key",
): Promise<{ message: string }> {
  const pid = providerId.trim();
  const key = apiKey.trim();
  if (!pid) throw new Error("providerId 不能为空");
  if (!key) throw new Error("apiKey 不能为空");
  const agentDir = getAgentDir();
  const auth = loadAuthFile(agentDir);
  auth[pid] = { type, key };
  saveAuthFile(agentDir, auth);
  if (pid === "cursor") {
    syncCursorKeys(agentDir, key);
  }
  resetPiRuntime();
  return { message: `已保存 Provider [${pid}] 凭据` };
}

export async function piRemoveAuth(providerId: string): Promise<{ message: string }> {
  const pid = providerId.trim();
  if (!pid) throw new Error("providerId 不能为空");
  const agentDir = getAgentDir();
  const auth = loadAuthFile(agentDir);
  delete auth[pid];
  saveAuthFile(agentDir, auth);
  resetPiRuntime();
  return { message: `已移除 Provider [${pid}] 凭据` };
}

export async function piSaveSkill(
  name: string,
  content: string,
  description?: string,
  disableModelInvocation?: boolean,
): Promise<{ message: string }> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const agentDir = getAgentDir();
  const skillsDir = join(agentDir, "skills", trimmed);
  if (!existsSync(skillsDir)) {
    mkdirSync(skillsDir, { recursive: true });
  }
  const filePath = join(skillsDir, "SKILL.md");

  let body = content.trim();
  if (body.startsWith("---")) {
    const end = body.indexOf("---", 3);
    if (end !== -1) {
      body = body.slice(end + 3).trim();
    }
  }

  const lines = ["---", `name: ${trimmed}`];
  if (description) {
    lines.push(`description: ${JSON.stringify(description)}`);
  }
  if (disableModelInvocation !== undefined) {
    lines.push(`disable-model-invocation: ${disableModelInvocation}`);
  }
  lines.push("---", "", body);

  writeFileSync(filePath, lines.join("\n"), "utf-8");
  resetPiRuntime();
  return { message: `已保存技能 [${trimmed}]` };
}

export async function piRemoveSkill(name: string): Promise<{ message: string }> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const agentDir = getAgentDir();
  const dirPath = join(agentDir, "skills", trimmed);
  const filePath = join(agentDir, "skills", `${trimmed}.md`);
  let removed = false;
  if (existsSync(dirPath)) {
    rmSync(dirPath, { recursive: true, force: true });
    removed = true;
  }
  if (existsSync(filePath)) {
    rmSync(filePath, { force: true });
    removed = true;
  }
  if (!removed) throw new Error(`未找到技能 [${trimmed}]`);
  resetPiRuntime();
  return { message: `已删除技能 [${trimmed}]` };
}

export async function piToggleSkill(name: string, disableModelInvocation: boolean): Promise<{ message: string }> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const agentDir = getAgentDir();
  const skillFile = join(agentDir, "skills", trimmed, "SKILL.md");
  const singleFile = join(agentDir, "skills", `${trimmed}.md`);
  const target = existsSync(skillFile) ? skillFile : existsSync(singleFile) ? singleFile : null;
  if (!target) throw new Error(`未找到全局技能文件: [${trimmed}]`);

  let text = readFileSync(target, "utf-8");
  if (text.startsWith("---")) {
    const end = text.indexOf("---", 3);
    if (end !== -1) {
      const fm = text.slice(3, end);
      const rest = text.slice(end + 3);
      if (/disable-model-invocation:\s*(true|false)/i.test(fm)) {
        text = `---${fm.replace(/disable-model-invocation:\s*(true|false)/i, `disable-model-invocation: ${disableModelInvocation}`)}---${rest}`;
      } else {
        text = `---${fm.trimEnd()}\ndisable-model-invocation: ${disableModelInvocation}\n---${rest}`;
      }
    } else {
      text = `---\nname: ${trimmed}\ndisable-model-invocation: ${disableModelInvocation}\n---\n\n${text}`;
    }
  } else {
    text = `---\nname: ${trimmed}\ndisable-model-invocation: ${disableModelInvocation}\n---\n\n${text}`;
  }
  writeFileSync(target, text, "utf-8");
  resetPiRuntime();
  return { message: `已更新技能 [${trimmed}] 调用策略` };
}

export async function piSaveMcp(name: string, config: Record<string, unknown>): Promise<{ message: string }> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const agentDir = getAgentDir();
  const mcpData = loadMcpFile(agentDir);
  mcpData.mcpServers[trimmed] = config;
  saveMcpFile(agentDir, mcpData);
  resetPiRuntime();
  return { message: `已保存 MCP 服务 [${trimmed}]` };
}

export async function piToggleMcp(name: string, enabled: boolean): Promise<{ message: string }> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const agentDir = getAgentDir();
  const mcpData = loadMcpFile(agentDir);
  if (!mcpData.mcpServers[trimmed]) throw new Error(`未找到 MCP 服务: [${trimmed}]`);
  mcpData.mcpServers[trimmed].enabled = enabled;
  saveMcpFile(agentDir, mcpData);
  resetPiRuntime();
  return { message: `已${enabled ? "启用" : "停用"} MCP 服务 [${trimmed}]` };
}

export async function piRemoveMcp(name: string): Promise<{ message: string }> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const agentDir = getAgentDir();
  const mcpData = loadMcpFile(agentDir);
  if (!mcpData.mcpServers[trimmed]) throw new Error(`未找到 MCP 服务: [${trimmed}]`);
  delete mcpData.mcpServers[trimmed];
  saveMcpFile(agentDir, mcpData);
  resetPiRuntime();
  return { message: `已移除 MCP 服务 [${trimmed}]` };
}

export async function piSaveCustomProvider(provider: PiCustomProviderConfig): Promise<{ message: string }> {
  const pid = provider.id?.trim();
  if (!pid) throw new Error("Provider ID 不能为空");
  const agentDir = getAgentDir();
  const modelsData = loadModelsJson(agentDir);
  const providersObj = { ...modelsData.providers };

  const cleanProvider: Record<string, unknown> = {};
  if (provider.name?.trim()) cleanProvider.name = provider.name.trim();
  if (provider.baseUrl?.trim()) cleanProvider.baseUrl = provider.baseUrl.trim();
  if (provider.apiKey?.trim()) cleanProvider.apiKey = provider.apiKey.trim();
  if (provider.api?.trim()) cleanProvider.api = provider.api.trim();
  if (provider.headers && Object.keys(provider.headers).length > 0) cleanProvider.headers = provider.headers;
  if (provider.authHeader !== undefined) cleanProvider.authHeader = provider.authHeader;

  if (Array.isArray(provider.models) && provider.models.length > 0) {
    cleanProvider.models = provider.models.map((m) => {
      const cleanModel: Record<string, unknown> = {
        id: m.id.trim(),
      };
      if (m.name?.trim()) cleanModel.name = m.name.trim();
      if (m.api?.trim()) cleanModel.api = m.api.trim();
      if (m.baseUrl?.trim()) cleanModel.baseUrl = m.baseUrl.trim();
      if (m.reasoning !== undefined) cleanModel.reasoning = Boolean(m.reasoning);
      if (m.contextWindow) cleanModel.contextWindow = Number(m.contextWindow);
      if (m.maxTokens) cleanModel.maxTokens = Number(m.maxTokens);
      if (m.input && Array.isArray(m.input)) cleanModel.input = m.input;
      else cleanModel.input = ["text"];
      if (m.headers && Object.keys(m.headers).length > 0) cleanModel.headers = m.headers;
      return cleanModel;
    });
  }

  providersObj[pid] = cleanProvider as any;
  const rootObj = { ...modelsData.parsedRoot, providers: providersObj };
  saveModelsJson(agentDir, rootObj as any);

  if (provider.apiKey?.trim()) {
    try {
      const auth = loadAuthFile(agentDir);
      auth[pid] = { type: "api_key", key: provider.apiKey.trim() };
      saveAuthFile(agentDir, auth);
    } catch {}
  }

  resetPiRuntime();
  return { message: `已保存自定义 Provider [${pid}] 到 models.json` };
}

export async function piRemoveCustomProvider(providerId: string): Promise<{ message: string }> {
  const pid = providerId.trim();
  if (!pid) throw new Error("Provider ID 不能为空");
  const agentDir = getAgentDir();
  const modelsData = loadModelsJson(agentDir);
  const providersObj = { ...modelsData.providers };
  if (!providersObj[pid]) throw new Error(`未找到自定义 Provider: [${pid}]`);
  delete providersObj[pid];
  const rootObj = { ...modelsData.parsedRoot, providers: providersObj };
  saveModelsJson(agentDir, rootObj as any);

  try {
    const auth = loadAuthFile(agentDir);
    delete auth[pid];
    saveAuthFile(agentDir, auth);
  } catch {}

  resetPiRuntime();
  return { message: `已移除自定义 Provider [${pid}]` };
}

export async function piUpdateModelsJson(rawJson: string): Promise<{ message: string }> {
  let parsed: unknown;
  try {
    const clean = stripJsonComments(stripBom(rawJson));
    parsed = JSON.parse(clean);
  } catch (e: any) {
    throw new Error(`JSON 语法错误: ${e?.message || e}`);
  }
  if (!parsed || typeof parsed !== "object" || !("providers" in parsed)) {
    throw new Error('models.json 根节点必须包含 "providers" 对象');
  }

  const agentDir = getAgentDir();
  saveModelsJson(agentDir, JSON.stringify(parsed, null, 2));
  resetPiRuntime();
  return { message: "已更新并生效 models.json" };
}
