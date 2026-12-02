import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Cpu,
  Edit2,
  FolderGit2,
  GitFork,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ModelSelect, FallbackModelSelect } from "@/components/ui/model-select";
import { ToolPolicyForm } from "@/components/pi/ToolPolicyForm";
import type { BindingToolsPolicy } from "@/components/pi/types";
import { rpc } from "@/lib/rpc";
import { shortOriginId, type WorkspaceCatalog } from "@/lib/workspaces";
import { BindingChatSelect } from "./BindingChatSelect";

export type FeishuBindingItem = {
  id?: string;
  name?: string;
  app: string;
  chatId: string;
  /** Every group this rule applies to; empty = the bot's default binding. Mirrors backend `chatIds`. */
  chatIds?: string[];
  workspaceId: string;
  systemPrompt?: string;
  profileDir?: string;
  profilePath?: string;
  workspaceMissing?: boolean;
  skillsCount?: number;
  mcpCount?: number;
  toolsPolicy?: BindingToolsPolicy;
  model?: string;
  fallbackModels?: string[];
  enableDownload?: boolean;
};

export type BindingSkillItem = {
  name: string;
  description: string;
  filePath: string;
  disableModelInvocation: boolean;
  content?: string;
};

export type BindingMcpServerItem = {
  name: string;
  type?: string;
  command?: string;
  args?: string[];
  url?: string;
  enabled: boolean;
  description?: string;
};

export type BindingProfileDetail = {
  app: string;
  chatId: string;
  profilePath: string;
  exists: boolean;
  skills: BindingSkillItem[];
  mcp: {
    exists: boolean;
    path: string;
    servers: BindingMcpServerItem[];
  };
  toolsPolicy?: BindingToolsPolicy;
  systemPromptFile?: string;
};

interface FeishuBindingsManagerProps {
  apps: Array<{ id: string; name: string }>;
  bindings: FeishuBindingItem[];
  cat: WorkspaceCatalog;
  onAddBinding: () => void;
  onUpdateBinding: (index: number, patch: Partial<FeishuBindingItem>) => void;
  onRemoveBinding: (index: number) => void;
}

/** Group ids a binding rule covers; empty means the bot's default binding. */
function bindingChatIds(binding: Pick<FeishuBindingItem, "chatId" | "chatIds">): string[] {
  const ids = Array.isArray(binding.chatIds) ? binding.chatIds.map((id) => id.trim()).filter(Boolean) : [];
  if (ids.length > 0) return [...new Set(ids)];
  return binding.chatId?.trim() ? [binding.chatId.trim()] : [];
}

function workspaceOptions(cat: WorkspaceCatalog, selected: string) {
  if (!selected || cat.workspaces.some((ws) => ws.id === selected)) return cat.workspaces;
  return [...cat.workspaces, { id: selected, name: `${selected} (已删除)`, path: "" }];
}

export function FeishuBindingsManager({
  apps,
  bindings,
  cat,
  onAddBinding,
  onUpdateBinding,
  onRemoveBinding,
}: FeishuBindingsManagerProps) {
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  // Active binding & workspace
  const activeIndex = selectedIndex >= 0 && selectedIndex < bindings.length ? selectedIndex : 0;
  const currentBinding = bindings[activeIndex];
  const currentWs = currentBinding ? cat.workspaces.find((w) => w.id === currentBinding.workspaceId) : undefined;
  const wsOpts = currentBinding ? workspaceOptions(cat, currentBinding.workspaceId) : [];
  const currentApp = currentBinding ? apps.find((a) => a.id === currentBinding.app) : undefined;

  // Profile data state
  const [profileDetail, setProfileDetail] = useState<BindingProfileDetail | null>(null);
  const [loadingProfile, setLoadingProfile] = useState<boolean>(false);
  const [detailTab, setDetailTab] = useState<"persona" | "model" | "capabilities">("persona");
  const [capabilityTab, setCapabilityTab] = useState<"skills" | "mcp" | "permissions">("skills");

  const [toolsPolicyForm, setToolsPolicyForm] = useState<BindingToolsPolicy>({
    preset: "default",
    mutatingPolicy: "deny",
    bashPolicy: "diagnostic",
    tools: ["read", "grep", "find", "bash"],
  });
  const [savingPolicy, setSavingPolicy] = useState<boolean>(false);

  // Skills Editor State
  const [showSkillEditor, setShowSkillEditor] = useState<boolean>(false);
  const [editingSkillName, setEditingSkillName] = useState<string>("");
  const [skillName, setSkillName] = useState<string>("");
  const [skillDesc, setSkillDesc] = useState<string>("");
  const [skillContent, setSkillContent] = useState<string>("");
  const [skillDisableModel, setSkillDisableModel] = useState<boolean>(false);
  const [savingSkill, setSavingSkill] = useState<boolean>(false);

  // MCP Editor State
  const [showMcpEditor, setShowMcpEditor] = useState<boolean>(false);
  const [mcpName, setMcpName] = useState<string>("");
  const [mcpType, setMcpType] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState<string>("");
  const [mcpArgs, setMcpArgs] = useState<string>("");
  const [mcpUrl, setMcpUrl] = useState<string>("");
  const [savingMcp, setSavingMcp] = useState<boolean>(false);

  // Feishu chats cache for readable binding
  const [chatNameMap, setChatNameMap] = useState<Record<string, string>>({});
  const [availableChats, setAvailableChats] = useState<Array<{ id: string; name: string; app: string }>>([]);
  const [loadingChats, setLoadingChats] = useState<boolean>(false);

  // Groups of the active rule (after chatNameMap so names resolve on first render).
  const currentChatIds = currentBinding ? bindingChatIds(currentBinding) : [];
  const currentChatTitle = currentChatIds
    .map((id) => (chatNameMap[id] ? `${chatNameMap[id]} (${id})` : id))
    .join("\n");

  const loadChats = useCallback(async () => {
    setLoadingChats(true);
    try {
      const res = await rpc<Array<{ id: string; name: string; app: string }>>("feishu.chats.list");
      if (res.ok && Array.isArray(res.result)) {
        setAvailableChats(res.result);
        const map: Record<string, string> = {};
        for (const c of res.result) map[c.id] = c.name;
        setChatNameMap((prev) => ({ ...prev, ...map }));
      }
    } catch {
      /* ignore */
    } finally {
      setLoadingChats(false);
    }
  }, []);

  useEffect(() => {
    void loadChats();
  }, [loadChats]);

  useEffect(() => {
    const missing = bindings.flatMap((b) => bindingChatIds(b)).filter((id) => id && !chatNameMap[id]);
    if (missing.length === 0) return;
    let unmounted = false;
    async function resolve() {
      try {
        const res = await rpc<Record<string, { id: string; name: string }>>("feishu.entities.resolve", { ids: missing });
        if (!unmounted && res.ok && res.result) {
          const updates: Record<string, string> = {};
          for (const [id, entity] of Object.entries(res.result)) {
            if (entity?.name) updates[id] = entity.name;
          }
          if (Object.keys(updates).length > 0) {
            setChatNameMap((prev) => ({ ...prev, ...updates }));
          }
        }
      } catch {
        /* ignore */
      }
    }
    void resolve();
    return () => {
      unmounted = true;
    };
  }, [bindings, chatNameMap]);

  // Load capability profile. Responses are tagged so a slow request for a
  // previous binding can never paint its skills/MCP over the current one.
  const profileSeq = useRef(0);
  const fetchProfile = async (appId?: string, chat?: string, customDir?: string) => {
    const targetApp = appId ?? currentBinding?.app;
    if (!targetApp) return;
    const seq = ++profileSeq.current;
    setLoadingProfile(true);
    try {
      const res = await rpc<BindingProfileDetail>("binding.profile.get", {
        app: targetApp,
        chatId: chat !== undefined ? chat : currentBinding?.chatId,
        customDir: customDir !== undefined ? customDir : currentBinding?.profileDir,
      });
      if (seq !== profileSeq.current) return;
      if (res.ok && res.result) {
        setProfileDetail(res.result);
      } else {
        setProfileDetail(null);
        toast.error(String(res.ok ? "加载绑定配置失败" : res.error));
      }
    } catch (err) {
      if (seq !== profileSeq.current) return;
      setProfileDetail(null);
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === profileSeq.current) setLoadingProfile(false);
    }
  };

  useEffect(() => {
    // Dropping the old profile first prevents a stale capabilities panel while
    // the new binding's profile is in flight.
    setProfileDetail(null);
    if (currentBinding) {
      void fetchProfile(currentBinding.app, currentBinding.chatId, currentBinding.profileDir);
    }
    setDetailTab("persona");
    setCapabilityTab("skills");
    setShowSkillEditor(false);
    setShowMcpEditor(false);
  }, [currentBinding?.app, currentBinding?.chatId, currentBinding?.profileDir]);
  useEffect(() => {
    if (profileDetail?.toolsPolicy) {
      setToolsPolicyForm(profileDetail.toolsPolicy);
    } else if (currentBinding?.toolsPolicy) {
      setToolsPolicyForm(currentBinding.toolsPolicy);
    } else {
      setToolsPolicyForm({
        preset: "default",
        mutatingPolicy: "deny",
        bashPolicy: "diagnostic",
        tools: ["read", "grep", "find", "bash"],
      });
    }
  }, [profileDetail?.toolsPolicy, currentBinding?.toolsPolicy, activeIndex]);


  const handleAdd = () => {
    onAddBinding();
    setSelectedIndex(bindings.length);
  };

  const handleRemove = (index: number) => {
    onRemoveBinding(index);
    if (selectedIndex >= bindings.length - 1) {
      setSelectedIndex(Math.max(0, bindings.length - 2));
    }
  };


  const handleSaveToolsPolicy = async () => {
    if (!currentBinding?.app) return;
    setSavingPolicy(true);
    try {
      const res = await rpc<{ message: string; detail: BindingProfileDetail }>("binding.profile.saveToolsPolicy", {
        app: currentBinding.app,
        chatId: currentBinding.chatId,
        policy: toolsPolicyForm,
        customDir: currentBinding.profileDir,
      });
      if (res.ok) {
        toast.success(res.result?.message || "工具权限策略已保存");
        if (res.result?.detail) {
          setProfileDetail(res.result.detail);
          onUpdateBinding(activeIndex, { toolsPolicy: res.result.detail.toolsPolicy });
        }
      } else {
        toast.error(res.error || "保存权限策略失败");
      }
    } catch (e: any) {
      toast.error(e?.message || "保存权限策略失败");
    } finally {
      setSavingPolicy(false);
    }
  };

  // Skill handlers
  const handleSaveSkill = async () => {
    if (!currentBinding?.app) return;
    const trimmed = skillName.trim();
    if (!trimmed) {
      toast.error("请输入技能名称");
      return;
    }
    setSavingSkill(true);
    try {
      const res = await rpc<{ message: string; detail: BindingProfileDetail }>("binding.profile.saveSkill", {
        app: currentBinding.app,
        chatId: currentBinding.chatId,
        name: trimmed,
        content: skillContent,
        description: skillDesc.trim() || undefined,
        disableModelInvocation: skillDisableModel,
        customDir: currentBinding.profileDir,
      });
      if (res.ok) {
        toast.success(res.result?.message || "技能已保存");
        if (res.result?.detail) {
          setProfileDetail(res.result.detail);
          onUpdateBinding(activeIndex, { skillsCount: res.result.detail.skills.length });
        }
        setShowSkillEditor(false);
      } else {
        toast.error(res.error || "保存技能失败");
      }
    } catch (e: any) {
      toast.error(e?.message || "保存技能失败");
    } finally {
      setSavingSkill(false);
    }
  };

  const handleToggleSkill = async (name: string, dis: boolean) => {
    if (!currentBinding?.app) return;
    try {
      const res = await rpc<{ message: string; detail: BindingProfileDetail }>("binding.profile.toggleSkill", {
        app: currentBinding.app,
        chatId: currentBinding.chatId,
        name,
        disableModelInvocation: dis,
        customDir: currentBinding.profileDir,
      });
      if (res.ok) {
        toast.success(res.result?.message || "已更新技能设置");
        if (res.result?.detail) setProfileDetail(res.result.detail);
      } else {
        toast.error(res.error || "更新失败");
      }
    } catch (e: any) {
      toast.error(e?.message || "更新失败");
    }
  };

  const handleRemoveSkill = async (name: string) => {
    if (!currentBinding?.app) return;
    if (!window.confirm(`确认删除绑定专属技能 [${name}]？`)) return;
    try {
      const res = await rpc<{ message: string; detail: BindingProfileDetail }>("binding.profile.removeSkill", {
        app: currentBinding.app,
        chatId: currentBinding.chatId,
        name,
        customDir: currentBinding.profileDir,
      });
      if (res.ok) {
        toast.success(res.result?.message || "已移除技能");
        if (res.result?.detail) {
          setProfileDetail(res.result.detail);
          onUpdateBinding(activeIndex, { skillsCount: res.result.detail.skills.length });
        }
      } else {
        toast.error(res.error || "删除技能失败");
      }
    } catch (e: any) {
      toast.error(e?.message || "删除技能失败");
    }
  };

  // MCP handlers
  const handleSaveMcp = async () => {
    if (!currentBinding?.app) return;
    const trimmed = mcpName.trim();
    if (!trimmed) {
      toast.error("请输入 MCP 服务名称");
      return;
    }
    const cfg: Record<string, unknown> = {};
    if (mcpType === "stdio") {
      if (!mcpCommand.trim()) {
        toast.error("stdio 模式必须指定执行命令");
        return;
      }
      cfg.command = mcpCommand.trim();
      const args = mcpArgs.split(/\s+/).map((s) => s.trim()).filter(Boolean);
      if (args.length > 0) cfg.args = args;
    } else {
      if (!mcpUrl.trim()) {
        toast.error("HTTP 模式必须指定 URL");
        return;
      }
      cfg.url = mcpUrl.trim();
    }

    setSavingMcp(true);
    try {
      const res = await rpc<{ message: string; detail: BindingProfileDetail }>("binding.profile.saveMcp", {
        app: currentBinding.app,
        chatId: currentBinding.chatId,
        name: trimmed,
        config: cfg,
        customDir: currentBinding.profileDir,
      });
      if (res.ok) {
        toast.success(res.result?.message || "MCP 服务已保存");
        if (res.result?.detail) {
          setProfileDetail(res.result.detail);
          onUpdateBinding(activeIndex, { mcpCount: res.result.detail.mcp.servers.length });
        }
        setShowMcpEditor(false);
        setMcpName("");
        setMcpCommand("");
        setMcpArgs("");
        setMcpUrl("");
      } else {
        toast.error(res.error || "保存 MCP 失败");
      }
    } catch (e: any) {
      toast.error(e?.message || "保存 MCP 失败");
    } finally {
      setSavingMcp(false);
    }
  };

  const handleToggleMcp = async (name: string, enabled: boolean) => {
    if (!currentBinding?.app) return;
    try {
      const res = await rpc<{ message: string; detail: BindingProfileDetail }>("binding.profile.toggleMcp", {
        app: currentBinding.app,
        chatId: currentBinding.chatId,
        name,
        enabled,
        customDir: currentBinding.profileDir,
      });
      if (res.ok) {
        toast.success(res.result?.message || "状态已切换");
        if (res.result?.detail) setProfileDetail(res.result.detail);
      } else {
        toast.error(res.error || "切换状态失败");
      }
    } catch (e: any) {
      toast.error(e?.message || "切换状态失败");
    }
  };

  const handleRemoveMcp = async (name: string) => {
    if (!currentBinding?.app) return;
    if (!window.confirm(`确认删除绑定专属 MCP 服务 [${name}]？`)) return;
    try {
      const res = await rpc<{ message: string; detail: BindingProfileDetail }>("binding.profile.removeMcp", {
        app: currentBinding.app,
        chatId: currentBinding.chatId,
        name,
        customDir: currentBinding.profileDir,
      });
      if (res.ok) {
        toast.success(res.result?.message || "已移除 MCP 服务");
        if (res.result?.detail) {
          setProfileDetail(res.result.detail);
          onUpdateBinding(activeIndex, { mcpCount: res.result.detail.mcp.servers.length });
        }
      } else {
        toast.error(res.error || "删除失败");
      }
    } catch (e: any) {
      toast.error(e?.message || "删除失败");
    }
  };

  if (apps.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border/60 bg-card/30 p-12 text-center text-xs text-muted">
        请先在「飞书应用」中添加至少一个应用，然后在此配置群绑定。
      </div>
    );
  }

  if (bindings.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-card/30 p-12 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 mb-3">
          <GitFork className="size-6" />
        </div>
        <h4 className="text-sm font-semibold text-foreground mb-1">暂无群与工作区绑定规则</h4>
        <p className="text-xs text-muted max-w-md mx-auto mb-5 leading-relaxed">
          未配置绑定时，飞书私聊与群聊会话将默认挂载至系统的 Home 目录，且不附加专属群定位提示词与私有能力。
        </p>
        <Button onClick={handleAdd} className="gap-1.5 h-9 px-4 text-xs font-medium">
          <Plus className="size-4" />
          添加第一个绑定规则
        </Button>
      </div>
    );
  }

  const effectiveProfilePath = profileDetail?.profilePath || currentBinding?.profilePath || "";

  return (
    <div className="rounded-xl border border-border/80 bg-card/40 overflow-hidden shadow-xs">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 p-4 bg-[#0e0e0e]/50">
        <div>
          <div className="flex items-center gap-2">
            <GitFork className="size-4 text-emerald-400" />
            <h4 className="text-sm font-semibold text-foreground">群与工作区绑定 (Bindings)</h4>
            <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
              {bindings.length} 条规则
            </span>
          </div>
          <p className="mt-1 text-xs text-muted leading-relaxed">
            基于解耦模型：将机器人与群聊 ID 路由到特定工作区代码仓库（CWD），同时加载专属私有能力包（独立 System Prompt、Skills 与 MCP）。
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={handleAdd}
          className="gap-1.5 h-8 text-xs font-medium"
        >
          <Plus className="size-3.5" />
          添加绑定规则
        </Button>
      </div>

      {/* Split Grid */}
      <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] lg:grid-cols-[320px_1fr] divide-y md:divide-y-0 md:divide-x divide-border/60 min-h-[460px]">
        {/* Left Column: Bindings List */}
        <div className="flex flex-col bg-[#0e0e0e]/40 overflow-hidden">
          <div className="flex items-center justify-between border-b border-border/60 px-3.5 py-2.5">
            <span className="text-xs font-medium text-muted">绑定规则列表</span>
            <span className="text-[11px] text-muted/60 font-mono">#{bindings.length}</span>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[500px] p-2 space-y-1">
            {bindings.map((b, i) => {
              const isSelected = i === activeIndex;
              const appInfo = apps.find((a) => a.id === b.app);
              const wsInfo = cat.workspaces.find((w) => w.id === b.workspaceId);
              const hasPrompt = Boolean(b.systemPrompt?.trim());
              const skillsCount = b.skillsCount ?? (isSelected ? profileDetail?.skills.length : undefined);
              const mcpCount = b.mcpCount ?? (isSelected ? profileDetail?.mcp.servers.length : undefined);
              const chatIds = bindingChatIds(b);
              const chatTitle = chatIds
                .map((id) => (chatNameMap[id] ? `${chatNameMap[id]} (${id})` : id))
                .join("\n");

              return (
                <div
                  key={`${b.app}-${b.chatId}-${i}`}
                  onClick={() => setSelectedIndex(i)}
                  className={`group relative flex flex-col gap-1 rounded-md px-2.5 py-1.5 transition text-left cursor-pointer border ${
                    isSelected
                      ? "border-emerald-500/50 bg-emerald-500/10 shadow-xs"
                      : "border-transparent hover:border-border/60 hover:bg-card/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      <Bot className="size-3 text-muted shrink-0" />
                      <span className="text-xs font-medium text-foreground truncate" title={b.name || appInfo?.name || b.app}>
                        {b.name || appInfo?.name || b.app}
                      </span>
                      {b.id ? (
                        <span className="text-[9px] text-muted/40 font-mono shrink-0" title={`规则 ID: ${b.id}`}>
                          #{b.id.slice(-4)}
                        </span>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemove(i);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 text-muted hover:text-rose-400 rounded transition shrink-0"
                      title="删除该规则"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-1 text-[11px] text-muted/70">
                    <span
                      className="font-mono truncate max-w-[150px]"
                      title={chatIds.length > 0 ? chatTitle : "默认绑定"}
                    >
                      {chatIds.length === 0
                        ? "(默认全局)"
                        : chatIds.length === 1
                          ? (chatNameMap[chatIds[0]] ? chatNameMap[chatIds[0]] : shortOriginId(chatIds[0]))
                          : `${chatNameMap[chatIds[0]] || shortOriginId(chatIds[0])} +${chatIds.length - 1}`}
                    </span>
                    <span className="truncate max-w-[100px] text-muted/50 text-[10px]">
                      {wsInfo?.name || b.workspaceId}
                    </span>
                  </div>

                  {(chatIds.length > 1 || hasPrompt || (skillsCount !== undefined && skillsCount > 0) || (mcpCount !== undefined && mcpCount > 0) || b.enableDownload || b.model?.trim()) ? (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[8.5px] font-mono text-muted/60">
                      {chatIds.length > 1 ? (
                        <span className="rounded bg-emerald-500/10 px-1 text-emerald-300">
                          {chatIds.length}群
                        </span>
                      ) : null}
                      {hasPrompt ? (
                        <span className="rounded bg-purple-500/10 px-1 text-purple-300">
                          Prompt
                        </span>
                      ) : null}
                      {skillsCount !== undefined && skillsCount > 0 ? (
                        <span className="rounded bg-emerald-500/10 px-1 text-emerald-300">
                          {skillsCount}技能
                        </span>
                      ) : null}
                      {mcpCount !== undefined && mcpCount > 0 ? (
                        <span className="rounded bg-sky-500/10 px-1 text-sky-300">
                          {mcpCount}MCP
                        </span>
                      ) : null}
                      {b.enableDownload ? (
                        <span className="rounded bg-blue-500/10 px-1 text-blue-300">
                          下载
                        </span>
                      ) : null}
                      {b.model?.trim() ? (
                        <span className="rounded bg-cyan-500/10 px-1 text-cyan-300 max-w-[90px] truncate" title={`专属模型: ${b.model}`}>
                          {b.model}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Column: Detailed Configuration */}
        {currentBinding ? (
          <div className="flex flex-col bg-[#0e0e0e]/20 p-5 overflow-y-auto space-y-6">
            {/* Top Identity Title */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3.5">
              <div className="flex flex-col gap-1.5 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <Input
                    value={currentBinding.name ?? ""}
                    placeholder="输入规则名称（如：技术支持群）"
                    aria-label="绑定规则名称"
                    onChange={(e) => onUpdateBinding(activeIndex, { name: e.target.value })}
                    className="h-7 text-xs font-semibold max-w-xs bg-black/40 border-border/60 focus:border-emerald-500/50"
                  />
                  {currentBinding.id ? (
                    <span className="text-[10px] text-muted/60 font-mono px-2 py-0.5 rounded bg-black/40 border border-border/50 shrink-0 select-all" title="规则唯一 ID">
                      ID: {currentBinding.id}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span className="text-foreground/80 font-medium">{currentApp?.name || currentBinding.app}</span>
                  <span>/</span>
                  <span
                    className="font-mono text-muted/80 max-w-[320px] truncate"
                    title={currentChatIds.length > 0 ? currentChatTitle : "默认绑定"}
                  >
                    {currentChatIds.length === 0
                      ? "默认绑定 (兜底群与私聊)"
                      : currentChatIds
                          .map((id) => (chatNameMap[id] ? `${chatNameMap[id]} (${id})` : id))
                          .join("、")}
                  </span>
                  {currentChatIds.length > 1 ? (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-mono text-emerald-300 border border-emerald-500/20 shrink-0">
                      {currentChatIds.length} 个群
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => fetchProfile(currentBinding.app, currentBinding.chatId, currentBinding.profileDir)}
                  disabled={loadingProfile}
                  className="h-7 text-xs gap-1.5 border-border/60"
                >
                  <RefreshCw className={`size-3.5 ${loadingProfile ? "animate-spin" : ""}`} />
                  刷新能力
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => handleRemove(activeIndex)}
                  className="h-7 text-xs gap-1.5"
                >
                  <Trash2 className="size-3.5" />
                  删除规则
                </Button>
              </div>
            </div>

            <div className="space-y-5">
              {/* Card 1: Routing & CWD Workspace */}
              <div className="rounded-lg border border-border/70 bg-[#121212] p-4 space-y-4">
                <div className="flex items-center justify-between border-b border-border/50 pb-2">
                  <div className="flex items-center gap-1.5">
                    <FolderGit2 className="size-3.5 text-emerald-400" />
                    <span className="text-xs font-semibold text-foreground/90">
                      目标执行工作区 (Execution CWD)
                    </span>
                  </div>
                  <span className="text-[11px] text-muted/60">代码仓库目录</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <Label className="text-xs text-muted mb-1.5 block">所属飞书机器人</Label>
                    <NativeSelect
                      value={currentBinding.app}
                      aria-label="绑定机器人"
                      onChange={(e) => onUpdateBinding(activeIndex, { app: e.target.value })}
                      className="h-8 text-xs w-full"
                    >
                      {apps.map((app) => (
                        <option key={app.id} value={app.id}>
                          {app.name} ({app.id})
                        </option>
                      ))}
                    </NativeSelect>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <Label className="text-xs text-muted">目标群聊 (Chat ID)</Label>
                    </div>
                    <BindingChatSelect
                      values={currentChatIds}
                      onChange={(nextChatIds) => {
                        const patch: Partial<FeishuBindingItem> = {
                          chatId: nextChatIds[0] ?? "",
                          chatIds: nextChatIds.length > 1 ? nextChatIds : undefined,
                        };
                        // Groups in one rule share a capability profile. Pin the current
                        // profile path when the rule starts sharing or its anchor group
                        // changes, so configured skills/MCP never move to another directory.
                        const pinned = currentBinding.profilePath || profileDetail?.profilePath;
                        const hasProfileContent =
                          Boolean(currentBinding.toolsPolicy) ||
                          (currentBinding.skillsCount ?? 0) > 0 ||
                          (currentBinding.mcpCount ?? 0) > 0 ||
                          Boolean(profileDetail && (profileDetail.skills.length > 0 || profileDetail.mcp.servers.length > 0));
                        const anchorChanges = (currentChatIds[0] ?? "") !== (nextChatIds[0] ?? "");
                        const sharesGroups = currentChatIds.length > 1 || nextChatIds.length > 1;
                        if (
                          !currentBinding.profileDir?.trim() &&
                          pinned &&
                          (sharesGroups || (anchorChanges && hasProfileContent))
                        ) {
                          patch.profileDir = pinned;
                        }
                        onUpdateBinding(activeIndex, patch);
                      }}
                      app={currentBinding.app}
                      availableChats={availableChats}
                      chatNameMap={chatNameMap}
                      onRefresh={loadChats}
                      loading={loadingChats}
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <Label className="text-xs text-muted">绑定代码工作区</Label>
                      {currentBinding.workspaceMissing ? (
                        <span className="flex items-center gap-1 text-[10px] text-rose-400 font-medium">
                          <AlertTriangle className="size-3" />
                          原目录已删除
                        </span>
                      ) : null}
                    </div>
                    <NativeSelect
                      value={currentBinding.workspaceId}
                      aria-label="绑定工作目录"
                      onChange={(e) =>
                        onUpdateBinding(activeIndex, { workspaceId: e.target.value, workspaceMissing: false })
                      }
                      className="h-8 text-xs w-full"
                    >
                      {wsOpts.map((ws) => (
                        <option key={ws.id} value={ws.id}>
                          {ws.name}
                          {ws.id === cat.defaultId ? " (默认)" : ""}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                </div>

                {currentWs ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-black/40 px-3 py-2 text-xs font-mono text-muted/90 border border-border/40">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-muted/50 font-sans text-[11px] shrink-0">执行 CWD 路径:</span>
                      <span className="truncate select-all text-foreground/90">{currentWs.path}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(currentWs.path);
                        toast.success("已复制工作区路径");
                      }}
                      className="rounded p-1 text-muted/50 hover:text-foreground hover:bg-card shrink-0 transition"
                      title="复制路径"
                    >
                      <Copy className="size-3.5" />
                    </button>
                  </div>
                ) : null}

                <div className="flex items-center justify-between border-t border-border/50 pt-3">
                  <div>
                    <div className="text-xs font-semibold text-foreground/90">开启排查结论/报告下载 (Markdown)</div>
                    <p className="mt-0.5 text-[11px] text-muted leading-relaxed">
                      在排查完成卡片底部附加 Markdown 下载直链。文件通过自建公网/私网直连下载，不在飞书服务器留痕。默认为关闭。
                    </p>
                  </div>
                  <Switch
                    checked={Boolean(currentBinding.enableDownload)}
                    onCheckedChange={(v) => onUpdateBinding(activeIndex, { enableDownload: v })}
                  />
                </div>
              </div>

              {/* Card 2-4: Persona / Model / Capabilities as page tabs */}
              <div className="rounded-lg border border-border/70 bg-[#121212] overflow-hidden">
                <div className="flex flex-wrap items-center gap-1.5 border-b border-border/50 bg-black/30 p-2">
                  <button
                    type="button"
                    onClick={() => setDetailTab("persona")}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      detailTab === "persona"
                        ? "bg-purple-500/15 text-purple-300 border border-purple-500/30 shadow-xs"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    <Sparkles className="size-3.5" />
                    <span>人设</span>
                    {currentBinding.systemPrompt?.trim() ? (
                      <span className="rounded px-1.5 py-0.5 text-[9px] font-mono bg-purple-500/20 text-purple-200">已配置</span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab("model")}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      detailTab === "model"
                        ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shadow-xs"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    <Cpu className="size-3.5" />
                    <span>模型</span>
                    {currentBinding.model?.trim() ? (
                      <span className="rounded px-1.5 py-0.5 text-[9px] font-mono bg-cyan-500/20 text-cyan-200 max-w-[90px] truncate" title={currentBinding.model}>
                        {currentBinding.model}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab("capabilities")}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      detailTab === "capabilities"
                        ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shadow-xs"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    <Layers className="size-3.5" />
                    <span>能力</span>
                    <span className="rounded px-1.5 py-0.5 text-[9px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/20">
                      {(profileDetail?.skills.length ?? currentBinding.skillsCount ?? 0) + (profileDetail?.mcp.servers.length ?? currentBinding.mcpCount ?? 0)}
                    </span>
                  </button>
                </div>

                {detailTab === "persona" ? (
                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold text-foreground/90">独立 System Prompt (群专属人设)</div>
                        <p className="mt-1 text-[11px] text-muted leading-relaxed">
                          为当前绑定单独配置人设定位与基础指令。会话启动与每一轮推理时完整注入，独立生效，不与其他规则继承或混淆。
                        </p>
                      </div>
                      {currentBinding.systemPrompt?.trim() ? (
                        <span className="text-[10px] font-mono text-purple-300 bg-purple-500/10 px-2 py-0.5 rounded border border-purple-500/20 shrink-0">
                          专属人设生效中
                        </span>
                      ) : (
                        <span className="text-[10px] text-muted/60 shrink-0">未设置</span>
                      )}
                    </div>

                    <Textarea
                      value={currentBinding.systemPrompt ?? ""}
                      rows={8}
                      placeholder={`例如：\n你是当前技术群的前端架构与代码评审顾问。\n\n【行为准则】\n1. 回答严谨精简，优先指出代码中的性能瓶颈与类型缺陷。\n2. 排查问题请优先建议使用内置诊断工具。`}
                      aria-label="绑定群专属系统提示词"
                      className="min-h-40 text-xs font-mono rounded-lg border border-border/70 bg-black/40 p-3 leading-relaxed transition focus:border-purple-500/50"
                      onChange={(e) => onUpdateBinding(activeIndex, { systemPrompt: e.target.value })}
                    />
                  </div>
                ) : null}

                {detailTab === "model" ? (
                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold text-foreground/90">专属模型配置 (Model & Fallback)</div>
                        <p className="mt-1 text-[11px] text-muted leading-relaxed">
                          为当前绑定单独指定推理执行模型。配置后，该群聊会话将优先使用此专属模型执行；留空则继续继承全局的模型调度与熔断回落策略。
                        </p>
                      </div>
                      {currentBinding.model?.trim() ? (
                        <span className="text-[10px] font-mono text-cyan-300 bg-cyan-500/10 px-2 py-0.5 rounded border border-cyan-500/20 shrink-0">
                          专属模型生效中
                        </span>
                      ) : (
                        <span className="text-[10px] text-muted/60 shrink-0">继承全局调度与回落</span>
                      )}
                    </div>

                    <div className="space-y-3">
                      <div>
                        <Label className="text-xs text-muted mb-1 block">主执行模型 (Model)</Label>
                        <ModelSelect
                          value={currentBinding.model || ""}
                          onChange={(next) => onUpdateBinding(activeIndex, { model: next ? next.trim() : undefined })}
                        />
                      </div>

                      <div>
                        <Label className="text-xs text-muted mb-1 block">备用回落模型 (Fallback Models)</Label>
                        <FallbackModelSelect
                          value={currentBinding.fallbackModels || []}
                          onChange={(next) => onUpdateBinding(activeIndex, { fallbackModels: next.length > 0 ? next : undefined })}
                        />
                      </div>
                    </div>
                  </div>
                ) : null}

                {detailTab === "capabilities" ? (
                  <div className="p-4 space-y-4">
                    <div className="flex items-center justify-between border-b border-border/50 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-foreground/90">
                          绑定专属私有能力包 (Skills & MCP)
                        </span>
                        <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                          解耦模型生效中
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCapabilityTab("skills")}
                          className={`text-xs px-2.5 py-1 rounded transition font-medium ${
                            capabilityTab === "skills"
                              ? "bg-card text-foreground border border-border shadow-xs"
                              : "text-muted hover:text-foreground"
                          }`}
                        >
                          专属技能 ({profileDetail?.skills.length ?? 0})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCapabilityTab("mcp")}
                          className={`text-xs px-2.5 py-1 rounded transition font-medium ${
                            capabilityTab === "mcp"
                              ? "bg-card text-foreground border border-border shadow-xs"
                              : "text-muted hover:text-foreground"
                          }`}
                        >
                          专属 MCP ({profileDetail?.mcp.servers.length ?? 0})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCapabilityTab("permissions")}
                          className={`text-xs px-2.5 py-1 rounded transition font-medium ${
                            capabilityTab === "permissions"
                              ? "bg-card text-foreground border border-border shadow-xs"
                              : "text-muted hover:text-foreground"
                          }`}
                        >
                          工具权限 ({toolsPolicyForm.preset === "readonly" ? "只读" : toolsPolicyForm.preset === "full" ? "全能" : toolsPolicyForm.preset === "custom" ? "自定义" : "默认"})
                        </button>
                      </div>
                    </div>

                {/* Profile Directory Info */}
                <div className="rounded-lg bg-black/40 p-3 border border-border/40 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-mono text-muted/90">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-muted/50 font-sans text-[11px] shrink-0">能力存储目录:</span>
                      <span className="truncate select-all text-foreground/90">
                        {effectiveProfilePath || "加载中..."}
                      </span>
                    </div>
                    {effectiveProfilePath ? (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(effectiveProfilePath);
                          toast.success("已复制能力配置目录路径");
                        }}
                        className="rounded p-1 text-muted/50 hover:text-foreground hover:bg-card shrink-0 transition"
                        title="复制能力目录路径"
                      >
                        <Copy className="size-3.5" />
                      </button>
                    ) : null}
                  </div>

                  <p className="text-[11px] text-muted/70 leading-relaxed font-sans">
                    💡 <strong>解耦模型运作机制</strong>：Agent 运行于指定的目标工作区中，本目录存放该绑定独享的私有技能（<code>skills/</code>）与私有服务（<code>mcp.json</code>）。每次会话开始时动态注入，仅对该群有效，绝不污染全局或其他群。你可以直接在下方管理，也可以直接将外部 Skill 文件夹拷入此目录。
                  </p>
                </div>

                {/* TAB 1: SKILLS */}
                {capabilityTab === "skills" ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-foreground/80">
                        已加载私有技能 ({profileDetail?.skills.length ?? 0})
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditingSkillName("");
                          setSkillName("");
                          setSkillDesc("");
                          setSkillContent("# 技能名称\n\n在此填写该群专属的执行说明或工作流。\n");
                          setSkillDisableModel(false);
                          setShowSkillEditor(true);
                        }}
                        className="h-7 text-xs gap-1 border-border/60"
                      >
                        <Plus className="size-3" />
                        添加专属技能
                      </Button>
                    </div>

                    {/* Skill Add/Edit Form */}
                    {showSkillEditor ? (
                      <div className="rounded-lg border border-emerald-500/30 bg-black/60 p-4 space-y-3">
                        <div className="flex items-center justify-between border-b border-border/50 pb-2">
                          <span className="text-xs font-semibold text-emerald-400">
                            {editingSkillName ? `编辑专属技能 [${editingSkillName}]` : "新增专属技能"}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowSkillEditor(false)}
                            className="text-muted hover:text-foreground"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <Label className="text-xs text-muted mb-1 block">技能名称 (标识符)</Label>
                            <Input
                              value={skillName}
                              onChange={(e) => setSkillName(e.target.value)}
                              placeholder="例如 code-review 或 release-check"
                              disabled={Boolean(editingSkillName)}
                              className="h-8 text-xs font-mono"
                            />
                          </div>
                          <div>
                            <Label className="text-xs text-muted mb-1 block">技能描述</Label>
                            <Input
                              value={skillDesc}
                              onChange={(e) => setSkillDesc(e.target.value)}
                              placeholder="简短描述此技能用途与触发时机"
                              className="h-8 text-xs"
                            />
                          </div>
                        </div>

                        <div>
                          <Label className="text-xs text-muted mb-1 block">技能内容 (SKILL.md)</Label>
                          <Textarea
                            value={skillContent}
                            onChange={(e) => setSkillContent(e.target.value)}
                            rows={6}
                            className="text-xs font-mono rounded bg-black/40 p-2.5 leading-relaxed"
                          />
                        </div>

                        <div className="flex items-center justify-between pt-1">
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={!skillDisableModel}
                              onCheckedChange={(checked) => setSkillDisableModel(!checked)}
                            />
                            <span className="text-xs text-muted">允许模型自主按需调用</span>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => setShowSkillEditor(false)}
                              className="h-7 text-xs"
                            >
                              取消
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={handleSaveSkill}
                              disabled={savingSkill}
                              className="h-7 text-xs gap-1.5"
                            >
                              {savingSkill ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                              保存技能
                            </Button>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {/* Skill List */}
                    {profileDetail && profileDetail.skills.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2">
                        {profileDetail.skills.map((skill) => (
                          <div
                            key={skill.name}
                            className="flex items-center justify-between gap-3 rounded-lg border border-border/50 bg-black/30 p-3 hover:border-border/80 transition"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <Wrench className="size-4 text-emerald-400 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-semibold text-foreground truncate">
                                    {skill.name}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <Switch
                                      checked={!skill.disableModelInvocation}
                                      onCheckedChange={(checked) => handleToggleSkill(skill.name, !checked)}
                                      title="切换模型自主调用"
                                    />
                                    <span className="text-[10px] font-mono text-muted/80">
                                      {!skill.disableModelInvocation ? "可自主调用" : "仅手动指令"}
                                    </span>
                                  </div>
                                </div>
                                {skill.description ? (
                                  <p className="text-[11px] text-muted truncate mt-0.5">
                                    {skill.description}
                                  </p>
                                ) : null}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSkillName(skill.name);
                                  setSkillName(skill.name);
                                  setSkillDesc(skill.description || "");
                                  setSkillContent(skill.content || "");
                                  setSkillDisableModel(skill.disableModelInvocation);
                                  setShowSkillEditor(true);
                                }}
                                className="p-1 text-muted hover:text-foreground rounded hover:bg-card transition"
                                title="编辑技能"
                              >
                                <Edit2 className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSkill(skill.name)}
                                className="p-1 text-muted hover:text-rose-400 rounded hover:bg-card transition"
                                title="删除技能"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-border/50 p-6 text-center text-xs text-muted/70">
                        暂无专属私有技能。点击上方「添加专属技能」或直接拷贝到 <code>skills/</code> 目录下即可对该绑定生效。
                      </div>
                    )}
                  </div>
                ) : null}


                {/* TAB 3: TOOLS PERMISSION & SECURITY POLICY */}
                {capabilityTab === "permissions" ? (
                  <div className="space-y-4">
                    <ToolPolicyForm policy={toolsPolicyForm} onChange={setToolsPolicyForm} />
                    {/* Action Bar */}
                    <div className="flex items-center justify-between pt-2 border-t border-border/40">
                      <span className="text-[11px] text-muted/70">
                        保存后写入该绑定的 <code>tools.json</code>，只覆盖这个群或私聊。未保存时继承「Pi 运行时 → 工具与权限」的全局默认。
                      </span>

                      <Button
                        type="button"
                        size="sm"
                        onClick={handleSaveToolsPolicy}
                        disabled={savingPolicy}
                        className="h-7 text-xs gap-1.5"
                      >
                        {savingPolicy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                        保存工具权限策略
                      </Button>
                    </div>
                  </div>
                ) : null}

                {/* TAB 2: MCP */}
                {capabilityTab === "mcp" ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-foreground/80">
                        已配置专属 MCP 服务 ({profileDetail?.mcp.servers.length ?? 0})
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setMcpName("");
                          setMcpType("stdio");
                          setMcpCommand("");
                          setMcpArgs("");
                          setMcpUrl("");
                          setShowMcpEditor(true);
                        }}
                        className="h-7 text-xs gap-1 border-border/60"
                      >
                        <Plus className="size-3" />
                        添加专属 MCP
                      </Button>
                    </div>

                    {/* MCP Add Form */}
                    {showMcpEditor ? (
                      <div className="rounded-lg border border-sky-500/30 bg-black/60 p-4 space-y-3">
                        <div className="flex items-center justify-between border-b border-border/50 pb-2">
                          <span className="text-xs font-semibold text-sky-400">新增专属 MCP 服务</span>
                          <button
                            type="button"
                            onClick={() => setShowMcpEditor(false)}
                            className="text-muted hover:text-foreground"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <Label className="text-xs text-muted mb-1 block">服务标识符 (Name)</Label>
                            <Input
                              value={mcpName}
                              onChange={(e) => setMcpName(e.target.value)}
                              placeholder="例如 jira 或 sentry"
                              className="h-8 text-xs font-mono"
                            />
                          </div>
                          <div>
                            <Label className="text-xs text-muted mb-1 block">连接模式</Label>
                            <NativeSelect
                              value={mcpType}
                              onChange={(e) => setMcpType(e.target.value as "stdio" | "http")}
                              className="h-8 text-xs w-full"
                            >
                              <option value="stdio">本地进程 (stdio)</option>
                              <option value="http">远程端点 (HTTP / SSE)</option>
                            </NativeSelect>
                          </div>
                        </div>

                        {mcpType === "stdio" ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <Label className="text-xs text-muted mb-1 block">可执行命令 (Command)</Label>
                              <Input
                                value={mcpCommand}
                                onChange={(e) => setMcpCommand(e.target.value)}
                                placeholder="例如 npx 或 python3"
                                className="h-8 text-xs font-mono"
                              />
                            </div>
                            <div>
                              <Label className="text-xs text-muted mb-1 block">参数 (Args，空格分隔)</Label>
                              <Input
                                value={mcpArgs}
                                onChange={(e) => setMcpArgs(e.target.value)}
                                placeholder="-y @modelcontextprotocol/server-xxx"
                                className="h-8 text-xs font-mono"
                              />
                            </div>
                          </div>
                        ) : (
                          <div>
                            <Label className="text-xs text-muted mb-1 block">服务 URL</Label>
                            <Input
                              value={mcpUrl}
                              onChange={(e) => setMcpUrl(e.target.value)}
                              placeholder="https://mcp.example.com/api"
                              className="h-8 text-xs font-mono"
                            />
                          </div>
                        )}

                        <div className="flex justify-end gap-2 pt-1">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setShowMcpEditor(false)}
                            className="h-7 text-xs"
                          >
                            取消
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={handleSaveMcp}
                            disabled={savingMcp}
                            className="h-7 text-xs gap-1.5"
                          >
                            {savingMcp ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                            保存 MCP 服务
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {/* MCP List */}
                    {profileDetail && profileDetail.mcp.servers.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2">
                        {profileDetail.mcp.servers.map((srv) => (
                          <div
                            key={srv.name}
                            className="flex items-center justify-between gap-3 rounded-lg border border-border/50 bg-black/30 p-3 hover:border-border/80 transition"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <Server className="size-4 text-sky-400 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-semibold text-foreground truncate">
                                    {srv.name}
                                  </span>
                                  <Badge className="text-[10px] uppercase font-mono px-1.5 py-0">
                                    {srv.type || "stdio"}
                                  </Badge>
                                </div>
                                <p className="text-[11px] text-muted font-mono truncate mt-0.5">
                                  {srv.type === "http"
                                    ? srv.url
                                    : `${srv.command ?? ""} ${(srv.args ?? []).join(" ")}`.trim()}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              <Switch
                                checked={srv.enabled}
                                onCheckedChange={(checked) => handleToggleMcp(srv.name, checked)}
                              />
                              <button
                                type="button"
                                onClick={() => handleRemoveMcp(srv.name)}
                                className="p-1 text-muted hover:text-rose-400 rounded hover:bg-card transition"
                                title="删除 MCP 服务"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-border/50 p-6 text-center text-xs text-muted/70">
                        暂无专属私有 MCP。配置后，该群会话可在保留目标工程 CWD 的前提下直接调用专用 MCP 工具。
                      </div>
                    )}
                  </div>
                ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-muted p-12">
            请在左侧列表中选择一个绑定规则以查看详细配置信息
          </div>
        )}
      </div>
    </div>
  );
}
