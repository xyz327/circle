import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Brain,
  Check,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { rpc } from "@/lib/rpc";
import type { PiSnap } from "./types";
import { useConsoleStore } from "@/store/useConsoleStore";

interface PiModelsManagerProps {
  snap: PiSnap | null;
  onRefresh: () => Promise<void>;
}

const COMMON_PROVIDERS = ["cursor", "openai", "anthropic", "deepseek", "groq", "openrouter"];

export function PiModelsManager({ snap, onRefresh }: PiModelsManagerProps) {
  const refreshModels = useConsoleStore((s) => s.refreshModels);

  // Default Model form
  const [provider, setProvider] = useState(snap?.defaultProvider || "cursor");
  const [model, setModel] = useState(snap?.defaultModel || "auto");
  const [thinkingLevel, setThinkingLevel] = useState(snap?.defaultThinkingLevel || "medium");
  const [savingDefaults, setSavingDefaults] = useState(false);

  // Reseed only when the server's default inference policy actually changed:
  // a blind "sync on every snapshot" would wipe edits made while a refresh is
  // in flight (e.g. right after saving a credential).
  const defaultsSig = JSON.stringify([
    snap?.defaultProvider ?? "",
    snap?.defaultModel ?? "",
    snap?.defaultThinkingLevel ?? "",
  ]);
  const lastDefaultsSig = useRef(defaultsSig);
  useEffect(() => {
    if (lastDefaultsSig.current === defaultsSig) return;
    lastDefaultsSig.current = defaultsSig;
    setProvider(snap?.defaultProvider || "cursor");
    setModel(snap?.defaultModel || "auto");
    setThinkingLevel(snap?.defaultThinkingLevel || "medium");
  }, [defaultsSig, snap]);

  // Auth Key form
  const [authProvider, setAuthProvider] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [savingAuth, setSavingAuth] = useState(false);

  // Model filter
  const [modelSearch, setModelSearch] = useState("");
  const [selectedProvider, setSelectedProvider] = useState<string>("all");

  const models = snap?.availableModels ?? [];
  const credentials = snap?.credentials ?? [];

  // Distinct providers
  const distinctProviders = useMemo(() => {
    const set = new Set<string>();
    for (const m of models) {
      if (m.provider) set.add(m.provider);
    }
    for (const c of credentials) {
      if (c.providerId) set.add(c.providerId);
    }
    return Array.from(set).sort();
  }, [models, credentials]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return models.filter((m) => {
      if (selectedProvider !== "all" && m.provider !== selectedProvider) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        (m.name && m.name.toLowerCase().includes(q)) ||
        m.provider.toLowerCase().includes(q)
      );
    });
  }, [models, modelSearch, selectedProvider]);

  // Models available for current default provider
  const modelsForSelectedProvider = useMemo(() => {
    return models.filter((m) => m.provider === provider);
  }, [models, provider]);

  async function handleSaveDefaults() {
    setSavingDefaults(true);
    const out = await rpc<{ message?: string }>("pi.settings.update", {
      defaultProvider: provider.trim(),
      defaultModel: model.trim(),
      defaultThinkingLevel: thinkingLevel,
    });
    setSavingDefaults(false);
    if (out.ok) {
      toast.success(out.result?.message || "默认模型与推理策略已保存");
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleSetAuth() {
    const pid = authProvider.trim();
    const key = apiKey.trim();
    if (!pid || !key) {
      toast.error("请输入 Provider 名称与 API Key");
      return;
    }
    setSavingAuth(true);
    const out = await rpc<{ message?: string }>("pi.auth.set", {
      providerId: pid,
      apiKey: key,
      type: "api_key",
    });
    setSavingAuth(false);
    if (out.ok) {
      toast.success(out.result?.message || `已保存 ${pid} 凭据`);
      setAuthProvider("");
      setApiKey("");
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleRemoveAuth(pid: string) {
    if (!confirm(`确定要移除 Provider [${pid}] 的凭据吗？移除后相关模型可能不可用。`)) return;
    const out = await rpc<{ message?: string }>("pi.auth.remove", { providerId: pid });
    if (out.ok) {
      toast.success(out.result?.message || `已移除 ${pid} 凭据`);
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleQuickSetDefaultModel(m: { provider: string; id: string }) {
    setProvider(m.provider);
    setModel(m.id);
    const out = await rpc<{ message?: string }>("pi.settings.update", {
      defaultProvider: m.provider,
      defaultModel: m.id,
      defaultThinkingLevel: thinkingLevel,
    });
    if (out.ok) {
      toast.success(`已将默认模型切换为 ${m.provider}/${m.id}`);
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  return (
    <div className="space-y-6">
      {/* 1. Default Model & Inference Strategy */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                默认模型与推理思考策略 (Default Inference Policy)
              </h3>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              设置 Circle 调度 Pi SDK 时默认选取的推理提供商、模型与思考深度。保存后自动写入{" "}
              <code className="text-foreground font-mono">~/.pi/agent/settings.json</code> 并热重载。
            </p>
          </div>
          <Button
            disabled={savingDefaults || !provider.trim() || !model.trim()}
            onClick={() => void handleSaveDefaults()}
            className="gap-1.5 h-8 text-xs"
          >
            <Save className="size-3.5" />
            {savingDefaults ? "保存中…" : "保存默认设置"}
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          {/* Provider */}
          <div className="space-y-1.5">
            <Label htmlFor="def-provider" className="text-xs">
              默认推理商 (Provider)
            </Label>
            <Input
              id="def-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="例如 cursor 或 openai"
              className="h-9 font-mono text-xs"
            />
            {distinctProviders.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-1">
                {distinctProviders.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setProvider(p);
                      // If switching provider and current model not in this provider, reset or pick first
                      const match = models.find((m) => m.provider === p);
                      if (match) setModel(match.id);
                    }}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-mono transition border ${
                      provider === p
                        ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                        : "bg-black/30 text-muted hover:text-foreground border-border/50"
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Model */}
          <div className="space-y-1.5">
            <Label htmlFor="def-model" className="text-xs">
              默认模型标识 (Model ID)
            </Label>
            <div className="space-y-1">
              <Input
                id="def-model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="例如 auto 或 claude-3-7-sonnet"
                className="h-9 font-mono text-xs"
              />
              {modelsForSelectedProvider.length > 0 ? (
                <div className="text-[10px] text-muted truncate">
                  候选模型 ({modelsForSelectedProvider.length} 个):{" "}
                  {modelsForSelectedProvider.slice(0, 4).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setModel(m.id)}
                      className="inline-block text-emerald-400 hover:underline mr-1 font-mono"
                    >
                      {m.id}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          {/* Thinking Level */}
          <div className="space-y-1.5">
            <Label htmlFor="def-thinking" className="text-xs">
              默认思考深度 (Thinking Level)
            </Label>
            <NativeSelect
              id="def-thinking"
              value={thinkingLevel}
              onChange={(e) => setThinkingLevel(e.target.value)}
              className="h-9 text-xs"
            >
              <option value="off">关闭思考 (Off - 纯输出)</option>
              <option value="minimal">Minimal (轻微推理)</option>
              <option value="low">Low (低度思考)</option>
              <option value="medium">Medium (标准平衡思考 - 推荐)</option>
              <option value="high">High (深度长思考)</option>
            </NativeSelect>
            <span className="text-[10px] text-muted block">
              针对支持 Reasoning 的模型控制 Thinking 思考链长度
            </span>
          </div>
        </div>
      </div>

      {/* 2. Provider Credentials & API Keys */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <KeyRound className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                Provider 凭据与 API Key 管理 (Credentials)
              </h3>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              直接在界面上维护模型供应商的授权 Key，存储在{" "}
              <code className="text-foreground font-mono">~/.pi/agent/auth.json</code>。无需在终端执行{" "}
              <code>pi /login</code>。
            </p>
          </div>
        </div>

        {/* Existing Credentials List */}
        <div className="space-y-2">
          <Label className="text-xs text-muted">已配置凭据列表 ({credentials.length})</Label>
          {credentials.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/60 p-4 text-center text-xs text-muted">
              暂无已配置的 Provider 凭据。请在下方输入并保存新的 API Key。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {credentials.map((c) => (
                <Card key={c.providerId} className="border-border/70 hover:border-border transition-colors">
                  <CardBody className="flex items-center justify-between p-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-foreground truncate">
                          {c.providerId}
                        </span>
                        <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-[9px] py-0 px-1.5">
                          {c.type}
                        </Badge>
                      </div>
                      <span className="text-[10px] text-muted flex items-center gap-1 font-mono">
                        <Check className="size-3 text-emerald-400" />
                        已配置有效 Key
                      </span>
                    </div>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => void handleRemoveAuth(c.providerId)}
                      className="size-7 p-0 shrink-0"
                      title={`移除 ${c.providerId} 凭据`}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </CardBody>
                </Card>
              ))}
            </div>
          )}
        </div>

        {/* Add/Update Credential Form */}
        <div className="rounded-lg border border-border/60 bg-black/30 p-4 space-y-3">
          <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <Plus className="size-3.5 text-emerald-400" />
            添加或更新 Provider 凭据
          </span>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="auth-pid" className="text-xs">
                Provider 标识
              </Label>
              <Input
                id="auth-pid"
                value={authProvider}
                onChange={(e) => setAuthProvider(e.target.value)}
                placeholder="例如 openai, anthropic, deepseek"
                className="h-8 font-mono text-xs"
              />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {COMMON_PROVIDERS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setAuthProvider(p)}
                    className="rounded bg-card/60 px-1.5 py-0.5 text-[10px] font-mono text-muted hover:text-foreground border border-border/40"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="auth-key" className="text-xs">
                API Key / Token
              </Label>
              <div className="relative">
                <Input
                  id="auth-key"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-..."
                  className="h-8 font-mono text-xs pr-8"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-2 top-2 text-muted hover:text-foreground"
                >
                  {showKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <Button
              disabled={savingAuth || !authProvider.trim() || !apiKey.trim()}
              onClick={() => void handleSetAuth()}
              size="sm"
              className="gap-1.5 h-8 text-xs"
            >
              <Save className="size-3.5" />
              {savingAuth ? "保存中…" : "保存并生效凭据"}
            </Button>
          </div>
        </div>
      </div>

      {/* 3. Available Models Catalog */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                可用模型库与实时目录 (Available Models)
              </h3>
              <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
                {models.length} 可用
              </span>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              Pi 运行时检测到的所有模型。点击任意模型卡片上的“设为默认”可一键切换为默认模型。
            </p>
          </div>

          {/* Model Search Input */}
          <div className="relative min-w-[240px]">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted" />
            <Input
              value={modelSearch}
              onChange={(e) => setModelSearch(e.target.value)}
              placeholder="搜索模型名称或 ID..."
              className="h-8 pl-8 text-xs font-mono"
            />
          </div>
        </div>

        {/* Provider Filter Tabs */}
        {distinctProviders.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setSelectedProvider("all")}
              className={`rounded px-2.5 py-0.5 transition font-mono ${
                selectedProvider === "all"
                  ? "bg-emerald-500/20 text-emerald-400 font-semibold border border-emerald-500/40"
                  : "text-muted hover:text-foreground hover:bg-card border border-transparent"
              }`}
            >
              全部 ({models.length})
            </button>
            {distinctProviders.map((p) => {
              const count = models.filter((m) => m.provider === p).length;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setSelectedProvider(p)}
                  className={`rounded px-2.5 py-0.5 transition font-mono ${
                    selectedProvider === p
                      ? "bg-emerald-500/20 text-emerald-400 font-semibold border border-emerald-500/40"
                      : "text-muted hover:text-foreground hover:bg-card border border-transparent"
                  }`}
                >
                  {p} ({count})
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Models Grid */}
        <div className="max-h-96 overflow-y-auto rounded-lg border border-border/60 bg-black/30 p-3">
          {filteredModels.length ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {filteredModels.map((m) => {
                const isCurrentDefault = snap?.defaultProvider === m.provider && snap?.defaultModel === m.id;
                return (
                  <div
                    key={`${m.provider}/${m.id}`}
                    className={`flex items-center justify-between p-2.5 rounded-lg border transition ${
                      isCurrentDefault
                        ? "bg-emerald-500/10 border-emerald-500/40"
                        : "bg-card/40 border-border/60 hover:border-border"
                    }`}
                  >
                    <div className="min-w-0 flex-1 pr-2">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="text-[10px] text-muted font-mono">{m.provider}/</span>
                        <span className="text-xs font-mono font-semibold text-foreground truncate">
                          {m.id}
                        </span>
                        {m.reasoning ? (
                          <span title="支持思考 (Reasoning)">
                            <Brain className="size-3 text-amber-400 shrink-0" />
                          </span>
                        ) : null}
                      </div>
                      {m.contextWindow ? (
                        <div className="text-[10px] text-muted font-mono mt-0.5">
                          上下文: {Math.round(m.contextWindow / 1024)}k tokens
                        </div>
                      ) : null}
                    </div>

                    {isCurrentDefault ? (
                      <span className="rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 px-1.5 py-0.5 text-[9px] font-semibold shrink-0">
                        当前默认
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleQuickSetDefaultModel(m)}
                        className="h-6 text-[10px] px-2 shrink-0"
                      >
                        设为默认
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-muted">
              {modelSearch || selectedProvider !== "all"
                ? "无匹配模型"
                : "暂无可用模型。请先在上方配置 Provider API Key。"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
