import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  FileSearch,
  Save,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { rpc } from "@/lib/rpc";
import { PRESET_TOOLS, toolsForPreset } from "./policyPresets";
import { ToolPolicyForm } from "./ToolPolicyForm";
import type { BindingToolsPolicy, PiSnap } from "./types";

interface PiToolsManagerProps {
  snap: PiSnap | null;
  onRefresh: () => Promise<void>;
}

interface BashBlockRow {
  at: string;
  key: string;
  command: string;
  blocked: string;
  reason: string;
  scope: "group" | "dm";
  /** Server-side verdict: a command-name allowlist can clear this block. */
  allowable?: boolean;
  commandTruncated?: boolean;
}

/**
 * Commands the group checker refuses even when named in the allowlist.
 * Offering "allow" for them would save a policy that never takes effect.
 */
const NEVER_ALLOW = new Set([
  "sudo",
  "su",
  "rm",
  "rmdir",
  "mkfs",
  "dd",
  "chmod",
  "chown",
  "kill",
  "pkill",
  "killall",
  "shutdown",
  "reboot",
  "curl",
  "wget",
  "nc",
  "netcat",
  "ncat",
  "socat",
  "ssh",
  "scp",
  "sftp",
  "ftp",
  "telnet",
  // Keep in sync with NON_ALLOWLISTABLE in channel-core/runner/group_bash.ts.
  // New records carry the server verdict; this list is the fallback for old
  // audit rows.
  "python",
  "python3",
  "py",
  "node",
  "perl",
  "ruby",
  "bash",
  "sh",
  "zsh",
  "php",
  "find",
  "sed",
  "awk",
  "gawk",
  "mv",
  "cp",
  "install",
  "ln",
  "mkdir",
  "touch",
  "truncate",
  "tee",
  "rsync",
  "tar",
  "unzip",
  "zip",
  "git",
  "npm",
  "pnpm",
  "yarn",
  "docker",
  "kubectl",
  "mysql",
  "psql",
  "sqlite3",
]);

function allowableCommand(command: string): string | undefined {
  const name = command.trim().toLowerCase();
  if (!/^[a-z][a-z0-9._+-]*$/.test(name) || NEVER_ALLOW.has(name)) return undefined;
  return name;
}

const DEFAULT_POLICY: BindingToolsPolicy = {
  preset: "default",
  mutatingPolicy: "deny",
  bashPolicy: "diagnostic",
  tools: [...PRESET_TOOLS.default],
};

function policyFromSnap(snap: PiSnap | null): BindingToolsPolicy {
  const saved = snap?.settings?.defaultToolsPolicy;
  return {
    preset: saved?.preset ?? DEFAULT_POLICY.preset,
    mutatingPolicy: saved?.mutatingPolicy ?? DEFAULT_POLICY.mutatingPolicy,
    bashPolicy: saved?.bashPolicy ?? DEFAULT_POLICY.bashPolicy,
    ...(saved?.tools && saved.tools.length > 0 ? { tools: saved.tools } : {}),
    ...(saved?.excludeTools && saved.excludeTools.length > 0 ? { excludeTools: saved.excludeTools } : {}),
    ...(saved?.allowedBashCommands && saved.allowedBashCommands.length > 0
      ? { allowedBashCommands: saved.allowedBashCommands }
      : {}),
    ...(saved?.allowedWritePaths && saved.allowedWritePaths.length > 0
      ? { allowedWritePaths: saved.allowedWritePaths }
      : {}),
    ...(saved?.protectedWritePaths && saved.protectedWritePaths.length > 0
      ? { protectedWritePaths: saved.protectedWritePaths }
      : {}),
    ...(saved?.allowMutating !== undefined ? { allowMutating: saved.allowMutating } : {}),
  };
}


export function PiToolsManager({ snap, onRefresh }: PiToolsManagerProps) {
  const tools = snap?.tools ?? [];
  const currentDefaults = snap?.settings?.defaultTools;
  const savedPolicy = policyFromSnap(snap);

  const [selectedTools, setSelectedTools] = useState<Set<string>>(
    () => new Set(toolsForPreset(savedPolicy, tools.map((t) => t.name))),
  );
  const [policy, setPolicy] = useState<BindingToolsPolicy>(savedPolicy);
  const [saving, setSaving] = useState(false);
  const [blocks, setBlocks] = useState<BashBlockRow[]>([]);
  const [blocksError, setBlocksError] = useState("");

  const loadBlocks = useCallback(async () => {
    const out = await rpc<BashBlockRow[]>("pi.bashBlocks", { limit: 30 });
    if (out.ok && Array.isArray(out.result)) {
      setBlocks(out.result);
      setBlocksError("");
    } else {
      setBlocksError(!out.ok ? out.error || "读取阻断记录失败" : "读取阻断记录失败");
    }
  }, []);

  const knownToolNames = useMemo(() => tools.map((t) => t.name), [tools]);
  const savedPolicySig = JSON.stringify([savedPolicy, currentDefaults ?? null, knownToolNames]);
  const lastSavedPolicySig = useRef(savedPolicySig);

  useEffect(() => {
    // Only reseed when the persisted policy changes (a save, or an edit made
    // elsewhere). Snapshots also refresh for unrelated reasons, and a blind
    // sync would silently discard the operator's unsaved tool selection.
    if (lastSavedPolicySig.current === savedPolicySig) return;
    lastSavedPolicySig.current = savedPolicySig;
    const next = policyFromSnap(snap);
    setPolicy(next);
    if ((next.tools && next.tools.length > 0) || next.preset !== "default") {
      setSelectedTools(new Set(toolsForPreset(next, knownToolNames)));
      return;
    }
    if (!currentDefaults || currentDefaults.length === 0) {
      setSelectedTools(new Set(knownToolNames.length > 0 ? knownToolNames : toolsForPreset(next, knownToolNames)));
      return;
    }
    setSelectedTools(new Set(currentDefaults));
  }, [savedPolicySig, snap, currentDefaults, knownToolNames]);

  useEffect(() => {
    void loadBlocks();
  }, [loadBlocks]);

  function toggleTool(name: string) {
    const next = new Set(selectedTools);
    if (next.has(name)) {
      next.delete(name);
    } else {
      next.add(name);
    }
    setSelectedTools(next);
    setPolicy((prev) => ({ ...prev, preset: "custom", tools: Array.from(next) }));
  }

  function allowBlocked(command: string, serverApproved = false) {
    const name = serverApproved ? command.trim().toLowerCase() : allowableCommand(command);
    if (!name || !/^[a-z][a-z0-9._+-]*$/.test(name)) return;
    setPolicy((prev) => {
      const current = prev.allowedBashCommands ?? [];
      // Keep the current bash policy: switching to "strict" here would take
      // away the read-only probes (grep, git, ps) the session depends on.
      const bashPolicy = prev.bashPolicy === "disabled" ? "diagnostic" : prev.bashPolicy ?? "diagnostic";
      if (current.includes(name)) return { ...prev, preset: "custom", bashPolicy };
      return {
        ...prev,
        preset: "custom",
        bashPolicy,
        allowedBashCommands: [...current, name],
      };
    });
  }

  /** A preset rewrites the tool list too, so the matrix below follows it. */
  function handlePolicyChange(next: BindingToolsPolicy) {
    setPolicy(next);
    if (next.preset !== "custom") {
      setSelectedTools(new Set(toolsForPreset(next, tools.map((t) => t.name))));
    }
  }

  async function handleSaveToolsPolicy() {
    setSaving(true);
    const list = Array.from(selectedTools);
    const payload = list.length === tools.length ? [] : list;
    const defaultToolsPolicy: BindingToolsPolicy = { ...policy, tools: list };
    const out = await rpc<{ message?: string }>("pi.settings.update", {
      defaultTools: payload,
      defaultToolsPolicy,
    });
    setSaving(false);
    if (out.ok) {
      toast.success(out.result?.message || "工具策略已更新并保存");
      await onRefresh();
    } else {
      toast.error(String(out.error));
    }
  }

  const readTools = tools.filter((t) => t.category === "read");
  const mutatingTools = tools.filter((t) => t.category === "mutating");
  const customTools = tools.filter((t) => t.category === "custom");

  return (
    <div className="space-y-6">
      {/* 1. Header Banner */}
      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Wrench className="size-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-foreground">
                Agent 工具体系与权限策略 (Tools & Security Policy)
              </h3>
              <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
                {tools.length} 核心工具
              </span>
            </div>
            <p className="mt-1 text-xs text-muted leading-relaxed">
              Circle 为 Pi 注入经过严格沙箱和通道策略管控的工具集。你可以在此控制各工具的启用状态，配置将持久化到{" "}
              <code className="text-foreground font-mono">~/.pi/agent/settings.json</code>。
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setSelectedTools(new Set(tools.map((t) => t.name)))}
              className="h-8 text-xs"
            >
              启用全部
            </Button>
            <Button
              disabled={saving}
              onClick={() => void handleSaveToolsPolicy()}
              className="gap-1.5 h-8 text-xs"
            >
              <Save className="size-3.5" />
              {saving ? "保存中…" : "保存工具策略"}
            </Button>
          </div>
        </div>

        {/* Security Policy Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          {/* Read Class */}
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-400">
              <ShieldCheck className="size-4" />
              只读工具类 (Read Class)
            </div>
            <p className="text-[11px] text-muted leading-relaxed">
              包含 <code>read</code>、<code>grep</code>、<code>find</code>、<code>ls</code>。属于只读安全白名单，无副作用，无需人工二次审批，在飞书群聊与私聊均无限制运行。
            </p>
          </div>

          {/* Mutating Class */}
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-400">
              <ShieldAlert className="size-4" />
              变更工具类 (Mutating Class)
            </div>
            <p className="text-[11px] text-muted leading-relaxed">
              包含 <code>bash</code>、<code>write</code>、<code>edit</code>。没单独保存的飞书绑定继承下方全局策略；绑定里的 <code>tools.json</code> 仍然优先。
            </p>
          </div>

          {/* Custom Class */}
          <div className="rounded-lg border border-purple-500/30 bg-purple-500/5 p-3.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-purple-400">
              <BarChart3 className="size-4" />
              富交互组件 (Presentation Class)
            </div>
            <p className="text-[11px] text-muted leading-relaxed">
              包含 <code>present_chart</code> 与 <code>present_table</code>。Circle 专有工具，向通道回复原生折线图、柱状图、饼图与结构化表格，避免模型吐出易损坏的卡片 JSON。
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-4 shadow-xs">
        <div className="border-b border-border/50 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-foreground">全局默认安全策略</h3>
            <span className="rounded bg-black/40 px-2 py-0.5 text-xs text-muted border border-border">
              {policy.preset || "default"}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted leading-relaxed">
            飞书绑定没有保存 <code>tools.json</code> 时用这里的策略。某个群或私聊在「飞书绑定 → 工具权限」里保存后，只覆盖那个绑定。
          </p>
        </div>

        <ToolPolicyForm
          policy={policy}
          onChange={handlePolicyChange}
          knownTools={tools.map((t) => t.name)}
          toolPicker="none"
        />

        <div className="border-t border-border/50 pt-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">最近被阻断的命令</span>
            <Button type="button" size="sm" variant="secondary" className="h-7 text-xs" onClick={() => void loadBlocks()}>
              刷新
            </Button>
          </div>
          {blocksError ? <p className="text-[11px] text-rose-300">{blocksError}</p> : null}
          {blocks.length === 0 && !blocksError ? (
            <p className="text-[11px] text-muted">还没有阻断记录。Agent 下次撞上白名单后会出现在这里。</p>
          ) : (
            <div className="max-h-64 space-y-2 overflow-auto">
              {blocks.map((row, index) => {
                const canAllow = row.allowable ?? Boolean(allowableCommand(row.blocked));
                return (
                <div key={`${row.at}-${index}`} className="rounded-md border border-border/60 bg-black/30 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code className="text-xs font-bold text-amber-300">{row.blocked || "bash"}</code>
                    <span className="text-[10px] text-muted">
                      {row.scope === "group" ? "群聊" : "私聊"} · {new Date(row.at).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 break-all font-mono text-[11px] text-foreground/80">
                    {row.command}
                    {row.commandTruncated ? <span className="text-muted"> …（已截断）</span> : null}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <p className="text-[11px] text-muted">{row.reason}</p>
                    {canAllow ? (
                      <button
                        type="button"
                        onClick={() => allowBlocked(row.blocked, canAllow)}
                        className="shrink-0 text-[11px] text-emerald-300 hover:text-emerald-200"
                      >
                        加入放行
                      </button>
                    ) : (
                      <span className="shrink-0 text-[11px] text-rose-300/80">危险命令，不能放行</span>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 2. Tools Matrix by Category */}
      <div className="space-y-4">
        {/* Read Tools */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-border/50 pb-2">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <FileSearch className="size-3.5 text-sky-400" />
              只读检索工具 (Read-class Tools)
            </span>
            <span className="text-[10px] text-muted">群聊与私聊均无副作用可用</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {readTools.map((t) => {
              const isChecked = selectedTools.has(t.name);
              return (
                <Card key={t.name} className="border-border/70 hover:border-border transition-colors">
                  <CardBody className="flex items-center justify-between gap-3 p-3.5">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <code className="font-mono text-xs font-bold text-foreground bg-black/40 px-1.5 py-0.5 rounded">
                          {t.name}
                        </code>
                        <Badge className="bg-sky-500/10 text-sky-400 border-sky-500/20 text-[9px] py-0 px-1.5">
                          只读安全
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted leading-relaxed">{t.description}</p>
                    </div>
                    <Switch checked={isChecked} onCheckedChange={() => toggleTool(t.name)} />
                  </CardBody>
                </Card>
              );
            })}
          </div>
        </div>

        {/* Mutating Tools */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-border/50 pb-2">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Terminal className="size-3.5 text-amber-400" />
              变更与执行工具 (Mutating Tools)
            </span>
            <span className="text-[10px] text-amber-400 font-mono">
              飞书需卡片审批 · 群聊放行技能白名单
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            {mutatingTools.map((t) => {
              const isChecked = selectedTools.has(t.name);
              return (
                <Card key={t.name} className="border-border/70 hover:border-border transition-colors">
                  <CardBody className="flex items-center justify-between gap-3 p-3.5">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <code className="font-mono text-xs font-bold text-foreground bg-black/40 px-1.5 py-0.5 rounded">
                          {t.name}
                        </code>
                        <Badge className="bg-amber-500/10 text-amber-400 border-amber-500/20 text-[9px] py-0 px-1.5">
                          需授权
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted leading-relaxed">{t.description}</p>
                    </div>
                    <Switch checked={isChecked} onCheckedChange={() => toggleTool(t.name)} />
                  </CardBody>
                </Card>
              );
            })}
          </div>
        </div>

        {/* Custom Tools */}
        <div className="rounded-xl border border-border/80 bg-card/40 p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-border/50 pb-2">
            <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <BarChart3 className="size-3.5 text-purple-400" />
              Circle 专有可视化工具 (Presentation Tools)
            </span>
            <span className="text-[10px] text-muted">飞书原生图表与数据表格渲染</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {customTools.map((t) => {
              const isChecked = selectedTools.has(t.name);
              return (
                <Card key={t.name} className="border-border/70 hover:border-border transition-colors">
                  <CardBody className="flex items-center justify-between gap-3 p-3.5">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <code className="font-mono text-xs font-bold text-foreground bg-black/40 px-1.5 py-0.5 rounded">
                          {t.name}
                        </code>
                        <Badge className="bg-purple-500/10 text-purple-400 border-purple-500/20 text-[9px] py-0 px-1.5">
                          Circle 专有
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted leading-relaxed">{t.description}</p>
                    </div>
                    <Switch checked={isChecked} onCheckedChange={() => toggleTool(t.name)} />
                  </CardBody>
                </Card>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
