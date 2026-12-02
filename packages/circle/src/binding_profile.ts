import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeBindingToolsPolicy, type BindingToolsPolicy } from "@circle/channel-core";
import { defaultFeishuBindingProfileDir } from "@circle/channel-feishu";
import {
  type WorkspaceMcpServerItem,
  type WorkspacePiMcp,
  type WorkspaceSkillItem,
  scanDirForSkills,
  stripBom,
  stripJsonComments,
} from "./workspaces.ts";

export interface BindingProfileDetail {
  app: string;
  chatId: string;
  profilePath: string;
  exists: boolean;
  skills: WorkspaceSkillItem[];
  mcp: WorkspacePiMcp;
  toolsPolicy?: BindingToolsPolicy;
  systemPromptFile?: string;
}

export function resolveBindingProfilePath(app: string, chatId?: string, customDir?: string): string {
  if (customDir && customDir.trim()) return customDir.trim();
  return defaultFeishuBindingProfileDir(app, chatId);
}

export function loadBindingMcp(profilePath: string): WorkspacePiMcp {
  const file = join(profilePath, "mcp.json");
  if (!existsSync(file)) {
    return { exists: false, path: file, rawJson: "", servers: [], source: "pi" };
  }
  let raw = "";
  try {
    raw = readFileSync(file, "utf-8");
    const parsed = JSON.parse(stripJsonComments(stripBom(raw)));
    const mcpServers =
      parsed && typeof parsed === "object" && parsed.mcpServers && typeof parsed.mcpServers === "object"
        ? parsed.mcpServers
        : {};
    const servers: WorkspaceMcpServerItem[] = Object.entries(mcpServers).map(([name, cfg]: [string, any]) => ({
      name,
      type: cfg?.type || (cfg?.url ? "http" : "stdio"),
      command: typeof cfg?.command === "string" ? cfg.command : undefined,
      args: Array.isArray(cfg?.args) ? cfg.args : undefined,
      env: cfg?.env && typeof cfg.env === "object" ? cfg.env : undefined,
      url: typeof cfg?.url === "string" ? cfg.url : undefined,
      headers: cfg?.headers && typeof cfg.headers === "object" ? cfg.headers : undefined,
      enabled: cfg?.enabled !== false,
      exposure: cfg?.exposure,
      description: typeof cfg?.description === "string" ? cfg.description : undefined,
    }));
    return { exists: true, path: file, rawJson: raw, servers, source: "pi" };
  } catch (err: any) {
    return { exists: true, path: file, rawJson: raw, servers: [], source: "pi", error: err?.message || String(err) };
  }
}


export function loadBindingToolsPolicy(profilePath: string): BindingToolsPolicy | undefined {
  const file = join(profilePath, "tools.json");
  if (!existsSync(file)) return undefined;
  try {
    const raw = readFileSync(file, "utf-8");
    const parsed = JSON.parse(stripJsonComments(stripBom(raw)));
    return normalizeBindingToolsPolicy(parsed);
  } catch {
    return undefined;
  }
}

export function saveBindingToolsPolicy(
  app: string,
  chatId: string,
  policy: BindingToolsPolicy,
  customDir?: string,
): BindingProfileDetail {
  const profilePath = ensureBindingProfileDir(app, chatId, customDir);
  const file = join(profilePath, "tools.json");
  // Same normalization the global default gets, so a hand-written or stale
  // value cannot widen access and every tools.json reads the same way.
  const normalized = normalizeBindingToolsPolicy(policy);
  if (!normalized && Object.keys(policy).length > 0) {
    throw new Error("工具策略无效：未知或非法的字段值");
  }
  writeFileSync(file, JSON.stringify(normalized ?? {}, null, 2) + "\n", "utf8");
  return inspectBindingProfile(app, chatId, customDir);
}

export function inspectBindingProfile(app: string, chatId?: string, customDir?: string): BindingProfileDetail {
  const trimmedApp = app.trim();
  const trimmedChat = (chatId ?? "").trim();
  const profilePath = resolveBindingProfilePath(trimmedApp, trimmedChat, customDir);
  const exists = existsSync(profilePath);

  const skills: WorkspaceSkillItem[] = [];
  const seen = new Set<string>();
  if (exists) {
    scanDirForSkills(join(profilePath, "skills"), skills, seen);
  }

  const mcp = loadBindingMcp(profilePath);
  const toolsPolicy = loadBindingToolsPolicy(profilePath);

  let systemPromptFile: string | undefined;
  const promptFile = join(profilePath, "system-prompt.md");
  if (existsSync(promptFile)) {
    try {
      systemPromptFile = readFileSync(promptFile, "utf-8");
    } catch {}
  }

  return {
    app: trimmedApp,
    chatId: trimmedChat,
    profilePath,
    exists,
    skills,
    mcp,
    toolsPolicy,
    systemPromptFile,
  };
}

export function ensureBindingProfileDir(app: string, chatId?: string, customDir?: string): string {
  const profilePath = resolveBindingProfilePath(app, chatId, customDir);
  mkdirSync(join(profilePath, "skills"), { recursive: true });
  return profilePath;
}

export function saveBindingMcp(
  app: string,
  chatId: string,
  name: string,
  config: Record<string, unknown>,
  customDir?: string,
): BindingProfileDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const profilePath = ensureBindingProfileDir(app, chatId, customDir);
  const file = join(profilePath, "mcp.json");

  let currentServers: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      const raw = JSON.parse(stripJsonComments(stripBom(readFileSync(file, "utf-8"))));
      if (raw && typeof raw === "object" && raw.mcpServers && typeof raw.mcpServers === "object") {
        currentServers = { ...raw.mcpServers };
      }
    } catch {}
  }
  currentServers[trimmed] = config;
  writeFileSync(file, JSON.stringify({ mcpServers: currentServers }, null, 2) + "\n", "utf8");
  return inspectBindingProfile(app, chatId, customDir);
}

export function toggleBindingMcp(
  app: string,
  chatId: string,
  name: string,
  enabled: boolean,
  customDir?: string,
): BindingProfileDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const profilePath = ensureBindingProfileDir(app, chatId, customDir);
  const file = join(profilePath, "mcp.json");
  if (!existsSync(file)) throw new Error("未找到 mcp.json 配置文件");

  const raw = JSON.parse(stripJsonComments(stripBom(readFileSync(file, "utf-8"))));
  if (!raw.mcpServers || !raw.mcpServers[trimmed]) {
    throw new Error(`未找到 MCP 服务: [${trimmed}]`);
  }
  raw.mcpServers[trimmed].enabled = enabled;
  writeFileSync(file, JSON.stringify(raw, null, 2) + "\n", "utf8");
  return inspectBindingProfile(app, chatId, customDir);
}

export function removeBindingMcp(
  app: string,
  chatId: string,
  name: string,
  customDir?: string,
): BindingProfileDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const profilePath = ensureBindingProfileDir(app, chatId, customDir);
  const file = join(profilePath, "mcp.json");
  if (!existsSync(file)) return inspectBindingProfile(app, chatId, customDir);

  const raw = JSON.parse(stripJsonComments(stripBom(readFileSync(file, "utf-8"))));
  if (raw.mcpServers && raw.mcpServers[trimmed]) {
    delete raw.mcpServers[trimmed];
    writeFileSync(file, JSON.stringify(raw, null, 2) + "\n", "utf8");
  }
  return inspectBindingProfile(app, chatId, customDir);
}

export function saveBindingSkill(
  app: string,
  chatId: string,
  name: string,
  content: string,
  description?: string,
  disableModelInvocation?: boolean,
  customDir?: string,
): BindingProfileDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const profilePath = ensureBindingProfileDir(app, chatId, customDir);

  const skillDir = join(profilePath, "skills", trimmed);
  mkdirSync(skillDir, { recursive: true });
  const filePath = join(skillDir, "SKILL.md");

  let body = content.trim();
  if (body.startsWith("---")) {
    const end = body.indexOf("\n---", 3);
    if (end !== -1) {
      body = body.slice(end + 4).trim();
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

  writeFileSync(filePath, lines.join("\n") + "\n", "utf8");
  return inspectBindingProfile(app, chatId, customDir);
}

export function removeBindingSkill(
  app: string,
  chatId: string,
  name: string,
  customDir?: string,
): BindingProfileDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const profilePath = ensureBindingProfileDir(app, chatId, customDir);

  const skillDir = join(profilePath, "skills", trimmed);
  if (existsSync(skillDir)) {
    rmSync(skillDir, { recursive: true, force: true });
  }
  const singleFile = join(profilePath, "skills", `${trimmed}.md`);
  if (existsSync(singleFile)) {
    rmSync(singleFile, { force: true });
  }
  return inspectBindingProfile(app, chatId, customDir);
}

export function toggleBindingSkill(
  app: string,
  chatId: string,
  name: string,
  disableModelInvocation: boolean,
  customDir?: string,
): BindingProfileDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const profilePath = ensureBindingProfileDir(app, chatId, customDir);

  const skillDir = join(profilePath, "skills", trimmed);
  const filePath = existsSync(join(skillDir, "SKILL.md"))
    ? join(skillDir, "SKILL.md")
    : join(profilePath, "skills", `${trimmed}.md`);

  if (!existsSync(filePath)) {
    throw new Error(`未找到技能文件: [${trimmed}]`);
  }

  const raw = readFileSync(filePath, "utf-8");
  let header = "";
  let body = raw;

  if (raw.startsWith("---")) {
    const end = raw.indexOf("\n---", 3);
    if (end !== -1) {
      header = raw.slice(3, end);
      body = raw.slice(end + 4).trim();
    }
  }

  const headerLines = header
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("disable-model-invocation:"));

  headerLines.push(`disable-model-invocation: ${disableModelInvocation}`);

  const output = ["---", ...headerLines, "---", "", body].join("\n") + "\n";
  writeFileSync(filePath, output, "utf-8");

  return inspectBindingProfile(app, chatId, customDir);
}
