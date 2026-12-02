import { useState } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Eye,
  EyeOff,
  GitFork,
  KeyRound,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";

export type FeishuAppItem = {
  id: string;
  name: string;
  appId: string;
  appSecretSet: boolean;
  domain: string;
  enabled: boolean;
};

interface FeishuAppsManagerProps {
  apps: FeishuAppItem[];
  secrets: Record<string, string>;
  bindingsCountByApp: Record<string, number>;
  onUpdateApp: (index: number, patch: Partial<FeishuAppItem>) => void;
  onAddApp: () => void;
  onRemoveApp: (index: number) => void;
  onSetSecret: (appId: string, secret: string) => void;
  onNavigateToBindings?: (appId?: string) => void;
}

export function FeishuAppsManager({
  apps,
  secrets,
  bindingsCountByApp,
  onUpdateApp,
  onAddApp,
  onRemoveApp,
  onSetSecret,
  onNavigateToBindings,
}: FeishuAppsManagerProps) {
  const [selectedId, setSelectedId] = useState<string>(apps[0]?.id ?? "");
  const [showSecret, setShowSecret] = useState(false);

  // Sync selectedId if current is deleted or empty
  const activeIndex = apps.findIndex((a) => a.id === selectedId);
  const currentIndex = activeIndex >= 0 ? activeIndex : 0;
  const currentApp = apps[currentIndex];

  if (apps.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-card/30 p-12 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 mb-3">
          <Bot className="size-6" />
        </div>
        <h4 className="text-sm font-semibold text-foreground mb-1">暂未配置任何飞书应用</h4>
        <p className="text-xs text-muted max-w-md mx-auto mb-5">
          添加飞书应用后，Circle 可作为独立的飞书机器人接入单聊、群聊，并支持多机器人同时运行。
        </p>
        <Button onClick={onAddApp} className="gap-1.5 h-9 px-4">
          <Plus className="size-4" />
          添加第一个飞书应用
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border/80 bg-card/40 overflow-hidden shadow-xs">
      {/* Left-Right Split: Left is App List, Right is Selected App Info */}
      <div className="grid grid-cols-1 md:grid-cols-[300px_1fr] lg:grid-cols-[340px_1fr] divide-y md:divide-y-0 md:divide-x divide-border/60 min-h-[540px]">
        
        {/* Left Column: Feishu Apps List */}
        <div className="flex flex-col bg-[#0e0e0e]/50">
          {/* List Header */}
          <div className="flex items-center justify-between border-b border-border/60 p-3.5">
            <div className="flex items-center gap-2">
              <Bot className="size-4 text-emerald-400" />
              <span className="text-xs font-semibold text-foreground">
                应用列表 ({apps.length})
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                onAddApp();
                setTimeout(() => {
                  if (apps.length > 0) setSelectedId(apps[apps.length - 1].id);
                }, 50);
              }}
              className="h-7 text-xs px-2.5 gap-1 text-emerald-400 hover:text-emerald-300"
            >
              <Plus className="size-3" />
              添加应用
            </Button>
          </div>

          {/* App Items Scrollable List */}
          <div className="flex-1 overflow-auto p-2.5 space-y-1.5">
            {apps.map((app) => {
              const isSelected = app.id === currentApp?.id;
              const hasCredentials = Boolean(
                app.appId && (app.appSecretSet || secrets[app.id]),
              );
              const bindingCount = bindingsCountByApp[app.id] ?? 0;

              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => setSelectedId(app.id)}
                  className={`group relative flex w-full flex-col rounded-lg p-3 text-left transition-all ${
                    isSelected
                      ? "bg-card border border-emerald-500/60 shadow-xs ring-1 ring-emerald-500/20"
                      : "hover:bg-card/40 border border-transparent"
                  }`}
                >
                  {/* Top line: status dot, app name, and domain badge */}
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      {app.enabled ? (
                        hasCredentials ? (
                          <span
                            className="size-2 rounded-full bg-emerald-400 ring-2 ring-emerald-500/20 shrink-0"
                            title="运行就绪"
                          />
                        ) : (
                          <span
                            className="size-2 rounded-full bg-amber-400 shrink-0"
                            title="凭据未填完整"
                          />
                        )
                      ) : (
                        <span
                          className="size-2 rounded-full bg-muted/40 shrink-0"
                          title="已停用"
                        />
                      )}
                      <span className="font-semibold text-foreground text-xs truncate">
                        {app.name || "未命名应用"}
                      </span>
                    </div>

                    <span className="rounded bg-black/40 px-1.5 py-0.2 text-[9px] font-mono text-muted border border-border/50 shrink-0">
                      {app.domain === "lark" ? "Lark" : "Feishu"}
                    </span>
                  </div>

                  {/* Middle: Local ID & App ID */}
                  <div className="space-y-0.5 text-[11px] font-mono text-muted/80">
                    <div className="flex items-center justify-between">
                      <span className="text-muted/50 font-sans text-[10px]">短标识:</span>
                      <code className="text-foreground/80 truncate max-w-[160px]">{app.id}</code>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted/50 font-sans text-[10px]">App ID:</span>
                      <span className="truncate max-w-[160px]" title={app.appId}>
                        {app.appId || "未配置"}
                      </span>
                    </div>
                  </div>

                  {/* Bottom: Binding count & Enabled status */}
                  <div className="flex items-center justify-between border-t border-border/30 pt-1.5 mt-2 text-[10px]">
                    <span className="text-muted/70 flex items-center gap-1">
                      <GitFork className="size-2.5 text-muted/50" />
                      {bindingCount} 条群绑定
                    </span>
                    <span className={app.enabled ? "text-emerald-400 font-medium" : "text-muted"}>
                      {app.enabled ? "已启用" : "已停用"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* List Footer Callout */}
          <div className="border-t border-border/60 p-3 text-[11px] text-muted/80 bg-black/20">
            支持配置多个独立机器人，不同群聊可按需路由到不同机器人及工作区。
          </div>
        </div>

        {/* Right Column: Selected Feishu App Information & Editing Form */}
        {currentApp ? (
          <div className="flex flex-col p-6 space-y-6 overflow-auto">
            {/* Header: Title, Local Key, and Quick Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    <Bot className="size-4" />
                  </div>
                  <h3 className="text-base font-semibold text-foreground">
                    {currentApp.name || currentApp.id}
                  </h3>
                  <code className="rounded bg-black/40 px-2 py-0.5 text-xs font-mono text-emerald-400 border border-emerald-500/30">
                    feishu:{currentApp.id}:...
                  </code>
                </div>
                <p className="text-xs text-muted">
                  配置开放平台 App ID、密钥以及服务接入站点。修改后请点击页面右上角或底部的「保存所有配置」。
                </p>
              </div>

              <div className="flex items-center gap-2">
                {onNavigateToBindings ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onNavigateToBindings(currentApp.id)}
                    className="gap-1.5 text-xs h-8"
                  >
                    <GitFork className="size-3.5 text-emerald-400" />
                    <span>查看绑定规则 ({bindingsCountByApp[currentApp.id] ?? 0})</span>
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => {
                    if (
                      window.confirm(
                        `确认删除飞书应用「${currentApp.name || currentApp.id}」？与其关联的群绑定将失效。`,
                      )
                    ) {
                      onRemoveApp(currentIndex);
                    }
                  }}
                  className="gap-1 text-xs h-8 px-2.5"
                  title="删除该应用"
                >
                  <Trash2 className="size-3.5" />
                  <span>删除应用</span>
                </Button>
              </div>
            </div>

            {/* Editing Form: Two-Column Responsive Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              
              {/* Left Group: Basic Info & Environment */}
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="app-name">应用显示名称</Label>
                  <Input
                    id="app-name"
                    value={currentApp.name}
                    placeholder="例如：Circle 研发主助手"
                    onChange={(e) =>
                      onUpdateApp(currentIndex, { name: e.target.value })
                    }
                  />
                  <p className="text-[11px] text-muted">
                    用于在控制台顶栏、侧边栏和会话卡片中直观识别此机器人。
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="app-id">本地短标识 (Local ID)</Label>
                  <Input
                    id="app-id"
                    value={currentApp.id}
                    placeholder="例如：bot_1 或 dev_assistant"
                    className="font-mono text-xs"
                    onChange={(e) =>
                      onUpdateApp(currentIndex, { id: e.target.value.trim() })
                    }
                  />
                  <p className="text-[11px] text-muted">
                    用于会话 Key 隔离（如 <code>feishu:{currentApp.id}:dm_...</code>）。修改短标识会自动同步更新关联的群绑定与临时密钥。
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="app-domain">服务接入域名 (Domain)</Label>
                  <NativeSelect
                    id="app-domain"
                    value={currentApp.domain}
                    onChange={(e) =>
                      onUpdateApp(currentIndex, { domain: e.target.value })
                    }
                    className="w-full h-8 text-xs"
                  >
                    <option value="feishu">feishu (国内版 open.feishu.cn)</option>
                    <option value="lark">lark (海外版 open.larksuite.com)</option>
                  </NativeSelect>
                  <p className="text-[11px] text-muted">
                    根据飞书开放平台应用注册所属站点选择，国内版通常选 feishu。
                  </p>
                </div>

                <div className="pt-2">
                  <label className="flex items-center gap-2.5 text-xs text-foreground cursor-pointer">
                    <Switch
                      checked={currentApp.enabled}
                      onCheckedChange={(checked) =>
                        onUpdateApp(currentIndex, { enabled: checked })
                      }
                    />
                    <span>启用此飞书机器人接入（停用后将忽略该应用收到的所有事件）</span>
                  </label>
                </div>
              </div>

              {/* Right Group: Credentials & Diagnostics */}
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="app-appid">飞书 App ID</Label>
                  <Input
                    id="app-appid"
                    value={currentApp.appId}
                    placeholder="cli_a1b2c3d4e5f6..."
                    className="font-mono text-xs"
                    onChange={(e) =>
                      onUpdateApp(currentIndex, { appId: e.target.value.trim() })
                    }
                  />
                  <p className="text-[11px] text-muted">
                    飞书开放平台应用「凭证与基础信息」中的 App ID。
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="app-secret">飞书 App Secret</Label>
                    {currentApp.appSecretSet ? (
                      <span className="text-[10px] text-emerald-400 font-medium flex items-center gap-1">
                        <CheckCircle2 className="size-3" />
                        已在服务端加密保存
                      </span>
                    ) : (
                      <span className="text-[10px] text-amber-400 font-medium flex items-center gap-1">
                        <AlertCircle className="size-3" />
                        尚未配置
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <Input
                      id="app-secret"
                      type={showSecret ? "text" : "password"}
                      value={secrets[currentApp.id] ?? ""}
                      placeholder={
                        currentApp.appSecretSet
                          ? "已保存，留空则保持现有密钥不变"
                          : "请输入 App Secret"
                      }
                      className="font-mono text-xs pr-8"
                      onChange={(e) =>
                        onSetSecret(currentApp.id, e.target.value)
                      }
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret(!showSecret)}
                      className="absolute right-2.5 top-2.5 text-muted hover:text-foreground"
                      title={showSecret ? "隐藏密钥" : "显示密钥"}
                    >
                      {showSecret ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Eye className="size-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] text-muted">
                    留空表示继续使用服务端当前已保存的密钥；输入新值将替换原有密钥。
                  </p>
                </div>

                {/* Realtime Health Check Card */}
                <div className="rounded-lg border border-border/60 bg-black/30 p-4 text-xs space-y-2.5">
                  <div className="font-semibold text-foreground/90 flex items-center gap-1.5">
                    <KeyRound className="size-3.5 text-emerald-400" />
                    <span>应用接入就绪检测</span>
                  </div>
                  <div className="space-y-2 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">App ID 状态:</span>
                      {currentApp.appId ? (
                        <span className="text-emerald-400 flex items-center gap-1 font-mono">
                          <CheckCircle2 className="size-3" />
                          {currentApp.appId.startsWith("cli_")
                            ? "有效 (cli_)"
                            : "已填写"}
                        </span>
                      ) : (
                        <span className="text-amber-400 flex items-center gap-1">
                          <AlertCircle className="size-3" />
                          未填写
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted">App Secret 状态:</span>
                      {currentApp.appSecretSet || secrets[currentApp.id] ? (
                        <span className="text-emerald-400 flex items-center gap-1">
                          <CheckCircle2 className="size-3" />
                          已就绪
                        </span>
                      ) : (
                        <span className="text-amber-400 flex items-center gap-1">
                          <AlertCircle className="size-3" />
                          待填写
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted">关联群与工作区绑定:</span>
                      <span className="font-semibold text-foreground">
                        {bindingsCountByApp[currentApp.id] ?? 0} 条规则
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-muted p-12">
            请在左侧列表中选择一个飞书应用以查看详细配置信息
          </div>
        )}
      </div>
    </div>
  );
}
