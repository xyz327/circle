import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Brain,
  Code,
  Edit3,
  Eye,
  EyeOff,
  Plus,
  Save,
  Server,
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
import { rpc } from "@/lib/rpc";
import type { PiCustomModelConfig, PiCustomProviderConfig, PiSnap } from "./types";
import { useConsoleStore } from "@/store/useConsoleStore";

interface PiCustomProvidersManagerProps {
  snap: PiSnap | null;
  onRefresh: () => Promise<void>;
}

const STARTER_MODELS_JSON = `{
  "providers": {
    "siliconflow": {
      "name": "SiliconFlow 硅基流动",
      "baseUrl": "https://api.siliconflow.cn/v1",
      "apiKey": "sk-...",
      "api": "openai",
      "models": [
        {
          "id": "deepseek-ai/DeepSeek-V3",
          "name": "DeepSeek V3",
          "api": "openai",
          "reasoning": false,
          "contextWindow": 128000,
          "maxTokens": 4096,
          "input": ["text"]
        },
        {
          "id": "deepseek-ai/DeepSeek-R1",
          "name": "DeepSeek R1 (推理模型)",
          "api": "openai",
          "reasoning": true,
          "contextWindow": 128000,
          "maxTokens": 4096,
          "input": ["text"]
        }
      ]
    }
  }
}`;

export function PiCustomProvidersManager({ snap, onRefresh }: PiCustomProvidersManagerProps) {
  const refreshModels = useConsoleStore((s) => s.refreshModels);
  const [showAdd, setShowAdd] = useState(false);

  // Form State
  const [editingId, setEditingId] = useState<string | null>(null);
  // Keeps the fields this form does not expose (authHeader, per-model headers /
  // baseUrl / image input) so re-saving an existing provider cannot drop them.
  const editingProvider = useRef<PiCustomProviderConfig | null>(null);
  const [providerId, setProviderId] = useState("");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [api, setApi] = useState("openai");
  const [headersStr, setHeadersStr] = useState("");
  const [modelsList, setModelsList] = useState<PiCustomModelConfig[]>([
    {
      id: "",
      name: "",
      contextWindow: 128000,
      maxTokens: 4096,
      reasoning: false,
    },
  ]);
  const [saving, setSaving] = useState(false);

  // Raw JSON editor state
  const [rawJson, setRawJson] = useState(snap?.modelsRawJson || STARTER_MODELS_JSON);
  const [savingRaw, setSavingRaw] = useState(false);

  // Keep rawJson in sync when snapshot loads or updates
  useEffect(() => {
    if (snap?.modelsRawJson !== undefined) {
      setRawJson(snap.modelsRawJson || STARTER_MODELS_JSON);
    }
  }, [snap?.modelsRawJson]);

  const customProviders = snap?.customProviders ?? [];

  function resetForm() {
    editingProvider.current = null;
    setEditingId(null);
    setProviderId("");
    setName("");
    setBaseUrl("");
    setApiKey("");
    setApi("openai");
    setHeadersStr("");
    setModelsList([
      {
        id: "",
        name: "",
        contextWindow: 128000,
        maxTokens: 4096,
        reasoning: false,
      },
    ]);
  }

  function handleStartAdd() {
    resetForm();
    setShowAdd(true);
  }

  function handleStartEdit(p: PiCustomProviderConfig) {
    editingProvider.current = p;
    setEditingId(p.id);
    setProviderId(p.id);
    setName(p.name || "");
    setBaseUrl(p.baseUrl || "");
    setApiKey(p.apiKey || "");
    setApi(p.api || "openai");
    setHeadersStr(
      p.headers
        ? Object.entries(p.headers)
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n")
        : "",
    );
    setModelsList(
      p.models && p.models.length > 0
        ? p.models.map((m) => ({ ...m }))
        : [
            {
              id: "",
              name: "",
              contextWindow: 128000,
              maxTokens: 4096,
              reasoning: false,
            },
          ],
    );
    setShowAdd(true);
  }

  function handleAddModelRow() {
    setModelsList((prev) => [
      ...prev,
      {
        id: "",
        name: "",
        contextWindow: 128000,
        maxTokens: 4096,
        reasoning: false,
      },
    ]);
  }

  function handleRemoveModelRow(index: number) {
    setModelsList((prev) => prev.filter((_, i) => i !== index));
  }

  function handleUpdateModelRow(index: number, patch: Partial<PiCustomModelConfig>) {
    setModelsList((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  }

  async function handleSaveProvider() {
    const pid = providerId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
    if (!pid) {
      toast.error("请输入 Provider 标识");
      return;
    }
    if (!baseUrl.trim()) {
      toast.error("请输入 Base URL");
      return;
    }

    const headersObj: Record<string, string> = {};
    if (headersStr.trim()) {
      for (const line of headersStr.split("\n")) {
        const idx = line.indexOf(":");
        if (idx !== -1) {
          headersObj[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
      }
    }

    const validModels = modelsList
      .filter((m) => m.id.trim())
      .map((m) => ({
        // Keep fields the form does not edit (headers, baseUrl, image input).
        ...m,
        id: m.id.trim(),
        name: m.name?.trim() || m.id.trim(),
        api: m.api?.trim() || api,
        reasoning: Boolean(m.reasoning),
        contextWindow: Number(m.contextWindow) || 128000,
        maxTokens: Number(m.maxTokens) || 4096,
        input: m.input && m.input.length > 0 ? m.input : (["text"] as ("text" | "image")[]),
      }));

    if (validModels.length === 0) {
      toast.error("请至少添加一个模型标识 (Model ID)");
      return;
    }

    const payload: PiCustomProviderConfig = {
      id: pid,
      name: name.trim() || pid,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim() || undefined,
      api,
      headers: Object.keys(headersObj).length > 0 ? headersObj : undefined,
      models: validModels,
      ...(editingProvider.current?.authHeader !== undefined
        ? { authHeader: editingProvider.current.authHeader }
        : {}),
    };

    setSaving(true);
    const out = await rpc<{ message?: string }>("pi.custom_provider.save", {
      provider: payload,
    });
    setSaving(false);
    if (out.ok) {
      toast.success(out.result?.message || `已保存自定义 Provider [${pid}]`);
      setShowAdd(false);
      resetForm();
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleRemoveProvider(pid: string) {
    if (!confirm(`确定要移除自定义 Provider [${pid}] 吗？`)) return;
    const out = await rpc<{ message?: string }>("pi.custom_provider.remove", {
      providerId: pid,
    });
    if (out.ok) {
      toast.success(out.result?.message || `已移除 Provider [${pid}]`);
      if (editingId === pid) {
        setShowAdd(false);
        resetForm();
      }
      await onRefresh();
      await refreshModels();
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
    const out = await rpc<{ message?: string }>("pi.models_json.update", { rawJson });
    setSavingRaw(false);
    if (out.ok) {
      toast.success(out.result?.message || "models.json 已覆写并生效");
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleQuickSetDefaultModel(provider: string, modelId: string) {
    const out = await rpc<{ message?: string }>("pi.settings.update", {
      defaultProvider: provider,
      defaultModel: modelId,
    });
    if (out.ok) {
      toast.success(`已将默认模型切换为 ${provider}/${modelId}`);
      await onRefresh();
      await refreshModels();
    } else {
      toast.error(String(out.error));
    }
  }

  return (
    <div className="space-y-6">
      {/* 1. Header Banner */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Server className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                自定义模型提供商 (Custom Providers · models.json)
              </h3>
              <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
                {customProviders.length} 已配置
              </span>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              Pi SDK 官方标准通过 <code className="text-foreground font-mono">~/.pi/agent/models.json</code>{" "}
              接入企业自建中转网关、OneAPI/NewAPI、硅基流动、本地 Ollama/vLLM 或第三方 OpenAI 兼容端点。
            </p>
          </div>

          <Button
            onClick={() => {
              if (showAdd) {
                setShowAdd(false);
                resetForm();
              } else {
                handleStartAdd();
              }
            }}
            className="gap-1.5 h-8 text-xs"
          >
            {showAdd ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
            {showAdd ? "取消操作" : "添加自定义 Provider"}
          </Button>
        </div>

        {/* Add / Edit Form Panel */}
        {showAdd ? (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 space-y-4">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-emerald-400" />
              {editingId ? `编辑 Provider: ${editingId}` : "添加新的自定义模型提供商"}
            </span>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-id" className="text-xs">
                  Provider 唯一标识 (ID)
                </Label>
                <Input
                  id="cp-id"
                  disabled={Boolean(editingId)}
                  value={providerId}
                  onChange={(e) =>
                    setProviderId(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "-"))
                  }
                  placeholder="例如 siliconflow 或 oneapi"
                  className="h-8 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-name" className="text-xs">
                  显示名称 (Name)
                </Label>
                <Input
                  id="cp-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如 硅基流动直连"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-api" className="text-xs">
                  API 协议类型 (Protocol)
                </Label>
                <NativeSelect
                  id="cp-api"
                  value={api}
                  onChange={(e) => setApi(e.target.value)}
                  className="h-8 text-xs font-mono"
                >
                  <option value="openai">openai (标准 OpenAI 协议 - 推荐)</option>
                  <option value="anthropic">anthropic (Claude 原生协议)</option>
                  <option value="google">google (Gemini 原生协议)</option>
                </NativeSelect>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="cp-url" className="text-xs">
                  Base URL 端点
                </Label>
                <Input
                  id="cp-url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  className="h-8 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cp-key" className="text-xs">
                  API Key (可选，若已在 auth.json 则自动匹配)
                </Label>
                <div className="relative">
                  <Input
                    id="cp-key"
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

            <div className="space-y-1.5">
              <Label htmlFor="cp-headers" className="text-xs">
                自定义请求头 (Headers，每行 Header: Value)
              </Label>
              <Textarea
                id="cp-headers"
                rows={2}
                value={headersStr}
                onChange={(e) => setHeadersStr(e.target.value)}
                placeholder="HTTP-Referer: https://mycircle.app"
                className="font-mono text-xs p-2.5 rounded border border-border bg-black/40 min-h-[50px]"
              />
            </div>

            {/* Models Sub-List */}
            <div className="space-y-2 rounded-lg border border-border/60 bg-black/30 p-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold text-foreground block">
                    包含的模型列表 (Models Catalog)
                  </span>
                  <span className="text-[10px] text-muted">
                    定义该 Provider 下可用的具体模型与参数
                  </span>
                </div>
                <Button size="sm" variant="secondary" onClick={handleAddModelRow} className="h-6 text-[10px] gap-1">
                  <Plus className="size-3" />
                  添加模型
                </Button>
              </div>

              <div className="space-y-2 pt-1">
                {modelsList.map((m, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 md:grid-cols-[1.5fr_1.5fr_100px_90px_auto_auto] gap-2 items-center rounded border border-border/50 bg-card/40 p-2 text-xs"
                  >
                    <div>
                      <Input
                        value={m.id}
                        onChange={(e) => handleUpdateModelRow(idx, { id: e.target.value })}
                        placeholder="Model ID (如 deepseek-chat)"
                        className="h-7 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <Input
                        value={m.name}
                        onChange={(e) => handleUpdateModelRow(idx, { name: e.target.value })}
                        placeholder="显示名称 (可选)"
                        className="h-7 text-xs"
                      />
                    </div>
                    <div>
                      <Input
                        type="number"
                        value={m.contextWindow || 128000}
                        onChange={(e) =>
                          handleUpdateModelRow(idx, { contextWindow: Number(e.target.value) })
                        }
                        title="上下文窗口大小 (Tokens)"
                        placeholder="128000"
                        className="h-7 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <Input
                        type="number"
                        value={m.maxTokens || 4096}
                        onChange={(e) =>
                          handleUpdateModelRow(idx, { maxTokens: Number(e.target.value) })
                        }
                        title="最大生成 Token"
                        placeholder="4096"
                        className="h-7 text-xs font-mono"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 pl-1">
                      <Switch
                        checked={Boolean(m.reasoning)}
                        onCheckedChange={(v) => handleUpdateModelRow(idx, { reasoning: v })}
                        title="是否思考模型 (Reasoning)"
                      />
                      <span className="text-[10px] text-muted">思考</span>
                    </div>
                    {modelsList.length > 1 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleRemoveModelRow(idx)}
                        className="size-7 p-0 text-muted hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    ) : (
                      <div className="w-7" />
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setShowAdd(false);
                  resetForm();
                }}
                className="h-8 text-xs"
              >
                取消
              </Button>
              <Button
                size="sm"
                disabled={saving || !providerId.trim() || !baseUrl.trim()}
                onClick={() => void handleSaveProvider()}
                className="gap-1.5 h-8 text-xs"
              >
                <Save className="size-3.5" />
                {saving ? "保存中…" : "保存 Provider 配置"}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Existing Custom Providers Cards */}
        {customProviders.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/60 p-8 text-center text-xs text-muted">
            尚未配置任何自定义 Provider。点击右上角“添加自定义 Provider”接入第三方大模型网关或私有模型。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {customProviders.map((cp) => (
              <Card key={cp.id} className="border-border/70 hover:border-border transition-colors">
                <CardBody className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-bold text-foreground">
                          {cp.name || cp.id}
                        </span>
                        <code className="text-[10px] text-emerald-400 font-mono bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20">
                          {cp.id}
                        </code>
                        <Badge className="bg-black/50 text-muted border-border text-[9px] py-0 px-1.5">
                          {cp.api || "openai"}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-muted truncate mt-1 font-mono">
                        {cp.baseUrl}
                      </div>
                    </div>

                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => void handleRemoveProvider(cp.id)}
                      className="size-7 p-0 shrink-0"
                      title="移除此 Provider"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>

                  {/* Registered Models in this Provider */}
                  <div className="space-y-1.5 pt-1 border-t border-border/40">
                    <div className="text-[10px] text-muted flex items-center justify-between">
                      <span>已注册模型 ({cp.models?.length ?? 0}):</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {cp.models?.map((m) => {
                        const isCurrentDefault =
                          snap?.defaultProvider === cp.id && snap?.defaultModel === m.id;
                        return (
                          <div
                            key={m.id}
                            className={`flex items-center gap-1.5 rounded px-2 py-1 text-xs border font-mono ${
                              isCurrentDefault
                                ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-400"
                                : "bg-black/30 border-border/60 text-foreground/90"
                            }`}
                          >
                            <span>{m.name || m.id}</span>
                            {m.reasoning ? (
                              <span title="思考模型"><Brain className="size-3 text-amber-400" /></span>
                            ) : null}
                            {isCurrentDefault ? (
                              <span className="text-[9px] text-emerald-400 font-bold ml-1">
                                [默认]
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleQuickSetDefaultModel(cp.id, m.id)}
                                className="text-[9px] text-emerald-400/80 hover:text-emerald-400 hover:underline ml-1"
                              >
                                设为默认
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Action Bar */}
                  <div className="flex justify-end pt-1 border-t border-border/40">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleStartEdit(cp)}
                      className="h-7 text-xs gap-1"
                    >
                      <Edit3 className="size-3" />
                      编辑配置
                    </Button>
                  </div>
                </CardBody>
              </Card>
            ))}
          </div>
        )}
      </div>

      {snap?.modelsError ? (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 space-y-1">
          <div className="flex items-center gap-2 font-semibold text-amber-400">
            <AlertTriangle className="size-4" />
            <span>models.json 解析异常 (文件语法错误或不符合标准规范)</span>
          </div>
          <p className="text-muted text-[11px]">
            检测到当前配置文件存在语法问题，已切换至容错模式。您可以在下方原生代码编辑器中修正后重新保存。
          </p>
          <pre className="font-mono text-[11px] bg-black/40 p-2 rounded border border-amber-500/20 text-amber-300 whitespace-pre-wrap">
            {snap.modelsError}
          </pre>
        </div>
      ) : null}

      {/* 2. Raw models.json Editor */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Code className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                原生 models.json 代码编辑器 (Raw JSON)
              </h3>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              直接编辑与覆写{" "}
              <code className="text-foreground font-mono">
                {snap?.modelsJsonPath || "~/.pi/agent/models.json"}
              </code>
              。系统会自动校验其 JSON 格式合法性。
            </p>
          </div>

          <Button
            size="sm"
            disabled={savingRaw}
            onClick={() => void handleSaveRawJson()}
            className="gap-1.5 h-8 text-xs"
          >
            <Save className="size-3.5" />
            {savingRaw ? "保存中…" : "保存并重载 models.json"}
          </Button>
        </div>

        <Textarea
          rows={12}
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          className="font-mono text-xs p-3.5 rounded-lg border border-border bg-black/50 min-h-[220px] text-foreground leading-relaxed"
        />
      </div>
    </div>
  );
}
