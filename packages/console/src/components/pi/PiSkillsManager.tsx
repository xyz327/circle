import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Edit3,
  FileCode,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { rpc } from "@/lib/rpc";
import type { PiSkillItem, PiSnap } from "./types";

interface PiSkillsManagerProps {
  snap: PiSnap | null;
  onRefresh: () => Promise<void>;
}

const TEMPLATE_EXAMPLE = `# 角色与核心目标
你是一名专业的代码审计与架构审查专家。当用户请求审查代码或架构设计时，专注于：
1. 性能瓶颈与高并发安全隐患
2. 异常边界与错误处理完备性
3. 遵循仓库现有代码规范

# 执行步骤
1. 使用 \`read\` 工具仔细分析相关源文件
2. 识别潜在的内存泄漏、并发竞态或类型漏洞
3. 提供具体的修复方案与 Unified Diff 建议

# 注意事项
- 绝不引入无关依赖
- 遵循单一职责与清晰命名
`;

export function PiSkillsManager({ snap, onRefresh }: PiSkillsManagerProps) {
  const [search, setSearch] = useState("");
  const [filterSource, setFilterSource] = useState<string>("all");

  // Create Form State
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newAutoInvoke, setNewAutoInvoke] = useState(true);
  const [newContent, setNewContent] = useState("");
  const [savingNew, setSavingNew] = useState(false);

  // Edit / View State
  const [editingSkill, setEditingSkill] = useState<PiSkillItem | null>(null);
  const [editDesc, setEditDesc] = useState("");
  const [editAutoInvoke, setEditAutoInvoke] = useState(true);
  const [editContent, setEditContent] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const skills = snap?.skills ?? [];

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return skills.filter((s) => {
      if (filterSource !== "all" && s.source !== filterSource) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        (s.content && s.content.toLowerCase().includes(q))
      );
    });
  }, [skills, search, filterSource]);

  async function handleCreateSkill() {
    const name = newName.trim();
    if (!name) {
      toast.error("请输入技能名称");
      return;
    }
    setSavingNew(true);
    const out = await rpc<{ message?: string }>("pi.skills.save", {
      name,
      description: newDesc.trim() || undefined,
      disableModelInvocation: !newAutoInvoke,
      content: newContent,
    });
    setSavingNew(false);
    if (out.ok) {
      toast.success(out.result?.message || `技能 [${name}] 已创建`);
      setNewName("");
      setNewDesc("");
      setNewContent("");
      setShowCreate(false);
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  function handleStartEdit(s: PiSkillItem) {
    setEditingSkill(s);
    setEditDesc(s.description);
    setEditAutoInvoke(!s.disableModelInvocation);
    setEditContent(s.content || "");
  }

  async function handleSaveEdit() {
    if (!editingSkill) return;
    setSavingEdit(true);
    const out = await rpc<{ message?: string }>("pi.skills.save", {
      name: editingSkill.name,
      description: editDesc.trim() || undefined,
      disableModelInvocation: !editAutoInvoke,
      content: editContent,
    });
    setSavingEdit(false);
    if (out.ok) {
      toast.success(out.result?.message || `已更新技能 [${editingSkill.name}]`);
      setEditingSkill(null);
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleToggleSkill(name: string, currentDisabled: boolean) {
    const nextDisabled = !currentDisabled;
    const out = await rpc<{ message?: string }>("pi.skills.toggle", {
      name,
      disableModelInvocation: nextDisabled,
    });
    if (out.ok) {
      toast.success(
        nextDisabled
          ? `已将技能 [${name}] 设为仅手动调用`
          : `已恢复技能 [${name}] 的模型自主调用`,
      );
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleDeleteSkill(name: string) {
    if (!confirm(`确定要删除技能 [${name}] 吗？此操作将从磁盘移除该技能文件。`)) return;
    const out = await rpc<{ message?: string }>("pi.skills.remove", { name });
    if (out.ok) {
      toast.success(out.result?.message || `已删除技能 [${name}]`);
      if (editingSkill?.name === name) setEditingSkill(null);
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  return (
    <div className="space-y-6">
      {/* 1. Header Banner & Actions */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                Agent 技能体系 (Agent Skills)
              </h3>
              <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
                {skills.length} 已加载
              </span>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              遵循 Agent Skills 标准。技能是引导 Pi 解决特定领域任务的结构化指令文件（
              <code className="text-foreground font-mono">SKILL.md</code>
              ）。模型在推理时会按需动态注入技能，也支持在对话中以{" "}
              <code className="text-foreground font-mono">/skill:名称</code> 显式指定。
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              onClick={() => {
                setShowCreate(!showCreate);
                if (!showCreate && !newContent) setNewContent(TEMPLATE_EXAMPLE);
              }}
              className="gap-1.5 h-8 text-xs"
            >
              {showCreate ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
              {showCreate ? "取消创建" : "新建技能"}
            </Button>
          </div>
        </div>

        {/* Create Skill Panel */}
        {showCreate ? (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 space-y-4 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Sparkles className="size-3.5 text-emerald-400" />
                创建新技能 (写入 ~/.pi/agent/skills)
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setNewContent(TEMPLATE_EXAMPLE)}
                className="h-6 text-[10px]"
              >
                载入规范模板
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="skill-new-name" className="text-xs">
                  技能唯一标识 (Skill Name)
                </Label>
                <Input
                  id="skill-new-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "-"))}
                  placeholder="例如 code-review 或 git-helper"
                  className="h-8 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="skill-new-desc" className="text-xs">
                  技能简述 (Prompt 匹配描述)
                </Label>
                <Input
                  id="skill-new-desc"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="用于模型理解何时该调用本技能的简明描述"
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border/60 bg-black/30 p-2.5">
              <div>
                <span className="text-xs font-semibold text-foreground block">
                  允许模型自主识别并调用 (Auto-Invocation)
                </span>
                <span className="text-[10px] text-muted">
                  开启后模型会根据用户意图自动加载此技能；关闭后仅能通过 /skill 显式执行
                </span>
              </div>
              <Switch checked={newAutoInvoke} onCheckedChange={setNewAutoInvoke} />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">技能 Markdown 指令内容 (SKILL.md Body)</Label>
              <Textarea
                rows={10}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="# 技能指令说明..."
                className="font-mono text-xs p-3 rounded-lg border border-border bg-black/40 min-h-[180px]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => setShowCreate(false)} className="h-8 text-xs">
                取消
              </Button>
              <Button
                size="sm"
                disabled={savingNew || !newName.trim()}
                onClick={() => void handleCreateSkill()}
                className="gap-1.5 h-8 text-xs"
              >
                <Save className="size-3.5" />
                {savingNew ? "保存中…" : "立即创建技能"}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Search and Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setFilterSource("all")}
              className={`rounded px-2.5 py-0.5 transition font-mono ${
                filterSource === "all"
                  ? "bg-emerald-500/20 text-emerald-400 font-semibold border border-emerald-500/40"
                  : "text-muted hover:text-foreground hover:bg-card border border-transparent"
              }`}
            >
              全部 ({skills.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterSource("global")}
              className={`rounded px-2.5 py-0.5 transition font-mono ${
                filterSource === "global"
                  ? "bg-emerald-500/20 text-emerald-400 font-semibold border border-emerald-500/40"
                  : "text-muted hover:text-foreground hover:bg-card border border-transparent"
              }`}
            >
              全局 (~/.pi/agent) (
              {skills.filter((s) => s.source === "global").length})
            </button>
            <button
              type="button"
              onClick={() => setFilterSource("package")}
              className={`rounded px-2.5 py-0.5 transition font-mono ${
                filterSource === "package"
                  ? "bg-emerald-500/20 text-emerald-400 font-semibold border border-emerald-500/40"
                  : "text-muted hover:text-foreground hover:bg-card border border-transparent"
              }`}
            >
              插件内置 ({skills.filter((s) => s.source === "package").length})
            </button>
          </div>

          <div className="relative min-w-[220px]">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索技能名称或描述..."
              className="h-8 pl-8 text-xs font-mono"
            />
          </div>
        </div>

        {/* Skills Cards Grid */}
        {filteredSkills.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/60 p-8 text-center text-xs text-muted">
            {skills.length === 0
              ? "暂无已安装技能。点击右上角“新建技能”创建第一个自定义技能。"
              : "未找到符合条件的技能。"}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {filteredSkills.map((s) => {
              const isEditing = editingSkill?.name === s.name;
              return (
                <Card
                  key={s.name}
                  className={`border transition-colors ${
                    isEditing ? "border-emerald-500/60 bg-emerald-500/5" : "border-border/70 hover:border-border"
                  }`}
                >
                  <CardBody className="p-4 space-y-3">
                    {/* Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-xs font-bold text-foreground">
                            {s.name}
                          </span>
                          <Badge
                            className={`text-[9px] py-0 px-1.5 ${
                              s.source === "global"
                                ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                : "bg-card text-muted border-border"
                            }`}
                          >
                            {s.source === "global" ? "全局技能" : s.source === "package" ? "插件内置" : "项目技能"}
                          </Badge>
                          {s.disableModelInvocation ? (
                            <Badge className="bg-amber-500/10 text-amber-400 border-amber-500/30 text-[9px] py-0 px-1.5">
                              仅手动触发
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/30 text-[9px] py-0 px-1.5">
                              模型自主调用
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-muted line-clamp-2 leading-relaxed">
                          {s.description || "暂无描述"}
                        </p>
                      </div>

                      {/* Delete button (global only) */}
                      {s.source === "global" ? (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => void handleDeleteSkill(s.name)}
                          className="size-7 p-0 shrink-0"
                          title="删除该技能"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      ) : null}
                    </div>

                    {/* Path */}
                    <code className="text-[10px] text-muted truncate block font-mono bg-black/30 p-1.5 rounded">
                      {s.filePath}
                    </code>

                    {/* Footer Actions */}
                    <div className="flex items-center justify-between pt-1 border-t border-border/40">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-muted">自主调用:</span>
                        <Switch
                          checked={!s.disableModelInvocation}
                          onCheckedChange={() => void handleToggleSkill(s.name, s.disableModelInvocation)}
                          disabled={s.source !== "global"}
                        />
                      </div>

                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleStartEdit(s)}
                        className="h-7 text-xs gap-1"
                      >
                        <Edit3 className="size-3" />
                        {s.source === "global" ? "查看并编辑" : "查看详情"}
                      </Button>
                    </div>
                  </CardBody>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Edit / View Modal Panel */}
      {editingSkill ? (
        <div className="rounded-xl border border-border/80 bg-card/60 p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between border-b border-border/50 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <FileCode className="size-4 text-emerald-400" />
                <h4 className="text-sm font-semibold text-foreground font-mono">
                  技能详情: {editingSkill.name}
                </h4>
                <Badge className="text-[10px] py-0 px-1.5 bg-black/40 text-muted border-border">
                  {editingSkill.source}
                </Badge>
              </div>
              <p className="text-[11px] text-muted mt-0.5">{editingSkill.filePath}</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setEditingSkill(null)} className="size-7 p-0">
              <X className="size-4" />
            </Button>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">描述说明 (Description)</Label>
              <Input
                value={editDesc}
                disabled={editingSkill.source !== "global"}
                onChange={(e) => setEditDesc(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border/60 bg-black/30 p-2.5">
              <div>
                <span className="text-xs font-semibold text-foreground block">
                  允许模型自主识别并调用
                </span>
                <span className="text-[10px] text-muted">
                  控制该技能是否在推理时注入 System Prompt
                </span>
              </div>
              <Switch
                checked={editAutoInvoke}
                disabled={editingSkill.source !== "global"}
                onCheckedChange={setEditAutoInvoke}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">技能 Markdown 正文 (SKILL.md)</Label>
              <Textarea
                rows={12}
                value={editContent}
                disabled={editingSkill.source !== "global"}
                onChange={(e) => setEditContent(e.target.value)}
                className="font-mono text-xs p-3 rounded-lg border border-border bg-black/40 min-h-[220px]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1 border-t border-border/40">
            <Button size="sm" variant="secondary" onClick={() => setEditingSkill(null)} className="h-8 text-xs">
              关闭
            </Button>
            {editingSkill.source === "global" ? (
              <Button
                size="sm"
                disabled={savingEdit}
                onClick={() => void handleSaveEdit()}
                className="gap-1.5 h-8 text-xs"
              >
                <Save className="size-3.5" />
                {savingEdit ? "保存中…" : "保存修改"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
