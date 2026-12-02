import type { BindingToolsPolicy, ToolPermissionPreset } from "./types";

/** Preset definitions shared by every place a tool policy is edited. */

export const PRESET_TOOLS: Record<"readonly" | "default" | "full", string[]> = {
  readonly: ["read", "grep", "find", "ls"],
  default: ["read", "grep", "find", "ls", "bash", "codemode", "present_chart", "present_table", "ask_user_question"],
  full: ["read", "grep", "find", "ls", "bash", "write", "edit", "codemode", "present_chart", "present_table", "ask_user_question"],
};

/** Tools offered by the chip picker when the caller has no tool snapshot. */
export const TOOL_CHOICES = [
  { id: "read", name: "读取文件 (read)" },
  { id: "grep", name: "文本搜索 (grep)" },
  { id: "find", name: "文件查找 (find)" },
  { id: "ls", name: "列出目录 (ls)" },
  { id: "bash", name: "命令行 (bash)" },
  { id: "write", name: "写文件 (write)" },
  { id: "edit", name: "编辑代码 (edit)" },
  { id: "codemode", name: "代码模式 (codemode)" },
  { id: "present_chart", name: "图表组件" },
  { id: "present_table", name: "表格组件" },
  { id: "ask_user_question", name: "问询卡片 (ask_user_question)" },
];

export function applyPreset(
  preset: ToolPermissionPreset,
  current: BindingToolsPolicy,
  knownTools: string[] = [],
): BindingToolsPolicy {
  if (preset === "readonly") {
    return {
      ...current,
      preset,
      mutatingPolicy: "deny",
      bashPolicy: "disabled",
      tools: [...PRESET_TOOLS.readonly],
      excludeTools: ["bash", "write", "edit"],
    };
  }
  if (preset === "full") {
    return {
      ...current,
      preset,
      mutatingPolicy: "allow",
      bashPolicy: "unrestricted",
      tools: knownTools.length > 0 ? [...knownTools] : [...PRESET_TOOLS.full],
      excludeTools: [],
    };
  }
  if (preset === "default") {
    return {
      ...current,
      preset,
      mutatingPolicy: "deny",
      bashPolicy: "diagnostic",
      tools: [...PRESET_TOOLS.default],
      excludeTools: [],
    };
  }
  return { ...current, preset: "custom" };
}

export function toolsForPreset(policy: BindingToolsPolicy, known: string[] = []): string[] {
  if (policy.tools && policy.tools.length > 0) return policy.tools;
  if (policy.preset === "readonly" || policy.bashPolicy === "disabled") return PRESET_TOOLS.readonly;
  if (policy.preset === "full") return known.length > 0 ? known : PRESET_TOOLS.full;
  return PRESET_TOOLS.default;
}
