import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Edit3,
  Globe,
  Plus,
  Save,
  Search,
  Server,
  Terminal,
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
import type { PiMcpServerItem, PiSnap } from "./types";

interface PiMcpManagerProps {
  snap: PiSnap | null;
  onRefresh: () => Promise<void>;
}

export function PiMcpManager({ snap, onRefresh }: PiMcpManagerProps) {
  const [search, setSearch] = useState("");
  const [showAdd, setShowAdd] = useState(false);

  // Form State (for both create and edit)
  const [editingName, setEditingName] = useState<string | null>(null);
  const [name, setName] = useState("");
  // Keep the full transport/exposure unions: editing an sse server or one with
  // deferred/hidden exposure must round-trip unchanged unless the operator
  // deliberately switches it.
  const [type, setType] = useState<PiMcpServerItem["type"]>("stdio");
  const [command, setCommand] = useState("");
  const [argsStr, setArgsStr] = useState("");
  const [envStr, setEnvStr] = useState("");
  const [url, setUrl] = useState("");
  const [headersStr, setHeadersStr] = useState("");
  const [exposure, setExposure] = useState<PiMcpServerItem["exposure"]>("direct");
  const [enabled, setEnabled] = useState(true);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const mcpServers = snap?.mcpServers ?? [];

  const filteredServers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return mcpServers;
    return mcpServers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.command && s.command.toLowerCase().includes(q)) ||
        (s.url && s.url.toLowerCase().includes(q)) ||
        (s.description && s.description.toLowerCase().includes(q)),
    );
  }, [mcpServers, search]);

  function resetForm() {
    setEditingName(null);
    setName("");
    setType("stdio");
    setCommand("");
    setArgsStr("");
    setEnvStr("");
    setUrl("");
    setHeadersStr("");
    setExposure("direct");
    setEnabled(true);
    setDescription("");
  }

  function handleStartAdd() {
    resetForm();
    setShowAdd(true);
  }

  function handleStartEdit(s: PiMcpServerItem) {
    setEditingName(s.name);
    setName(s.name);
    setType(s.type);
    setCommand(s.command || "");
    setArgsStr(s.args ? s.args.join(" ") : "");
    setEnvStr(
      s.env
        ? Object.entries(s.env)
            .map(([k, v]) => `${k}=${v}`)
            .join("\n")
        : "",
    );
    setUrl(s.url || "");
    setHeadersStr(
      s.headers
        ? Object.entries(s.headers)
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n")
        : "",
    );
    setExposure(s.exposure);
    setEnabled(s.enabled);
    setDescription(s.description || "");
    setShowAdd(true);
  }

  async function handleSaveServer() {
    const sName = name.trim();
    if (!sName) {
      toast.error("请输入 MCP 服务名称");
      return;
    }

    const config: Record<string, unknown> = {
      enabled,
      exposure,
    };
    if (description.trim()) {
      config.description = description.trim();
    }

    if (type === "stdio") {
      if (!command.trim()) {
        toast.error("stdio 服务必须指定可执行命令");
        return;
      }
      config.type = "stdio";
      config.command = command.trim();
      if (argsStr.trim()) {
        config.args = argsStr
          .trim()
          .split(/[\s\n]+/)
          .filter(Boolean);
      }
      if (envStr.trim()) {
        const envObj: Record<string, string> = {};
        for (const line of envStr.split("\n")) {
          const idx = line.indexOf("=");
          if (idx !== -1) {
            envObj[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          }
        }
        if (Object.keys(envObj).length > 0) config.env = envObj;
      }
    } else {
      if (!url.trim()) {
        toast.error("HTTP/SSE 服务必须指定端点 URL");
        return;
      }
      // `sse` is a distinct transport; preserve it instead of downgrading to http.
      config.type = type;
      config.url = url.trim();
      if (headersStr.trim()) {
        const headObj: Record<string, string> = {};
        for (const line of headersStr.split("\n")) {
          const idx = line.indexOf(":");
          if (idx !== -1) {
            headObj[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          }
        }
        if (Object.keys(headObj).length > 0) config.headers = headObj;
      }
    }

    setSaving(true);
    const out = await rpc<{ message?: string }>("pi.mcp.save", {
      name: sName,
      config,
    });
    setSaving(false);
    if (out.ok) {
      toast.success(out.result?.message || `已保存 MCP 服务 [${sName}]`);
      setShowAdd(false);
      resetForm();
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleToggle(sName: string, currentEnabled: boolean) {
    const nextEnabled = !currentEnabled;
    const out = await rpc<{ message?: string }>("pi.mcp.toggle", {
      name: sName,
      enabled: nextEnabled,
    });
    if (out.ok) {
      toast.success(nextEnabled ? `已启用 MCP 服务 [${sName}]` : `已停用 MCP 服务 [${sName}]`);
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleDelete(sName: string) {
    if (!confirm(`确定要移除 MCP 服务 [${sName}] 吗？`)) return;
    const out = await rpc<{ message?: string }>("pi.mcp.remove", { name: sName });
    if (out.ok) {
      toast.success(out.result?.message || `已移除 MCP 服务 [${sName}]`);
      if (editingName === sName) {
        setShowAdd(false);
        resetForm();
      }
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
              <Server className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                MCP 外部服务与工具网关 (Model Context Protocol)
              </h3>
              <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
                {mcpServers.length} 已配置
              </span>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              通过 MCP 协议将本地 CLI 工具或远程服务作为标准化上下文与工具注入 Pi。配置文件保存在{" "}
              <code className="text-foreground font-mono">~/.pi/agent/mcp.json</code>
              ，服务变更时自动热重建工具注册表。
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
            {showAdd ? "取消操作" : "添加 MCP 服务"}
          </Button>
        </div>

        {/* Add / Edit Form Panel */}
        {showAdd ? (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 space-y-4">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Server className="size-3.5 text-emerald-400" />
              {editingName ? `编辑 MCP 服务: ${editingName}` : "配置新的 MCP 服务"}
            </span>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="mcp-name" className="text-xs">
                  服务标识 (Name)
                </Label>
                <Input
                  id="mcp-name"
                  disabled={Boolean(editingName)}
                  value={name}
                  onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "-"))}
                  placeholder="例如 filesystem 或 fetch"
                  className="h-8 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mcp-type" className="text-xs">
                  传输类型 (Transport)
                </Label>
                <NativeSelect
                  id="mcp-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as PiMcpServerItem["type"])}
                  className="h-8 text-xs"
                >
                  <option value="stdio">stdio (本地子进程)</option>
                  <option value="http">http (远程 URL)</option>
                  {type === "sse" ? <option value="sse">sse (远程 SSE 端点 · 保持原值)</option> : null}
                </NativeSelect>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="mcp-exposure" className="text-xs">
                  工具暴露模式 (Exposure)
                </Label>
                <NativeSelect
                  id="mcp-exposure"
                  value={exposure}
                  onChange={(e) => setExposure(e.target.value as PiMcpServerItem["exposure"])}
                  className="h-8 text-xs"
                >
                  {exposure === "deferred" || exposure === "hidden" ? (
                    <option value={exposure}>{exposure} (保持原值)</option>
                  ) : null}
                  <option value="direct">direct (直接暴露为模型工具)</option>
                  <option value="codemode">codemode (仅代码执行脚本内可用)</option>
                </NativeSelect>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mcp-desc" className="text-xs">
                功能描述 (Description)
              </Label>
              <Input
                id="mcp-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="一句话介绍该服务提供的工具与能力，方便模型选择"
                className="h-8 text-xs"
              />
            </div>

            {/* Stdio Specific Inputs */}
            {type === "stdio" ? (
              <div className="space-y-3 rounded-lg border border-border/60 bg-black/30 p-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="mcp-cmd" className="text-xs">
                      可执行命令 (Command)
                    </Label>
                    <Input
                      id="mcp-cmd"
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      placeholder="例如 npx 或 uvx 或 python3"
                      className="h-8 font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="mcp-args" className="text-xs">
                      命令参数 (Args，空格分隔)
                    </Label>
                    <Input
                      id="mcp-args"
                      value={argsStr}
                      onChange={(e) => setArgsStr(e.target.value)}
                      placeholder="-y @modelcontextprotocol/server-filesystem /tmp"
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mcp-env" className="text-xs">
                    环境变量 (Env，每行 KEY=VALUE)
                  </Label>
                  <Textarea
                    id="mcp-env"
                    rows={2}
                    value={envStr}
                    onChange={(e) => setEnvStr(e.target.value)}
                    placeholder="API_KEY=xxx&#10;DEBUG=1"
                    className="font-mono text-xs p-2.5 rounded border border-border bg-black/40 min-h-[50px]"
                  />
                </div>
              </div>
            ) : (
              /* HTTP Specific Inputs */
              <div className="space-y-3 rounded-lg border border-border/60 bg-black/30 p-3">
                <div className="space-y-1.5">
                  <Label htmlFor="mcp-url" className="text-xs">
                    端点 URL
                  </Label>
                  <Input
                    id="mcp-url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://mcp.example.com/sse"
                    className="h-8 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="mcp-headers" className="text-xs">
                    请求头 (Headers，每行 Header: Value)
                  </Label>
                  <Textarea
                    id="mcp-headers"
                    rows={2}
                    value={headersStr}
                    onChange={(e) => setHeadersStr(e.target.value)}
                    placeholder="Authorization: Bearer sk-..."
                    className="font-mono text-xs p-2.5 rounded border border-border bg-black/40 min-h-[50px]"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between rounded-lg border border-border/60 bg-black/30 p-2.5">
              <div>
                <span className="text-xs font-semibold text-foreground block">
                  启用此 MCP 服务
                </span>
                <span className="text-[10px] text-muted">
                  控制 Pi 启动会话时是否尝试连接此服务并注册工具
                </span>
              </div>
              <Switch checked={enabled} onCheckedChange={setEnabled} />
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
                disabled={saving || !name.trim()}
                onClick={() => void handleSaveServer()}
                className="gap-1.5 h-8 text-xs"
              >
                <Save className="size-3.5" />
                {saving ? "保存中…" : "保存 MCP 服务"}
              </Button>
            </div>
          </div>
        ) : null}

        {/* Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-xs text-muted">
            已配置服务清单 ({mcpServers.length})
          </span>

          <div className="relative min-w-[220px]">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索 MCP 服务名称或命令..."
              className="h-8 pl-8 text-xs font-mono"
            />
          </div>
        </div>

        {/* MCP Servers List */}
        {filteredServers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/60 p-8 text-center text-xs text-muted">
            {mcpServers.length === 0
              ? "暂无配置的 MCP 服务。点击右上角“添加 MCP 服务”接入本地或远程工具扩展。"
              : "未找到匹配的 MCP 服务。"}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {filteredServers.map((s) => (
              <Card key={s.name} className="border-border/70 hover:border-border transition-colors">
                <CardBody className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-bold text-foreground">
                          {s.name}
                        </span>
                        <Badge className="bg-black/50 text-muted border-border text-[9px] py-0 px-1.5">
                          {s.type === "http" || s.type === "sse" ? (
                            <Globe className="size-2.5 mr-0.5 inline text-sky-400" />
                          ) : (
                            <Terminal className="size-2.5 mr-0.5 inline text-emerald-400" />
                          )}
                          {s.type}
                        </Badge>
                        <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-[9px] py-0 px-1.5">
                          {s.exposure}
                        </Badge>
                        {s.enabled ? (
                          <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-500/30 text-[9px] py-0 px-1.5">
                            已启用
                          </Badge>
                        ) : (
                          <Badge className="bg-zinc-500/20 text-zinc-400 border-zinc-500/30 text-[9px] py-0 px-1.5">
                            已停用
                          </Badge>
                        )}
                      </div>
                      {s.description ? (
                        <p className="mt-1 text-xs text-muted line-clamp-1">
                          {s.description}
                        </p>
                      ) : null}
                    </div>

                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => void handleDelete(s.name)}
                      className="size-7 p-0 shrink-0"
                      title="移除此服务"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>

                  {/* Command or URL block */}
                  <div className="rounded bg-black/40 p-2 font-mono text-[11px] text-foreground/90 overflow-x-auto truncate">
                    {s.type === "http" || s.type === "sse" ? (
                      <div>
                        <span className="text-muted/60">url: </span>
                        <span>{s.url}</span>
                      </div>
                    ) : (
                      <div>
                        <span className="text-emerald-400">$ </span>
                        <span>{s.command} </span>
                        <span className="text-muted/80">{s.args?.join(" ")}</span>
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center justify-between pt-1 border-t border-border/40">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-muted">服务状态:</span>
                      <Switch
                        checked={s.enabled}
                        onCheckedChange={() => void handleToggle(s.name, s.enabled)}
                      />
                    </div>

                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleStartEdit(s)}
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
    </div>
  );
}
