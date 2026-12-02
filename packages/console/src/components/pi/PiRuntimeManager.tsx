import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Code,
  Flame,
  RefreshCw,
  RotateCcw,
  Save,
  Sliders,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { rpc } from "@/lib/rpc";
import type { PiSnap } from "./types";

interface PiRuntimeManagerProps {
  snap: PiSnap | null;
  onRefresh: () => Promise<void>;
}

export function PiRuntimeManager({ snap, onRefresh }: PiRuntimeManagerProps) {
  const currentSettings = snap?.settings;

  // Visual Form State
  const [compactionEnabled, setCompactionEnabled] = useState(
    currentSettings?.compaction?.enabled ?? true,
  );
  const [reserveTokens, setReserveTokens] = useState<number>(
    currentSettings?.compaction?.reserveTokens ?? 16384,
  );
  const [keepRecentTokens, setKeepRecentTokens] = useState<number>(
    currentSettings?.compaction?.keepRecentTokens ?? 4096,
  );

  const [cacheWarming, setCacheWarming] = useState<"off" | "streaming" | "idle">(
    currentSettings?.cacheWarming ?? "off",
  );

  const [retryEnabled, setRetryEnabled] = useState(currentSettings?.retry?.enabled ?? true);
  const [maxRetries, setMaxRetries] = useState<number>(currentSettings?.retry?.maxRetries ?? 3);
  const [baseDelayMs, setBaseDelayMs] = useState<number>(currentSettings?.retry?.baseDelayMs ?? 1000);

  const [shellPath, setShellPath] = useState(currentSettings?.shellPath ?? "");

  const [savingVisual, setSavingVisual] = useState(false);

  // Raw JSON State
  const [rawJson, setRawJson] = useState(currentSettings?.rawJson || "{}");
  const [savingRaw, setSavingRaw] = useState(false);

  // Reseed only when the persisted settings actually changed; a snapshot
  // refresh for an unrelated reason must not discard in-progress edits.
  const settingsSig = JSON.stringify(currentSettings ?? null);
  const lastSettingsSig = useRef(settingsSig);
  useEffect(() => {
    if (!currentSettings || lastSettingsSig.current === settingsSig) return;
    lastSettingsSig.current = settingsSig;
    setCompactionEnabled(currentSettings.compaction?.enabled ?? true);
    setReserveTokens(currentSettings.compaction?.reserveTokens ?? 16384);
    setKeepRecentTokens(currentSettings.compaction?.keepRecentTokens ?? 4096);
    setCacheWarming(currentSettings.cacheWarming ?? "off");
    setRetryEnabled(currentSettings.retry?.enabled ?? true);
    setMaxRetries(currentSettings.retry?.maxRetries ?? 3);
    setBaseDelayMs(currentSettings.retry?.baseDelayMs ?? 1000);
    setShellPath(currentSettings.shellPath ?? "");
    setRawJson(currentSettings.rawJson || "{}");
  }, [settingsSig, currentSettings]);

  async function handleSaveVisual() {
    setSavingVisual(true);
    const patch = {
      compaction: {
        enabled: compactionEnabled,
        reserveTokens: Number(reserveTokens) || 16384,
        keepRecentTokens: Number(keepRecentTokens) || 4096,
      },
      cacheWarming,
      retry: {
        enabled: retryEnabled,
        maxRetries: Number(maxRetries) || 3,
        baseDelayMs: Number(baseDelayMs) || 1000,
      },
      shellPath: shellPath.trim() || undefined,
    };
    const out = await rpc<{ message?: string }>("pi.settings.update", patch);
    setSavingVisual(false);
    if (out.ok) {
      toast.success(out.result?.message || "运行时参数已保存");
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleSaveRawJson() {
    try {
      JSON.parse(rawJson);
    } catch (e: any) {
      toast.error(`JSON 语法错误: ${e?.message || e}`);
      return;
    }

    setSavingRaw(true);
    const out = await rpc<{ message?: string }>("pi.settings.update", { rawJson });
    setSavingRaw(false);
    if (out.ok) {
      toast.success(out.result?.message || "settings.json 已覆写并生效");
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  return (
    <div className="space-y-6">
      {/* 1. Visual Runtime Parameters */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Sliders className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                Agent 运行时参数 (Runtime Engine Parameters)
              </h3>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              调整 Pi 运行时的上下文压缩边界、缓存预热行为以及异常请求自动重试机制。
            </p>
          </div>

          <Button
            disabled={savingVisual}
            onClick={() => void handleSaveVisual()}
            className="gap-1.5 h-8 text-xs"
          >
            <Save className="size-3.5" />
            {savingVisual ? "保存中…" : "保存运行时参数"}
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {/* Card: Compaction */}
          <div className="rounded-lg border border-border/60 bg-black/30 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <RefreshCw className="size-3.5 text-emerald-400" />
                上下文自动压缩 (Compaction)
              </span>
              <Switch checked={compactionEnabled} onCheckedChange={setCompactionEnabled} />
            </div>
            <p className="text-[11px] text-muted">
              当单轮对话历史接近模型上下文极限时自动总结历史并截断旧轮次，保障对话不中断。
            </p>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="space-y-1">
                <Label className="text-[11px]">保留缓冲 (reserveTokens)</Label>
                <Input
                  type="number"
                  value={reserveTokens}
                  onChange={(e) => setReserveTokens(Number(e.target.value))}
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px]">保留最近轮次 (keepRecentTokens)</Label>
                <Input
                  type="number"
                  value={keepRecentTokens}
                  onChange={(e) => setKeepRecentTokens(Number(e.target.value))}
                  className="h-8 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          {/* Card: Cache Warming & Shell */}
          <div className="rounded-lg border border-border/60 bg-black/30 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Flame className="size-3.5 text-amber-400" />
                Prompt 缓存预热 (Cache Warming)
              </span>
            </div>
            <p className="text-[11px] text-muted">
              利用模型提供商的 Prompt Caching 降低后续调用的首字延迟与 Token 成本。
            </p>

            <div className="space-y-1 pt-1">
              <NativeSelect
                value={cacheWarming}
                onChange={(e) => setCacheWarming(e.target.value as any)}
                className="h-8 text-xs font-mono"
              >
                <option value="off">off (关闭预热)</option>
                <option value="streaming">streaming (推理时流式预热)</option>
                <option value="idle">idle (空闲期间持续保活预热)</option>
              </NativeSelect>
            </div>

            <div className="space-y-1 pt-1">
              <Label className="text-[11px]">自定义 Shell 路径 (可选)</Label>
              <Input
                value={shellPath}
                onChange={(e) => setShellPath(e.target.value)}
                placeholder="默认使用系统 PATH (例如 /bin/zsh)"
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>

          {/* Card: Retry Policy */}
          <div className="rounded-lg border border-border/60 bg-black/30 p-4 space-y-3 md:col-span-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <RotateCcw className="size-3.5 text-purple-400" />
                请求失败重试策略 (Retry Policy)
              </span>
              <Switch checked={retryEnabled} onCheckedChange={setRetryEnabled} />
            </div>
            <p className="text-[11px] text-muted">
              当遇到供应商网络抖动、Rate Limit (429) 或临时服务不可用 (503) 时自动实施指数退避重试。
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1">
                <Label className="text-[11px]">最大重试次数 (maxRetries)</Label>
                <Input
                  type="number"
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(Number(e.target.value))}
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px]">基础重试延迟毫秒 (baseDelayMs)</Label>
                <Input
                  type="number"
                  value={baseDelayMs}
                  onChange={(e) => setBaseDelayMs(Number(e.target.value))}
                  className="h-8 font-mono text-xs"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Raw settings.json Editor */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Code className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                原生 settings.json 代码编辑器 (Raw JSON)
              </h3>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              直接编辑与保存{" "}
              <code className="text-foreground font-mono">
                {snap?.settingsPath || "~/.pi/agent/settings.json"}
              </code>
              。提交前会自动校验 JSON 语法合法性。
            </p>
          </div>

          <Button
            size="sm"
            disabled={savingRaw}
            onClick={() => void handleSaveRawJson()}
            className="gap-1.5 h-8 text-xs"
          >
            <Save className="size-3.5" />
            {savingRaw ? "保存中…" : "覆写并生效配置"}
          </Button>
        </div>

        <Textarea
          rows={14}
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          className="font-mono text-xs p-3.5 rounded-lg border border-border bg-black/50 min-h-[260px] text-foreground leading-relaxed"
        />
      </div>
    </div>
  );
}
