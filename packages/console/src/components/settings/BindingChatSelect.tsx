import { useMemo, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  Bot,
  Check,
  ChevronDown,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-react";
import { shortOriginId } from "@/lib/workspaces";

export interface BindingChatSelectProps {
  values: string[];
  onChange: (chatIds: string[]) => void;
  app: string;
  availableChats: Array<{ id: string; name: string; app: string; avatar?: string }>;
  chatNameMap: Record<string, string>;
  onRefresh?: () => Promise<void>;
  loading?: boolean;
}

function ManualChatInput({
  values,
  onChange,
  onDone,
}: {
  values: string[];
  onChange: (chatIds: string[]) => void;
  onDone: () => void;
}) {
  // Seeded when manual mode opens; while open, changes come from this input only.
  const [draft, setDraft] = useState(values.join(", "));

  const commit = () => {
    const ids = draft
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    onChange([...new Set(ids)]);
  };

  return (
    <div className="flex items-center gap-1.5">
      <input
        value={draft}
        placeholder="输入 oc_… 多个用逗号分隔，留空为默认绑定"
        aria-label="绑定群聊ID"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
        className="h-8 flex-1 rounded-md border border-border/80 bg-sidebar/50 px-2.5 text-xs font-mono text-foreground placeholder:text-muted/50 focus:border-emerald-500/60 focus:outline-hidden"
      />
      <button
        type="button"
        onClick={() => {
          commit();
          onDone();
        }}
        className="h-8 px-2 text-[11px] text-muted hover:text-foreground rounded border border-border/60 hover:bg-card transition shrink-0"
        title="切换为下拉选择"
      >
        下拉
      </button>
    </div>
  );
}

export function BindingChatSelect({
  values,
  onChange,
  app,
  availableChats,
  chatNameMap,
  onRefresh,
  loading = false,
}: BindingChatSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [manualMode, setManualMode] = useState(false);

  // Filter chats by app
  const chatsForApp = useMemo(() => {
    const matched = availableChats.filter((c) => !c.app || c.app === app);
    return matched.length > 0 ? matched : availableChats;
  }, [availableChats, app]);

  const q = query.trim().toLowerCase();

  const filteredChats = useMemo(() => {
    if (!q) return chatsForApp;
    return chatsForApp.filter(
      (c) => c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q),
    );
  }, [chatsForApp, q]);

  const nameOf = (id: string) => chatNameMap[id] || chatsForApp.find((c) => c.id === id)?.name;

  const resolvedNames = values.map((id) => nameOf(id) || id);
  const isDefault = values.length === 0;

  const toggle = (id: string) => {
    onChange(values.includes(id) ? values.filter((v) => v !== id) : [...values, id]);
  };

  if (manualMode) {
    return (
      <ManualChatInput
        values={values}
        onChange={onChange}
        onDone={() => setManualMode(false)}
      />
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-border/80 bg-sidebar/50 px-2.5 text-xs text-foreground hover:border-border hover:bg-card/70 transition shadow-2xs text-left"
            >
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                {isDefault ? (
                  <>
                    <Bot className="size-3.5 text-muted shrink-0" />
                    <span className="truncate text-muted/90 font-medium">默认绑定 (兜底群与私聊)</span>
                  </>
                ) : (
                  <>
                    <Users className="size-3.5 text-emerald-400 shrink-0" />
                    <span
                      className="truncate font-medium text-foreground"
                      title={values
                        .map((id) => (nameOf(id) ? `${nameOf(id)} (${id})` : id))
                        .join("\n")}
                    >
                      {values.length === 1
                        ? resolvedNames[0]
                        : `${resolvedNames[0]} 等 ${values.length} 个群`}
                    </span>
                    {values.length === 1 ? (
                      <span className="font-mono text-[10px] text-muted/60 shrink-0">
                        ({shortOriginId(values[0])})
                      </span>
                    ) : (
                      <span className="rounded bg-emerald-500/15 px-1 text-[10px] font-mono text-emerald-300 shrink-0">
                        {values.length}
                      </span>
                    )}
                  </>
                )}
              </div>
              <ChevronDown
                className={`size-3.5 text-muted/70 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
              />
            </button>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              align="start"
              sideOffset={4}
              className="z-50 w-[340px] max-w-[95vw] rounded-lg border border-border/80 bg-[#141414] p-2 shadow-2xl outline-hidden animate-in fade-in-0 zoom-in-95"
            >
              {/* Search Input & Refresh */}
              <div className="flex items-center gap-1.5 pb-2 border-b border-border/50">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-2 size-3 text-muted/60" />
                  <input
                    type="text"
                    value={query}
                    autoFocus
                    placeholder="搜索已加入群聊或输入 ID…"
                    onChange={(e) => setQuery(e.target.value)}
                    className="w-full rounded-md border border-border/60 bg-black/40 py-1 pl-7 pr-6 text-xs text-foreground placeholder:text-muted/50 focus:border-emerald-500/60 focus:outline-hidden"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="absolute right-1.5 top-1.5 rounded p-0.5 text-muted hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  ) : null}
                </div>

                {onRefresh ? (
                  <button
                    type="button"
                    onClick={onRefresh}
                    disabled={loading}
                    className="p-1.5 rounded border border-border/60 text-muted hover:text-foreground hover:bg-card transition disabled:opacity-50"
                    title="刷新群列表"
                  >
                    <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
                  </button>
                ) : null}
              </div>

              {/* Options List */}
              <div className="max-h-60 overflow-y-auto divide-y divide-border/30 pt-1 space-y-1">
                {/* Option 1: Default Binding */}
                <button
                  type="button"
                  onClick={() => {
                    onChange([]);
                    setOpen(false);
                    setQuery("");
                  }}
                  className={`flex w-full items-center justify-between rounded-md p-2 text-left text-xs transition ${
                    isDefault ? "bg-emerald-500/10 text-emerald-400" : "text-foreground hover:bg-card/70"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Bot className="size-4 text-muted shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium text-xs">默认绑定 (全局兜底)</div>
                      <div className="text-[10px] text-muted">所有未指定群规则的会话与私聊默认走此绑定</div>
                    </div>
                  </div>
                  {isDefault ? <Check className="size-3.5 shrink-0 ml-2" /> : null}
                </button>

                {/* Custom ID add option */}
                {q && !filteredChats.some((c) => c.id.toLowerCase() === q) && !values.includes(query.trim()) ? (
                  <button
                    type="button"
                    onClick={() => {
                      onChange([...values, query.trim()]);
                      setQuery("");
                    }}
                    className="flex w-full items-center gap-2 rounded-md p-2 text-left text-xs text-emerald-400 hover:bg-emerald-500/10 transition"
                  >
                    <Plus className="size-3.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        添加自定义群聊 ID: <strong>{query.trim()}</strong>
                      </div>
                      <div className="text-[10px] text-muted">绑定未在当前群列表中的特定群</div>
                    </div>
                  </button>
                ) : null}

                {/* Joined groups */}
                {filteredChats.length > 0 ? (
                  <div className="space-y-0.5 pt-1">
                    <div className="px-2 py-1 text-[10px] font-medium text-muted/60">
                      机器人已加入的群聊 ({filteredChats.length}) · 可多选
                    </div>
                    {filteredChats.map((c) => {
                      const isSelected = values.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggle(c.id)}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition ${
                            isSelected
                              ? "bg-emerald-500/10 text-emerald-400"
                              : "text-foreground hover:bg-card/70"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span
                              className={`flex size-3.5 shrink-0 items-center justify-center rounded border ${
                                isSelected
                                  ? "border-emerald-500 bg-emerald-500 text-black"
                                  : "border-border/80 bg-black/30"
                              }`}
                            >
                              {isSelected ? <Check className="size-3" /> : null}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="font-medium truncate">{c.name}</div>
                              <div className="font-mono text-[10px] text-muted/60 truncate">
                                {c.id}
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {!q && filteredChats.length === 0 ? (
                  <div className="py-4 text-center text-xs text-muted/70 space-y-1">
                    <div>暂未获取到该机器人加入的群聊</div>
                    <div className="text-[10px]">可直接在搜索框输入 oc_… 自定义 ID</div>
                  </div>
                ) : null}
              </div>

              {/* Footer */}
              <div className="mt-1 flex items-center justify-between border-t border-border/50 px-1 pt-2">
                <span className="text-[10px] text-muted/70">
                  已选 {values.length} 个群{values.length === 0 ? "（默认绑定）" : ""}
                </span>
                <div className="flex items-center gap-1.5">
                  {values.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => onChange([])}
                      className="rounded px-1.5 py-0.5 text-[10px] text-muted hover:text-rose-400 transition"
                    >
                      清空
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      setQuery("");
                    }}
                    className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/25 transition"
                  >
                    完成
                  </button>
                </div>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        <button
          type="button"
          onClick={() => setManualMode(true)}
          className="h-8 px-2 text-[11px] text-muted hover:text-foreground rounded border border-border/60 hover:bg-card transition shrink-0"
          title="切换为文本输入模式"
        >
          <Edit3 className="size-3" />
        </button>
      </div>

      {/* Selected groups as removable chips */}
      {values.length > 1 ? (
        <div className="flex flex-wrap gap-1">
          {values.map((id) => (
            <span
              key={id}
              className="flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300"
              title={id}
            >
              <span className="max-w-[110px] truncate">{nameOf(id) || shortOriginId(id)}</span>
              <button
                type="button"
                onClick={() => onChange(values.filter((v) => v !== id))}
                className="text-emerald-300/70 hover:text-rose-400"
                title="移除该群"
              >
                <X className="size-2.5" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
