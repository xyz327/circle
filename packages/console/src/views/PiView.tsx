import { useEffect, useState } from "react";
import {
  Cpu,
  Globe,
  HardDrive,
  Package,
  RefreshCw,
  Server,
  Sliders,
  Sparkles,
  Wrench,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Page, PageLede, PageTitle } from "@/components/ui/page";
import { rpc } from "@/lib/rpc";
import type { PiSnap } from "@/components/pi/types";
import { PiModelsManager } from "@/components/pi/PiModelsManager";
import { PiCustomProvidersManager } from "@/components/pi/PiCustomProvidersManager";
import { PiSkillsManager } from "@/components/pi/PiSkillsManager";
import { PiMcpManager } from "@/components/pi/PiMcpManager";
import { PiToolsManager } from "@/components/pi/PiToolsManager";
import { PiPackagesManager } from "@/components/pi/PiPackagesManager";
import { PiRuntimeManager } from "@/components/pi/PiRuntimeManager";

type TabId = "models" | "providers" | "skills" | "mcp" | "tools" | "packages" | "runtime";

export function PiView() {
  const [tab, setTab] = useState<TabId>("models");
  const [snap, setSnap] = useState<PiSnap | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    const out = await rpc<PiSnap>("pi.get");
    setLoading(false);
    if (!out.ok) {
      setError(String(out.error));
      setSnap(null);
      return;
    }
    setError("");
    setSnap(out.result ?? null);
  }

  useEffect(() => {
    void load();
  }, []);

  const modelsCount = snap?.availableModels?.length ?? 0;
  const customProvidersCount = snap?.customProviders?.length ?? 0;
  const skillsCount = snap?.skills?.length ?? 0;
  const mcpCount = snap?.mcpServers?.length ?? 0;
  const toolsCount = snap?.tools?.length ?? 0;
  const packagesCount = snap?.packages?.length ?? 0;

  return (
    <Page>
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
        <div>
          <div className="flex items-center gap-2">
            <Cpu className="size-5 text-emerald-400" />
            <PageTitle>Pi 引擎能力管理台 (Pi Agent Console)</PageTitle>
          </div>
          <PageLede>
            线上问题排查与诊断专属控制台 · 全面掌控 Pi SDK 推理引擎、排查扩展插件包、安全只读/处置权限与 MCP 探针服务。
          </PageLede>
        </div>

        <Button
          variant="secondary"
          size="sm"
          disabled={loading}
          onClick={() => void load()}
          className="gap-1.5 h-8 text-xs"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin text-emerald-400" : ""}`} />
          刷新状态
        </Button>
      </div>

      {error ? (
        <div className="mb-6 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive">
          {error}
        </div>
      ) : null}

      {/* Overview Stat Cards (Responsive Grid) */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-5">
        {/* Card 1: Agent Environment */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-3.5 space-y-1.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <HardDrive className="size-3.5 text-emerald-400" />
              Agent 运行目录
            </span>
            <span className="rounded bg-black/40 px-1.5 py-0.5 text-[10px] text-muted border border-border/50">
              SDK 嵌入
            </span>
          </div>
          <code className="block font-mono text-[11px] text-foreground/90 truncate bg-black/30 p-1.5 rounded select-all">
            {snap?.agentDir || "~/.pi/agent"}
          </code>
          <div className="text-[10px] text-muted truncate">
            自定义模型: {snap?.modelsJsonPath || "~/.pi/agent/models.json"}
          </div>
        </div>

        {/* Card 2: Active Model */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-3.5 space-y-1.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-emerald-400" />
              当前默认模型
            </span>
            <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/30 text-[9px] py-0 px-1.5">
              {snap?.defaultProvider || "未配置"}
            </Badge>
          </div>
          <div className="font-mono text-xs font-bold text-foreground truncate">
            {snap?.defaultModel || "auto"}
          </div>
          <div className="text-[10px] text-muted flex items-center gap-1">
            <span>思考深度:</span>
            <span className="text-emerald-400 font-mono">
              {snap?.defaultThinkingLevel || "medium"}
            </span>
          </div>
        </div>

        {/* Card 3: Custom Providers & MCP */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-3.5 space-y-1.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Globe className="size-3.5 text-emerald-400" />
              自定义 Provider 与 MCP
            </span>
            <span className="text-[10px] text-muted font-mono">
              {customProvidersCount + mcpCount} 项
            </span>
          </div>
          <div className="flex items-center gap-2 pt-0.5">
            <div className="text-xs">
              <span className="text-foreground font-semibold">{customProvidersCount}</span>{" "}
              <span className="text-[10px] text-muted">自定义 Provider</span>
            </div>
            <span className="text-muted/40">·</span>
            <div className="text-xs">
              <span className="text-foreground font-semibold">{mcpCount}</span>{" "}
              <span className="text-[10px] text-muted">MCP 服务</span>
            </div>
          </div>
          <div className="text-[10px] text-muted truncate">
            直连第三方 OpenAI 端点与本地服务
          </div>
        </div>

        {/* Card 4: Tools & Security */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-3.5 space-y-1.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Wrench className="size-3.5 text-sky-400" />
              技能与工具策略
            </span>
            <Badge className="bg-sky-500/10 text-sky-400 border-sky-500/30 text-[9px] py-0 px-1.5">
              审批卡片生效
            </Badge>
          </div>
          <div className="text-xs font-mono">
            <span className="text-foreground font-semibold">{skillsCount}</span>{" "}
            <span className="text-[10px] text-muted">Skills</span>
            <span className="text-muted/40 mx-1">·</span>
            <span className="text-emerald-400 font-semibold">{toolsCount}</span>{" "}
            <span className="text-[10px] text-muted">核心工具</span>
          </div>
          <div className="text-[10px] text-muted truncate">
            飞书私聊审批 · 群聊自动安全隔离
          </div>
        </div>
      </div>

      {/* Main Tabs Navigation Header */}
      <div className="flex border-b border-border/70 mb-5 gap-1.5 overflow-x-auto">
        {(
          [
            { id: "models", label: "模型与推理", count: modelsCount, icon: Cpu },
            { id: "providers", label: "自定义 Provider (models.json)", count: customProvidersCount, icon: Globe },
            { id: "skills", label: "技能中心", count: skillsCount, icon: Zap },
            { id: "mcp", label: "MCP 外部服务", count: mcpCount, icon: Server },
            { id: "tools", label: "工具与权限", count: toolsCount, icon: Wrench },
            { id: "packages", label: "插件生态", count: packagesCount, icon: Package },
            { id: "runtime", label: "运行时与高级设置", icon: Sliders },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const isActive = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border-b-2 transition -mb-px shrink-0 ${
                isActive
                  ? "border-emerald-400 text-foreground bg-emerald-500/5 rounded-t"
                  : "border-transparent text-muted hover:text-foreground hover:bg-card/40"
              }`}
            >
              <Icon className="size-3.5 text-emerald-400/80" />
              <span>{item.label}</span>
              {"count" in item && item.count !== undefined ? (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono ${
                    isActive ? "bg-emerald-500/20 text-emerald-400" : "bg-black/40 text-muted"
                  }`}
                >
                  {item.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Active Tab Content — never mount an editor before the snapshot is known,
          otherwise its defaults can be saved over the real settings. */}
      {!snap ? (
        <div className="rounded-xl border border-border/80 bg-card/40 p-6 text-xs text-muted">
          {error ? "Pi 配置快照加载失败，编辑器已禁用。请先重试刷新。" : "正在加载 Pi 配置快照…"}
        </div>
      ) : (
        <>
          {tab === "models" ? <PiModelsManager snap={snap} onRefresh={load} /> : null}
          {tab === "providers" ? <PiCustomProvidersManager snap={snap} onRefresh={load} /> : null}
          {tab === "skills" ? <PiSkillsManager snap={snap} onRefresh={load} /> : null}
          {tab === "mcp" ? <PiMcpManager snap={snap} onRefresh={load} /> : null}
          {tab === "tools" ? <PiToolsManager snap={snap} onRefresh={load} /> : null}
          {tab === "packages" ? <PiPackagesManager snap={snap} onRefresh={load} /> : null}
          {tab === "runtime" ? <PiRuntimeManager snap={snap} onRefresh={load} /> : null}
        </>
      )}
    </Page>
  );
}
