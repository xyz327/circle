import type { PiModelInfo } from "@/store/useConsoleStore";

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

export interface PiToolItem {
  name: string;
  category: "read" | "mutating" | "custom";
  description: string;
  enabledByDefault: boolean;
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

export type ToolPermissionPreset = "default" | "readonly" | "full" | "custom" | "triage" | "remediation";
export type MutatingPolicy = "deny" | "allow" | "approval";
export type BashPolicy = "strict" | "diagnostic" | "writable" | "unrestricted" | "disabled";

export interface BindingToolsPolicy {
  preset?: ToolPermissionPreset;
  tools?: string[];
  excludeTools?: string[];
  mutatingPolicy?: MutatingPolicy;
  bashPolicy?: BashPolicy;
  allowMutating?: boolean;
  allowedBashCommands?: string[];
  allowedWritePaths?: string[];
  protectedWritePaths?: string[];
}

export interface PiRuntimeSettings {
  defaultProvider?: string;
  defaultModel?: string;
  defaultThinkingLevel?: "off" | "minimal" | "low" | "medium" | "high";
  modelThinkingLevels?: Record<string, "off" | "minimal" | "low" | "medium" | "high">;
  defaultTools?: string[];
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

export interface PiSnap {
  agentDir: string;
  authPath: string;
  settingsPath: string;
  mcpPath: string;
  modelsJsonPath?: string;
  modelsRawJson?: string;
  modelsError?: string;
  defaultProvider?: string;
  defaultModel?: string;
  defaultThinkingLevel?: string;
  credentials?: Array<{ providerId: string; type: string }>;
  availableModels?: PiModelInfo[];
  customProviders?: PiCustomProviderConfig[];
  packages?: Array<{ source: string; scope?: string; installedPath?: string }>;
  recommendedPackages?: PiRecommendedPackage[];
  skills?: PiSkillItem[];
  mcpServers?: PiMcpServerItem[];
  tools?: PiToolItem[];
  settings?: PiRuntimeSettings;
}
