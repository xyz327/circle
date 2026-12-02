import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  ChevronDown,
  FolderGit2,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  User,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { rpc } from "@/lib/rpc";
import { useConsoleStore } from "@/store/useConsoleStore";
import {
  formatTimeAgo,
  originTitle,
  sessionIntentTitle,
  type SessionRow,
} from "@/lib/workspaces";

type FilterType = "all" | "running" | "queued" | "dm" | "group";
type GroupByMode = "channel" | "project";

function matchesQuery(row: SessionRow, q: string): boolean {
  if (!q) return true;
  const hay = [
    row.key,
    originTitle(row),
    sessionIntentTitle(row),
    row.from?.title,
    row.from?.channel,
    row.app?.name,
    row.workspace?.name,
    ...(row.sessions ?? []).flatMap((s) => [s.id, s.name]),
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  return hay.includes(q);
}

export function Sidebar() {
  const {
    sessions,
    currentKey,
    setCurrentKey,
    sidebarCollapsed,
    setView,
    refreshSessions,
  } = useConsoleStore(
    useShallow((s) => ({
      sessions: s.sessions,
      currentKey: s.currentKey,
      setCurrentKey: s.setCurrentKey,
      sidebarCollapsed: s.sidebarCollapsed,
      setView: s.setView,
      refreshSessions: s.refreshSessions,
    })),
  );

  const [query, setQuery] = useState("");
  const [filterType, setFilterType] = useState<FilterType>("all");
  const [groupBy, setGroupBy] = useState<GroupByMode>(() => {
    try {
      return (localStorage.getItem("circle_sidebar_groupby") as GroupByMode) || "channel";
    } catch {
      return "channel";
    }
  });

  const handleSetGroupBy = (mode: GroupByMode) => {
    setGroupBy(mode);
    try {
      localStorage.setItem("circle_sidebar_groupby", mode);
    } catch {}
  };

  const [openStdio, setOpenStdio] = useState(true);
  const [openDm, setOpenDm] = useState(true);
  const [openGroup, setOpenGroup] = useState(true);
  const [openWorkspaces, setOpenWorkspaces] = useState<Record<string, boolean>>({});
  const [busyNew, setBusyNew] = useState(false);

  const toggleWorkspace = (id: string) => {
    setOpenWorkspaces((prev) => ({
      ...prev,
      [id]: prev[id] === undefined ? false : !prev[id],
    }));
  };

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return sessions.filter((s) => {
      if (!matchesQuery(s, q)) return false;
      if (filterType === "running" && !s.running) return false;
      if (filterType === "queued" && (!s.queued || s.queued <= 0)) return false;
      if (filterType === "dm" && s.from?.kind !== "dm") return false;
      if (filterType === "group" && s.from?.kind !== "group" && s.from?.kind !== "topic") return false;
      return true;
    });
  }, [sessions, q, filterType]);

  const sortByTime = (list: SessionRow[]) =>
    [...list].sort((a, b) => {
      const ar = a.running ? 1 : 0;
      const br = b.running ? 1 : 0;
      if (br !== ar) return br - ar;
      const aq = a.queued ?? 0;
      const bq = b.queued ?? 0;
      if (bq !== aq) return bq - aq;
      const au = a.updatedAt ?? a.createdAt ?? 0;
      const bu = b.updatedAt ?? b.createdAt ?? 0;
      if (bu !== au) return bu - au;
      return a.key.localeCompare(b.key);
    });

  const channelGroups = useMemo(() => {
    const stdioSessions = sortByTime(
      filtered.filter((s) => s.from?.channel === "stdio" || s.key.startsWith("p2p_stdio")),
    );
    const dmSessions = sortByTime(
      filtered.filter((s) => s.from?.channel === "feishu" && s.from?.kind === "dm"),
    );
    const groupSessions = sortByTime(
      filtered.filter(
        (s) => s.from?.channel === "feishu" && (s.from?.kind === "group" || s.from?.kind === "topic"),
      ),
    );
    const grouped = new Set([...stdioSessions, ...dmSessions, ...groupSessions]);
    const otherSessions = sortByTime(filtered.filter((s) => !grouped.has(s)));
    return { stdioSessions, dmSessions, groupSessions, otherSessions };
  }, [filtered]);

  const projectGroups = useMemo(() => {
    const map = new Map<string, { id: string; name: string; path?: string; sessions: SessionRow[] }>();
    const ordered: Array<{ id: string; name: string; path?: string; sessions: SessionRow[] }> = [];

    for (const s of sortByTime(filtered)) {
      const wsId = s.workspaceId || "home";
      const wsName = s.workspace?.name || wsId;
      const wsPath = s.workspace?.path;
      let g = map.get(wsId);
      if (!g) {
        g = { id: wsId, name: wsName, path: wsPath, sessions: [] };
        map.set(wsId, g);
        ordered.push(g);
      }
      g.sessions.push(s);
    }
    return ordered;
  }, [filtered]);

  if (sidebarCollapsed) return null;

  const runningCount = sessions.filter((s) => s.running).length;
  const queuedCount = sessions.filter((s) => (s.queued ?? 0) > 0).length;
  const { stdioSessions, dmSessions, groupSessions, otherSessions } = channelGroups;

  function handleSelect(key: string) {
    setCurrentKey(key);
    setView("chat");
  }

  async function handleCreateNew() {
    if (busyNew) return;
    setBusyNew(true);
    try {
      const targetKey = currentKey || "p2p_stdio";
      const out = await rpc<{ ok?: boolean; error?: string; id?: string }>("session.new", {
        key: targetKey,
      });
      if (out.ok && out.result?.ok !== false) {
        toast.success("已为当前通道创建全新分支会话");
        await refreshSessions();
      } else {
        toast.error(String(out.ok ? out.result?.error : out.error));
      }
    } catch (err) {
      toast.error(String(err));
    } finally {
      setBusyNew(false);
    }
  }

  const renderSessionItem = (row: SessionRow) => {
    const isSelected = row.key === currentKey;
    const intentTitle = sessionIntentTitle(row);
    const originLabel = row.from?.title || row.key;
    const wsName = row.workspace?.name || row.workspaceId;
    const isGroup = row.from?.kind === "group" || row.from?.kind === "topic";
    const isDm = row.from?.kind === "dm";

    return (
      <button
        key={row.key}
        type="button"
        onClick={() => handleSelect(row.key)}
        className={`group flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
          isSelected
            ? "bg-card text-foreground font-medium border border-border/80 shadow-xs ring-1 ring-emerald-500/30"
            : "text-muted hover:bg-card/50 hover:text-foreground"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          {/* Running status indicator */}
          {row.running ? (
            <span className="relative flex size-2 shrink-0" title="正在运行推理/执行工具">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
            </span>
          ) : (
            <span className="size-1.5 shrink-0 rounded-full bg-muted/40 group-hover:bg-muted" />
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between font-medium leading-none mb-1 text-foreground/90">
              <span className="truncate" title={intentTitle}>{intentTitle}</span>
              {row.updatedAt || row.createdAt ? (
                <span className="text-[10px] text-muted/60 font-mono shrink-0 ml-1">
                  {formatTimeAgo(row.updatedAt || row.createdAt)}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-muted/70">
              {groupBy === "project" ? (
                <span className="flex items-center gap-1 truncate max-w-[130px]" title={originLabel}>
                  {isGroup ? (
                    <Users className="size-3 text-muted/70 shrink-0" />
                  ) : isDm ? (
                    <User className="size-3 text-muted/70 shrink-0" />
                  ) : (
                    <Terminal className="size-3 text-muted/70 shrink-0" />
                  )}
                  <span className="truncate">{originLabel}</span>
                </span>
              ) : (
                wsName ? <span className="truncate max-w-[90px]">{wsName}</span> : null
              )}
              {row.app ? <span>· {row.app.name}</span> : null}
            </div>
          </div>
        </div>

        {row.queued && row.queued > 0 ? (
          <span className="ml-1 shrink-0 rounded bg-amber-500/15 px-1 py-0.2 text-[9px] font-semibold text-amber-400">
            {row.queued}
          </span>
        ) : null}
      </button>
    );
  };

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-border bg-[#0f0f0f] text-foreground select-none">
      {/* Top Search & Actions */}
      <div className="border-b border-border/60 p-2.5 space-y-2">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5">
            <Layers className="size-3.5 text-emerald-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-muted/90">
              会话列表
            </span>
            <span className="text-[11px] text-muted/60">({filtered.length})</span>
          </div>

          <div className="flex items-center gap-1.5">
            {/* GroupBy Switcher */}
            <div className="flex items-center rounded-md bg-black/40 p-0.5 border border-border/50 text-[10px]">
              <button
                type="button"
                onClick={() => handleSetGroupBy("channel")}
                className={`px-1.5 py-0.5 rounded transition font-medium ${
                  groupBy === "channel" ? "bg-card text-foreground shadow-xs" : "text-muted hover:text-foreground"
                }`}
                title="按渠道分组 (本地 / 私聊 / 群聊)"
              >
                渠道
              </button>
              <button
                type="button"
                onClick={() => handleSetGroupBy("project")}
                className={`px-1.5 py-0.5 rounded transition font-medium ${
                  groupBy === "project" ? "bg-card text-foreground shadow-xs" : "text-muted hover:text-foreground"
                }`}
                title="按项目/代码工作区分组"
              >
                项目
              </button>
            </div>

            <button
              type="button"
              disabled={busyNew}
              onClick={() => void handleCreateNew()}
              className="rounded p-1 text-muted hover:bg-card hover:text-emerald-400 transition"
              title="新建分支会话"
            >
              <Plus className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void refreshSessions()}
              className="rounded p-1 text-muted hover:bg-card hover:text-foreground transition"
              title="刷新会话列表"
            >
              <RefreshCw className="size-3.5" />
            </button>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center gap-1 rounded-lg bg-black/40 p-1 text-[11px]">
          <button
            type="button"
            onClick={() => setFilterType("all")}
            className={`flex-1 rounded py-1 text-center font-medium transition ${
              filterType === "all" ? "bg-card text-foreground shadow-xs" : "text-muted hover:text-foreground"
            }`}
          >
            全部
          </button>
          <button
            type="button"
            onClick={() => setFilterType("running")}
            className={`flex-1 rounded py-1 text-center font-medium transition relative ${
              filterType === "running" ? "bg-card text-emerald-400 shadow-xs" : "text-muted hover:text-foreground"
            }`}
          >
            运行中
            {runningCount > 0 ? (
              <span className="ml-0.5 text-[10px] text-emerald-400 font-bold">({runningCount})</span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => setFilterType("queued")}
            className={`flex-1 rounded py-1 text-center font-medium transition relative ${
              filterType === "queued" ? "bg-card text-amber-400 shadow-xs" : "text-muted hover:text-foreground"
            }`}
          >
            排队
            {queuedCount > 0 ? (
              <span className="ml-0.5 text-[10px] text-amber-400 font-bold">({queuedCount})</span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => setFilterType("dm")}
            className={`flex-1 rounded py-1 text-center font-medium transition ${
              filterType === "dm" ? "bg-card text-foreground shadow-xs" : "text-muted hover:text-foreground"
            }`}
          >
            私聊
          </button>
          <button
            type="button"
            onClick={() => setFilterType("group")}
            className={`flex-1 rounded py-1 text-center font-medium transition ${
              filterType === "group" ? "bg-card text-foreground shadow-xs" : "text-muted hover:text-foreground"
            }`}
          >
            群聊
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted/60" />
          <input
            type="text"
            value={query}
            placeholder="搜索会话、标题、工作区…"
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-md border border-border/70 bg-card/60 py-1.5 pl-8 pr-7 text-xs text-foreground placeholder:text-muted/50 focus:border-emerald-500/60 focus:outline-hidden"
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
      </div>

      {/* Sessions Groups / List */}
      <div className="flex-1 overflow-auto p-2 space-y-3">
        {filterType === "all" && !q ? (
          groupBy === "project" ? (
            /* Group by Project/Workspace */
            <>
              {projectGroups.map((group) => {
                const isOpen = openWorkspaces[group.id] !== false;
                return (
                  <div key={group.id}>
                    <button
                      type="button"
                      onClick={() => toggleWorkspace(group.id)}
                      className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-medium text-muted/70 hover:text-muted"
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <FolderGit2 className="size-3 text-emerald-400 shrink-0" />
                        <span className="truncate text-foreground/90 font-medium">{group.name}</span>
                        <span className="text-[10px] text-muted/50 font-mono">({group.sessions.length})</span>
                      </div>
                      <ChevronDown
                        className={`size-3 shrink-0 transition-transform ${isOpen ? "" : "-rotate-90"}`}
                      />
                    </button>
                    {isOpen ? (
                      <div className="mt-1 space-y-0.5">{group.sessions.map(renderSessionItem)}</div>
                    ) : null}
                  </div>
                );
              })}
            </>
          ) : (
            /* Group by Channel */
            <>
              {/* Stdio Group */}
              {stdioSessions.length > 0 ? (
                <div>
                  <button
                    type="button"
                    onClick={() => setOpenStdio(!openStdio)}
                    className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-medium text-muted/70 hover:text-muted"
                  >
                    <div className="flex items-center gap-1.5">
                      <Terminal className="size-3 text-muted" />
                      <span>本地控制台 (Stdio)</span>
                    </div>
                    <ChevronDown className={`size-3 transition-transform ${openStdio ? "" : "-rotate-90"}`} />
                  </button>
                  {openStdio ? <div className="mt-1 space-y-0.5">{stdioSessions.map(renderSessionItem)}</div> : null}
                </div>
              ) : null}

              {/* Feishu DM Group */}
              {dmSessions.length > 0 ? (
                <div>
                  <button
                    type="button"
                    onClick={() => setOpenDm(!openDm)}
                    className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-medium text-muted/70 hover:text-muted"
                  >
                    <div className="flex items-center gap-1.5">
                      <User className="size-3 text-muted" />
                      <span>飞书私聊</span>
                      <span className="text-[10px] text-muted/50">({dmSessions.length})</span>
                    </div>
                    <ChevronDown className={`size-3 transition-transform ${openDm ? "" : "-rotate-90"}`} />
                  </button>
                  {openDm ? <div className="mt-1 space-y-0.5">{dmSessions.map(renderSessionItem)}</div> : null}
                </div>
              ) : null}

              {/* Feishu Group Chats */}
              {groupSessions.length > 0 ? (
                <div>
                  <button
                    type="button"
                    onClick={() => setOpenGroup(!openGroup)}
                    className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-medium text-muted/70 hover:text-muted"
                  >
                    <div className="flex items-center gap-1.5">
                      <Users className="size-3 text-muted" />
                      <span>飞书群聊</span>
                      <span className="text-[10px] text-muted/50">({groupSessions.length})</span>
                    </div>
                    <ChevronDown className={`size-3 transition-transform ${openGroup ? "" : "-rotate-90"}`} />
                  </button>
                  {openGroup ? <div className="mt-1 space-y-0.5">{groupSessions.map(renderSessionItem)}</div> : null}
                </div>
              ) : null}

              {/* Other */}
              {otherSessions.length > 0 ? (
                <div>
                  <div className="px-2 py-1 text-[11px] font-medium text-muted/70">其他会话</div>
                  <div className="mt-1 space-y-0.5">{otherSessions.map(renderSessionItem)}</div>
                </div>
              ) : null}
            </>
          )
        ) : (
          <div className="space-y-1">
            {sortByTime(filtered).map(renderSessionItem)}
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted">
            {query ? "无匹配会话" : "暂无匹配的会话"}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
