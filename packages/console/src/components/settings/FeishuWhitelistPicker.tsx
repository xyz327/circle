import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Plus, RefreshCw, User, Users, X } from "lucide-react";
import { rpc } from "@/lib/rpc";
import { shortOriginId } from "@/lib/workspaces";
import { useConsoleStore } from "@/store/useConsoleStore";

export interface CandidateItem {
  id: string;
  name: string;
  kind: "dm" | "group";
  avatar?: string;
  description?: string;
}

interface FeishuWhitelistPickerProps {
  kind: "p2p" | "group";
  value: string[];
  onChange: (next: string[]) => void;
  label: string;
  placeholder?: string;
  helpText?: string;
  "aria-label"?: string;
}

function splitTokens(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function FeishuWhitelistPicker({
  kind,
  value,
  onChange,
  label,
  placeholder,
  helpText,
  "aria-label": ariaLabel,
}: FeishuWhitelistPickerProps) {
  const sessions = useConsoleStore((s) => s.sessions);
  const [candidates, setCandidates] = useState<CandidateItem[]>([]);
  const [nameMap, setNameMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Fetch joined chats or collect known contacts
  const fetchCandidates = useCallback(async () => {
    setLoading(true);
    try {
      if (kind === "group") {
        // Query bot's joined chats from Feishu API
        const res = await rpc<Array<{ id: string; name: string; avatar?: string; description?: string }>>(
          "feishu.chats.list",
        );
        const map: Record<string, string> = {};
        const items: CandidateItem[] = [];

        if (res.ok && Array.isArray(res.result)) {
          for (const c of res.result) {
            items.push({
              id: c.id,
              name: c.name,
              kind: "group",
              avatar: c.avatar,
              description: c.description,
            });
            map[c.id] = c.name;
          }
        }

        // Also add any group sessions from local store
        for (const s of sessions) {
          if ((s.from?.kind === "group" || s.from?.kind === "topic") && s.from.id) {
            if (!items.some((it) => it.id === s.from!.id)) {
              const name = s.from.title || s.from.id;
              items.push({ id: s.from.id, name, kind: "group" });
              map[s.from.id] = name;
            }
          }
        }

        setCandidates(items);
        setNameMap((prev) => ({ ...prev, ...map }));
      } else {
        // Collect known DM users from active sessions
        const items: CandidateItem[] = [];
        const map: Record<string, string> = {};

        for (const s of sessions) {
          if (s.from?.kind === "dm" && s.from.id) {
            const name = s.from.title || s.from.id;
            if (!items.some((it) => it.id === s.from!.id)) {
              items.push({ id: s.from.id, name, kind: "dm" });
            }
            map[s.from.id] = name;
          }
        }

        setCandidates(items);
        setNameMap((prev) => ({ ...prev, ...map }));
      }
    } catch {
      /* ignore errors */
    } finally {
      setLoading(false);
    }
  }, [kind, sessions]);

  // Resolve names for currently configured IDs not yet in nameMap
  const resolveMissingNames = useCallback(
    async (ids: string[]) => {
      const missing = ids.filter((id) => id && !nameMap[id]);
      if (missing.length === 0) return;
      try {
        const res = await rpc<Record<string, { id: string; name: string; kind: string }>>(
          "feishu.entities.resolve",
          { ids: missing },
        );
        if (res.ok && res.result) {
          const updates: Record<string, string> = {};
          for (const [id, entity] of Object.entries(res.result)) {
            if (entity?.name) updates[id] = entity.name;
          }
          if (Object.keys(updates).length > 0) {
            setNameMap((prev) => ({ ...prev, ...updates }));
          }
        }
      } catch {
        /* ignore */
      }
    },
    [nameMap],
  );

  useEffect(() => {
    void fetchCandidates();
  }, [fetchCandidates]);

  useEffect(() => {
    if (value.length > 0) {
      void resolveMissingNames(value);
    }
  }, [value, resolveMissingNames]);

  const add = (raw: string) => {
    const next = [...value];
    const tokens = splitTokens(raw);
    for (const token of tokens) {
      if (!next.includes(token)) next.push(token);
    }
    if (next.length !== value.length) {
      onChange(next);
      void resolveMissingNames(tokens);
    }
    setDraft("");
  };

  const remove = (token: string) => {
    onChange(value.filter((t) => t !== token));
  };

  const filteredCandidates = useMemo(() => {
    const q = draft.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) => c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q),
    );
  }, [candidates, draft]);

  const trimmedDraft = draft.trim();
  const canAddCustom =
    trimmedDraft &&
    !value.includes(trimmedDraft) &&
    !candidates.some((c) => c.id.toLowerCase() === trimmedDraft.toLowerCase());

  return (
    <div className="space-y-2" ref={containerRef}>
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-foreground">{label}</label>
        <button
          type="button"
          onClick={() => void fetchCandidates()}
          disabled={loading}
          className="flex items-center gap-1 text-[11px] text-muted hover:text-foreground transition disabled:opacity-50"
          title="刷新列表与名称"
        >
          <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
          <span>刷新</span>
        </button>
      </div>

      {/* Selected Tags + Search Input Box */}
      <div
        onClick={() => inputRef.current?.focus()}
        className="flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-lg border border-border/80 bg-[#121212] p-1.5 focus-within:border-emerald-500/70 transition shadow-2xs relative"
      >
        {value.map((token) => {
          const resolved = nameMap[token];
          return (
            <span
              key={token}
              className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/60 bg-card/90 py-1 pl-2.5 pr-1.5 text-xs text-foreground shadow-2xs group"
            >
              {kind === "group" ? (
                <Users className="size-3 text-emerald-400 shrink-0" />
              ) : (
                <User className="size-3 text-sky-400 shrink-0" />
              )}
              <span className="truncate max-w-[150px] font-medium" title={resolved || token}>
                {resolved || token}
              </span>
              {resolved ? (
                <span className="font-mono text-[10px] text-muted/60 shrink-0" title={token}>
                  ({shortOriginId(token)})
                </span>
              ) : null}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(token);
                }}
                className="grid size-4 shrink-0 place-items-center rounded text-muted hover:bg-border/60 hover:text-foreground transition"
                aria-label={`移除 ${token}`}
              >
                <X className="size-3" />
              </button>
            </span>
          );
        })}

        <div className="flex flex-1 items-center min-w-[10rem] relative">
          <input
            ref={inputRef}
            type="text"
            value={draft}
            aria-label={ariaLabel}
            placeholder={value.length === 0 ? placeholder : "选择或输入 ID…"}
            onChange={(e) => {
              const next = e.target.value;
              if (/[,，]/.test(next)) {
                add(next);
              } else {
                setDraft(next);
                setIsOpen(true);
              }
            }}
            onFocus={() => setIsOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (trimmedDraft) add(trimmedDraft);
              } else if (e.key === "Backspace" && !draft && value.length > 0) {
                remove(value[value.length - 1]);
              } else if (e.key === "Escape") {
                setIsOpen(false);
              }
            }}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (/[,，\s]/.test(text)) {
                e.preventDefault();
                add(`${draft}${text}`);
              }
            }}
            className="w-full bg-transparent px-1.5 py-1 text-xs text-foreground outline-hidden placeholder:text-muted/50"
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsOpen((v) => !v);
              inputRef.current?.focus();
            }}
            className="p-1 text-muted hover:text-foreground rounded transition"
            title="选择已有对象"
          >
            <ChevronDown className={`size-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`} />
          </button>
        </div>

        {/* Dropdown Candidate Menu */}
        {isOpen ? (
          <div className="absolute left-0 top-full z-50 mt-1.5 w-full rounded-lg border border-border/80 bg-[#161616] p-1 shadow-xl max-h-56 overflow-y-auto divide-y divide-border/30">
            {/* Custom Input Option */}
            {canAddCustom ? (
              <button
                type="button"
                onClick={() => add(trimmedDraft)}
                className="flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-xs text-emerald-400 hover:bg-emerald-500/10 transition"
              >
                <Plus className="size-3.5 shrink-0" />
                <span className="truncate">添加自定义 ID: <strong>{trimmedDraft}</strong></span>
              </button>
            ) : null}

            {/* Candidates List */}
            {filteredCandidates.length > 0 ? (
              <div className="space-y-0.5 p-0.5">
                <div className="px-2 py-1 text-[10px] font-medium text-muted/60">
                  {kind === "group" ? "已加入的群聊" : "已知联系人"}
                </div>
                {filteredCandidates.map((c) => {
                  const isSelected = value.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        if (isSelected) remove(c.id);
                        else add(c.id);
                      }}
                      className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition ${
                        isSelected
                          ? "bg-emerald-500/10 text-emerald-400"
                          : "text-foreground hover:bg-card/70"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        {kind === "group" ? (
                          <Users className="size-3.5 text-muted shrink-0" />
                        ) : (
                          <User className="size-3.5 text-muted shrink-0" />
                        )}
                        <span className="truncate font-medium">{c.name}</span>
                        <span className="font-mono text-[10px] text-muted/60 truncate">
                          ({c.id})
                        </span>
                      </div>
                      {isSelected ? <Check className="size-3.5 shrink-0 ml-2" /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {!canAddCustom && filteredCandidates.length === 0 ? (
              <div className="py-4 text-center text-xs text-muted">
                {draft ? "未找到匹配项，可按回车添加该 ID" : "暂无可选项，可手动输入 ID 添加"}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {helpText ? <p className="text-[11px] text-muted">{helpText}</p> : null}
    </div>
  );
}
