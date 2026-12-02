import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Check, Copy, Cpu, FileCode, HardDrive, Hash, Image as ImageIcon, Info, Key, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { useConsoleStore } from "@/store/useConsoleStore";
import { DiffViewer } from "@/components/chat/DiffViewer";
import type { HistoryToolCall, HistoryTurn, ThreadContextTurn } from "@/lib/workspaces";
import { originChannelLabel, originKindLabel, originTitle } from "@/lib/workspaces";

const EMPTY_TOOLS: HistoryToolCall[] = [];

function isEditTool(t: HistoryToolCall): boolean {
  if (t.name === "edit" || t.name === "write") return true;
  if (t.args) {
    if (t.args.diff || t.args.newText || t.args.oldText || t.args.content) return true;
    if (Array.isArray(t.args.edits) && t.args.edits.length > 0) return true;
  }
  return false;
}

export function InspectorPanel() {
  const {
    inspectorOpen,
    setInspectorOpen,
    inspectingTurn,
    currentKey,
    sessions,
    workspaces,
    defaultProvider,
    defaultModel,
    sessionMessages,
    threadContext,
  } = useConsoleStore(
    useShallow((s) => ({
      inspectorOpen: s.inspectorOpen,
      setInspectorOpen: s.setInspectorOpen,
      inspectingTurn: s.inspectingTurn,
      currentKey: s.currentKey,
      sessions: s.sessions,
      workspaces: s.workspaces,
      defaultProvider: s.defaultProvider,
      defaultModel: s.defaultModel,
      sessionMessages: s.sessionMessages,
      threadContext: s.threadContext,
    })),
  );
  const [tab, setTab] = useState<"tools" | "diff" | "context" | "info">("tools");
  const [scope, setScope] = useState<"session" | "turn">("session");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const session = sessions.find((s) => s.key === currentKey);
  const currentWs = workspaces.workspaces.find((w) => w.id === session?.workspaceId);

  // Derived data is memoized: the panel re-renders on every store write, but
  // the tool lists only change when the transcript or inspected turn does.
  const sessionTools = useMemo<HistoryToolCall[]>(
    () => sessionMessages.flatMap((m) => m.tools || []),
    [sessionMessages],
  );
  const turnTools = inspectingTurn?.tools || EMPTY_TOOLS;
  const activeTools = scope === "session" ? sessionTools : turnTools;
  const editTools = useMemo(() => activeTools.filter(isEditTool), [activeTools]);
  const latestAssistant = useMemo(
    () => [...sessionMessages].reverse().find((m) => m.role === "assistant" && (m.model || m.provider)),
    [sessionMessages],
  );

  const sessionId =
    session?.currentId ||
    (session?.sessions && session.sessions.length > 0
      ? session.sessions[session.sessions.length - 1].id
      : undefined);
  const title = session ? originTitle(session) : currentKey;

  const inspectingAssistant = inspectingTurn?.role === "assistant" ? inspectingTurn : undefined;
  const activeTurnModel = inspectingAssistant?.model
    ? `${inspectingAssistant.provider ? inspectingAssistant.provider + "/" : ""}${inspectingAssistant.model}`
    : latestAssistant?.model
      ? `${latestAssistant.provider ? latestAssistant.provider + "/" : ""}${latestAssistant.model}`
      : undefined;

  if (!inspectorOpen) return null;

  const copyText = async (text: string, label: string) => {
    if (!text) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const el = document.createElement("textarea");
        el.value = text;
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      toast.success(`已复制${label}`);
      setCopiedId(text);
      setTimeout(() => {
        setCopiedId((curr) => (curr === text ? null : curr));
      }, 2000);
    } catch (err) {
      toast.error(`复制失败: ${String(err)}`);
    }
  };

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-l border-border bg-[#101010] text-xs">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <Info className="size-3.5 text-emerald-400" />
          <span>检查器 (Inspector)</span>
        </div>
        <button
          type="button"
          onClick={() => setInspectorOpen(false)}
          className="rounded p-1 text-muted hover:bg-card hover:text-foreground"
          title="关闭检查面板"
        >
          <X className="size-4" />
        </button>
      </div>

      {/* Selected Session ID Card (Always visible) */}
      <div className="border-b border-border/80 bg-card/30 p-3 space-y-2">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] font-semibold text-foreground truncate" title={title}>
            {title}
          </span>
          {session?.from?.channel ? (
            <span className="shrink-0 rounded bg-black/40 px-1.5 py-0.5 text-[9px] text-muted border border-border/50">
              {originChannelLabel(session.from.channel)} · {originKindLabel(session.from.kind)}
            </span>
          ) : null}
        </div>

        {/* Primary Session ID block */}
        <div className="rounded-md border border-border/70 bg-black/40 p-2 space-y-1">
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-semibold text-emerald-400 flex items-center gap-1">
              <Hash className="size-3" />
              <span>会话 ID (Session ID)</span>
            </span>
            {sessionId ? (
              <button
                type="button"
                onClick={() => void copyText(sessionId, "会话 ID")}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-muted hover:bg-card hover:text-foreground border border-transparent hover:border-border/60 transition"
                title="复制会话 ID"
              >
                {copiedId === sessionId ? (
                  <>
                    <Check className="size-3 text-emerald-400" />
                    <span className="text-emerald-400 font-semibold">已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" />
                    <span>复制</span>
                  </>
                )}
              </button>
            ) : null}
          </div>
          <div className="font-mono text-[11px] text-foreground select-all break-all leading-snug">
            {sessionId || (
              <span className="text-muted/60 italic text-[10px]">尚未生成（首轮交互后创建）</span>
            )}
          </div>
        </div>

        {/* Session Key row */}
        <div className="flex items-center justify-between gap-1.5 rounded bg-black/20 px-2 py-1 text-[10px]">
          <span className="text-muted shrink-0 flex items-center gap-1">
            <Key className="size-2.5 text-muted/70" />
            <span>通道 Key:</span>
          </span>
          <span
            className="font-mono text-muted/80 truncate select-all flex-1 text-right"
            title={currentKey}
          >
            {currentKey}
          </span>
          <button
            type="button"
            onClick={() => void copyText(currentKey, "通道 Key")}
            className="ml-1 rounded p-1 text-muted/60 hover:bg-card hover:text-foreground transition shrink-0"
            title="复制通道 Key"
          >
            {copiedId === currentKey ? (
              <Check className="size-3 text-emerald-400" />
            ) : (
              <Copy className="size-3" />
            )}
          </button>
        </div>

        {/* Model info row */}
        <div className="flex items-center justify-between gap-1.5 rounded bg-black/20 px-2 py-1 text-[10px]">
          <span className="text-muted shrink-0 flex items-center gap-1">
            <Cpu className="size-2.5 text-muted/70" />
            <span>执行模型:</span>
          </span>
          <span
            className="font-mono text-foreground/90 truncate select-all flex-1 text-right"
            title={activeTurnModel || session?.model || `${defaultProvider}/${defaultModel}`}
          >
            {activeTurnModel ? (
              <span className="text-emerald-400 font-semibold">{activeTurnModel}</span>
            ) : session?.model ? (
              <span>{session.model} <span className="text-muted/60 text-[9px]">(专属绑定)</span></span>
            ) : (
              <span className="text-muted/80">{defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : "auto"} <span className="text-muted/60 text-[9px]">(系统默认)</span></span>
            )}
          </span>
        </div>

        {/* Tool execution summary */}
        <div className="flex items-center justify-between text-[10px] text-muted px-0.5">
          <span>会话累计工具:</span>
          <span className="font-semibold">
            {sessionTools.length > 0 ? (
              <span className="text-emerald-400 font-mono">{sessionTools.length} 次调用</span>
            ) : (
              <span className="text-muted/60">0 次</span>
            )}
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-border/60 bg-card/40 px-2 pt-1">
        <button
          type="button"
          onClick={() => setTab("tools")}
          className={`flex items-center gap-1.5 border-b-2 px-3 py-1.5 font-medium transition ${
            tab === "tools"
              ? "border-emerald-400 text-foreground"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <Wrench className="size-3" />
          <span>工具 ({activeTools.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("diff")}
          className={`flex items-center gap-1.5 border-b-2 px-3 py-1.5 font-medium transition ${
            tab === "diff"
              ? "border-emerald-400 text-foreground"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <FileCode className="size-3" />
          <span>代码变更 ({editTools.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("context")}
          className={`flex items-center gap-1.5 border-b-2 px-3 py-1.5 font-medium transition ${
            tab === "context"
              ? "border-emerald-400 text-foreground"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <Hash className="size-3" />
          <span>上下文 ({threadContext?.turns.length ?? 0})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("info")}
          className={`flex items-center gap-1.5 border-b-2 px-3 py-1.5 font-medium transition ${
            tab === "info"
              ? "border-emerald-400 text-foreground"
              : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          <Cpu className="size-3" />
          <span>信息</span>
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-3">

        {tab === "context" ? (
          <ThreadContextAudit
            turns={threadContext?.turns ?? []}
            messages={sessionMessages}
            appId={session?.app?.id}
          />
        ) : null}
        {tab === "tools" ? (
          <div className="space-y-3">
            {/* Scope switcher pills */}
            <div className="flex items-center justify-between pb-1 border-b border-border/40">
              <div className="flex items-center gap-1 rounded bg-black/40 p-0.5 border border-border/60 text-[10px]">
                <button
                  type="button"
                  onClick={() => setScope("session")}
                  className={`px-2 py-0.5 rounded font-medium transition ${
                    scope === "session"
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  全会话累计 ({sessionTools.length})
                </button>
                <button
                  type="button"
                  onClick={() => setScope("turn")}
                  className={`px-2 py-0.5 rounded font-medium transition ${
                    scope === "turn"
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  单轮明细 ({turnTools.length})
                </button>
              </div>
              {scope === "turn" ? (
                <button
                  type="button"
                  onClick={() => setScope("session")}
                  className="text-[10px] text-muted hover:text-emerald-400 transition"
                  title="切换至全会话累计工具"
                >
                  查看全部
                </button>
              ) : null}
            </div>

            {activeTools.length === 0 ? (
              <div className="py-12 text-center text-muted">
                {scope === "turn"
                  ? "当前选中的单轮暂无工具调用（可点击上方「全会话累计」查看会话执行记录）"
                  : "当前会话暂无工具调用记录"}
              </div>
            ) : (
              activeTools.map((tool, idx) => (
                <div key={tool.id || idx} className="rounded-lg border border-border/60 bg-card/60 p-2.5">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-semibold text-emerald-400">{tool.name}</span>
                    <span className={`text-[10px] uppercase font-mono px-1 rounded ${
                      tool.status === "error"
                        ? "bg-red-500/15 text-red-400 border border-red-500/30"
                        : tool.status === "success"
                          ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                          : "text-muted/70 bg-black/40"
                    }`}>
                      {tool.status}
                    </span>
                  </div>
                  {tool.args && Object.keys(tool.args).length > 0 ? (
                    <pre className="max-h-28 overflow-auto rounded bg-black/40 p-1.5 font-mono text-[10px] text-muted whitespace-pre-wrap break-all">
                      {JSON.stringify(tool.args, null, 2)}
                    </pre>
                  ) : null}
                  {tool.result !== undefined ? (
                    <div className="mt-2">
                      <div className="text-[10px] text-muted mb-0.5">返回结果:</div>
                      <pre className="max-h-36 overflow-auto rounded bg-black/60 p-1.5 font-mono text-[10px] text-foreground/80 whitespace-pre-wrap break-all">
                        {typeof tool.result === "string" ? tool.result : JSON.stringify(tool.result, null, 2)}
                      </pre>
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>
        ) : null}

        {tab === "diff" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between pb-1 border-b border-border/40">
              <div className="flex items-center gap-1 rounded bg-black/40 p-0.5 border border-border/60 text-[10px]">
                <button
                  type="button"
                  onClick={() => setScope("session")}
                  className={`px-2 py-0.5 rounded font-medium transition ${
                    scope === "session"
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  全会话变更
                </button>
                <button
                  type="button"
                  onClick={() => setScope("turn")}
                  className={`px-2 py-0.5 rounded font-medium transition ${
                    scope === "turn"
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  单轮变更
                </button>
              </div>
            </div>

            {editTools.length === 0 ? (
              <div className="py-12 text-center text-muted">
                {scope === "turn" ? "当前轮次无代码修改或写入" : "当前会话暂无代码修改或写入"}
              </div>
            ) : (
              editTools.map((tool, idx) => {
                const filePath = String(tool.args?.path ?? tool.args?.file ?? "modified file");
                if (Array.isArray(tool.args?.edits) && tool.args.edits.length > 0) {
                  return (tool.args.edits as any[]).map((e, subIdx) => (
                    <div key={`${idx}-${subIdx}`} className="space-y-1">
                      <DiffViewer
                        oldText={String(e.oldText ?? "")}
                        newText={String(e.newText ?? "")}
                        filePath={filePath}
                      />
                    </div>
                  ));
                }
                return (
                  <div key={idx} className="space-y-1">
                    <DiffViewer
                      diffText={tool.args?.diff ? String(tool.args.diff) : undefined}
                      oldText={tool.args?.oldText ? String(tool.args.oldText) : ""}
                      newText={tool.args?.newText ? String(tool.args.newText) : ""}
                      filePath={filePath}
                    />
                  </div>
                );
              })
            )}
          </div>
        ) : null}

        {tab === "info" ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-border/60 bg-card/60 p-3 space-y-2">
              <div className="font-semibold text-foreground">会话元数据</div>
              <div className="space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-muted shrink-0">Session Key:</span>
                  <div className="flex items-center gap-1.5 min-w-0 max-w-[200px]">
                    <span className="font-mono text-foreground select-all truncate" title={currentKey}>
                      {currentKey}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText(currentKey, "Session Key")}
                      className="rounded p-0.5 text-muted hover:text-foreground hover:bg-card transition shrink-0"
                      title="复制 Session Key"
                    >
                      {copiedId === currentKey ? (
                        <Check className="size-3 text-emerald-400" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1">
                  <span className="text-muted shrink-0">Session ID:</span>
                  <div className="flex items-center gap-1.5 min-w-0 max-w-[200px]">
                    <span
                      className="font-mono text-[10px] text-foreground/80 truncate select-all"
                      title={sessionId || "尚未生成"}
                    >
                      {sessionId || "尚未生成"}
                    </span>
                    {sessionId ? (
                      <button
                        type="button"
                        onClick={() => void copyText(sessionId, "Session ID")}
                        className="rounded p-0.5 text-muted hover:text-foreground hover:bg-card transition shrink-0"
                        title="复制 Session ID"
                      >
                        {copiedId === sessionId ? (
                          <Check className="size-3 text-emerald-400" />
                        ) : (
                          <Copy className="size-3" />
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="flex justify-between">
                  <span className="text-muted">Origin:</span>
                  <span>{session?.from?.channel || "stdio"} · {session?.from?.kind || "p2p"}</span>
                </div>
                {session?.app ? (
                  <div className="flex justify-between">
                    <span className="text-muted">Feishu App:</span>
                    <span>{session.app.name}</span>
                  </div>
                ) : null}
                <div className="flex justify-between">
                  <span className="text-muted">Running:</span>
                  <span>{session?.running ? "🟢 是" : "⚪ 否"}</span>
                </div>
                {session?.queued ? (
                  <div className="flex justify-between">
                    <span className="text-muted">Queued:</span>
                    <span className="text-amber-400 font-semibold">{session.queued}</span>
                  </div>
                ) : null}
                {session?.createdAt ? (
                  <div className="flex justify-between">
                    <span className="text-muted">创建时间:</span>
                    <span className="font-mono text-foreground/80">{new Date(session.createdAt).toLocaleString("zh-CN")}</span>
                  </div>
                ) : null}
                {session?.updatedAt ? (
                  <div className="flex justify-between">
                    <span className="text-muted">最后更新:</span>
                    <span className="font-mono text-emerald-400/90">{new Date(session.updatedAt).toLocaleString("zh-CN")}</span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between">
                  <span className="text-muted">绑定专属模型:</span>
                  <span className="font-mono text-foreground truncate max-w-[170px]" title={session?.model || "未配置 (继承全局)"}>
                    {session?.model ? (
                      <span className="text-emerald-400 font-semibold">{session.model}</span>
                    ) : (
                      <span className="text-muted/60">未配置 (继承全局)</span>
                    )}
                  </span>
                </div>
                {session?.fallbackModels && session.fallbackModels.length > 0 ? (
                  <div className="flex items-center justify-between">
                    <span className="text-muted">绑定备用回落:</span>
                    <span className="font-mono text-muted/80 truncate max-w-[170px]" title={session.fallbackModels.join(", ")}>
                      {session.fallbackModels.join(", ")}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between">
                  <span className="text-muted">轮次实际执行:</span>
                  <span className="font-mono text-foreground truncate max-w-[170px]" title={activeTurnModel || "尚未记录"}>
                    {activeTurnModel ? (
                      <span className="text-emerald-400 font-medium">{activeTurnModel}</span>
                    ) : (
                      <span className="text-muted/50 italic">尚未执行 / 无记录</span>
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Pi 系统默认:</span>
                  <span className="font-mono text-muted/80 truncate max-w-[170px]" title={defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : "auto"}>
                    {defaultProvider && defaultModel ? `${defaultProvider}/${defaultModel}` : "auto"}
                  </span>
                </div>
              </div>
            </div>

            {session?.sessions && session.sessions.length > 0 ? (
              <div className="rounded-lg border border-border/60 bg-card/60 p-3 space-y-2">
                <div className="font-semibold text-foreground flex items-center justify-between">
                  <span>历史分支记录 ({session.sessions.length})</span>
                </div>
                <div className="space-y-1.5 max-h-48 overflow-auto">
                  {session.sessions.map((s) => {
                    const isActive = s.id === (session.currentId || sessionId);
                    return (
                      <div
                        key={s.id}
                        className={`flex items-center justify-between rounded p-1.5 text-[10px] ${
                          isActive
                            ? "bg-emerald-500/10 border border-emerald-500/30"
                            : "bg-black/30 border border-border/40"
                        }`}
                      >
                        <div className="min-w-0 flex-1 pr-1.5">
                          <div className="flex items-center gap-1 font-mono truncate text-foreground/90">
                            {isActive ? (
                              <span className="text-[9px] text-emerald-400 font-semibold shrink-0">
                                [当前]
                              </span>
                            ) : null}
                            <span className="truncate select-all" title={s.id}>
                              {s.id}
                            </span>
                          </div>
                          {s.name ? (
                            <div className="text-muted truncate text-[9px] mt-0.5">{s.name}</div>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyText(s.id, "分支 Session ID")}
                          className="rounded p-1 text-muted hover:text-foreground hover:bg-card transition shrink-0"
                          title="复制分支 Session ID"
                        >
                          {copiedId === s.id ? (
                            <Check className="size-3 text-emerald-400" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="rounded-lg border border-border/60 bg-card/60 p-3 space-y-2">
              <div className="font-semibold text-foreground flex items-center gap-1.5">
                <HardDrive className="size-3.5 text-muted" />
                <span>工作区目录</span>
              </div>
              <div className="text-[11px] text-muted space-y-1">
                <div>名称: <span className="text-foreground">{currentWs?.name || session?.workspaceId}</span></div>
                <div className="font-mono text-[10px] break-all bg-black/40 p-1.5 rounded select-all">{currentWs?.path || "默认目录"}</div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}

function ThreadContextAudit({
  turns,
  messages,
  appId,
}: {
  turns: ThreadContextTurn[];
  messages: HistoryTurn[];
  appId?: string;
}) {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const injected = turns.filter((turn) => turn.appId !== appId).slice(-3);
  return (
    <div className="space-y-3">
      <section className="rounded-lg border border-border/60 bg-card/60 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold">原始输入</div>
          {lastUser?.images && lastUser.images.length > 0 ? (
            <span className="flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 border border-emerald-500/20">
              <ImageIcon className="size-3" />
              <span>{lastUser.images.length} 张图片</span>
            </span>
          ) : null}
        </div>
        <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-foreground/90">{lastUser?.text || "当前会话还没有用户输入"}</pre>
        {lastUser?.images && lastUser.images.length > 0 ? (
          <div className="space-y-1.5 pt-2 border-t border-border/40">
            <div className="text-[10px] text-muted font-medium flex items-center gap-1">
              <ImageIcon className="size-3 text-muted/70" />
              <span>附带图片资源 ({lastUser.images.length})</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {lastUser.images.map((img, idx) => {
                const src = img.data.startsWith("http") || img.data.startsWith("data:")
                  ? img.data
                  : `data:${img.mimeType};base64,${img.data}`;
                return (
                  <a
                    key={idx}
                    href={src}
                    target="_blank"
                    rel="noreferrer"
                    className="group relative rounded border border-border/60 bg-black/40 overflow-hidden block hover:border-emerald-500/50 transition"
                    title="点击在新窗口查看大图"
                  >
                    <img
                      src={src}
                      alt={`输入图片 ${idx + 1}`}
                      className="max-h-36 w-full object-contain bg-black/20"
                      loading="lazy"
                    />
                    <div className="px-1.5 py-0.5 text-[9px] text-muted/70 border-t border-border/40 bg-card/40 flex justify-between">
                      <span>图 {idx + 1}</span>
                      <span>{img.mimeType.split("/")[1] || img.mimeType}</span>
                    </div>
                  </a>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>
      <section className="rounded-lg border border-border/60 bg-card/60 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold">实际注入背景</div>
          <span className="text-[10px] text-muted">{injected.length ? `${injected.length} 条` : "未注入"}</span>
        </div>
        {injected.length === 0 ? (
          <p className="text-[11px] text-muted">连续与当前应用对话时不注入其他应用的结论。</p>
        ) : (
          injected.map((turn) => (
            <div key={turn.id} className="rounded border border-border/50 bg-black/20 p-2 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[10px] text-muted">
                <span>{turn.appName}</span>
                <span>{new Date(turn.timestamp).toLocaleString("zh-CN")}</span>
              </div>
              <div className="text-[11px]"><span className="text-muted">用户：</span>{turn.userPrompt}</div>
              <div className="text-[11px]"><span className="text-muted">回复：</span>{turn.replyText}</div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
