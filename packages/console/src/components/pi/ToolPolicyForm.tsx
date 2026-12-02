import { Lock, Shield, Unlock, Wrench } from "lucide-react";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { TagInput } from "@/components/ui/tag-input";
import { TOOL_CHOICES, applyPreset, toolsForPreset } from "./policyPresets";
import type { BashPolicy, BindingToolsPolicy, MutatingPolicy, ToolPermissionPreset } from "./types";

/**
 * One editor for every place a tool policy is configured: the Pi-wide default
 * and a Feishu binding. The presets resolve in policyPresets so both pages
 * save the same object, and the server normalizes whatever the form sends.
 */

const PRESETS: {
  id: Exclude<ToolPermissionPreset, "triage" | "remediation">;
  title: string;
  desc: string;
  icon: typeof Shield;
  tone: string;
}[] = [
  {
    id: "default",
    title: "标准排查",
    desc: "只读工具加诊断 bash，放行 grep / git / ps 等排查指令。",
    icon: Shield,
    tone: "emerald",
  },
  {
    id: "readonly",
    title: "严格只读",
    desc: "只有 read / grep / find / ls，关闭 bash。",
    icon: Lock,
    tone: "sky",
  },
  {
    id: "full",
    title: "全能协作",
    desc: "放开 write / edit，bash 不再走技能白名单。",
    icon: Unlock,
    tone: "amber",
  },
  {
    id: "custom",
    title: "自定义",
    desc: "单独调整下面两项，工具开关仍在下方。",
    icon: Wrench,
    tone: "violet",
  },
];

const TONE_ACTIVE: Record<string, string> = {
  emerald: "border-emerald-500 bg-emerald-500/10",
  sky: "border-sky-500 bg-sky-500/10",
  amber: "border-amber-500 bg-amber-500/10",
  violet: "border-violet-500 bg-violet-500/10",
};

export function ToolPolicyForm({
  policy,
  onChange,
  knownTools,
  toolPicker = "chips",
}: {
  policy: BindingToolsPolicy;
  onChange: (next: BindingToolsPolicy) => void;
  /** Tool names the runtime reports; used by the full preset and the chip picker. */
  knownTools?: string[];
  /** "chips" renders a tool picker; "none" leaves the caller's own tool matrix in charge. */
  toolPicker?: "chips" | "none";
}) {
  const patch = (next: Partial<BindingToolsPolicy>) => onChange({ ...policy, ...next });
  const excludedSet = new Set(policy.excludeTools ?? []);
  const selected = new Set(
    toolsForPreset(policy, knownTools ?? []).filter((name) => !excludedSet.has(name)),
  );
  const choices =
    knownTools && knownTools.length > 0
      ? knownTools.map((name) => ({ id: name, name }))
      : TOOL_CHOICES;

  function toggleTool(id: string) {
    const next = new Set(selected);
    const turningOff = next.has(id);
    if (turningOff) next.delete(id);
    else next.add(id);
    // The runner now re-adds the channel-native tools (present_chart, present_table,
    // ask_user_question) to every preset, so an unchecked chip only sticks when the
    // policy also lists it in excludeTools.
    const excludeTools = new Set(policy.excludeTools ?? []);
    if (turningOff) excludeTools.add(id);
    else excludeTools.delete(id);
    patch({ preset: "custom", tools: Array.from(next), excludeTools: Array.from(excludeTools) });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {PRESETS.map((item) => {
          const Icon = item.icon;
          const active = (policy.preset || "default") === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChange(applyPreset(item.id, policy, knownTools))}
              className={`rounded-lg border p-3 text-left transition ${
                active ? TONE_ACTIVE[item.tone] : "border-border/60 bg-black/20 hover:border-border"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Icon className="size-3.5" />
                {item.title}
              </div>
              <p className="mt-1 text-[11px] text-muted leading-relaxed">{item.desc}</p>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <Label className="mb-1.5 block text-xs text-muted">文件变更 (write / edit)</Label>
          <NativeSelect
            value={policy.mutatingPolicy || "deny"}
            onChange={(e) =>
              patch({ preset: "custom", mutatingPolicy: e.target.value as MutatingPolicy })
            }
            className="h-8 text-xs"
          >
            <option value="deny">禁止写入</option>
            <option value="approval">私聊审批</option>
            <option value="allow">直接允许</option>
          </NativeSelect>
        </div>
        <div>
          <Label className="mb-1.5 block text-xs text-muted">终端命令 (bash)</Label>
          <NativeSelect
            value={policy.bashPolicy || "diagnostic"}
            onChange={(e) =>
              patch({ preset: "custom", bashPolicy: e.target.value as BashPolicy })
            }
            className="h-8 text-xs"
          >
            <option value="diagnostic">诊断：放行只读排查指令（grep / git / ps / curl 等）</option>
            <option value="writable">可写：可改工作区，但受保护目录与高危命令除外</option>
            <option value="strict">严格：只放行技能目录下的脚本</option>
            <option value="unrestricted">放行：允许 echo、date 等普通命令</option>
            <option value="disabled">禁用 bash</option>
          </NativeSelect>
          <p className="mt-1 text-[11px] text-muted/70">
            诊断模式拦截 rm、mv、mkdir 等变更类指令与写非临时文件的重定向。可写模式放行变更，但仍拒绝高危/远程命令，并拒绝写入下面的受保护目录。严格模式只允许 <code>.agents/skills/</code>、<code>skills/</code>、<code>.pi/agent/skills/</code> 下的脚本，管道后只能接只读过滤。保存后，已有会话的下一次命令按新策略判断。
          </p>
        </div>
      </div>

      <div>
        <Label className="mb-1.5 block text-xs text-muted">自定义放行命令</Label>
        <TagInput
          value={policy.allowedBashCommands ?? []}
          onChange={(allowedBashCommands) =>
            patch({
              preset: "custom",
              bashPolicy: policy.bashPolicy === "disabled" ? "diagnostic" : policy.bashPolicy || "diagnostic",
              allowedBashCommands,
            })
          }
          placeholder="输入 echo、date、git 后回车。rm、curl、ssh 仍会被拒绝"
          aria-label="自定义放行命令"
        />
        <p className="mt-1 text-[11px] text-muted/70">
          放行的是命令名，不是整段参数。诊断与严格模式都会认这份清单。rm、curl、ssh 等仍会被拒绝。
        </p>
      </div>

      <div>
        <Label className="mb-1.5 block text-xs text-muted">安全写入白名单路径 (只读/排查模式允许写入)</Label>
        <TagInput
          value={policy.allowedWritePaths ?? []}
          onChange={(allowedWritePaths) => patch({ allowedWritePaths })}
          placeholder="输入 .circle/cases/、reports/*.md 后回车"
          aria-label="安全写入白名单路径"
        />
        <p className="mt-1 text-[11px] text-muted/70">
          在排查或只读模式下允许写入/编辑的目录或文件规则（支持前缀或通配符，如 .circle/cases/、logs/*.log）。
        </p>
      </div>

      <div>
        <Label className="mb-1.5 block text-xs text-muted">受保护目录 (可写模式禁止变更)</Label>
        <TagInput
          value={policy.protectedWritePaths ?? []}
          onChange={(protectedWritePaths) => patch({ protectedWritePaths })}
          placeholder="留空则继承工作区 / 全局配置的 protectedWritePaths"
          aria-label="受保护目录"
        />
        <p className="mt-1 text-[11px] text-muted/70">
          可写模式下禁止对这些目录/文件做任何变更（支持前缀或通配符）。留空时继承工作区的 <code>.circle/config.json</code>，再没有则用全局 <code>~/.circle/config.json</code> 的 <code>protectedWritePaths</code>。这份清单本身在配置里，不写死在代码中。
        </p>
      </div>

      {toolPicker === "chips" ? (
        <div className="space-y-2 border-t border-border/40 pt-3">
          <Label className="block text-xs text-muted">注入给模型的工具清单 (点击切换启用)</Label>
          <div className="flex flex-wrap gap-2">
            {choices.map((tool) => {
              const on = selected.has(tool.id);
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => toggleTool(tool.id)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                    on
                      ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300"
                      : "border-border/60 bg-black/20 text-muted hover:border-border"
                  }`}
                >
                  {tool.name}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
