import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FileText,
  FolderGit2,
  GitBranch,
  Plus,
  Server,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Page, PageLede, PageTitle } from "@/components/ui/page";
import { rpc } from "@/lib/rpc";
import { useConsoleStore } from "@/store/useConsoleStore";
import { HOME_WORKSPACE_ID, type WorkspaceCatalog } from "@/lib/workspaces";
import { WorkspaceConfigManager } from "@/components/workspace/WorkspaceConfigManager";

export function WorkspacesView() {
  const { sessions, workspaces, refreshWorkspaces, refreshSessions } = useConsoleStore(
    useShallow((s) => ({
      sessions: s.sessions,
      workspaces: s.workspaces,
      refreshWorkspaces: s.refreshWorkspaces,
      refreshSessions: s.refreshSessions,
    })),
  );
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [adding, setAdding] = useState(false);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);

  // One pass per sessions change instead of a filter per workspace per render.
  const mountedByWorkspace = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      const id = s.workspaceId || workspaces.defaultId;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [sessions, workspaces.defaultId]);

  useEffect(() => {
    void refreshWorkspaces();
    void refreshSessions();
  }, []);

  async function add() {
    const nextPath = path.trim();
    if (!nextPath) return;
    setAdding(true);
    const out = await rpc<WorkspaceCatalog>("workspaces.add", { name: name.trim(), path: nextPath });
    setAdding(false);
    if (!out.ok || !out.result) {
      toast.error(String(out.ok ? "添加失败" : out.error));
      return;
    }
    await refreshWorkspaces();
    setName("");
    setPath("");
    toast.success("工作区已添加");
  }

  async function setDefault(id: string) {
    const out = await rpc<WorkspaceCatalog>("workspaces.setDefault", { id });
    if (!out.ok || !out.result) {
      toast.error(String(out.ok ? "设置失败" : out.error));
      return;
    }
    await refreshWorkspaces();
    toast.success("默认工作区已更新");
  }

  async function remove(id: string) {
    if (!window.confirm("确认删除该工作区？挂载在其上的会话将自动回落至 Home。")) return;
    const out = await rpc<WorkspaceCatalog>("workspaces.remove", { id });
    if (!out.ok || !out.result) {
      toast.error(String(out.ok ? "删除失败" : out.error));
      return;
    }
    if (selectedWorkspaceId === id) {
      setSelectedWorkspaceId(null);
    }
    await refreshWorkspaces();
    await refreshSessions();
    toast.success("已移除工作区");
  }

  return (
    <Page>
      <div className="flex items-center gap-2 mb-1">
        <FolderGit2 className="size-5 text-emerald-400" />
        <PageTitle>工作区中心 (Workspaces)</PageTitle>
      </div>
      <PageLede>
        命名的代码根目录。Home 始终存在且作为系统默认兜底。会话挂载到工作区后，Agent 的 bash 命令与文件读写均以此目录为 CWD 执行。每个工作区可独立拥有 .circle 与 .pi 配置、专属 MCP 服务、本地技能与 AGENTS.md 指令。
      </PageLede>

      {/* Add Workspace Card */}
      <Card className="mb-6 border-border/80 bg-card/60">
        <CardBody className="grid gap-3 sm:grid-cols-[1fr_2.5fr_auto]">
          <div className="grid gap-1.5">
            <Label htmlFor="ws-name">工作区别名</Label>
            <Input id="ws-name" value={name} placeholder="例如 repo 或 api" onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ws-path">本地绝对路径 (Path)</Label>
            <Input
              id="ws-path"
              value={path}
              placeholder="/Users/username/project 或 ~/code/app"
              onChange={(e) => setPath(e.target.value)}
            />
          </div>
          <div className="flex items-end">
            <Button disabled={adding || !path.trim()} onClick={() => void add()} className="gap-1.5">
              <Plus className="size-4" />
              添加工作区
            </Button>
          </div>
        </CardBody>
      </Card>

      {/* Workspace List */}
      <ul className="space-y-4">
        {workspaces.workspaces.map((ws) => {
          const isDefault = ws.id === workspaces.defaultId;
          const isHome = ws.id === HOME_WORKSPACE_ID;
          const isSelected = selectedWorkspaceId === ws.id;
          const mountedCount = mountedByWorkspace.get(ws.id) ?? 0;
          const summary = ws.summary;

          return (
            <li key={ws.id} className="space-y-3">
              <Card
                className={`transition-all border-border/80 hover:border-border ${
                  isSelected ? "ring-1 ring-emerald-500/50 border-emerald-500/50 bg-card/90" : "bg-card/60"
                }`}
              >
                <CardBody className="flex flex-col gap-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground text-sm">{ws.name}</span>
                        {isHome ? (
                          <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">Home 系统级</Badge>
                        ) : null}
                        {isDefault ? (
                          <Badge className="bg-blue-500/15 text-blue-400 border-blue-500/30">默认工作区</Badge>
                        ) : null}
                        {summary?.isGit ? (
                          <Badge className="bg-orange-500/15 text-orange-400 border-orange-500/30 gap-1 text-[11px]">
                            <GitBranch className="size-3" />
                            Git
                          </Badge>
                        ) : null}
                        {summary?.exists === false ? (
                          <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/30 gap-1 text-[11px]">
                            <AlertTriangle className="size-3" />
                            目录不存在
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 gap-1 text-[11px]">
                            <CheckCircle2 className="size-3" />
                            目录正常
                          </Badge>
                        )}
                        {mountedCount > 0 ? (
                          <span className="rounded bg-black/40 px-1.5 py-0.5 text-[11px] text-muted">
                            挂载会话: {mountedCount}
                          </span>
                        ) : null}
                      </div>
                      <code className="block truncate text-xs font-mono text-muted/90 max-w-xl">
                        {ws.path}
                      </code>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant={isSelected ? "default" : "secondary"}
                        size="sm"
                        onClick={() => setSelectedWorkspaceId(isSelected ? null : ws.id)}
                        className="gap-1.5 text-xs"
                      >
                        <Sliders className="size-3.5" />
                        {isSelected ? "收起配置" : "查看与管理配置"}
                      </Button>

                      {isDefault ? null : (
                        <Button variant="secondary" size="sm" onClick={() => void setDefault(ws.id)} className="text-xs">
                          设为默认
                        </Button>
                      )}
                      {isHome ? null : (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => void remove(ws.id)}
                          className="gap-1 px-2.5 text-xs"
                        >
                          <Trash2 className="size-3.5" />
                          移除
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Config Overview Badges */}
                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/40 text-xs">
                    <span className="text-[11px] text-muted/80">工作区配置状态:</span>
                    {summary?.hasCircleConfig ? (
                      <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-400 border border-sky-500/30">
                        <Sliders className="size-3" />
                        .circle 配置生效
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-black/30 px-2 py-0.5 text-[11px] text-muted/70">
                        .circle 继承全局
                      </span>
                    )}

                    {summary?.hasPiSettings ? (
                      <span className="inline-flex items-center gap-1 rounded bg-purple-500/15 px-2 py-0.5 text-[11px] font-medium text-purple-400 border border-purple-500/30">
                        <Cpu className="size-3" />
                        .pi 设置生效
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-black/30 px-2 py-0.5 text-[11px] text-muted/70">
                        .pi 继承全局
                      </span>
                    )}

                    {summary && summary.mcpCount > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-400 border border-amber-500/30">
                        <Server className="size-3" />
                        {summary.mcpCount} 个 MCP 服务
                      </span>
                    ) : null}

                    {summary && summary.skillsCount > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400 border border-emerald-500/30">
                        <Sparkles className="size-3" />
                        {summary.skillsCount} 个本地技能
                      </span>
                    ) : null}

                    {summary?.hasAgentsMd ? (
                      <span className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-400 border border-indigo-500/30">
                        <FileText className="size-3" />
                        AGENTS.md 指令
                      </span>
                    ) : null}
                  </div>
                </CardBody>
              </Card>

              {/* Expanded Workspace Configuration Panel */}
              {isSelected && (
                <div className="pl-2 sm:pl-4 border-l-2 border-emerald-500/40 mt-2">
                  <WorkspaceConfigManager
                    workspaceId={ws.id}
                    onClose={() => setSelectedWorkspaceId(null)}
                    onRefreshCatalog={refreshWorkspaces}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Page>
  );
}
