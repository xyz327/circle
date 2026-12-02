import type { WorkspaceResolver } from "@circle/channel-core";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { homeWorkspace, stateRoot } from "./paths.ts";

export const HOME_WORKSPACE_ID = "home";

export interface WorkspaceSummary {
  exists: boolean;
  isGit: boolean;
  hasCircleConfig: boolean;
  hasPiSettings: boolean;
  hasPiMcp: boolean;
  hasAgentsMd: boolean;
  skillsCount: number;
  mcpCount: number;
}

export interface Workspace {
  id: string;
  name: string;
  path: string;
  summary?: WorkspaceSummary;
}

export interface WorkspaceCatalog {
  defaultId: string;
  workspaces: Workspace[];
}

export interface WorkspaceCircleConfig {
  exists: boolean;
  path: string;
  rawJson: string;
  parsed: Record<string, unknown>;
  error?: string;
}

export interface WorkspacePiSettings {
  exists: boolean;
  path: string;
  rawJson: string;
  parsed: Record<string, unknown>;
  error?: string;
}

export interface WorkspaceMcpServerItem {
  name: string;
  type: "stdio" | "http" | "sse";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
  exposure?: "direct" | "codemode" | "deferred" | "hidden";
  description?: string;
}

export interface WorkspacePiMcp {
  exists: boolean;
  path: string;
  rawJson: string;
  servers: WorkspaceMcpServerItem[];
  error?: string;
  source?: "pi" | "root";
}

export interface WorkspaceSkillItem {
  name: string;
  description: string;
  filePath: string;
  baseDir: string;
  disableModelInvocation: boolean;
  source: "project";
  content: string;
}

export interface WorkspaceAgentsMd {
  exists: boolean;
  path: string;
  content: string;
}

export interface WorkspaceConfigDetail {
  workspace: Workspace & { exists: boolean; isGit: boolean };
  circle: WorkspaceCircleConfig;
  pi: {
    settings: WorkspacePiSettings;
    mcp: WorkspacePiMcp;
    skills: WorkspaceSkillItem[];
    agentsMd: WorkspaceAgentsMd;
  };
}

function filePath(): string {
  return join(stateRoot(), "workspaces.json");
}

function expand(p: string): string {
  const t = p.trim();
  if (t === "~") return homedir();
  if (t.startsWith("~/")) return join(homedir(), t.slice(2));
  return t;
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function stripJsonComments(input: string): string {
  return input
    .replace(/"(?:\\.|[^"\\\\])*"|\/\/[^\n]*/g, (m) => (m[0] === '"' ? m : ""))
    .replace(/"(?:\\.|[^"\\\\])*"|,(\s*[}\]])/g, (m, tail) => tail ?? (m[0] === '"' ? m : ""));
}

export function parseSkillFile(filePath: string, baseDir: string, fallbackName: string): WorkspaceSkillItem | null {
  try {
    const raw = readFileSync(filePath, "utf-8");
    let name = fallbackName;
    let description = "";
    let disableModelInvocation = false;
    let content = raw;

    if (raw.startsWith("---")) {
      const end = raw.indexOf("\n---", 3);
      if (end !== -1) {
        const fm = raw.slice(3, end);
        content = raw.slice(end + 4).trim();
        const nameMatch = /^name:\s*(.+)$/m.exec(fm);
        if (nameMatch) name = nameMatch[1].trim().replace(/^["']|["']$/g, "");
        const descMatch = /^description:\s*(.+)$/m.exec(fm);
        if (descMatch) description = descMatch[1].trim().replace(/^["']|["']$/g, "");
        const disMatch = /^disable-model-invocation:\s*(true|false)/im.exec(fm);
        if (disMatch) disableModelInvocation = disMatch[1].toLowerCase() === "true";
      }
    }
    return {
      name,
      description,
      filePath,
      baseDir,
      disableModelInvocation,
      source: "project",
      content,
    };
  } catch {
    return null;
  }
}

export function scanDirForSkills(skillsDir: string, results: WorkspaceSkillItem[], seenNames: Set<string>): void {
  if (!existsSync(skillsDir)) return;
  try {
    const entries = readdirSync(skillsDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.isDirectory()) {
        const skillMd = join(skillsDir, ent.name, "SKILL.md");
        if (existsSync(skillMd)) {
          const item = parseSkillFile(skillMd, skillsDir, ent.name);
          if (item && !seenNames.has(item.name)) {
            seenNames.add(item.name);
            results.push(item);
          }
        }
      } else if (ent.isFile() && ent.name.endsWith(".md") && !ent.name.startsWith(".")) {
        const item = parseSkillFile(join(skillsDir, ent.name), skillsDir, ent.name.replace(/\.md$/, ""));
        if (item && !seenNames.has(item.name)) {
          seenNames.add(item.name);
          results.push(item);
        }
      }
    }
  } catch {}
}

export function loadWorkspaceCircleConfig(wsPath: string): WorkspaceCircleConfig {
  const file = join(wsPath, ".circle", "config.json");
  if (!existsSync(file)) {
    return { exists: false, path: file, rawJson: "", parsed: {} };
  }
  let raw = "";
  try {
    raw = readFileSync(file, "utf-8");
    const parsed = JSON.parse(stripJsonComments(stripBom(raw)));
    return {
      exists: true,
      path: file,
      rawJson: raw,
      parsed: parsed && typeof parsed === "object" ? parsed : {},
    };
  } catch (err: any) {
    return { exists: true, path: file, rawJson: raw, parsed: {}, error: err?.message || String(err) };
  }
}

export function loadWorkspacePiSettings(wsPath: string): WorkspacePiSettings {
  const file = join(wsPath, ".pi", "settings.json");
  if (!existsSync(file)) {
    return { exists: false, path: file, rawJson: "", parsed: {} };
  }
  let raw = "";
  try {
    raw = readFileSync(file, "utf-8");
    const parsed = JSON.parse(stripJsonComments(stripBom(raw)));
    return {
      exists: true,
      path: file,
      rawJson: raw,
      parsed: parsed && typeof parsed === "object" ? parsed : {},
    };
  } catch (err: any) {
    return { exists: true, path: file, rawJson: raw, parsed: {}, error: err?.message || String(err) };
  }
}

export function loadWorkspaceMcp(wsPath: string): WorkspacePiMcp {
  const piFile = join(wsPath, ".pi", "mcp.json");
  const rootFile = join(wsPath, ".mcp.json");

  let file = piFile;
  let source: "pi" | "root" = "pi";

  if (existsSync(piFile)) {
    file = piFile;
    source = "pi";
  } else if (existsSync(rootFile)) {
    file = rootFile;
    source = "root";
  } else {
    return { exists: false, path: piFile, rawJson: "", servers: [], source: "pi" };
  }

  let raw = "";
  try {
    raw = readFileSync(file, "utf-8");
    const parsed = JSON.parse(stripJsonComments(stripBom(raw)));
    const mcpServers = (parsed && typeof parsed === "object" && parsed.mcpServers && typeof parsed.mcpServers === "object")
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
      exposure: cfg?.exposure || "direct",
      description: typeof cfg?.description === "string" ? cfg.description : undefined,
    }));
    return { exists: true, path: file, rawJson: raw, servers, source };
  } catch (err: any) {
    return { exists: true, path: file, rawJson: raw, servers: [], error: err?.message || String(err), source };
  }
}

export function loadWorkspaceAgentsMd(wsPath: string): WorkspaceAgentsMd {
  const p1 = join(wsPath, "AGENTS.md");
  const p2 = join(wsPath, ".pi", "AGENTS.md");
  const target = existsSync(p1) ? p1 : existsSync(p2) ? p2 : p1;
  const exists = existsSync(target);
  let content = "";
  if (exists) {
    try {
      content = readFileSync(target, "utf-8");
    } catch {}
  }
  return { exists, path: target, content };
}

export function getWorkspaceSummary(wsPath: string): WorkspaceSummary {
  const exists = existsSync(wsPath);
  if (!exists) {
    return {
      exists: false,
      isGit: false,
      hasCircleConfig: false,
      hasPiSettings: false,
      hasPiMcp: false,
      hasAgentsMd: false,
      skillsCount: 0,
      mcpCount: 0,
    };
  }
  const isGit = existsSync(join(wsPath, ".git"));
  const hasCircleConfig = existsSync(join(wsPath, ".circle", "config.json"));
  const hasPiSettings = existsSync(join(wsPath, ".pi", "settings.json"));
  const mcp = loadWorkspaceMcp(wsPath);
  const skills: WorkspaceSkillItem[] = [];
  const seen = new Set<string>();
  scanDirForSkills(join(wsPath, ".pi", "skills"), skills, seen);
  scanDirForSkills(join(wsPath, ".agents", "skills"), skills, seen);
  const hasAgentsMd = existsSync(join(wsPath, "AGENTS.md")) || existsSync(join(wsPath, ".pi", "AGENTS.md"));

  return {
    exists: true,
    isGit,
    hasCircleConfig,
    hasPiSettings,
    hasPiMcp: mcp.exists,
    hasAgentsMd,
    skillsCount: skills.length,
    mcpCount: mcp.servers.length,
  };
}

function ensureHome(cat: WorkspaceCatalog): WorkspaceCatalog {
  const path = homeWorkspace();
  mkdirSync(path, { recursive: true });
  const others = cat.workspaces.filter((w) => w.id !== HOME_WORKSPACE_ID);
  const defaultId = others.some((w) => w.id === cat.defaultId) ? cat.defaultId : HOME_WORKSPACE_ID;
  return {
    defaultId,
    workspaces: [{ id: HOME_WORKSPACE_ID, name: "Home", path }, ...others],
  };
}

/**
 * Read the workspace catalog without touching the filesystem of each workspace.
 * Used by hot paths (session listing, status polling, path resolution) where the
 * per-workspace summary — several stat calls plus a recursive skill scan — is
 * neither needed nor worth paying every poll.
 */
export function loadWorkspaceCatalog(): WorkspaceCatalog {
  let cat: WorkspaceCatalog = { defaultId: HOME_WORKSPACE_ID, workspaces: [] };
  let missing = true;
  try {
    if (existsSync(filePath())) {
      missing = false;
      const raw = JSON.parse(readFileSync(filePath(), "utf8")) as Partial<WorkspaceCatalog>;
      cat = {
        defaultId: typeof raw.defaultId === "string" ? raw.defaultId : HOME_WORKSPACE_ID,
        workspaces: Array.isArray(raw.workspaces) ? raw.workspaces : [],
      };
    }
  } catch {
    missing = true;
  }
  const next = ensureHome(cat);
  if (missing) saveWorkspaces(next);
  return next;
}

/** Catalog with the per-workspace summary attached; use for the workspaces view. */
export function loadWorkspaces(): WorkspaceCatalog {
  const next = loadWorkspaceCatalog();
  return {
    defaultId: next.defaultId,
    workspaces: next.workspaces.map((w) => ({
      ...w,
      summary: getWorkspaceSummary(w.path),
    })),
  };
}

export function saveWorkspaces(cat: WorkspaceCatalog): void {
  mkdirSync(stateRoot(), { recursive: true });
  const next = ensureHome(cat);
  const clean = {
    defaultId: next.defaultId,
    workspaces: next.workspaces.map(({ id, name, path }) => ({ id, name, path })),
  };
  writeFileSync(filePath(), JSON.stringify(clean, null, 2) + "\n", "utf8");
}

export function workspaceResolver(): WorkspaceResolver {
  return {
    get defaultId() {
      return loadWorkspaceCatalog().defaultId;
    },
    pathOf(id: string) {
      const cat = loadWorkspaceCatalog();
      return cat.workspaces.find((w) => w.id === id)?.path;
    },
  };
}

export function addWorkspace(name: string, pathInput: string): Workspace {
  if (!pathInput.trim()) throw new Error("missing path");
  const path = resolve(expand(pathInput));
  if (!isAbsolute(path)) throw new Error("workspace path must be absolute");
  mkdirSync(path, { recursive: true });
  const cat = loadWorkspaces();
  const existing = cat.workspaces.find((w) => w.path === path);
  if (existing) return existing;
  const ws: Workspace = {
    id: `ws_${Date.now().toString(36)}`,
    name: name.trim() || path.split("/").filter(Boolean).at(-1) || path,
    path,
  };
  cat.workspaces.push(ws);
  saveWorkspaces(cat);
  return { ...ws, summary: getWorkspaceSummary(ws.path) };
}

export function renameWorkspace(id: string, name: string): Workspace {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("工作区名称不能为空");
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error("未找到工作区");
  ws.name = trimmed;
  saveWorkspaces(cat);
  return { ...ws, summary: getWorkspaceSummary(ws.path) };
}

export function createWorkspaceDir(id: string): void {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error("未找到工作区");
  mkdirSync(ws.path, { recursive: true });
}

export function removeWorkspace(id: string): void {
  if (id === HOME_WORKSPACE_ID) throw new Error("cannot remove Home");
  const cat = loadWorkspaces();
  cat.workspaces = cat.workspaces.filter((w) => w.id !== id);
  if (cat.defaultId === id) cat.defaultId = HOME_WORKSPACE_ID;
  saveWorkspaces(cat);
}

export function setDefaultWorkspace(id: string): void {
  const cat = loadWorkspaces();
  if (!cat.workspaces.some((w) => w.id === id)) throw new Error("unknown workspace");
  cat.defaultId = id;
  saveWorkspaces(cat);
}

export function inspectWorkspaceConfig(id: string): WorkspaceConfigDetail {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);

  const exists = existsSync(ws.path);
  const isGit = exists ? existsSync(join(ws.path, ".git")) : false;
  const circle = loadWorkspaceCircleConfig(ws.path);
  const piSettings = loadWorkspacePiSettings(ws.path);
  const piMcp = loadWorkspaceMcp(ws.path);
  const skills: WorkspaceSkillItem[] = [];
  const seen = new Set<string>();
  if (exists) {
    scanDirForSkills(join(ws.path, ".pi", "skills"), skills, seen);
    scanDirForSkills(join(ws.path, ".agents", "skills"), skills, seen);
  }
  const agentsMd = loadWorkspaceAgentsMd(ws.path);

  return {
    workspace: {
      ...ws,
      exists,
      isGit,
    },
    circle,
    pi: {
      settings: piSettings,
      mcp: piMcp,
      skills,
      agentsMd,
    },
  };
}

export function saveWorkspaceCircleConfig(
  id: string,
  payload: { rawJson?: string; config?: Record<string, unknown> },
): WorkspaceConfigDetail {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);
  mkdirSync(join(ws.path, ".circle"), { recursive: true });

  let text = "";
  if (typeof payload.rawJson === "string") {
    try {
      const parsed = JSON.parse(stripJsonComments(stripBom(payload.rawJson)));
      text = JSON.stringify(parsed, null, 2);
    } catch (e: any) {
      throw new Error(`JSON 语法错误: ${e?.message || e}`);
    }
  } else if (payload.config && typeof payload.config === "object") {
    text = JSON.stringify(payload.config, null, 2);
  } else {
    throw new Error("缺少配置内容");
  }

  writeFileSync(join(ws.path, ".circle", "config.json"), text + "\n", "utf8");
  return inspectWorkspaceConfig(id);
}

export function removeWorkspaceCircleConfig(id: string): WorkspaceConfigDetail {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);
  const file = join(ws.path, ".circle", "config.json");
  if (existsSync(file)) {
    rmSync(file, { force: true });
  }
  return inspectWorkspaceConfig(id);
}

export function saveWorkspacePiSettings(
  id: string,
  payload: { rawJson?: string; settings?: Record<string, unknown> },
): WorkspaceConfigDetail {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);
  mkdirSync(join(ws.path, ".pi"), { recursive: true });

  let text = "";
  if (typeof payload.rawJson === "string") {
    try {
      const parsed = JSON.parse(stripJsonComments(stripBom(payload.rawJson)));
      text = JSON.stringify(parsed, null, 2);
    } catch (e: any) {
      throw new Error(`JSON 语法错误: ${e?.message || e}`);
    }
  } else if (payload.settings && typeof payload.settings === "object") {
    text = JSON.stringify(payload.settings, null, 2);
  } else {
    throw new Error("缺少设置内容");
  }

  writeFileSync(join(ws.path, ".pi", "settings.json"), text + "\n", "utf8");
  return inspectWorkspaceConfig(id);
}

export function removeWorkspacePiSettings(id: string): WorkspaceConfigDetail {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);
  const file = join(ws.path, ".pi", "settings.json");
  if (existsSync(file)) {
    rmSync(file, { force: true });
  }
  return inspectWorkspaceConfig(id);
}

export function saveWorkspacePiMcp(
  id: string,
  name: string,
  config: Record<string, unknown>,
): WorkspaceConfigDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);
  mkdirSync(join(ws.path, ".pi"), { recursive: true });

  const piFile = join(ws.path, ".pi", "mcp.json");
  const rootFile = join(ws.path, ".mcp.json");
  const sourceFile = existsSync(piFile) ? piFile : existsSync(rootFile) ? rootFile : null;

  let currentServers: Record<string, unknown> = {};
  if (sourceFile) {
    try {
      const raw = JSON.parse(stripJsonComments(stripBom(readFileSync(sourceFile, "utf-8"))));
      if (raw && typeof raw === "object" && raw.mcpServers && typeof raw.mcpServers === "object") {
        currentServers = { ...raw.mcpServers };
      }
    } catch {}
  }
  currentServers[trimmed] = config;
  writeFileSync(piFile, JSON.stringify({ mcpServers: currentServers }, null, 2) + "\n", "utf8");
  return inspectWorkspaceConfig(id);
}

export function toggleWorkspacePiMcp(
  id: string,
  name: string,
  enabled: boolean,
): WorkspaceConfigDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);

  const piFile = join(ws.path, ".pi", "mcp.json");
  const rootFile = join(ws.path, ".mcp.json");
  const sourceFile = existsSync(piFile) ? piFile : existsSync(rootFile) ? rootFile : null;
  if (!sourceFile) throw new Error(`工作区尚未配置 MCP 服务`);

  const raw = JSON.parse(stripJsonComments(stripBom(readFileSync(sourceFile, "utf-8"))));
  if (!raw.mcpServers || !raw.mcpServers[trimmed]) {
    throw new Error(`未找到 MCP 服务: [${trimmed}]`);
  }
  raw.mcpServers[trimmed].enabled = enabled;
  mkdirSync(join(ws.path, ".pi"), { recursive: true });
  writeFileSync(piFile, JSON.stringify(raw, null, 2) + "\n", "utf8");
  return inspectWorkspaceConfig(id);
}

export function removeWorkspacePiMcp(
  id: string,
  name: string,
): WorkspaceConfigDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("MCP 服务名称不能为空");
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);

  const piFile = join(ws.path, ".pi", "mcp.json");
  const rootFile = join(ws.path, ".mcp.json");
  const sourceFile = existsSync(piFile) ? piFile : existsSync(rootFile) ? rootFile : null;
  if (!sourceFile) throw new Error(`工作区尚未配置 MCP 服务`);

  const raw = JSON.parse(stripJsonComments(stripBom(readFileSync(sourceFile, "utf-8"))));
  if (!raw.mcpServers || !raw.mcpServers[trimmed]) {
    throw new Error(`未找到 MCP 服务: [${trimmed}]`);
  }
  delete raw.mcpServers[trimmed];
  mkdirSync(join(ws.path, ".pi"), { recursive: true });
  if (Object.keys(raw.mcpServers).length === 0 && !raw.autoEnableCodemode) {
    if (existsSync(rootFile)) {
      writeFileSync(piFile, JSON.stringify({ mcpServers: {} }, null, 2) + "\n", "utf8");
    } else if (existsSync(piFile)) {
      rmSync(piFile, { force: true });
    }
  } else {
    writeFileSync(piFile, JSON.stringify(raw, null, 2) + "\n", "utf8");
  }
  return inspectWorkspaceConfig(id);
}

export function syncWorkspaceRootMcp(id: string): WorkspaceConfigDetail {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);
  const rootFile = join(ws.path, ".mcp.json");
  if (!existsSync(rootFile)) throw new Error("根目录不存在 .mcp.json 文件");
  const piDir = join(ws.path, ".pi");
  mkdirSync(piDir, { recursive: true });
  const piFile = join(piDir, "mcp.json");
  const raw = readFileSync(rootFile, "utf-8");
  JSON.parse(stripJsonComments(stripBom(raw)));
  writeFileSync(piFile, raw, "utf-8");
  return inspectWorkspaceConfig(id);
}

export function saveWorkspaceSkill(
  id: string,
  name: string,
  content: string,
  description?: string,
  disableModelInvocation?: boolean,
): WorkspaceConfigDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);

  const skillDir = join(ws.path, ".pi", "skills", trimmed);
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
  return inspectWorkspaceConfig(id);
}

export function removeWorkspaceSkill(
  id: string,
  name: string,
): WorkspaceConfigDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);

  const dir1 = join(ws.path, ".pi", "skills", trimmed);
  const file1 = join(ws.path, ".pi", "skills", `${trimmed}.md`);
  const dir2 = join(ws.path, ".agents", "skills", trimmed);
  const file2 = join(ws.path, ".agents", "skills", `${trimmed}.md`);

  let removed = false;
  for (const p of [dir1, file1, dir2, file2]) {
    if (existsSync(p)) {
      rmSync(p, { recursive: true, force: true });
      removed = true;
    }
  }
  if (!removed) throw new Error(`未找到技能: [${trimmed}]`);
  return inspectWorkspaceConfig(id);
}

export function toggleWorkspaceSkill(
  id: string,
  name: string,
  disableModelInvocation: boolean,
): WorkspaceConfigDetail {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("技能名称不能为空");
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);

  const candidates = [
    join(ws.path, ".pi", "skills", trimmed, "SKILL.md"),
    join(ws.path, ".pi", "skills", `${trimmed}.md`),
    join(ws.path, ".agents", "skills", trimmed, "SKILL.md"),
    join(ws.path, ".agents", "skills", `${trimmed}.md`),
  ];
  const target = candidates.find((p) => existsSync(p));
  if (!target) throw new Error(`未找到技能文件: [${trimmed}]`);

  let text = readFileSync(target, "utf-8");
  if (text.startsWith("---")) {
    const end = text.indexOf("\n---", 3);
    if (end !== -1) {
      const fm = text.slice(3, end);
      const rest = text.slice(end + 4);
      if (/disable-model-invocation:\s*(true|false)/i.test(fm)) {
        text = `---${fm.replace(/disable-model-invocation:\s*(true|false)/i, `disable-model-invocation: ${disableModelInvocation}`)}\n---\n${rest}`;
      } else {
        text = `---${fm.trimEnd()}\ndisable-model-invocation: ${disableModelInvocation}\n---\n${rest}`;
      }
    } else {
      text = `---\ndisable-model-invocation: ${disableModelInvocation}\n---\n${text}`;
    }
  } else {
    text = `---\ndisable-model-invocation: ${disableModelInvocation}\n---\n${text}`;
  }

  writeFileSync(target, text, "utf8");
  return inspectWorkspaceConfig(id);
}

export function saveWorkspaceAgentsMd(id: string, content: string): WorkspaceConfigDetail {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);
  mkdirSync(ws.path, { recursive: true });
  writeFileSync(join(ws.path, "AGENTS.md"), content, "utf8");
  return inspectWorkspaceConfig(id);
}

export function removeWorkspaceAgentsMd(id: string): WorkspaceConfigDetail {
  const cat = loadWorkspaces();
  const ws = cat.workspaces.find((w) => w.id === id);
  if (!ws) throw new Error(`未找到工作区: [${id}]`);
  const p1 = join(ws.path, "AGENTS.md");
  const p2 = join(ws.path, ".pi", "AGENTS.md");
  if (existsSync(p1)) rmSync(p1, { force: true });
  if (existsSync(p2)) rmSync(p2, { force: true });
  return inspectWorkspaceConfig(id);
}
