import { useState } from "react";
import { toast } from "sonner";
import {
  Check,
  Download,
  Package,
  Plus,
  Puzzle,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { rpc } from "@/lib/rpc";
import type { PiSnap } from "./types";
import { useConsoleStore } from "@/store/useConsoleStore";

interface PiPackagesManagerProps {
  snap: PiSnap | null;
  onRefresh: () => Promise<void>;
}

export function PiPackagesManager({ snap, onRefresh }: PiPackagesManagerProps) {
  const refreshModels = useConsoleStore((s) => s.refreshModels);
  const [source, setSource] = useState("");
  const [installing, setInstalling] = useState(false);

  // Extensions list
  const [newExt, setNewExt] = useState("");
  const [savingExt, setSavingExt] = useState(false);

  const packages = snap?.packages ?? [];
  const extensions = snap?.settings?.extensions ?? [];

  async function handleInstall() {
    const spec = source.trim();
    if (!spec) return;
    setInstalling(true);
    const out = await rpc<{ message?: string }>("pi.install", { source: spec });
    setInstalling(false);
    if (out.ok) {
      toast.success(out.result?.message || "插件包安装成功");
      setSource("");
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleQuickInstall(pkgSource: string) {
    setInstalling(true);
    const out = await rpc<{ message?: string }>("pi.install", { source: pkgSource });
    setInstalling(false);
    if (out.ok) {
      toast.success(out.result?.message || `插件包 [${pkgSource}] 安装成功`);
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleRemove(src: string) {
    if (!confirm(`确定要移除插件包 [${src}] 吗？`)) return;
    const out = await rpc<{ message?: string }>("pi.remove", { source: src });
    if (out.ok) {
      toast.success(out.result?.message || "已移除插件包");
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleAddExtension() {
    const item = newExt.trim();
    if (!item) return;
    if (extensions.includes(item)) {
      toast.error("该扩展规则已存在");
      return;
    }
    const next = [...extensions, item];
    setSavingExt(true);
    const out = await rpc<{ message?: string }>("pi.settings.update", { extensions: next });
    setSavingExt(false);
    if (out.ok) {
      toast.success(out.result?.message || "扩展规则已添加");
      setNewExt("");
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleRemoveExtension(idx: number) {
    const next = extensions.filter((_, i) => i !== idx);
    const out = await rpc<{ message?: string }>("pi.settings.update", { extensions: next });
    if (out.ok) {
      toast.success("扩展规则已移除");
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  return (
    <div className="space-y-6">
      {/* 0. Troubleshooting Ecosystem Recommendations */}
      {snap?.recommendedPackages && snap.recommendedPackages.length > 0 && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/10 p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-500/20 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-foreground">
                  排查助手专属生态推荐 (Troubleshooting Copilot Matrix)
                </h3>
                <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-xs text-emerald-400 border border-emerald-500/30 font-medium">
                  生产级排查标配
                </span>
              </div>
              <p className="mt-1 text-xs text-muted leading-relaxed">
                针对 Circle 问题排查定位精选的 Pi 扩展。提供多源并发排查、外部知识搜索、问诊式卡片与细粒度安全防线。
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
            {snap.recommendedPackages.map((rec) => (
              <div
                key={rec.source}
                className="flex flex-col justify-between p-3.5 rounded-lg border border-border/80 bg-card/60 hover:border-emerald-500/40 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground font-mono">
                      {rec.name}
                    </span>
                    {rec.installed ? (
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded font-mono">
                        <Check className="size-3" />
                        已就绪
                      </span>
                    ) : (
                      <span className="text-[10px] text-muted font-mono">未安装</span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted mt-1.5 line-clamp-2 leading-relaxed">
                    {rec.description}
                  </p>
                </div>

                <div className="mt-3 pt-2 border-t border-border/40 flex items-center justify-between">
                  <code className="text-[10px] text-muted font-mono truncate max-w-[150px]">
                    {rec.source}
                  </code>
                  {rec.installed ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleRemove(rec.source)}
                      className="h-6 px-2 text-[10px] text-muted hover:text-destructive"
                    >
                      移除
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={installing}
                      onClick={() => void handleQuickInstall(rec.source)}
                      className="h-6 px-2 text-[10px] gap-1 text-emerald-400 hover:text-emerald-300 bg-emerald-500/15 border border-emerald-500/30"
                    >
                      <Download className="size-3" />
                      一键安装
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 1. Packages Management */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Package className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                插件包生态 (Packages & Ecosystem)
              </h3>
              <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
                {packages.length} 已安装
              </span>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              安装来自 npm 或 Git 仓库的 Pi 扩展包（如{" "}
              <code className="text-foreground font-mono">npm:pi-cursor-sdk</code>、
              <code className="text-foreground font-mono">npm:pi-mcp-adapter</code>
              ）。安装配置直接写入{" "}
              <code className="text-foreground font-mono">~/.pi/agent/settings.json</code>。
            </p>
          </div>
        </div>

        {/* Install Bar */}
        <div className="flex flex-wrap gap-2 max-w-2xl">
          <Input
            value={source}
            placeholder="npm:@scope/pkg 或 git:github.com/user/repo"
            onChange={(e) => setSource(e.target.value)}
            className="flex-1 min-w-[280px] h-9 text-xs font-mono"
          />
          <Button
            disabled={installing || !source.trim()}
            onClick={() => void handleInstall()}
            className="gap-1.5 h-9 text-xs"
          >
            <Plus className="size-4" />
            {installing ? "正在安装…" : "安装扩展包"}
          </Button>
        </div>

        {/* Packages List */}
        {packages.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/60 p-6 text-center text-xs text-muted">
            尚未安装任何扩展 package。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {packages.map((row) => (
              <Card key={row.source} className="border-border/70 hover:border-border transition-colors">
                <CardBody className="flex items-center justify-between gap-3 p-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground truncate font-mono">
                      {row.source}
                    </div>
                    <code className="text-[10px] text-muted truncate block font-mono mt-0.5">
                      {row.scope || "global"}
                      {row.installedPath ? ` · ${row.installedPath}` : ""}
                    </code>
                  </div>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => void handleRemove(row.source)}
                    className="size-7 p-0 shrink-0"
                    title="移除该插件"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </CardBody>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* 2. Extensions List & Directives */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Puzzle className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                扩展与加载指令 (Extensions Directives)
              </h3>
              <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
                {extensions.length} 规则
              </span>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              控制 Pi 内置或独立扩展的启用策略。例如输入{" "}
              <code className="text-foreground font-mono">-builtin:mcp</code> 可屏蔽默认内置的 MCP 插件；输入本地绝对路径可直接挂载自定义脚本扩展。
            </p>
          </div>
        </div>

        {/* Add Extension Input */}
        <div className="flex flex-wrap gap-2 max-w-xl">
          <Input
            value={newExt}
            placeholder="-builtin:mcp 或 /path/to/extension.ts"
            onChange={(e) => setNewExt(e.target.value)}
            className="flex-1 min-w-[260px] h-8 text-xs font-mono"
          />
          <Button
            size="sm"
            disabled={savingExt || !newExt.trim()}
            onClick={() => void handleAddExtension()}
            className="gap-1.5 h-8 text-xs"
          >
            <Plus className="size-3.5" />
            添加规则
          </Button>
        </div>

        {/* Extensions List */}
        {extensions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/60 p-4 text-center text-xs text-muted">
            未配置额外扩展加载规则（所有标准内置扩展均按默认策略加载）。
          </div>
        ) : (
          <div className="space-y-2">
            {extensions.map((ext, idx) => (
              <div
                key={ext + idx}
                className="flex items-center justify-between p-2.5 rounded-lg border border-border/60 bg-black/30 text-xs font-mono"
              >
                <div className="flex items-center gap-2 truncate">
                  <span className="text-emerald-400">#</span>
                  <span className="text-foreground truncate">{ext}</span>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleRemoveExtension(idx)}
                  className="size-6 p-0 text-muted hover:text-destructive shrink-0"
                >
                  <Trash2 className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
