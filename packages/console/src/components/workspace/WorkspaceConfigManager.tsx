import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Edit2,
  FileText,
  FolderGit2,
  GitBranch,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Server,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ModelSelect, FallbackModelSelect } from "@/components/ui/model-select";
import { TagInput } from "@/components/ui/tag-input";
import { rpc } from "@/lib/rpc";
import type {
  WorkspaceConfigDetail,
  WorkspaceSkillItem,
} from "@/lib/workspaces";

interface WorkspaceConfigManagerProps {
  workspaceId: string;
  onClose: () => void;
  onRefreshCatalog: () => Promise<void>;
}

type TabKey = "circle" | "pi-settings" | "pi-mcp" | "pi-skills" | "agents-md";

const AVAILABLE_TOOLS = [
  { id: "read", name: "read", label: "读取文件 (read)", type: "read" },
  { id: "grep", name: "grep", label: "正则搜索 (grep)", type: "read" },
  { id: "find", name: "find", label: "文件名查找 (find)", type: "read" },
  { id: "ls", name: "ls", label: "列出目录 (ls)", type: "read" },
  { id: "bash", name: "bash", label: "命令行 (bash)", type: "mutating" },
  { id: "write", name: "write", label: "写入/覆写 (write)", type: "mutating" },
  { id: "edit", name: "edit", label: "增量编辑 (edit)", type: "mutating" },
  { id: "present_chart", name: "present_chart", label: "图表组件", type: "custom" },
  { id: "present_table", name: "present_table", label: "表格组件", type: "custom" },
];

const AGENTS_MD_TEMPLATES = {
  general: `# Project Agent Instructions

## Overview
This workspace is managed by Circle. Agents operating in this repository must adhere to the following conventions.

## Code Style & Guidelines
- Write clean, maintainable, and strongly-typed code.
- Always run npm run typecheck or project tests before finalizing changes.
- Avoid introducing mock data or synthetic placeholders.

## Boundaries
- Do not commit secrets, API keys, or private environment variables.
- Treat production configuration files with care.
`,
  backend: `# Backend Service Conventions

## Tech Stack
- Runtime: Node.js (>=22) / TypeScript
- Protocol: gRPC / Protobuf, REST APIs

## Rules
- Strictly adhere to backend protobuf schemas.
- Shield async event loops with try/catch.
- Validate inputs and return structured error messages.
`,
  minimal: `# Agent Guidelines

- Be precise and surgical in edits.
- Fix issues at their root cause.
- Maintain consistency with existing architecture.
`,
};

export function WorkspaceConfigManager({
  workspaceId,
  onClose,
  onRefreshCatalog,
}: WorkspaceConfigManagerProps) {
  const [detail, setDetail] = useState<WorkspaceConfigDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>("circle");

  // Editing workspace name
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState("");

  // Tab 1: Circle Config Form / Raw
  const [circleMode, setCircleMode] = useState<"visual" | "raw">("visual");
  const [circleModel, setCircleModel] = useState("");
  const [circleFallbacks, setCircleFallbacks] = useState<string[]>([]);
  const [circleLanguage, setCircleLanguage] = useState("zh");
  const [circleRunType, setCircleRunType] = useState("parallel");
  const [circleDebug, setCircleDebug] = useState(false);
  const [circleAllowedWritePaths, setCircleAllowedWritePaths] = useState<string[]>([]);
  const [circleProtectedWritePaths, setCircleProtectedWritePaths] = useState<string[]>([]);
  const [circleRawJson, setCircleRawJson] = useState("");
  const [savingCircle, setSavingCircle] = useState(false);

  // Tab 2: Pi Settings Form / Raw
  const [piSettingsMode, setPiSettingsMode] = useState<"visual" | "raw">("visual");
  const [piDefaultProvider, setPiDefaultProvider] = useState("");
  const [piDefaultModel, setPiDefaultModel] = useState("");
  const [piDefaultThinkingLevel, setPiDefaultThinkingLevel] = useState("medium");
  const [piDefaultTools, setPiDefaultTools] = useState<string[]>([]);
  const [piRawJson, setPiRawJson] = useState("");
  const [savingPiSettings, setSavingPiSettings] = useState(false);

  // Tab 3: Pi MCP
  const [showAddMcp, setShowAddMcp] = useState(false);
  const [mcpName, setMcpName] = useState("");
  const [mcpType, setMcpType] = useState<"stdio" | "http" | "sse">("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpEnv, setMcpEnv] = useState("");
  const [mcpHeaders, setMcpHeaders] = useState("");
  const [mcpExposure, setMcpExposure] = useState<"direct" | "codemode" | "deferred" | "hidden">("direct");
  const [mcpDescription, setMcpDescription] = useState("");
  const [savingMcp, setSavingMcp] = useState(false);
  const [syncingMcp, setSyncingMcp] = useState(false);

  // Tab 4: Pi Skills
  const [showAddSkill, setShowAddSkill] = useState(false);
  const [editingSkillName, setEditingSkillName] = useState<string | null>(null);
  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillContent, setSkillContent] = useState("");
  const [skillDisableModel, setSkillDisableModel] = useState(false);
  const [savingSkill, setSavingSkill] = useState(false);

  // Tab 5: AGENTS.md
  const [agentsMdContent, setAgentsMdContent] = useState("");
  const [savingAgentsMd, setSavingAgentsMd] = useState(false);

  type ConfigScope = "all" | "circle" | "pi" | "agents" | "none";

  /**
   * Refresh the editors from a server snapshot. A save only re-applies its own
   * section — resetting every tab on each save would discard edits the operator
   * is still making elsewhere (e.g. AGENTS.md while saving Circle config).
   */
  function applyDetail(d: WorkspaceConfigDetail, scope: ConfigScope = "all") {
    setDetail(d);
    setNewName(d.workspace.name);

    if (scope === "all" || scope === "circle") {
      const cParsed = d.circle.parsed || {};
      setCircleModel(String(cParsed.model || ""));
      setCircleFallbacks(Array.isArray(cParsed.fallbackModels) ? (cParsed.fallbackModels as string[]) : []);
      setCircleLanguage(String(cParsed.language || "zh"));
      setCircleRunType(String(cParsed.runType || "parallel"));
      setCircleDebug(Boolean(cParsed.debug));
      setCircleAllowedWritePaths(
        Array.isArray(cParsed.allowedWritePaths)
          ? (cParsed.allowedWritePaths as unknown[]).filter((p): p is string => typeof p === "string")
          : []
      );
      setCircleProtectedWritePaths(
        Array.isArray(cParsed.protectedWritePaths)
          ? (cParsed.protectedWritePaths as unknown[]).filter((p): p is string => typeof p === "string")
          : []
      );
      setCircleRawJson(d.circle.rawJson || "{\n}");
    }

    if (scope === "all" || scope === "pi") {
      const sParsed = d.pi.settings.parsed || {};
      setPiDefaultProvider(String(sParsed.defaultProvider || ""));
      setPiDefaultModel(String(sParsed.defaultModel || ""));
      setPiDefaultThinkingLevel(String(sParsed.defaultThinkingLevel || "medium"));
      setPiDefaultTools(
        Array.isArray(sParsed.defaultTools)
          ? (sParsed.defaultTools as string[])
          : AVAILABLE_TOOLS.map((t) => t.id)
      );
      setPiRawJson(d.pi.settings.rawJson || "{\n}");
    }

    if (scope === "all" || scope === "agents") {
      setAgentsMdContent(d.pi.agentsMd.content || "");
    }
  }

  async function loadDetail() {
    setLoading(true);
    const res = await rpc<WorkspaceConfigDetail>("workspaces.config.get", { id: workspaceId });
    setLoading(false);
    if (!res.ok || !res.result) {
      toast.error(String(res.ok ? "加载工作区配置失败" : res.error));
      return;
    }
    applyDetail(res.result, "all");
  }

  /** Apply the detail returned by a mutating RPC; reload fully only if absent. */
  async function syncAfterSave(
    res: { ok: boolean; result?: { detail?: WorkspaceConfigDetail } },
    scope: ConfigScope,
  ) {
    if (!res.ok) return;
    const next = res.result?.detail;
    if (next) applyDetail(next, scope);
    else await loadDetail();
  }

  useEffect(() => {
    void loadDetail();
  }, [workspaceId]);

  // Rename workspace
  async function handleRename() {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const res = await rpc("workspaces.rename", { id: workspaceId, name: trimmed });
    if (!res.ok) {
      toast.error(String(res.error || "重命名失败"));
      return;
    }
    toast.success("工作区已重命名");
    setRenaming(false);
    setNewName(trimmed);
    // Update the name in place; a full reload would reset unsaved editors.
    setDetail((prev) => (prev ? { ...prev, workspace: { ...prev.workspace, name: trimmed } } : prev));
    await onRefreshCatalog();
  }

  // Create physical dir if missing
  async function handleCreateDir() {
    const res = await rpc("workspaces.createDir", { id: workspaceId });
    if (!res.ok) {
      toast.error(String(res.error || "创建目录失败"));
      return;
    }
    toast.success("工作区物理目录已创建");
    setDetail((prev) => (prev ? { ...prev, workspace: { ...prev.workspace, exists: true } } : prev));
    await onRefreshCatalog();
  }

  // Save Circle Config
  async function handleSaveCircle(mode: "visual" | "raw") {
    setSavingCircle(true);
    let payload: Record<string, unknown> = {};
    if (mode === "raw") {
      payload = { rawJson: circleRawJson };
    } else {
      const existingParsed = detail?.circle.parsed || {};
      const nextConfig = {
        ...existingParsed,
        model: circleModel || undefined,
        fallbackModels: circleFallbacks.length > 0 ? circleFallbacks : undefined,
        language: circleLanguage,
        runType: circleRunType,
        debug: circleDebug,
        allowedWritePaths: circleAllowedWritePaths.length > 0 ? circleAllowedWritePaths : undefined,
        protectedWritePaths: circleProtectedWritePaths.length > 0 ? circleProtectedWritePaths : undefined,
      };
      payload = { config: nextConfig };
    }

    const res = await rpc<{ message: string; detail: WorkspaceConfigDetail }>(
      "workspaces.config.saveCircle",
      { id: workspaceId, ...payload }
    );
    setSavingCircle(false);
    if (!res.ok) {
      toast.error(String(res.error || "保存 Circle 配置失败"));
      return;
    }
    toast.success(res.result?.message || "工作区 Circle 配置已保存");
    await onRefreshCatalog();
    await syncAfterSave(res, "circle");
  }

  async function handleRemoveCircle() {
    if (!window.confirm("确认移除该工作区的 .circle/config.json 独立配置？工作区将恢复继承全局配置。")) return;
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>(
      "workspaces.config.removeCircle",
      { id: workspaceId },
    );
    if (!res.ok) {
      toast.error(String(res.error || "移除配置失败"));
      return;
    }
    toast.success("已移除工作区独立 Circle 配置");
    await onRefreshCatalog();
    await syncAfterSave(res, "circle");
  }

  // Save Pi Settings
  async function handleSavePiSettings(mode: "visual" | "raw") {
    setSavingPiSettings(true);
    let payload: Record<string, unknown> = {};
    if (mode === "raw") {
      payload = { rawJson: piRawJson };
    } else {
      const existingParsed = detail?.pi.settings.parsed || {};
      const nextSettings = {
        ...existingParsed,
        defaultProvider: piDefaultProvider.trim() || undefined,
        defaultModel: piDefaultModel.trim() || undefined,
        defaultThinkingLevel: piDefaultThinkingLevel || undefined,
        defaultTools: piDefaultTools.length > 0 ? piDefaultTools : undefined,
      };
      payload = { settings: nextSettings };
    }

    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>(
      "workspaces.config.savePiSettings",
      {
        id: workspaceId,
        ...payload,
      },
    );
    setSavingPiSettings(false);
    if (!res.ok) {
      toast.error(String(res.error || "保存 Pi 设置失败"));
      return;
    }
    toast.success("工作区 Pi 设置已保存");
    await onRefreshCatalog();
    await syncAfterSave(res, "pi");
  }

  async function handleRemovePiSettings() {
    if (!window.confirm("确认移除该工作区的 .pi/settings.json 独立设置？工作区将恢复继承全局设置。")) return;
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>(
      "workspaces.config.removePiSettings",
      { id: workspaceId },
    );
    if (!res.ok) {
      toast.error(String(res.error || "移除设置失败"));
      return;
    }
    toast.success("已移除工作区独立 Pi 设置");
    await onRefreshCatalog();
    await syncAfterSave(res, "pi");
  }

  // MCP Operations
  async function handleSaveMcp() {
    const trimmed = mcpName.trim();
    if (!trimmed) {
      toast.error("MCP 服务名称不能为空");
      return;
    }
    setSavingMcp(true);

    const cfg: Record<string, unknown> = {
      type: mcpType,
      enabled: true,
      exposure: mcpExposure,
    };
    if (mcpDescription.trim()) cfg.description = mcpDescription.trim();

    if (mcpType === "stdio") {
      if (!mcpCommand.trim()) {
        toast.error("stdio 模式必须指定命令行");
        setSavingMcp(false);
        return;
      }
      cfg.command = mcpCommand.trim();
      if (mcpArgs.trim()) {
        cfg.args = mcpArgs.split(/\s+/).filter(Boolean);
      }
      if (mcpEnv.trim()) {
        try {
          cfg.env = JSON.parse(mcpEnv);
        } catch {
          const lines = mcpEnv.split("\n").map((l) => l.trim()).filter(Boolean);
          const envObj: Record<string, string> = {};
          for (const l of lines) {
            const idx = l.indexOf("=");
            if (idx > 0) envObj[l.slice(0, idx).trim()] = l.slice(idx + 1).trim();
          }
          if (Object.keys(envObj).length > 0) cfg.env = envObj;
        }
      }
    } else {
      if (!mcpUrl.trim()) {
        toast.error("HTTP/SSE 模式必须指定 URL");
        setSavingMcp(false);
        return;
      }
      cfg.url = mcpUrl.trim();
      if (mcpHeaders.trim()) {
        try {
          cfg.headers = JSON.parse(mcpHeaders);
        } catch {
          const lines = mcpHeaders.split("\n").map((l) => l.trim()).filter(Boolean);
          const hObj: Record<string, string> = {};
          for (const l of lines) {
            const idx = l.indexOf(":");
            if (idx > 0) hObj[l.slice(0, idx).trim()] = l.slice(idx + 1).trim();
          }
          if (Object.keys(hObj).length > 0) cfg.headers = hObj;
        }
      }
    }

    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>("workspaces.config.savePiMcp", {
      id: workspaceId,
      name: trimmed,
      config: cfg,
    });
    setSavingMcp(false);
    if (!res.ok) {
      toast.error(String(res.error || "保存 MCP 服务失败"));
      return;
    }
    toast.success(`MCP 服务 [${trimmed}] 已保存`);
    setShowAddMcp(false);
    resetMcpForm();
    await onRefreshCatalog();
    await syncAfterSave(res, "none");
  }

  function resetMcpForm() {
    setMcpName("");
    setMcpType("stdio");
    setMcpCommand("");
    setMcpArgs("");
    setMcpUrl("");
    setMcpEnv("");
    setMcpHeaders("");
    setMcpExposure("direct");
    setMcpDescription("");
  }

  async function handleToggleMcp(name: string, currentEnabled: boolean) {
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>("workspaces.config.togglePiMcp", {
      id: workspaceId,
      name,
      enabled: !currentEnabled,
    });
    if (!res.ok) {
      toast.error(String(res.error || "切换状态失败"));
      return;
    }
    toast.success(`已${!currentEnabled ? "启用" : "停用"} MCP 服务 [${name}]`);
    await syncAfterSave(res, "none");
  }

  async function handleRemoveMcp(name: string) {
    if (!window.confirm(`确认删除工作区 MCP 服务 [${name}]？`)) return;
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>("workspaces.config.removePiMcp", {
      id: workspaceId,
      name,
    });
    if (!res.ok) {
      toast.error(String(res.error || "删除失败"));
      return;
    }
    toast.success(`已移除 MCP 服务 [${name}]`);
    await onRefreshCatalog();
    await syncAfterSave(res, "none");
  }

  async function handleSyncMcp() {
    setSyncingMcp(true);
    const res = await rpc<{ message: string; detail: WorkspaceConfigDetail }>(
      "workspaces.config.syncMcp",
      { id: workspaceId }
    );
    setSyncingMcp(false);
    if (!res.ok) {
      toast.error(String(res.error || "同步失败"));
      return;
    }
    toast.success(res.result?.message || "已同步至 .pi/mcp.json");
    await onRefreshCatalog();
    await syncAfterSave(res, "none");
  }

  // Skills Operations
  function openSkillEditor(skill?: WorkspaceSkillItem) {
    if (skill) {
      setEditingSkillName(skill.name);
      setSkillName(skill.name);
      setSkillDesc(skill.description);
      setSkillContent(skill.content || "");
      setSkillDisableModel(skill.disableModelInvocation);
    } else {
      setEditingSkillName(null);
      setSkillName("");
      setSkillDesc("");
      setSkillContent("# Skill Implementation\n\nDescribe step-by-step procedures here.");
      setSkillDisableModel(false);
    }
    setShowAddSkill(true);
  }

  async function handleSaveSkill() {
    const trimmed = skillName.trim();
    if (!trimmed) {
      toast.error("技能名称不能为空");
      return;
    }
    setSavingSkill(true);
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>("workspaces.config.saveSkill", {
      id: workspaceId,
      name: trimmed,
      content: skillContent,
      description: skillDesc.trim() || undefined,
      disableModelInvocation: skillDisableModel,
    });
    setSavingSkill(false);
    if (!res.ok) {
      toast.error(String(res.error || "保存技能失败"));
      return;
    }
    toast.success(`技能 [${trimmed}] 已保存`);
    setShowAddSkill(false);
    await onRefreshCatalog();
    await syncAfterSave(res, "none");
  }

  async function handleToggleSkill(name: string, currentDisabled: boolean) {
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>("workspaces.config.toggleSkill", {
      id: workspaceId,
      name,
      disableModelInvocation: !currentDisabled,
    });
    if (!res.ok) {
      toast.error(String(res.error || "更新技能失败"));
      return;
    }
    toast.success(`已更新技能 [${name}] 模型调用设置`);
    await syncAfterSave(res, "none");
  }

  async function handleRemoveSkill(name: string) {
    if (!window.confirm(`确认删除工作区技能 [${name}]？`)) return;
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>("workspaces.config.removeSkill", {
      id: workspaceId,
      name,
    });
    if (!res.ok) {
      toast.error(String(res.error || "删除技能失败"));
      return;
    }
    toast.success(`已删除技能 [${name}]`);
    await onRefreshCatalog();
    await syncAfterSave(res, "none");
  }

  // AGENTS.md Operations
  async function handleSaveAgentsMd() {
    setSavingAgentsMd(true);
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>("workspaces.config.saveAgentsMd", {
      id: workspaceId,
      content: agentsMdContent,
    });
    setSavingAgentsMd(false);
    if (!res.ok) {
      toast.error(String(res.error || "保存 AGENTS.md 失败"));
      return;
    }
    toast.success("已保存工作区 AGENTS.md 指令");
    await onRefreshCatalog();
    await syncAfterSave(res, "agents");
  }

  async function handleRemoveAgentsMd() {
    if (!window.confirm("确认删除工作区的 AGENTS.md 文件？")) return;
    const res = await rpc<{ message: string; detail?: WorkspaceConfigDetail }>(
      "workspaces.config.removeAgentsMd",
      { id: workspaceId },
    );
    if (!res.ok) {
      toast.error(String(res.error || "删除失败"));
      return;
    }
    toast.success("已移除 AGENTS.md");
    await onRefreshCatalog();
    await syncAfterSave(res, "agents");
  }

  function copyPath() {
    if (!detail) return;
    navigator.clipboard.writeText(detail.workspace.path);
    toast.success("路径已复制到剪贴板");
  }

  if (loading) {
    return (
      <Card className="border-border/80 bg-card/60 p-8 text-center text-muted">
        <Loader2 className="mx-auto mb-2 size-6 animate-spin text-emerald-400" />
        加载工作区配置中...
      </Card>
    );
  }

  if (!detail) {
    return (
      <Card className="border-red-500/30 bg-red-500/10 p-6 text-red-400">
        <p>未找到该工作区的配置信息。</p>
        <Button variant="secondary" size="sm" onClick={onClose} className="mt-3">
          关闭面板
        </Button>
      </Card>
    );
  }

  const { workspace, circle, pi } = detail;
  const isHome = workspace.id === "home";

  return (
    <Card className="border-border bg-card/95 shadow-xl transition-all">
      {/* Workspace Banner */}
      <div className="border-b border-border/80 p-5 bg-card/70">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <FolderGit2 className="size-5 text-emerald-400 shrink-0" />
              {renaming ? (
                <div className="flex items-center gap-2">
                  <Input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    className="h-8 w-48 text-sm"
                    autoFocus
                  />
                  <Button size="sm" onClick={() => void handleRename()}>
                    保存
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setRenaming(false)}>
                    取消
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-foreground truncate">{workspace.name}</h3>
                  <button
                    onClick={() => setRenaming(true)}
                    className="text-muted hover:text-foreground transition-colors p-1"
                    title="重命名工作区"
                  >
                    <Edit2 className="size-3.5" />
                  </button>
                </div>
              )}

              {isHome && (
                <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                  Home 系统级
                </Badge>
              )}
              {workspace.isGit && (
                <Badge className="bg-orange-500/15 text-orange-400 border-orange-500/30 gap-1">
                  <GitBranch className="size-3" />
                  Git 仓库
                </Badge>
              )}
              {workspace.exists ? (
                <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 gap-1">
                  <CheckCircle2 className="size-3" />
                  目录就绪
                </Badge>
              ) : (
                <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/30 gap-1">
                  <AlertTriangle className="size-3" />
                  目录不存在
                </Badge>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs font-mono text-muted/90">
              <span className="truncate max-w-xl">{workspace.path}</span>
              <button
                onClick={copyPath}
                className="hover:text-foreground transition-colors p-0.5"
                title="复制路径"
              >
                <Copy className="size-3" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void loadDetail()} className="gap-1.5">
              <RefreshCw className="size-3.5" />
              刷新
            </Button>
            <Button variant="secondary" size="sm" onClick={onClose} className="gap-1">
              <X className="size-4" />
              关闭
            </Button>
          </div>
        </div>

        {/* Missing directory alert */}
        {!workspace.exists && (
          <div className="mt-4 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" />
              <span>本地文件系统中不存在此工作区目录，会话挂载后将无法创建文件或运行终端命令。</span>
            </div>
            <Button size="sm" variant="destructive" onClick={() => void handleCreateDir()} className="shrink-0">
              一键创建此目录
            </Button>
          </div>
        )}
      </div>

      {/* Tabs Bar */}
      <div className="flex flex-wrap border-b border-border bg-card/40 px-5 gap-1 pt-2">
        <button
          onClick={() => setActiveTab("circle")}
          className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "circle"
              ? "border-sky-400 text-sky-400 bg-sky-500/10"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <Sliders className="size-3.5" />
          <span>Circle 配置 (.circle)</span>
          {circle.exists ? (
            <span className="rounded bg-sky-500/20 px-1 py-0.2 text-[10px] text-sky-300">独立</span>
          ) : (
            <span className="rounded bg-black/30 px-1 py-0.2 text-[10px] text-muted">继承全局</span>
          )}
        </button>

        <button
          onClick={() => setActiveTab("pi-settings")}
          className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "pi-settings"
              ? "border-purple-400 text-purple-400 bg-purple-500/10"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <Cpu className="size-3.5" />
          <span>Pi 设置 (.pi/settings)</span>
          {pi.settings.exists ? (
            <span className="rounded bg-purple-500/20 px-1 py-0.2 text-[10px] text-purple-300">独立</span>
          ) : (
            <span className="rounded bg-black/30 px-1 py-0.2 text-[10px] text-muted">继承全局</span>
          )}
        </button>

        <button
          onClick={() => setActiveTab("pi-mcp")}
          className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "pi-mcp"
              ? "border-amber-400 text-amber-400 bg-amber-500/10"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <Server className="size-3.5" />
          <span>MCP 服务 ({pi.mcp.servers.length})</span>
        </button>

        <button
          onClick={() => setActiveTab("pi-skills")}
          className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "pi-skills"
              ? "border-emerald-400 text-emerald-400 bg-emerald-500/10"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <Sparkles className="size-3.5" />
          <span>本地技能 ({pi.skills.length})</span>
        </button>

        <button
          onClick={() => setActiveTab("agents-md")}
          className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-all ${
            activeTab === "agents-md"
              ? "border-indigo-400 text-indigo-400 bg-indigo-500/10"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <FileText className="size-3.5" />
          <span>Agent 指令 (AGENTS.md)</span>
          {pi.agentsMd.exists && (
            <span className="rounded bg-indigo-500/20 px-1 py-0.2 text-[10px] text-indigo-300">已生效</span>
          )}
        </button>
      </div>

      {/* Tab Panels */}
      <CardBody className="p-6">
        {/* ======================= Tab 1: Circle Config ======================= */}
        {activeTab === "circle" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-card/60 p-3 rounded-lg border border-border/70">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-foreground">工作区 Circle 核心配置</span>
                  {circle.exists ? (
                    <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/30">
                      文件存在: {circle.path}
                    </Badge>
                  ) : (
                    <Badge className="bg-muted/20 text-muted border-border">
                      未独立配置 (继承全局 ~/.circle/config.json)
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted">
                  挂载在该工作区的会话将优先应用此配置中指定的模型、语言与隔离模式。
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex rounded-md border border-border bg-black/30 p-0.5 text-xs">
                  <button
                    onClick={() => setCircleMode("visual")}
                    className={`px-2.5 py-1 rounded ${circleMode === "visual" ? "bg-card text-foreground font-medium" : "text-muted hover:text-foreground"}`}
                  >
                    可视化表单
                  </button>
                  <button
                    onClick={() => setCircleMode("raw")}
                    className={`px-2.5 py-1 rounded ${circleMode === "raw" ? "bg-card text-foreground font-medium" : "text-muted hover:text-foreground"}`}
                  >
                    Raw JSON
                  </button>
                </div>

                {circle.exists && (
                  <Button variant="destructive" size="sm" onClick={() => void handleRemoveCircle()}>
                    <Trash2 className="size-3.5 mr-1" />
                    移除配置
                  </Button>
                )}
              </div>
            </div>

            {circleMode === "visual" ? (
              <div className="space-y-5 max-w-3xl">
                <div className="grid gap-2">
                  <Label>默认模型覆盖 (Model Override)</Label>
                  <ModelSelect
                    value={circleModel}
                    onChange={setCircleModel}
                  />
                  <span className="text-[11px] text-muted">
                    未指定时将继承全局 ~/.circle/config.json 或 Pi 默认模型。
                  </span>
                </div>

                <div className="grid gap-2">
                  <Label>兜底模型列表 (Fallback Models)</Label>
                  <FallbackModelSelect
                    value={circleFallbacks}
                    onChange={setCircleFallbacks}
                  />
                  <span className="text-[11px] text-muted">
                    主模型报错或超额时自动按序降级重试。
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label>交互语言 (Language)</Label>
                    <NativeSelect value={circleLanguage} onChange={(e) => setCircleLanguage(e.target.value)}>
                      <option value="zh">zh - 简体中文</option>
                      <option value="en">en - English</option>
                    </NativeSelect>
                  </div>

                  <div className="grid gap-2">
                    <Label>会话隔离运行模式 (Run Type)</Label>
                    <NativeSelect value={circleRunType} onChange={(e) => setCircleRunType(e.target.value)}>
                      <option value="parallel">parallel (按群聊/私聊独立会话，推荐)</option>
                      <option value="global">global (全局单一共享会话)</option>
                    </NativeSelect>
                  </div>
                </div>

                <div className="grid gap-2">
                  <Label>安全写入白名单路径 (Allowed Write Paths)</Label>
                  <TagInput
                    value={circleAllowedWritePaths}
                    onChange={setCircleAllowedWritePaths}
                    placeholder="输入 .circle/cases/、reports/*.md 后按回车"
                    aria-label="工作区安全写入白名单路径"
                  />
                  <span className="text-[11px] text-muted">
                    定义在排查只读模式（Triage Mode）下放行写入的目录或文件规则（支持前缀与通配符，如 .circle/cases/、reports/*.md）。
                  </span>
                </div>

                <div className="grid gap-2">
                  <Label>受保护目录 (Protected Write Paths)</Label>
                  <TagInput
                    value={circleProtectedWritePaths}
                    onChange={setCircleProtectedWritePaths}
                    placeholder="留空则用全局配置的默认清单"
                    aria-label="工作区受保护目录"
                  />
                  <span className="text-[11px] text-muted">
                    可写模式下禁止变更的目录或文件规则（支持前缀与通配符）。留空时继承全局 ~/.circle/config.json 的 protectedWritePaths，再没有则用内置默认。
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-border/80 p-3 bg-card/40">
                  <div className="space-y-0.5">
                    <Label className="text-sm">调试日志 (Debug Mode)</Label>
                    <p className="text-xs text-muted">打印详细的协议与工具调用上下文。</p>
                  </div>
                  <Switch checked={circleDebug} onCheckedChange={setCircleDebug} />
                </div>

                <div className="pt-2">
                  <Button disabled={savingCircle} onClick={() => void handleSaveCircle("visual")} className="gap-2">
                    <Save className="size-4" />
                    {savingCircle ? "保存中..." : "保存 Circle 配置"}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <Textarea
                  value={circleRawJson}
                  onChange={(e) => setCircleRawJson(e.target.value)}
                  className="font-mono text-xs h-72 border border-border bg-black/40 p-3 rounded-md"
                  placeholder={'{\n  "model": "anthropic/claude-3-5-sonnet"\n}'}
                />
                <Button disabled={savingCircle} onClick={() => void handleSaveCircle("raw")} className="gap-2">
                  <Save className="size-4" />
                  {savingCircle ? "保存中..." : "覆写并保存 JSON"}
                </Button>
              </div>
            )}
          </div>
        )}

        {/* ======================= Tab 2: Pi Settings ======================= */}
        {activeTab === "pi-settings" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-card/60 p-3 rounded-lg border border-border/70">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-foreground">工作区 Pi 专属设置 (.pi/settings.json)</span>
                  {pi.settings.exists ? (
                    <Badge className="bg-purple-500/15 text-purple-400 border-purple-500/30">
                      文件存在: {pi.settings.path}
                    </Badge>
                  ) : (
                    <Badge className="bg-muted/20 text-muted border-border">
                      未独立配置 (继承全局 ~/.pi/agent/settings.json)
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted">
                  定义 Pi Agent 在本工作区中的默认模型、思考强度和工具启用白名单。
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex rounded-md border border-border bg-black/30 p-0.5 text-xs">
                  <button
                    onClick={() => setPiSettingsMode("visual")}
                    className={`px-2.5 py-1 rounded ${piSettingsMode === "visual" ? "bg-card text-foreground font-medium" : "text-muted hover:text-foreground"}`}
                  >
                    可视化表单
                  </button>
                  <button
                    onClick={() => setPiSettingsMode("raw")}
                    className={`px-2.5 py-1 rounded ${piSettingsMode === "raw" ? "bg-card text-foreground font-medium" : "text-muted hover:text-foreground"}`}
                  >
                    Raw JSON
                  </button>
                </div>

                {pi.settings.exists && (
                  <Button variant="destructive" size="sm" onClick={() => void handleRemovePiSettings()}>
                    <Trash2 className="size-3.5 mr-1" />
                    移除设置
                  </Button>
                )}
              </div>
            </div>

            {piSettingsMode === "visual" ? (
              <div className="space-y-5 max-w-3xl">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label>默认 Provider ID</Label>
                    <Input
                      value={piDefaultProvider}
                      onChange={(e) => setPiDefaultProvider(e.target.value)}
                      placeholder="如 anthropic, openai, cursor, deepseek"
                    />
                    <div className="flex flex-wrap gap-1 text-[11px] text-muted">
                      快捷填充:
                      {["anthropic", "openai", "openrouter", "deepseek", "cursor", "ollama"].map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPiDefaultProvider(p)}
                          className="text-purple-400 hover:underline"
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-2">
                    <Label>默认 Model ID</Label>
                    <Input
                      value={piDefaultModel}
                      onChange={(e) => setPiDefaultModel(e.target.value)}
                      placeholder="如 claude-3-5-sonnet, gpt-4o, deepseek-chat"
                    />
                  </div>
                </div>

                <div className="grid gap-2">
                  <Label>默认思考强度 (Thinking Level)</Label>
                  <NativeSelect
                    value={piDefaultThinkingLevel}
                    onChange={(e) => setPiDefaultThinkingLevel(e.target.value)}
                  >
                    <option value="off">off (关闭思考)</option>
                    <option value="minimal">minimal (微量思考)</option>
                    <option value="low">low (低强度)</option>
                    <option value="medium">medium (中等强度 - 默认)</option>
                    <option value="high">high (深层思考)</option>
                  </NativeSelect>
                </div>

                <div className="grid gap-2">
                  <Label>工作区可用工具集 (Default Tools)</Label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                    {AVAILABLE_TOOLS.map((tool) => {
                      const enabled = piDefaultTools.includes(tool.id);
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => {
                            if (enabled) {
                              setPiDefaultTools(piDefaultTools.filter((t) => t !== tool.id));
                            } else {
                              setPiDefaultTools([...piDefaultTools, tool.id]);
                            }
                          }}
                          className={`flex items-center justify-between p-2 rounded-md border text-left text-xs transition-colors ${
                            enabled
                              ? "border-purple-500/50 bg-purple-500/15 text-purple-200"
                              : "border-border/60 bg-card/40 text-muted hover:border-border"
                          }`}
                        >
                          <span className="font-mono">{tool.id}</span>
                          {enabled ? <Check className="size-3.5 text-purple-400" /> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-2">
                  <Button disabled={savingPiSettings} onClick={() => void handleSavePiSettings("visual")} className="gap-2">
                    <Save className="size-4" />
                    {savingPiSettings ? "保存中..." : "保存 Pi 设置"}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <Textarea
                  value={piRawJson}
                  onChange={(e) => setPiRawJson(e.target.value)}
                  className="font-mono text-xs h-72 border border-border bg-black/40 p-3 rounded-md"
                  placeholder={'{\n  "defaultProvider": "anthropic"\n}'}
                />
                <Button disabled={savingPiSettings} onClick={() => void handleSavePiSettings("raw")} className="gap-2">
                  <Save className="size-4" />
                  {savingPiSettings ? "保存中..." : "覆写并保存 JSON"}
                </Button>
              </div>
            )}
          </div>
        )}

        {/* ======================= Tab 3: Pi MCP ======================= */}
        {activeTab === "pi-mcp" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-card/60 p-3 rounded-lg border border-border/70">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-sm text-foreground">工作区 MCP 服务配置</span>
                  <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30">
                    {pi.mcp.servers.length} 个服务
                  </Badge>
                  {pi.mcp.source === "root" ? (
                    <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px]">
                      根目录 .mcp.json 回退
                    </Badge>
                  ) : pi.mcp.exists ? (
                    <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
                      .pi/mcp.json 生效
                    </Badge>
                  ) : null}
                </div>
                <p className="text-xs text-muted">
                  优先读取 .pi/mcp.json；若不存在则自动回退读取项目根目录 .mcp.json。为当前工作区挂载专属的外部 MCP 工具。
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => setShowAddMcp(!showAddMcp)} className="gap-1.5">
                  <Plus className="size-4" />
                  {showAddMcp ? "取消" : "添加 MCP 服务"}
                </Button>
              </div>
            </div>

            {/* Fallback Notice */}
            {pi.mcp.source === "root" && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-300">
                <div className="flex items-center gap-2">
                  <Info className="size-4 shrink-0 text-amber-400" />
                  <span>
                    未检测到 <code>.pi/mcp.json</code>，当前配置已自动回退读取自根目录 <code>.mcp.json</code>。
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleSyncMcp()}
                  disabled={syncingMcp}
                  className="shrink-0 text-xs"
                >
                  {syncingMcp ? "同步中..." : "一键同步至 .pi/mcp.json"}
                </Button>
              </div>
            )}

            {/* Add MCP Form */}
            {showAddMcp && (
              <Card className="border-amber-500/30 bg-amber-500/5 p-4">
                <h4 className="font-semibold text-sm text-foreground mb-3">配置新 MCP 服务</h4>
                <div className="space-y-4 max-w-2xl">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <Label>服务唯一标识 (Name)</Label>
                      <Input
                        value={mcpName}
                        onChange={(e) => setMcpName(e.target.value)}
                        placeholder="例如 postgres, github, memory"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>协议类型 (Type)</Label>
                      <NativeSelect value={mcpType} onChange={(e) => setMcpType(e.target.value as any)}>
                        <option value="stdio">stdio (本地命令进程)</option>
                        <option value="http">http (远程 HTTP)</option>
                        <option value="sse">sse (Server-Sent Events)</option>
                      </NativeSelect>
                    </div>
                  </div>

                  {mcpType === "stdio" ? (
                    <>
                      <div className="grid gap-1.5">
                        <Label>可执行命令 (Command)</Label>
                        <Input
                          value={mcpCommand}
                          onChange={(e) => setMcpCommand(e.target.value)}
                          placeholder="例如 npx, python, /usr/local/bin/my-mcp"
                        />
                      </div>
                      <div className="grid gap-1.5">
                        <Label>参数列表 (Args, 空格分隔)</Label>
                        <Input
                          value={mcpArgs}
                          onChange={(e) => setMcpArgs(e.target.value)}
                          placeholder="-y @modelcontextprotocol/server-postgres postgresql://localhost/mydb"
                        />
                      </div>
                      <div className="grid gap-1.5">
                        <Label>环境变量 (Env, 每行 KEY=VALUE)</Label>
                        <Textarea
                          value={mcpEnv}
                          onChange={(e) => setMcpEnv(e.target.value)}
                          placeholder={'DEBUG=1\nAPI_KEY=xyz'}
                          className="h-20 font-mono text-xs"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid gap-1.5">
                        <Label>服务地址 (URL)</Label>
                        <Input
                          value={mcpUrl}
                          onChange={(e) => setMcpUrl(e.target.value)}
                          placeholder="https://mcp.internal.net/sse"
                        />
                      </div>
                      <div className="grid gap-1.5">
                        <Label>请求头 (Headers, 每行 Header: Value)</Label>
                        <Textarea
                          value={mcpHeaders}
                          onChange={(e) => setMcpHeaders(e.target.value)}
                          placeholder={'Authorization: Bearer token123'}
                          className="h-20 font-mono text-xs"
                        />
                      </div>
                    </>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <Label>暴露模式 (Exposure)</Label>
                      <NativeSelect value={mcpExposure} onChange={(e) => setMcpExposure(e.target.value as any)}>
                        <option value="direct">direct (直接暴露为 Tool)</option>
                        <option value="codemode">codemode (只读代码化)</option>
                        <option value="deferred">deferred (按需延迟加载)</option>
                        <option value="hidden">hidden (隐藏)</option>
                      </NativeSelect>
                    </div>
                    <div className="grid gap-1.5">
                      <Label>功能描述 (Description)</Label>
                      <Input
                        value={mcpDescription}
                        onChange={(e) => setMcpDescription(e.target.value)}
                        placeholder="该 MCP 工具集的功能用途说明"
                      />
                    </div>
                  </div>

                  <div className="flex gap-2 pt-1">
                    <Button disabled={savingMcp} onClick={() => void handleSaveMcp()}>
                      {savingMcp ? "保存中..." : "保存此 MCP 服务"}
                    </Button>
                    <Button variant="secondary" onClick={() => setShowAddMcp(false)}>
                      取消
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            {/* MCP Servers List */}
            {pi.mcp.servers.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-muted">
                <Server className="mx-auto mb-2 size-8 text-muted/60" />
                <p className="text-sm">该工作区尚未配置专属 MCP 服务。</p>
                <p className="text-xs text-muted/80 mt-1">
                  点击上方 “添加 MCP 服务” 可为本工作区注入定制数据源或 API。
                </p>
              </div>
            ) : (
              <div className="grid gap-3">
                {pi.mcp.servers.map((s) => (
                  <Card key={s.name} className="border-border/80 hover:border-border transition-colors">
                    <CardBody className="flex flex-wrap items-center justify-between gap-4 p-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-foreground">{s.name}</span>
                          <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px]">
                            {s.type}
                          </Badge>
                          <Badge className="bg-blue-500/10 text-blue-400 border-blue-500/20 text-[10px]">
                            {s.exposure}
                          </Badge>
                          {!s.enabled && (
                            <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/30 text-[10px]">
                              已停用
                            </Badge>
                          )}
                        </div>
                        {s.command && (
                          <code className="block truncate text-xs font-mono text-muted/90 max-w-xl">
                            {s.command} {s.args?.join(" ")}
                          </code>
                        )}
                        {s.url && (
                          <code className="block truncate text-xs font-mono text-muted/90 max-w-xl">
                            {s.url}
                          </code>
                        )}
                        {s.description && <p className="text-xs text-muted">{s.description}</p>}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-2 text-xs text-muted">
                          <span>启用</span>
                          <Switch
                            checked={s.enabled}
                            onCheckedChange={() => void handleToggleMcp(s.name, s.enabled)}
                          />
                        </div>
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => void handleRemoveMcp(s.name)}
                          className="px-2"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </CardBody>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ======================= Tab 4: Pi Skills ======================= */}
        {activeTab === "pi-skills" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-card/60 p-3 rounded-lg border border-border/70">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-foreground">工作区本地技能 (.pi/skills)</span>
                  <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                    {pi.skills.length} 个技能
                  </Badge>
                </div>
                <p className="text-xs text-muted">
                  存放于本工作区中的专用技能，遵循 Agent Skills 标准规范，引导 Agent 完成该仓库特定任务。
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => openSkillEditor()} className="gap-1.5">
                  <Plus className="size-4" />
                  新建技能
                </Button>
              </div>
            </div>

            {/* Skill Editor Modal / Card */}
            {showAddSkill && (
              <Card className="border-emerald-500/30 bg-emerald-500/5 p-4">
                <h4 className="font-semibold text-sm text-foreground mb-3">
                  {editingSkillName ? `编辑技能 [${editingSkillName}]` : "创建工作区新技能"}
                </h4>
                <div className="space-y-4 max-w-3xl">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <Label>技能名称 (Slug / Name)</Label>
                      <Input
                        value={skillName}
                        onChange={(e) => setSkillName(e.target.value)}
                        placeholder="例如 deploy-db, code-review, gen-docs"
                        disabled={Boolean(editingSkillName)}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>技能简述 (Description)</Label>
                      <Input
                        value={skillDesc}
                        onChange={(e) => setSkillDesc(e.target.value)}
                        placeholder="简明描述此技能适用的场景与任务触发条件"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-md border border-border/80 p-3 bg-card/40">
                    <div className="space-y-0.5">
                      <Label className="text-xs font-semibold">禁止模型主动调用 (disable-model-invocation)</Label>
                      <p className="text-[11px] text-muted">
                        若启用，则此技能仅能通过手动命令 / 指令调用，Agent 在普通对话中不会自动触发。
                      </p>
                    </div>
                    <Switch checked={skillDisableModel} onCheckedChange={setSkillDisableModel} />
                  </div>

                  <div className="grid gap-1.5">
                    <Label>技能执行指引 (SKILL.md Markdown)</Label>
                    <Textarea
                      value={skillContent}
                      onChange={(e) => setSkillContent(e.target.value)}
                      className="font-mono text-xs h-64 border border-border bg-black/40 p-3 rounded-md"
                      placeholder={'# Skill Title\n\nSteps to execute...'}
                    />
                  </div>

                  <div className="flex gap-2">
                    <Button disabled={savingSkill} onClick={() => void handleSaveSkill()}>
                      {savingSkill ? "保存中..." : "保存此技能"}
                    </Button>
                    <Button variant="secondary" onClick={() => setShowAddSkill(false)}>
                      取消
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            {/* Skills List */}
            {pi.skills.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-muted">
                <Sparkles className="mx-auto mb-2 size-8 text-muted/60" />
                <p className="text-sm">该工作区尚未定义专属技能。</p>
                <p className="text-xs text-muted/80 mt-1">
                  点击上方 “新建技能” 可创建 .pi/skills/&lt;skill&gt;/SKILL.md 技能指令。
                </p>
              </div>
            ) : (
              <div className="grid gap-3">
                {pi.skills.map((s) => (
                  <Card key={s.name} className="border-border/80 hover:border-border transition-colors">
                    <CardBody className="flex flex-wrap items-center justify-between gap-4 p-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-foreground">{s.name}</span>
                          <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
                            项目级
                          </Badge>
                          {s.disableModelInvocation && (
                            <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/30 text-[10px]">
                              仅手动
                            </Badge>
                          )}
                        </div>
                        {s.description && <p className="text-xs text-muted">{s.description}</p>}
                        <code className="block truncate text-xs font-mono text-muted/80 max-w-xl">
                          {s.filePath}
                        </code>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1.5 text-xs text-muted">
                          <span>仅手动调用</span>
                          <Switch
                            checked={s.disableModelInvocation}
                            onCheckedChange={() => void handleToggleSkill(s.name, s.disableModelInvocation)}
                          />
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openSkillEditor(s)}
                          className="gap-1 text-xs"
                        >
                          <Edit2 className="size-3" />
                          查看/编辑
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => void handleRemoveSkill(s.name)}
                          className="px-2"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </CardBody>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ======================= Tab 5: AGENTS.md ======================= */}
        {activeTab === "agents-md" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-card/60 p-3 rounded-lg border border-border/70">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm text-foreground">工作区指令文件 (AGENTS.md)</span>
                  {pi.agentsMd.exists ? (
                    <Badge className="bg-indigo-500/15 text-indigo-400 border-indigo-500/30">
                      文件存在: {pi.agentsMd.path}
                    </Badge>
                  ) : (
                    <Badge className="bg-muted/20 text-muted border-border">尚未创建</Badge>
                  )}
                </div>
                <p className="text-xs text-muted">
                  AGENTS.md 是业界标准的 Agent 上下文指引文件。Pi Agent 会在每次执行任务前自动加载该文件，遵守其中的代码准则与约束。
                </p>
              </div>

              {pi.agentsMd.exists && (
                <Button variant="destructive" size="sm" onClick={() => void handleRemoveAgentsMd()}>
                  <Trash2 className="size-3.5 mr-1" />
                  删除 AGENTS.md
                </Button>
              )}
            </div>

            {/* Quick Templates Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">预置规范模板:</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setAgentsMdContent(AGENTS_MD_TEMPLATES.general)}
                className="text-xs py-1 h-7"
              >
                通用工程规范
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setAgentsMdContent(AGENTS_MD_TEMPLATES.backend)}
                className="text-xs py-1 h-7"
              >
                后端服务规范
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setAgentsMdContent(AGENTS_MD_TEMPLATES.minimal)}
                className="text-xs py-1 h-7"
              >
                极简约定
              </Button>
            </div>

            <div className="space-y-3">
              <Textarea
                value={agentsMdContent}
                onChange={(e) => setAgentsMdContent(e.target.value)}
                className="font-mono text-xs h-96 border border-border bg-black/40 p-4 rounded-md leading-relaxed"
                placeholder={'# Project Agent Instructions\n\nSpecify guidelines for agents working in this repository...'}
              />

              <div className="flex items-center justify-between">
                <Button disabled={savingAgentsMd} onClick={() => void handleSaveAgentsMd()} className="gap-2">
                  <Save className="size-4" />
                  {savingAgentsMd ? "保存中..." : "保存 AGENTS.md"}
                </Button>
                <span className="text-xs text-muted">
                  保存后立即在下一次对该工作区的提问中生效。
                </span>
              </div>
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
