import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Bot, Cpu, GitFork, RefreshCw, Settings, Sliders } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Page, PageLede, PageTitle } from "@/components/ui/page";
import { Switch } from "@/components/ui/switch";
import { ModelSelect, FallbackModelSelect } from "@/components/ui/model-select";
import { FeishuAppsManager, type FeishuAppItem } from "@/components/settings/FeishuAppsManager";
import { FeishuBindingsManager, type FeishuBindingItem } from "@/components/settings/FeishuBindingsManager";
import { FeishuBaseConfig } from "@/components/settings/FeishuBaseConfig";
import { rpc } from "@/lib/rpc";
import type { WorkspaceCatalog } from "@/lib/workspaces";

type CoreCfg = {
  language: string;
  debug: boolean;
  model: string;
  fallbackModels: string[];
  runType: string;
  /** User turns replayed in a plain group session; 0 = unlimited. */
  groupHistoryTurns: number;
  publicBaseUrl?: string;
  downloadMinChars?: number;
  downloadTokenTtlHours?: number;
  downloadAuthMode?: string;
  downloadOauthAppId?: string;
  downloadOauthAppSecret?: string;
};

type FeishuCfg = {
  name: string;
  configured: boolean;
  apps: FeishuAppItem[];
  bindings: FeishuBindingItem[];
  groupPolicy: string;
  replyStyle: string;
  reactEmoji: string;
  resumeEmoji: string;
  doneEmoji: string;
  whitelistP2p: string[];
  whitelistGroup: string[];
};

type Cfg = {
  path: string;
  core: CoreCfg;
  channels: { feishu: FeishuCfg };
};

const emptyFeishu: FeishuCfg = {
  name: "Feishu",
  configured: false,
  apps: [],
  bindings: [],
  groupPolicy: "mention",
  replyStyle: "thread",
  reactEmoji: "",
  resumeEmoji: "OnIt",
  doneEmoji: "DONE",
  whitelistP2p: [],
  whitelistGroup: [],
};

const empty: Cfg = {
  path: "",
  core: { language: "zh", debug: false, model: "", fallbackModels: [], runType: "parallel", groupHistoryTurns: 3, publicBaseUrl: "", downloadMinChars: 200, downloadTokenTtlHours: 24, downloadAuthMode: "signed_token", downloadOauthAppId: "", downloadOauthAppSecret: "" },

  channels: { feishu: emptyFeishu },
};

const emptyCatalog: WorkspaceCatalog = { defaultId: "home", workspaces: [] };

export function SettingsView({ onSaved }: { onSaved: () => void }) {
  const [cfg, setCfg] = useState<Cfg>(empty);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<"general" | "models" | "feishu">("feishu");
  const [feishuSubTab, setFeishuSubTab] = useState<"apps" | "bindings" | "base">("apps");
  const [cat, setCat] = useState<WorkspaceCatalog>(emptyCatalog);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  async function load() {
    setLoading(true);
    setLoadError("");
    try {
      const [out, ws] = await Promise.all([
        rpc<Cfg>("config.get"),
        rpc<WorkspaceCatalog>("workspaces.get"),
      ]);
      if (ws.ok && ws.result) setCat(ws.result);
      if (!out.ok || !out.result) {
        // Never let the empty form look editable: saving it would erase the
        // Feishu apps, bindings and whitelists on disk.
        setLoadError(out.ok ? "配置返回为空" : String(out.error));
        return;
      }
      const feishuIn = out.result.channels?.feishu;
      const turns = Number(out.result.core?.groupHistoryTurns);
      setCfg({
        path: out.result.path,
        core: {
          ...empty.core,
          ...out.result.core,
          groupHistoryTurns:
            Number.isFinite(turns) && turns >= -1 ? Math.floor(turns) : empty.core.groupHistoryTurns,
          fallbackModels: Array.isArray(out.result.core?.fallbackModels)
            ? out.result.core.fallbackModels
            : typeof (out.result.core as any)?.fallbackModels === "string"
              ? ((out.result.core as any).fallbackModels as string)
                  .split(",")
                  .map((s: string) => s.trim())
                  .filter(Boolean)
              : [],
        },
        channels: {
          feishu: {
            ...emptyFeishu,
            ...feishuIn,
            apps: Array.isArray(feishuIn?.apps) ? feishuIn.apps : [],
            bindings: Array.isArray(feishuIn?.bindings) ? feishuIn.bindings.map((b, i) => ({ ...b, id: b.id || `rule_${i + 1}`, name: b.name ?? "", enableDownload: Boolean(b.enableDownload) })) : [],
            whitelistP2p: splitCsv(feishuIn?.whitelistP2p),
            whitelistGroup: splitCsv(feishuIn?.whitelistGroup),
          },
        },
      });
      setSecrets({});
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function patchCore<K extends keyof CoreCfg>(key: K, value: CoreCfg[K]) {
    setCfg((c) => ({ ...c, core: { ...c.core, [key]: value } }));
  }

  function patchFeishu<K extends keyof FeishuCfg>(key: K, value: FeishuCfg[K]) {
    setCfg((c) => ({
      ...c,
      channels: { ...c.channels, feishu: { ...c.channels.feishu, [key]: value } },
    }));
  }

  function patchApps(apps: FeishuAppItem[], bindings = cfg.channels.feishu.bindings) {
    setCfg((c) => ({
      ...c,
      channels: { ...c.channels, feishu: { ...c.channels.feishu, apps, bindings } },
    }));
  }

  function updateApp(index: number, patch: Partial<FeishuAppItem>) {
    const apps = cfg.channels.feishu.apps.map((app, i) => (i === index ? { ...app, ...patch } : app));
    let bindings = cfg.channels.feishu.bindings;
    if (patch.id !== undefined) {
      const prev = cfg.channels.feishu.apps[index]?.id;
      if (prev && prev !== patch.id) {
        bindings = bindings.map((binding) => (binding.app === prev ? { ...binding, app: patch.id! } : binding));
        setSecrets((current) => {
          if (!(prev in current)) return current;
          const next = { ...current, [patch.id!]: current[prev] };
          delete next[prev];
          return next;
        });
      }
    }
    patchApps(apps, bindings);
  }

  function addApp() {
    const id = `app_${Date.now().toString(36)}`;
    patchApps([
      ...cfg.channels.feishu.apps,
      { id, name: "", appId: "", appSecretSet: false, domain: "feishu", enabled: true },
    ]);
  }

  function removeApp(index: number) {
    const removed = cfg.channels.feishu.apps[index];
    patchApps(
      cfg.channels.feishu.apps.filter((_, i) => i !== index),
      cfg.channels.feishu.bindings.filter((binding) => binding.app !== removed?.id),
    );
  }

  function updateBinding(index: number, patch: Partial<FeishuBindingItem>) {
    const bindings = cfg.channels.feishu.bindings.map((binding, i) =>
      i === index ? { ...binding, ...patch } : binding,
    );
    patchFeishu("bindings", bindings);
  }

  function addBinding() {
    const feishu = cfg.channels.feishu;
    const id = `rule_${Math.random().toString(36).slice(2, 8)}`;
    patchFeishu("bindings", [
      ...feishu.bindings,
      { id, name: "", app: feishu.apps[0]?.id ?? "", chatId: "", workspaceId: cat.defaultId || "home", systemPrompt: "" },
    ]);
  }

  function removeBinding(index: number) {
    patchFeishu(
      "bindings",
      cfg.channels.feishu.bindings.filter((_, i) => i !== index),
    );
  }

  async function save() {
    if (loading || loadError || saving) return;
    setSaving(true);
    try {
      const feishu = cfg.channels.feishu;
      const out = await rpc<{ message?: string }>("config.set", {
        core: cfg.core,
        channels: {
          feishu: {
            apps: feishu.apps.map((app) => ({
              id: app.id,
              name: app.name,
              appId: app.appId,
              appSecret: secrets[app.id] ?? "",
              domain: app.domain,
              enabled: app.enabled,
            })),
            bindings: feishu.bindings.map((binding) => ({
              ...(binding.id ? { id: binding.id } : {}),
              ...(binding.name?.trim() ? { name: binding.name.trim() } : {}),
              app: binding.app,
              chatId: binding.chatId,
              ...(Array.isArray(binding.chatIds) && binding.chatIds.length > 1
                ? { chatIds: binding.chatIds }
                : {}),
              workspaceId: binding.workspaceId,
              ...(binding.systemPrompt?.trim() ? { systemPrompt: binding.systemPrompt.trim() } : {}),
              ...(binding.profileDir?.trim() ? { profileDir: binding.profileDir.trim() } : {}),
              ...(binding.model?.trim() ? { model: binding.model.trim() } : {}),
              ...(binding.fallbackModels && binding.fallbackModels.length > 0
                ? { fallbackModels: binding.fallbackModels }
                : {}),
              enableDownload: Boolean(binding.enableDownload),
            })),
            groupPolicy: feishu.groupPolicy,
            replyStyle: feishu.replyStyle,
            reactEmoji: feishu.reactEmoji,
            resumeEmoji: feishu.resumeEmoji,
            doneEmoji: feishu.doneEmoji,
            whitelistP2p: feishu.whitelistP2p.join(", "),
            whitelistGroup: feishu.whitelistGroup.join(", "),
          },
        },
      });
      if (out.ok) {
        toast.success(out.result?.message || "配置已保存并重新加载");
        await load();
        onSaved();
      } else {
        toast.error(String(out.error));
      }
    } finally {
      setSaving(false);
    }
  }

  const feishu = cfg.channels.feishu;
  const saveDisabled = saving || loading || Boolean(loadError);
  const saveLabel = saving ? "保存中…" : loading ? "加载中…" : "保存所有配置";

  const bindingsCountByApp = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const b of feishu.bindings) {
      counts[b.app] = (counts[b.app] || 0) + 1;
    }
    return counts;
  }, [feishu.bindings]);

  return (
    <Page>
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Settings className="size-5 text-emerald-400" />
            <PageTitle>系统配置 (Settings)</PageTitle>
          </div>
          <PageLede>
            {cfg.path ? `配置文件: ${cfg.path}` : "写入 ~/.circle/config.json"}。保存后自动重连配置的 Channel。
          </PageLede>
        </div>
        <Button disabled={saveDisabled} onClick={() => void save()} className="h-9 px-4 font-medium">
          {saveLabel}
        </Button>
      </div>

      {loadError ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span>配置加载失败：{loadError}。为避免覆盖现有配置，保存已禁用。</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void load()}
            className="h-7 gap-1 text-xs"
          >
            <RefreshCw className="size-3" />
            重试
          </Button>
        </div>
      ) : null}

      {/* Main Tabs Header */}
      <div className="flex border-b border-border/70 my-4 gap-2">
        {(
          [
            { id: "feishu", label: `飞书配置 (Feishu: ${feishu.apps.length} 应用)`, icon: Bot },
            { id: "general", label: "通用设置 (General)", icon: Sliders },
            { id: "models", label: "模型与回落 (Models)", icon: Cpu },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const isActive = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border-b-2 transition -mb-px ${
                isActive
                  ? "border-emerald-400 text-foreground"
                  : "border-transparent text-muted hover:text-foreground"
              }`}
            >
              <Icon className="size-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="space-y-6">
        {/* Tab 1: Feishu Configuration */}
        {tab === "feishu" ? (
          <div className="space-y-4">
            {/* Feishu Sub-Tabs: 飞书应用 | 飞书绑定 | 飞书基础配置 */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-card/60 p-1.5 border border-border/60">
              <button
                type="button"
                onClick={() => setFeishuSubTab("apps")}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
                  feishuSubTab === "apps"
                    ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shadow-xs"
                    : "text-muted hover:text-foreground"
                }`}
              >
                <Bot className="size-3.5" />
                <span>飞书应用 ({feishu.apps.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setFeishuSubTab("bindings")}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
                  feishuSubTab === "bindings"
                    ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shadow-xs"
                    : "text-muted hover:text-foreground"
                }`}
              >
                <GitFork className="size-3.5" />
                <span>群与工作区绑定 ({feishu.bindings.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setFeishuSubTab("base")}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
                  feishuSubTab === "base"
                    ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shadow-xs"
                    : "text-muted hover:text-foreground"
                }`}
              >
                <Sliders className="size-3.5" />
                <span>基础与安全策略</span>
              </button>
            </div>

            {/* Sub-view: Feishu Apps */}
            {feishuSubTab === "apps" ? (
              <FeishuAppsManager
                apps={feishu.apps}
                secrets={secrets}
                bindingsCountByApp={bindingsCountByApp}
                onUpdateApp={updateApp}
                onAddApp={addApp}
                onRemoveApp={removeApp}
                onSetSecret={(appId, secret) => setSecrets((s) => ({ ...s, [appId]: secret }))}
                onNavigateToBindings={() => setFeishuSubTab("bindings")}
              />
            ) : null}

            {/* Sub-view: Feishu Bindings */}
            {feishuSubTab === "bindings" ? (
              <FeishuBindingsManager
                apps={feishu.apps}
                bindings={feishu.bindings}
                cat={cat}
                onAddBinding={addBinding}
                onUpdateBinding={updateBinding}
                onRemoveBinding={removeBinding}
              />
            ) : null}

            {/* Sub-view: Feishu Base Config */}
            {feishuSubTab === "base" ? (
              <FeishuBaseConfig
                groupPolicy={feishu.groupPolicy}
                replyStyle={feishu.replyStyle}
                reactEmoji={feishu.reactEmoji}
                resumeEmoji={feishu.resumeEmoji}
                doneEmoji={feishu.doneEmoji}
                whitelistP2p={feishu.whitelistP2p}
                whitelistGroup={feishu.whitelistGroup}
                onPatch={(k, v) => patchFeishu(k as keyof FeishuCfg, v)}
              />
            ) : null}
          </div>
        ) : null}

        {/* Tab 2: General Configuration */}
        {tab === "general" ? (
          <>
            <Section title="基础运行配置" hint="系统语言、运行时隔离策略与调试日志级别。">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <Field label="语言">
                  <NativeSelect value={cfg.core.language} onChange={(e) => patchCore("language", e.target.value)}>
                    <option value="zh">zh (简体中文)</option>
                    <option value="en">en (English)</option>
                  </NativeSelect>
                </Field>
                <Field label="Run type (运行隔离)">
                  <NativeSelect value={cfg.core.runType} onChange={(e) => patchCore("runType", e.target.value)}>
                    <option value="parallel">parallel（每聊天一棵 Session，相互隔离）</option>
                    <option value="global">global（所有聊天共用一棵 Session）</option>
                  </NativeSelect>
                </Field>
              </div>
              <label className="flex items-center gap-2 text-sm pt-2 cursor-pointer">
                <Switch checked={cfg.core.debug} onCheckedChange={(v) => patchCore("debug", v)} />
                开启 Debug 日志
              </label>
            </Section>

            <Section title="会话上下文 (Session context)" hint="群会话向模型回放多少历史轮次。">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <Field
                  label="群会话上下文历史轮次"
                  hint="普通群会话每次请求回放的历史轮次。-1 = 不限制；0 = 关闭（不关联历史，单轮对话）；N > 0 = 回放「当前提问 + 最近 N 轮」。更早的轮次仍完整保存在磁盘、检查器可查。话题会话与私聊不受影响。修改后需重启会话生效。"
                >
                  <Input
                    type="number"
                    min={-1}
                    max={100}
                    step={1}
                    value={cfg.core.groupHistoryTurns}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      patchCore("groupHistoryTurns", Number.isFinite(n) ? Math.min(100, Math.max(-1, Math.floor(n))) : -1);
                    }}
                    className="h-8 text-xs md:max-w-40"
                  />
                </Field>
              </div>
            </Section>

            <Section title="公网网络与排查下载" hint="通过 Cloudflare Tunnel 或公网域名支持免留痕的排查报告与回复下载，并记录审计追溯。">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <Field
                  label="公网访问域名 / Base URL"
                  hint="如 https://circle.example.com。Cloudflare Tunnel 目标请指向下载专属端口 8789（切勿指向 Console 8787 端口，确保管理面板安全隔离）；未配置时使用 127.0.0.1:8789。"
                >
                  <Input
                    type="text"
                    value={cfg.core.publicBaseUrl ?? ""}
                    placeholder="https://circle.tunnel.example.com"
                    onChange={(e) => patchCore("publicBaseUrl", e.target.value.trim())}
                    className="h-8 text-xs font-mono"
                  />
                </Field>
                <Field
                  label="普通回复下载阈值字数"
                  hint="普通对话/回复 Markdown 文本长度达到该字数才在卡片附加下载按钮（默认 200 字），短文本不打扰。"
                >
                  <Input
                    type="number"
                    min={20}
                    max={2000}
                    step={10}
                    value={cfg.core.downloadMinChars ?? 200}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      patchCore("downloadMinChars", Number.isFinite(n) && n > 0 ? Math.floor(n) : 200);
                    }}
                    className="h-8 text-xs md:max-w-40"
                  />
                </Field>
                <Field
                  label="下载链接有效期 (小时)"
                  hint="下载直链与防篡改 Token 的有效时长（默认 24 小时）。过期后访问将被 403 拒绝。"
                >
                  <Input
                    type="number"
                    min={1}
                    max={720}
                    step={1}
                    value={cfg.core.downloadTokenTtlHours ?? 24}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      patchCore("downloadTokenTtlHours", Number.isFinite(n) && n > 0 ? Math.floor(n) : 24);
                    }}
                    className="h-8 text-xs md:max-w-40"
                  />
                </Field>
                <Field
                  label="下载身份鉴权模式 (downloadAuthMode)"
                  hint="选择下载链路的鉴权与身份识别方式。切换为飞书 OAuth 前请在开放平台后台配置 Redirect URI 白名单。"
                >
                  <NativeSelect
                    value={cfg.core.downloadAuthMode ?? "signed_token"}
                    onChange={(e) => patchCore("downloadAuthMode", e.target.value)}
                    className="h-8 text-xs w-full"
                  >
                    <option value="signed_token">本地数字签名凭证 (Signed Token · 开箱即用无需配置)</option>
                    <option value="feishu_oauth">飞书网页免登授权 (Feishu OAuth 2.0 · 自动获取员工姓名与 OpenID)</option>
                  </NativeSelect>
                </Field>
                {cfg.core.downloadAuthMode === "feishu_oauth" ? (
                  <Field
                    label="OAuth 认证专用 App ID"
                    hint="留空默认使用首个已配置的飞书应用。若需使用专属企业自建应用做网页 SSO，请在此填写其 App ID。"
                  >
                    <Input
                      type="text"
                      value={cfg.core.downloadOauthAppId ?? ""}
                      placeholder="cli_a1b2c3d4e5f6..."
                      onChange={(e) => patchCore("downloadOauthAppId", e.target.value.trim())}
                      className="h-8 text-xs font-mono"
                    />
                  </Field>
                ) : null}
                {cfg.core.downloadAuthMode === "feishu_oauth" ? (
                  <Field
                    label="OAuth 认证专用 App Secret"
                    hint="专用认证应用的 App Secret，用于换取免登用户信息。已设置时显示占位符。"
                  >
                    <Input
                      type="password"
                      value={cfg.core.downloadOauthAppSecret ?? ""}
                      placeholder="••••••"
                      onChange={(e) => patchCore("downloadOauthAppSecret", e.target.value.trim())}
                      className="h-8 text-xs font-mono"
                    />
                  </Field>
                ) : null}
              </div>
            </Section>
          </>
        ) : null}

        {/* Tab 3: Models Configuration */}
        {tab === "models" ? (
          <Section title="模型调度与回落" hint="主模型与失败时自动回落的备用模型队列。">
            <Field
              label="主模型 (Model)"
              hint="空 = 走 Pi 默认模型。支持自动获取已授权凭证的 200+ 可用模型下拉选择或手动输入。"
            >
              <ModelSelect
                value={cfg.core.model}
                onChange={(next) => patchCore("model", next)}
              />
            </Field>
            <Field
              label="回落备用模型 (Fallback Models)"
              hint="主模型调用失败时依次回落的备用模型；支持直接从 Pi 可用模型中下拉添加。失败自动熔断 5 分钟退避。"
            >
              <FallbackModelSelect
                value={cfg.core.fallbackModels}
                onChange={(next) => patchCore("fallbackModels", next)}
              />
            </Field>
          </Section>
        ) : null}

        {/* Bottom Save Bar */}
        <div className="flex justify-end pt-4 border-t border-border/50">
          <Button disabled={saveDisabled} onClick={() => void save()} className="h-9 px-5">
            {saveLabel}
          </Button>
        </div>
      </div>
    </Page>
  );
}

function splitCsv(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).map((s) => s.trim()).filter(Boolean);
  return String(value ?? "")
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function Section({
  title,
  hint,
  badge,
  children,
}: {
  title: string;
  hint?: string;
  badge?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-medium">{title}</h3>
            {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
          </div>
          {badge ? <Badge>{badge}</Badge> : null}
        </div>
        {children}
      </CardBody>
    </Card>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
