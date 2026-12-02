import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { BashPolicy, BindingToolsPolicy, MutatingPolicy, ToolPermissionPreset } from "../types.ts";

const PRESETS = new Set<ToolPermissionPreset>([
  "default",
  "readonly",
  "full",
  "custom",
  "triage",
  "remediation",
]);
const MUTATING = new Set<MutatingPolicy>(["deny", "allow", "approval"]);
const BASH = new Set<BashPolicy>(["strict", "diagnostic", "writable", "unrestricted", "disabled"]);

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
  return items;
}

/** Drop unknown fields so a partial or malformed settings blob cannot widen access. */
export function normalizeBindingToolsPolicy(raw: unknown): BindingToolsPolicy | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const policy: BindingToolsPolicy = {};
  if (typeof record.preset === "string" && PRESETS.has(record.preset as ToolPermissionPreset)) {
    policy.preset = record.preset as ToolPermissionPreset;
  }
  if (typeof record.mutatingPolicy === "string" && MUTATING.has(record.mutatingPolicy as MutatingPolicy)) {
    policy.mutatingPolicy = record.mutatingPolicy as MutatingPolicy;
  }
  if (typeof record.bashPolicy === "string" && BASH.has(record.bashPolicy as BashPolicy)) {
    policy.bashPolicy = record.bashPolicy as BashPolicy;
  }
  const tools = stringList(record.tools);
  if (tools && tools.length > 0) policy.tools = tools;
  const excludeTools = stringList(record.excludeTools);
  if (excludeTools && excludeTools.length > 0) policy.excludeTools = excludeTools;
  if (typeof record.allowMutating === "boolean") policy.allowMutating = record.allowMutating;
  const allowedBashCommands = stringList(record.allowedBashCommands)
    ?.map((item) => item.toLowerCase())
    .filter((item) => /^[a-z0-9][a-z0-9._+-]*$/.test(item));
  if (allowedBashCommands && allowedBashCommands.length > 0) {
    policy.allowedBashCommands = [...new Set(allowedBashCommands)].slice(0, 80);
  }
  const allowedWritePaths = stringList(record.allowedWritePaths);
  if (allowedWritePaths && allowedWritePaths.length > 0) {
    policy.allowedWritePaths = [...new Set(allowedWritePaths)].slice(0, 80);
  }
  const protectedWritePaths = stringList(record.protectedWritePaths);
  if (protectedWritePaths && protectedWritePaths.length > 0) {
    policy.protectedWritePaths = [...new Set(protectedWritePaths)].slice(0, 80);
  }
  return Object.keys(policy).length > 0 ? policy : undefined;
}

/**
 * Check if a file path is permitted by an allowlist of directory prefixes or glob patterns.
 * Prevents directory traversal ("..") and restricts writes to configured safe boundaries.
 */
export function isPathAllowed(
  filePath: string,
  allowedPatterns: readonly string[],
  cwd?: string,
): boolean {
  if (!filePath || !allowedPatterns || allowedPatterns.length === 0) return false;
  const normalized = filePath.replace(/\\/g, "/").trim();
  if (!normalized) return false;

  // Strict traversal protection: forbid any ".." path segment
  const segments = normalized.split("/");
  if (segments.includes("..")) return false;

  // If cwd is given and filePath is absolute, strip cwd prefix if inside cwd
  let target = normalized;
  if (cwd) {
    const normCwd = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
    if (target === normCwd) {
      target = "";
    } else if (target.startsWith(normCwd + "/")) {
      target = target.slice(normCwd.length + 1);
    }
  }
  while (target.startsWith("./")) {
    target = target.slice(2);
  }

  for (const rawPattern of allowedPatterns) {
    let pat = rawPattern.replace(/\\/g, "/").trim();
    while (pat.startsWith("./")) {
      pat = pat.slice(2);
    }
    if (!pat) continue;

    // Glob / wildcard pattern
    if (pat.includes("*") || pat.includes("?")) {
      const escaped = pat
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*/g, ".*")
        .replace(/(?<!\.)\*/g, "[^/]*")
        .replace(/\?/g, "[^/]");
      const re = new RegExp(`^${escaped}$`);
      if (re.test(target)) return true;
      continue;
    }

    // Directory prefix
    if (pat.endsWith("/")) {
      if (target.startsWith(pat) || target === pat.slice(0, -1)) return true;
    } else {
      if (target === pat || target.startsWith(pat + "/")) return true;
    }
  }
  return false;
}

/** Extract target file path from Pi tool arguments (path, file_path, filePath). */
export function extractPathFromArgs(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const rec = args as Record<string, unknown>;
  const p = rec.path ?? rec.file_path ?? rec.filePath;
  return typeof p === "string" ? p.trim() : undefined;
}

/**
 * Load workspace-level tools policy from <cwd>/.circle/tools.json
 * or <cwd>/.circle/config.json (toolsPolicy or allowedWritePaths).
 */
export function loadWorkspaceToolsPolicy(cwd?: string): BindingToolsPolicy | undefined {
  if (!cwd) return undefined;
  const toolsFile = join(cwd, ".circle", "tools.json");
  if (existsSync(toolsFile)) {
    try {
      const raw = JSON.parse(readFileSync(toolsFile, "utf-8"));
      const p = normalizeBindingToolsPolicy(raw);
      if (p) return p;
    } catch {}
  }
  const configFile = join(cwd, ".circle", "config.json");
  if (existsSync(configFile)) {
    try {
      const raw = JSON.parse(readFileSync(configFile, "utf-8"));
      if (raw && typeof raw === "object") {
        if (raw.toolsPolicy) {
          const p = normalizeBindingToolsPolicy(raw.toolsPolicy);
          if (p) return p;
        }
        if (Array.isArray(raw.allowedWritePaths)) {
          return normalizeBindingToolsPolicy({ allowedWritePaths: raw.allowedWritePaths });
        }
      }
    } catch {}
  }
  return undefined;
}

export function globalToolsPolicyPath(agentDir = getAgentDir()): string {
  return join(agentDir, "settings.json");
}

/** Pi runtime default used when a binding has no tools.json. */
export function loadGlobalToolsPolicy(settingsFile = globalToolsPolicyPath()): BindingToolsPolicy | undefined {
  if (!existsSync(settingsFile)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(settingsFile, "utf-8")) as { defaultToolsPolicy?: unknown };
    return normalizeBindingToolsPolicy(parsed?.defaultToolsPolicy);
  } catch {
    return undefined;
  }
}

/**
 * Merge multiple policy layers (e.g. session > workspace > binding > global).
 * Inherits allowlists (allowedWritePaths, protectedWritePaths, allowedBashCommands)
 * from lower layers when a higher layer does not explicitly override them.
 */
export function resolveEffectiveToolsPolicy(
  ...policies: (BindingToolsPolicy | undefined)[]
): BindingToolsPolicy | undefined {
  const active = policies.filter((p): p is BindingToolsPolicy => Boolean(p && Object.keys(p).length > 0));
  if (active.length === 0) return undefined;
  if (active.length === 1) return active[0];

  let allowedWritePaths: string[] | undefined;
  let allowedBashCommands: string[] | undefined;
  let protectedWritePaths: string[] | undefined;

  for (const p of active) {
    if (!allowedWritePaths && p.allowedWritePaths && p.allowedWritePaths.length > 0) {
      allowedWritePaths = p.allowedWritePaths;
    }
    if (!allowedBashCommands && p.allowedBashCommands && p.allowedBashCommands.length > 0) {
      allowedBashCommands = p.allowedBashCommands;
    }
    if (!protectedWritePaths && p.protectedWritePaths && p.protectedWritePaths.length > 0) {
      protectedWritePaths = p.protectedWritePaths;
    }
  }

  const primary = active[0];
  const needsMerge =
    (!primary.allowedWritePaths && Boolean(allowedWritePaths)) ||
    (!primary.allowedBashCommands && Boolean(allowedBashCommands)) ||
    (!primary.protectedWritePaths && Boolean(protectedWritePaths));

  if (!needsMerge) return primary;

  return {
    ...primary,
    ...(allowedWritePaths ? { allowedWritePaths } : {}),
    ...(allowedBashCommands ? { allowedBashCommands } : {}),
    ...(protectedWritePaths ? { protectedWritePaths } : {}),
  };
}
