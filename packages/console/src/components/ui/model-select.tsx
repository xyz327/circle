import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import * as Popover from "@radix-ui/react-popover";
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Cpu,
  Edit2,
  FolderMinus,
  FolderPlus,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConsoleStore, type PiModelInfo } from "@/store/useConsoleStore";

function formatContext(tokens?: number): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return `${tokens}`;
}

function matchModel(val: string, m: PiModelInfo): boolean {
  if (!val) return false;
  return (
    val === m.id ||
    val === `${m.provider}/${m.id}` ||
    val === `${m.provider}:${m.id}`
  );
}

export type GroupingMode = "family" | "provider";

const GROUP_ORDER = [
  "⚡ Auto (默认路由)",
  "Claude Sonnet",
  "Claude Opus",
  "Claude Haiku",
  "Claude Fable",
  "Claude 其他",
  "GPT-5 系列",
  "OpenAI o-系列",
  "GPT-4 系列",
  "DeepSeek",
  "Google Gemini",
  "xAI Grok",
  "Codex 系列",
  "Composer 系列",
  "Qwen 通义千问",
  "Meta Llama",
];

export function classifyModelGroup(m: PiModelInfo, mode: GroupingMode = "family"): string {
  if (mode === "provider") {
    return (m.provider || "other").toUpperCase();
  }

  const idLower = m.id.toLowerCase();
  const nameLower = (m.name || "").toLowerCase();
  const haystack = `${m.provider} ${idLower} ${nameLower}`;

  if (idLower === "auto" || idLower === "default") return "⚡ Auto (默认路由)";
  if (haystack.includes("sonnet")) return "Claude Sonnet";
  if (haystack.includes("opus")) return "Claude Opus";
  if (haystack.includes("haiku")) return "Claude Haiku";
  if (haystack.includes("fable")) return "Claude Fable";
  if (haystack.includes("claude")) return "Claude 其他";
  if (haystack.includes("gpt-5") || haystack.includes("gpt 5")) return "GPT-5 系列";
  if (haystack.includes("gpt-4") || haystack.includes("gpt 4")) return "GPT-4 系列";
  if (haystack.includes("o1") || haystack.includes("o3") || haystack.includes("o4")) return "OpenAI o-系列";
  if (haystack.includes("codex")) return "Codex 系列";
  if (haystack.includes("composer")) return "Composer 系列";
  if (haystack.includes("deepseek")) return "DeepSeek";
  if (haystack.includes("gemini")) return "Google Gemini";
  if (haystack.includes("grok")) return "xAI Grok";
  if (haystack.includes("qwen")) return "Qwen 通义千问";
  if (haystack.includes("llama")) return "Meta Llama";
  return m.provider ? m.provider.toUpperCase() : "其他模型";
}

interface ModelSelectProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}

export function ModelSelect({ value, onChange, disabled }: ModelSelectProps) {
  const {
    availableModels,
    defaultProvider,
    defaultModel,
    loadingModels,
    refreshModels,
  } = useConsoleStore(
    useShallow((s) => ({
      availableModels: s.availableModels,
      defaultProvider: s.defaultProvider,
      defaultModel: s.defaultModel,
      loadingModels: s.loadingModels,
      refreshModels: s.refreshModels,
    })),
  );

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [onlyReasoning, setOnlyReasoning] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [groupingMode, setGroupingMode] = useState<GroupingMode>("family");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const matched = useMemo(() => {
    return availableModels.find((m) => matchModel(value, m));
  }, [availableModels, value]);

  const q = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    return availableModels.filter((m) => {
      if (onlyReasoning && !m.reasoning) return false;
      if (!q) return true;
      const haystack = [
        m.id,
        m.name,
        m.provider,
        `${m.provider}/${m.id}`,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [availableModels, onlyReasoning, q]);

  // Group by chosen classification
  const groups = useMemo(() => {
    const map = new Map<string, PiModelInfo[]>();
    for (const m of filtered) {
      const g = classifyModelGroup(m, groupingMode);
      const list = map.get(g) || [];
      list.push(m);
      map.set(g, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (groupingMode === "family") {
        const idxA = GROUP_ORDER.indexOf(a);
        const idxB = GROUP_ORDER.indexOf(b);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
      }
      return a.localeCompare(b);
    });
  }, [filtered, groupingMode]);

  function toggleGroup(groupName: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupName)) next.delete(groupName);
      else next.add(groupName);
      return next;
    });
  }

  function expandAll() {
    setCollapsedGroups(new Set());
  }

  function collapseAll() {
    setCollapsedGroups(new Set(groups.map(([name]) => name)));
  }

  function selectModel(m?: PiModelInfo) {
    if (!m) {
      onChange("");
    } else {
      onChange(`${m.provider}/${m.id}`);
    }
    setOpen(false);
    setQuery("");
  }

  function selectCustom(customVal: string) {
    const trimmed = customVal.trim();
    if (trimmed) {
      onChange(trimmed);
      setOpen(false);
      setQuery("");
    }
  }

  const defaultText = `Pi 默认 (${defaultProvider || "auto"} / ${defaultModel || "auto"})`;

  if (manualMode) {
    return (
      <div className="flex items-center gap-2">
        <Input
          value={value}
          disabled={disabled}
          placeholder="空 = Pi 默认，或如 cursor/claude-fable-5@300k"
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setManualMode(false)}
          className="shrink-0 text-xs"
          title="切换至下拉选择模式"
        >
          列表选择
        </Button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <div className="flex items-center gap-1.5">
          <Popover.Trigger asChild>
            <button
              type="button"
              disabled={disabled}
              className="flex h-9 w-full items-center justify-between rounded-md border border-border bg-card px-3 py-1.5 text-left text-xs transition-colors hover:border-border/80 focus:border-emerald-500/60 focus:outline-hidden disabled:pointer-events-none disabled:opacity-40"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Cpu className="size-3.5 text-emerald-400 shrink-0" />
                {value ? (
                  matched ? (
                    <div className="flex items-center gap-1.5 truncate">
                      <span className="rounded bg-black/40 px-1.5 py-0.2 font-mono text-[10px] text-muted border border-border/50">
                        {matched.provider}
                      </span>
                      <span className="font-semibold text-foreground truncate">
                        {matched.name || matched.id}
                      </span>
                      {matched.reasoning ? (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.2 text-[9px] font-medium text-amber-400">
                          <Brain className="size-2.5" />
                          思考
                        </span>
                      ) : null}
                      {formatContext(matched.contextWindow) ? (
                        <span className="text-[10px] text-muted/70">
                          {formatContext(matched.contextWindow)}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 truncate">
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 text-[10px] text-emerald-400">
                        自定义
                      </span>
                      <span className="font-mono text-foreground truncate">{value}</span>
                    </div>
                  )
                ) : (
                  <span className="text-muted/80">{defaultText}</span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0 text-muted">
                {value ? (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.stopPropagation();
                        onChange("");
                      }
                    }}
                    className="rounded p-0.5 hover:text-foreground cursor-pointer"
                    title="重置为 Pi 默认"
                  >
                    <X className="size-3" />
                  </span>
                ) : null}
                <ChevronsUpDown className="size-3.5 opacity-60" />
              </div>
            </button>
          </Popover.Trigger>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setManualMode(true)}
            className="size-9 p-0 shrink-0 text-muted hover:text-foreground"
            title="手动输入模型名称"
          >
            <Edit2 className="size-3.5" />
          </Button>
        </div>

        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            className="z-50 w-96 max-w-[92vw] overflow-hidden rounded-xl border border-border bg-[#121212] p-0 shadow-2xl text-xs text-foreground"
          >
            {/* Search and Header */}
            <div className="border-b border-border/70 p-2.5 space-y-2 bg-card/60">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted/60" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  placeholder={`在 ${availableModels.length} 个可用模型中搜索…`}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && query.trim() && filtered.length === 0) {
                      e.preventDefault();
                      selectCustom(query);
                    }
                  }}
                  className="w-full rounded-md border border-border/70 bg-black/60 py-1.5 pl-8 pr-7 text-xs text-foreground placeholder:text-muted/50 focus:border-emerald-500/60 focus:outline-hidden"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2 top-2 rounded p-0.5 text-muted hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </div>

              {/* Grouping mode & Collapsible toolbar */}
              <div className="flex items-center justify-between text-[11px] text-muted pt-0.5">
                <div className="flex items-center gap-1.5">
                  {/* Group mode selector */}
                  <div className="flex rounded bg-black/40 p-0.5 border border-border/50 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setGroupingMode("family")}
                      className={`px-1.5 py-0.5 rounded transition ${
                        groupingMode === "family"
                          ? "bg-emerald-500/20 text-emerald-300 font-medium"
                          : "text-muted hover:text-foreground"
                      }`}
                      title="按系列分组 (如 Claude Sonnet, Opus, GPT-5)"
                    >
                      按系列
                    </button>
                    <button
                      type="button"
                      onClick={() => setGroupingMode("provider")}
                      className={`px-1.5 py-0.5 rounded transition ${
                        groupingMode === "provider"
                          ? "bg-emerald-500/20 text-emerald-300 font-medium"
                          : "text-muted hover:text-foreground"
                      }`}
                      title="按服务商分组 (如 Cursor, OpenAI)"
                    >
                      按厂商
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setOnlyReasoning(!onlyReasoning)}
                    className={`flex items-center gap-1 rounded px-1.5 py-0.5 transition text-[10px] ${
                      onlyReasoning
                        ? "bg-amber-500/20 text-amber-300 font-medium border border-amber-500/40"
                        : "bg-black/30 hover:bg-black/60 text-muted"
                    }`}
                  >
                    <Brain className="size-2.5" />
                    <span>思考模型</span>
                  </button>
                </div>

                {/* Expand / Collapse all & Refresh */}
                <div className="flex items-center gap-1 text-[10px]">
                  <button
                    type="button"
                    onClick={expandAll}
                    className="rounded p-1 hover:text-foreground hover:bg-white/5 transition"
                    title="展开所有分组"
                  >
                    <FolderPlus className="size-3" />
                  </button>
                  <button
                    type="button"
                    onClick={collapseAll}
                    className="rounded p-1 hover:text-foreground hover:bg-white/5 transition"
                    title="折叠所有分组"
                  >
                    <FolderMinus className="size-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void refreshModels()}
                    disabled={loadingModels}
                    className="rounded p-1 hover:text-foreground hover:bg-white/5 transition disabled:opacity-40"
                    title="重新获取可用模型"
                  >
                    <RefreshCw
                      className={`size-3 ${loadingModels ? "animate-spin text-emerald-400" : ""}`}
                    />
                  </button>
                </div>
              </div>
            </div>

            {/* List */}
            <div className="max-h-80 overflow-y-auto p-1.5 space-y-1">
              {/* Default Pi model option */}
              <button
                type="button"
                onClick={() => selectModel(undefined)}
                className={`flex w-full items-center justify-between rounded-lg p-2 text-left transition-colors ${
                  !value
                    ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-medium"
                    : "hover:bg-card/80 text-foreground"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="size-3.5 text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-xs leading-none mb-1">
                      Pi 默认模型 (推荐)
                    </div>
                    <div className="text-[10px] text-muted">
                      读取 ~/.pi/agent/settings.json：{defaultProvider || "auto"} /{" "}
                      {defaultModel || "auto"}
                    </div>
                  </div>
                </div>
                {!value ? <Check className="size-4 text-emerald-400 shrink-0" /> : null}
              </button>

              {/* Grouped Available Models */}
              {groups.map(([groupName, models]) => {
                // If searching with query, auto-expand; otherwise respect collapsedGroups
                const isCollapsed = q ? false : collapsedGroups.has(groupName);
                const hasSelected = models.some((m) => matchModel(value, m));

                return (
                  <div key={groupName} className="rounded-lg border border-border/40 bg-card/20 overflow-hidden">
                    {/* Collapsible Group Header */}
                    <button
                      type="button"
                      onClick={() => toggleGroup(groupName)}
                      className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs font-semibold text-muted hover:text-foreground hover:bg-card/60 transition select-none"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isCollapsed ? (
                          <ChevronRight className="size-3 text-muted/60 shrink-0" />
                        ) : (
                          <ChevronDown className="size-3 text-muted/60 shrink-0" />
                        )}
                        <span className="truncate text-foreground/90 font-medium">{groupName}</span>
                        {hasSelected ? (
                          <span className="size-1.5 rounded-full bg-emerald-400" title="包含当前选中模型" />
                        ) : null}
                      </div>

                      <span className="rounded bg-black/40 px-1.5 py-0.2 text-[10px] font-mono text-muted/70">
                        {models.length}
                      </span>
                    </button>

                    {/* Group Items */}
                    {!isCollapsed ? (
                      <div className="p-1 space-y-0.5 border-t border-border/30 bg-black/20">
                        {models.map((m) => {
                          const isSelected = matchModel(value, m);
                          const ctx = formatContext(m.contextWindow);

                          return (
                            <button
                              key={`${m.provider}/${m.id}`}
                              type="button"
                              onClick={() => selectModel(m)}
                              className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition-colors ${
                                isSelected
                                  ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-medium"
                                  : "hover:bg-card text-foreground"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 mb-0.5">
                                  <span className="font-semibold text-xs text-foreground/90 truncate">
                                    {m.name || m.id}
                                  </span>
                                  {m.reasoning ? (
                                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.2 text-[9px] font-medium text-amber-400">
                                      <Brain className="size-2.5" />
                                      思考
                                    </span>
                                  ) : null}
                                  {ctx ? (
                                    <span className="rounded bg-black/40 px-1 py-0.2 text-[9px] text-muted font-mono">
                                      {ctx}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="font-mono text-[10px] text-muted/70 truncate">
                                  {m.provider}/{m.id}
                                </div>
                              </div>

                              {isSelected ? (
                                <Check className="size-3.5 text-emerald-400 shrink-0 ml-2" />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {filtered.length === 0 && (
                <div className="py-6 px-3 text-center space-y-2">
                  <p className="text-xs text-muted">未在 Pi 可用模型中找到 “{query}”</p>
                  {query ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => selectCustom(query)}
                      className="text-xs gap-1.5"
                    >
                      <Plus className="size-3" />
                      使用自定义模型 “{query}”
                    </Button>
                  ) : null}
                </div>
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

interface FallbackModelSelectProps {
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

export function FallbackModelSelect({
  value,
  onChange,
  disabled,
}: FallbackModelSelectProps) {
  const { availableModels, loadingModels, refreshModels } = useConsoleStore(
    useShallow((s) => ({
      availableModels: s.availableModels,
      loadingModels: s.loadingModels,
      refreshModels: s.refreshModels,
    })),
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [customInput, setCustomInput] = useState("");
  const [groupingMode, setGroupingMode] = useState<GroupingMode>("family");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return availableModels.filter((m) => {
      if (!q) return true;
      const haystack = [m.id, m.name, m.provider, `${m.provider}/${m.id}`]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [availableModels, q]);

  // Group by chosen classification
  const groups = useMemo(() => {
    const map = new Map<string, PiModelInfo[]>();
    for (const m of filtered) {
      const g = classifyModelGroup(m, groupingMode);
      const list = map.get(g) || [];
      list.push(m);
      map.set(g, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (groupingMode === "family") {
        const idxA = GROUP_ORDER.indexOf(a);
        const idxB = GROUP_ORDER.indexOf(b);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
      }
      return a.localeCompare(b);
    });
  }, [filtered, groupingMode]);

  function toggleGroup(groupName: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupName)) next.delete(groupName);
      else next.add(groupName);
      return next;
    });
  }

  function addModel(val: string) {
    const trimmed = val.trim();
    if (!trimmed) return;
    if (!value.includes(trimmed)) {
      onChange([...value, trimmed]);
    }
    setOpen(false);
    setQuery("");
    setCustomInput("");
  }

  function removeModel(index: number) {
    onChange(value.filter((_, i) => i !== index));
  }

  function handleAddCustom() {
    if (customInput.trim()) {
      addModel(customInput.trim());
    }
  }

  return (
    <div className="space-y-2">
      {/* Current Tags */}
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((item, index) => {
          const matched = availableModels.find((m) => matchModel(item, m));

          return (
            <span
              key={`${item}-${index}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1 text-xs text-foreground font-mono"
            >
              <span className="text-[10px] text-muted font-sans select-none">
                #{index + 1}
              </span>
              <span className="font-semibold text-emerald-400">
                {matched ? matched.name || matched.id : item}
              </span>
              {matched?.reasoning ? (
                <span title="思考模型">
                  <Brain className="size-3 text-amber-400" />
                </span>
              ) : null}
              {!disabled ? (
                <button
                  type="button"
                  onClick={() => removeModel(index)}
                  className="rounded p-0.5 text-muted hover:text-foreground hover:bg-white/10"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </span>
          );
        })}

        {/* Add Dropdown Popover */}
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={disabled}
              className="h-7 px-2 text-xs gap-1 border-dashed"
            >
              <Plus className="size-3" />
              <span>从可用模型添加</span>
            </Button>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              align="start"
              sideOffset={4}
              className="z-50 w-88 max-w-[92vw] overflow-hidden rounded-xl border border-border bg-[#121212] p-0 shadow-2xl text-xs text-foreground"
            >
              {/* Header and Toolbar */}
              <div className="border-b border-border/70 p-2.5 space-y-2 bg-card/60">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted/60" />
                  <input
                    type="text"
                    autoFocus
                    value={query}
                    placeholder="搜索模型添加到回落列表…"
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && query.trim() && filtered.length === 0) {
                        e.preventDefault();
                        addModel(query);
                      }
                    }}
                    className="w-full rounded-md border border-border/70 bg-black/60 py-1.5 pl-8 pr-7 text-xs text-foreground placeholder:text-muted/50 focus:border-emerald-500/60 focus:outline-hidden"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="absolute right-2 top-2 rounded p-0.5 text-muted hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  ) : null}
                </div>

                <div className="flex items-center justify-between text-[11px] text-muted">
                  <div className="flex rounded bg-black/40 p-0.5 border border-border/50 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setGroupingMode("family")}
                      className={`px-1.5 py-0.5 rounded transition ${
                        groupingMode === "family"
                          ? "bg-emerald-500/20 text-emerald-300 font-medium"
                          : "text-muted hover:text-foreground"
                      }`}
                    >
                      按系列
                    </button>
                    <button
                      type="button"
                      onClick={() => setGroupingMode("provider")}
                      className={`px-1.5 py-0.5 rounded transition ${
                        groupingMode === "provider"
                          ? "bg-emerald-500/20 text-emerald-300 font-medium"
                          : "text-muted hover:text-foreground"
                      }`}
                    >
                      按厂商
                    </button>
                  </div>

                  <div className="flex items-center gap-1 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setCollapsedGroups(new Set())}
                      className="rounded p-1 hover:text-foreground hover:bg-white/5 transition"
                      title="展开所有分组"
                    >
                      <FolderPlus className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setCollapsedGroups(new Set(groups.map(([name]) => name)))}
                      className="rounded p-1 hover:text-foreground hover:bg-white/5 transition"
                      title="折叠所有分组"
                    >
                      <FolderMinus className="size-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void refreshModels()}
                      disabled={loadingModels}
                      className="rounded p-1 hover:text-foreground hover:bg-white/5 transition disabled:opacity-40"
                      title="重新获取可用模型"
                    >
                      <RefreshCw
                        className={`size-3 ${loadingModels ? "animate-spin text-emerald-400" : ""}`}
                      />
                    </button>
                  </div>
                </div>
              </div>

              {/* Grouped Items List */}
              <div className="max-h-72 overflow-y-auto p-1.5 space-y-1">
                {groups.map(([groupName, models]) => {
                  const isCollapsed = q ? false : collapsedGroups.has(groupName);

                  return (
                    <div key={groupName} className="rounded-lg border border-border/40 bg-card/20 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleGroup(groupName)}
                        className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs font-semibold text-muted hover:text-foreground hover:bg-card/60 transition select-none"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isCollapsed ? (
                            <ChevronRight className="size-3 text-muted/60 shrink-0" />
                          ) : (
                            <ChevronDown className="size-3 text-muted/60 shrink-0" />
                          )}
                          <span className="truncate text-foreground/90 font-medium">{groupName}</span>
                        </div>
                        <span className="rounded bg-black/40 px-1.5 py-0.2 text-[10px] font-mono text-muted/70">
                          {models.length}
                        </span>
                      </button>

                      {!isCollapsed ? (
                        <div className="p-1 space-y-0.5 border-t border-border/30 bg-black/20">
                          {models.map((m) => {
                            const key = `${m.provider}/${m.id}`;
                            const isAdded = value.includes(key) || value.includes(m.id);

                            return (
                              <button
                                key={key}
                                type="button"
                                disabled={isAdded}
                                onClick={() => addModel(key)}
                                className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition-colors ${
                                  isAdded
                                    ? "opacity-40 cursor-not-allowed bg-black/20"
                                    : "hover:bg-card text-foreground"
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 mb-0.5">
                                    <span className="font-semibold text-xs truncate">
                                      {m.name || m.id}
                                    </span>
                                    {m.reasoning ? (
                                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.2 text-[9px] text-amber-400">
                                        <Brain className="size-2.5" />
                                        思考
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="font-mono text-[10px] text-muted">
                                    {m.provider}/{m.id}
                                  </div>
                                </div>
                                {isAdded ? (
                                  <span className="text-[10px] text-muted shrink-0">已添加</span>
                                ) : (
                                  <Plus className="size-3.5 text-muted shrink-0 ml-2" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {filtered.length === 0 && (
                  <div className="py-6 px-3 text-center space-y-2">
                    <p className="text-xs text-muted">未找到匹配模型</p>
                    {query ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => addModel(query)}
                        className="text-xs gap-1"
                      >
                        <Plus className="size-3" />
                        添加自定义 “{query}”
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>

      {/* Manual Input Line */}
      <div className="flex items-center gap-2 pt-1">
        <Input
          value={customInput}
          placeholder="或手动输入模型 ID，如 deepseek/deepseek-chat"
          onChange={(e) => setCustomInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleAddCustom();
            }
          }}
          className="h-8 text-xs font-mono"
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!customInput.trim()}
          onClick={handleAddCustom}
          className="h-8 shrink-0 text-xs gap-1"
        >
          <Plus className="size-3" />
          添加
        </Button>
      </div>
    </div>
  );
}
