import { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  FileText,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { rpc } from "@/lib/rpc";
import { sse } from "@/lib/sse";

type LogItem = {
  id: string;
  line: string;
  level: "info" | "warn" | "error" | "debug";
  timestamp: number;
};

type DownloadAuditItem = {
  id: string;
  at: number;
  timestamp: string;
  status: number;
  type: "case" | "reply" | "unknown";
  targetId: string;
  filename?: string;
  sizeBytes?: number;
  clientIp: string;
  userAgent?: string;
  chatId?: string;
  messageId?: string;
  appId?: string;
  senderId?: string;
  userName?: string;
  userOpenId?: string;
  authMode?: "signed_token" | "feishu_oauth";
  error?: string;
};

function parseLevel(line: string): "info" | "warn" | "error" | "debug" {
  if (line.includes(" ERROR ") || line.includes("[ERROR]")) return "error";
  if (line.includes(" WARN ") || line.includes("[WARN]")) return "warn";
  if (line.includes(" DEBUG ") || line.includes("[DEBUG]")) return "debug";
  return "info";
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(isoOrMs: string | number): string {
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return String(isoOrMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function LogsView() {
  const [activeTab, setActiveTab] = useState<"logs" | "audits">("logs");

  // System logs state
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [filterLevel, setFilterLevel] = useState<"all" | "error" | "warn" | "info">("all");
  const [search, setSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Download audits state
  const [audits, setAudits] = useState<DownloadAuditItem[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditStatusFilter, setAuditStatusFilter] = useState<"all" | "success" | "failed">("all");
  const [auditTypeFilter, setAuditTypeFilter] = useState<"all" | "reply" | "case">("all");
  const [auditDays, setAuditDays] = useState<number>(7);
  const [auditSearch, setAuditSearch] = useState("");

  async function loadInitial() {
    const res = await rpc<string[]>("logs", { n: 150 });
    if (res.ok && Array.isArray(res.result)) {
      const parsed: LogItem[] = res.result.map((line, idx) => ({
        id: `init-${idx}-${Date.now()}`,
        line,
        level: parseLevel(line),
        timestamp: Date.now(),
      }));
      setLogs(parsed);
    }
  }

  async function loadAudits() {
    setAuditLoading(true);
    try {
      const res = await rpc<DownloadAuditItem[]>("downloads.audits", {
        days: auditDays,
        limit: 200,
        ...(auditTypeFilter !== "all" ? { type: auditTypeFilter } : {}),
      });
      if (res.ok && Array.isArray(res.result)) {
        setAudits(res.result);
      }
    } finally {
      setAuditLoading(false);
    }
  }

  useEffect(() => {
    void loadInitial();

    const unsub = sse.subscribe("log.tail", (data: any) => {
      if (!data || !data.line) return;
      const item: LogItem = {
        id: `stream-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        line: data.line,
        level: data.level || parseLevel(data.line),
        timestamp: data.timestamp || Date.now(),
      };
      setLogs((prev) => [...prev.slice(-499), item]);
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    if (activeTab === "audits") {
      void loadAudits();
    }
  }, [activeTab, auditDays, auditTypeFilter]);

  // Auto-scroll for logs
  useEffect(() => {
    if (activeTab === "logs" && autoScroll && scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
    }
  }, [logs, autoScroll, activeTab]);

  const q = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    return logs.filter((log) => {
      if (filterLevel !== "all") {
        if (filterLevel === "error" && log.level !== "error") return false;
        if (filterLevel === "warn" && log.level !== "warn" && log.level !== "error") return false;
        if (filterLevel === "info" && log.level === "debug") return false;
      }
      if (q && !log.line.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, filterLevel, q]);

  const auditQ = auditSearch.trim().toLowerCase();
  const filteredAudits = useMemo(() => {
    return audits.filter((item) => {
      if (auditStatusFilter === "success" && item.status !== 200) return false;
      if (auditStatusFilter === "failed" && item.status === 200) return false;
      if (auditQ) {
        const hay = [
          item.filename,
          item.targetId,
          item.clientIp,
          item.chatId,
          item.messageId,
          item.appId,
          item.userAgent,
          item.error,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(auditQ)) return false;
      }
      return true;
    });
  }, [audits, auditStatusFilter, auditQ]);

  function clearLogs() {
    setLogs([]);
    toast.success("已清空屏幕日志");
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-background">
      {/* Top Header & Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card/40 px-6 py-2.5 text-xs">
        <div className="flex items-center gap-3">
          {/* Tab Selector */}
          <div className="flex rounded-md border border-border/80 bg-background/80 p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab("logs")}
              className={`flex items-center gap-1.5 px-3 py-1 rounded text-xs transition ${
                activeTab === "logs"
                  ? "bg-white/10 text-foreground font-semibold shadow-xs"
                  : "text-muted hover:text-foreground"
              }`}
            >
              <Terminal className="size-3.5 text-emerald-400" />
              <span>Gateway 实时日志</span>
              <span className="rounded bg-card px-1.5 py-0.2 text-[10px] text-muted border border-border">
                {filtered.length} 行
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("audits")}
              className={`flex items-center gap-1.5 px-3 py-1 rounded text-xs transition ${
                activeTab === "audits"
                  ? "bg-white/10 text-foreground font-semibold shadow-xs"
                  : "text-muted hover:text-foreground"
              }`}
            >
              <ShieldCheck className="size-3.5 text-cyan-400" />
              <span>下载审计记录</span>
              {audits.length > 0 && (
                <span className="rounded bg-card px-1.5 py-0.2 text-[10px] text-muted border border-border">
                  {filteredAudits.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Tab-Specific Toolbar Controls */}
        {activeTab === "logs" ? (
          <div className="flex items-center gap-2">
            {/* Level Filter */}
            <div className="flex rounded-md border border-border/80 bg-card p-0.5 text-[11px]">
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "error", label: "Error" },
                  { id: "warn", label: "Warn" },
                  { id: "info", label: "Info" },
                ] as const
              ).map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setFilterLevel(l.id)}
                  className={`px-2 py-0.5 rounded transition ${
                    filterLevel === l.id
                      ? "bg-white/10 text-foreground font-medium"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>

            {/* Search Box */}
            <div className="relative w-44 sm:w-56">
              <Search className="absolute left-2 top-2 size-3 text-muted/60" />
              <input
                type="text"
                value={search}
                placeholder="搜索日志关键字…"
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded border border-border/80 bg-card py-1 pl-7 pr-6 text-xs text-foreground placeholder:text-muted/50 focus:border-emerald-500/60 focus:outline-hidden"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-1.5 top-1.5 text-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </div>

            {/* Auto-scroll toggle */}
            <Button
              variant={autoScroll ? "default" : "secondary"}
              size="sm"
              onClick={() => setAutoScroll(!autoScroll)}
              className="h-7 text-xs gap-1 px-2"
              title={autoScroll ? "锁底滚屏开启中" : "锁底滚屏已暂停"}
            >
              {autoScroll ? <Lock className="size-3" /> : <Unlock className="size-3" />}
              <span className="hidden md:inline">{autoScroll ? "锁定滚动" : "暂停滚动"}</span>
            </Button>

            {/* Refresh & Clear */}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadInitial()}
              className="size-7 p-0"
              title="重新拉取末尾日志"
            >
              <RefreshCw className="size-3" />
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={clearLogs}
              className="size-7 p-0 text-muted hover:text-destructive"
              title="清空显示"
            >
              <Trash2 className="size-3" />
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {/* Status Filter */}
            <div className="flex rounded-md border border-border/80 bg-card p-0.5 text-[11px]">
              {(
                [
                  { id: "all", label: "全部" },
                  { id: "success", label: "成功 (200)" },
                  { id: "failed", label: "异常 / 拦截" },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setAuditStatusFilter(s.id)}
                  className={`px-2 py-0.5 rounded transition ${
                    auditStatusFilter === s.id
                      ? "bg-white/10 text-foreground font-medium"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {/* Type Filter */}
            <div className="flex rounded-md border border-border/80 bg-card p-0.5 text-[11px]">
              {(
                [
                  { id: "all", label: "全部类型" },
                  { id: "reply", label: "普通回复" },
                  { id: "case", label: "排查报告" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setAuditTypeFilter(t.id)}
                  className={`px-2 py-0.5 rounded transition ${
                    auditTypeFilter === t.id
                      ? "bg-white/10 text-foreground font-medium"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Days Filter */}
            <select
              value={auditDays}
              onChange={(e) => setAuditDays(Number(e.target.value))}
              className="rounded border border-border/80 bg-card py-1 px-2 text-[11px] text-foreground focus:outline-hidden"
            >
              <option value={7}>近 7 天</option>
              <option value={14}>近 14 天</option>
              <option value={30}>近 30 天</option>
            </select>

            {/* Search Box */}
            <div className="relative w-44 sm:w-56">
              <Search className="absolute left-2 top-2 size-3 text-muted/60" />
              <input
                type="text"
                value={auditSearch}
                placeholder="搜索 IP / 群聊 / 文件…"
                onChange={(e) => setAuditSearch(e.target.value)}
                className="w-full rounded border border-border/80 bg-card py-1 pl-7 pr-6 text-xs text-foreground placeholder:text-muted/50 focus:border-cyan-500/60 focus:outline-hidden"
              />
              {auditSearch ? (
                <button
                  type="button"
                  onClick={() => setAuditSearch("")}
                  className="absolute right-1.5 top-1.5 text-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </div>

            {/* Reload Button */}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadAudits()}
              className="size-7 p-0"
              title="刷新审计记录"
              disabled={auditLoading}
            >
              <RefreshCw className={`size-3 ${auditLoading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        )}
      </div>

      {/* Main Content Area */}
      {activeTab === "logs" ? (
        /* Terminal Output Area */
        <div
          ref={scrollRef}
          className="flex-1 overflow-auto bg-[#0a0a0a] p-4 font-mono text-xs leading-relaxed"
        >
          {filtered.length === 0 ? (
            <div className="py-24 text-center text-muted">暂无日志输出</div>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((log) => {
                const color =
                  log.level === "error"
                    ? "text-rose-400 bg-rose-950/20"
                    : log.level === "warn"
                    ? "text-amber-400 bg-amber-950/20"
                    : log.level === "debug"
                    ? "text-muted/60"
                    : "text-foreground/80";

                return (
                  <div key={log.id} className={`px-2 py-0.5 rounded break-all whitespace-pre-wrap hover:bg-white/5 ${color}`}>
                    {log.line}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Download Audits Table Area */
        <div className="flex-1 overflow-auto p-6 bg-background/50">
          {filteredAudits.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24 text-center text-muted gap-3">
              <Download className="size-8 text-muted/40 stroke-1" />
              <div className="text-sm">暂无匹配的下载审计记录</div>
              <p className="text-xs text-muted/70 max-w-sm">
                当飞书群聊中生成的排查报告或回复下载直链被访问时，相关的客户端 IP、文件信息和飞书群聊上下文会自动归档在此。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-12 gap-3 px-4 py-2 text-[11px] font-medium text-muted border-b border-border/60">
                <div className="col-span-2">时间戳</div>
                <div className="col-span-1">状态</div>
                <div className="col-span-1">类型</div>
                <div className="col-span-3">目标文件 / 大小</div>
                <div className="col-span-3">飞书来源追溯</div>
                <div className="col-span-2">客户端 IP / 终端</div>
              </div>

              {filteredAudits.map((item) => {
                const isSuccess = item.status === 200;
                const statusColor = isSuccess
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                  : item.status === 403
                  ? "bg-rose-500/10 text-rose-400 border-rose-500/30"
                  : "bg-amber-500/10 text-amber-400 border-amber-500/30";

                return (
                  <div
                    key={item.id}
                    className="grid grid-cols-12 gap-3 items-center px-4 py-3 rounded-lg border border-border/70 bg-card/40 hover:bg-card/70 transition text-xs font-mono"
                  >
                    {/* Timestamp */}
                    <div className="col-span-2 text-foreground/80 text-[11px]">
                      {formatTime(item.timestamp || item.at)}
                    </div>

                    {/* Status Badge */}
                    <div className="col-span-1">
                      <Badge className={`text-[10px] px-1.5 py-0.5 border font-semibold ${statusColor}`}>
                        {item.status}
                      </Badge>
                    </div>

                    {/* Type Badge */}
                    <div className="col-span-1">
                      <Badge
                        className={`text-[10px] px-1.5 py-0.5 border ${
                          item.type === "case"
                            ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/30"
                            : "bg-indigo-500/10 text-indigo-400 border-indigo-500/30"
                        }`}
                      >
                        {item.type === "case" ? "排查报告" : item.type === "reply" ? "普通回复" : "未知"}
                      </Badge>
                    </div>

                    {/* Target File & Size */}
                    <div className="col-span-3 min-w-0 pr-2">
                      <div className="flex items-center gap-1.5 text-foreground font-sans truncate font-medium">
                        <FileText className="size-3.5 shrink-0 text-muted" />
                        <span className="truncate" title={item.filename || item.targetId}>
                          {item.filename || item.targetId}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted flex items-center gap-2 mt-0.5">
                        <span>大小: {formatBytes(item.sizeBytes)}</span>
                        {item.error && (
                          <span className="text-rose-400 truncate" title={item.error}>
                            原因: {item.error}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Feishu Attribution & User Identity */}
                    <div className="col-span-3 min-w-0 text-[11px] text-muted space-y-0.5">
                      {item.userName ? (
                        <div className="flex items-center gap-1.5 truncate">
                          <span className="font-semibold text-emerald-400 font-sans">{item.userName}</span>
                          {item.authMode === "feishu_oauth" && (
                            <span className="rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 px-1 text-[9px] font-sans">SSO免登</span>
                          )}
                          {item.userOpenId && <span className="text-[10px] text-muted/60 font-mono truncate">({item.userOpenId})</span>}
                        </div>
                      ) : null}
                      {item.chatId ? (
                        <div className="truncate" title={`群聊: ${item.chatId}`}>
                          <span className="text-muted/60">群: </span>
                          <span className="text-foreground/90 font-mono">{item.chatId}</span>
                        </div>
                      ) : (
                        !item.userName && <span className="text-muted/40">无群聊上下文</span>
                      )}
                      {item.messageId && (
                        <div className="truncate" title={`消息: ${item.messageId}`}>
                          <span className="text-muted/60">消息: </span>
                          <span className="text-muted/80 font-mono">{item.messageId}</span>
                        </div>
                      )}
                    </div>

                    {/* Client IP & User Agent */}
                    <div className="col-span-2 min-w-0 text-[11px] space-y-0.5">
                      <div className="text-foreground/90 font-mono font-medium truncate" title={item.clientIp}>
                        {item.clientIp}
                      </div>
                      {item.userAgent && (
                        <div className="text-muted/60 truncate font-sans text-[10px]" title={item.userAgent}>
                          {item.userAgent}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
