import { useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ArrowDown, Copy, Download, Hash, PanelRight, Plus, RefreshCw, RotateCcw, Shield, Zap } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { Composer } from "@/components/chat/Composer";
import { rpc } from "@/lib/rpc";
import { sse } from "@/lib/sse";
import { useConsoleStore } from "@/store/useConsoleStore";
import type { HistoryTurn, ThreadContext } from "@/lib/workspaces";
import { formatTimeAgo, originChannelLabel, originKindLabel, originTitle } from "@/lib/workspaces";

export function ChatView() {
  const {
    currentKey,
    sessions,
    workspaces,
    refreshSessions,
    toggleInspector,
    inspectorOpen,
    setInspectingTurn,
    setSessionMessages,
    setThreadContext,
  } = useConsoleStore(
    useShallow((s) => ({
      currentKey: s.currentKey,
      sessions: s.sessions,
      workspaces: s.workspaces,
      refreshSessions: s.refreshSessions,
      toggleInspector: s.toggleInspector,
      inspectorOpen: s.inspectorOpen,
      setInspectingTurn: s.setInspectingTurn,
      setSessionMessages: s.setSessionMessages,
      setThreadContext: s.setThreadContext,
    })),
  );

  const [messages, setMessages] = useState<HistoryTurn[]>([]);
  const [streamText, setStreamText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [runningKey, setRunningKey] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  /** Guards against a slow history response overwriting a newer Session. */
  const historySeq = useRef(0);
  /**
   * Turn completion reaches us twice — the SSE `finish` event and the `prompt`
   * RPC resolving. Both would read and parse the whole transcript; coalesce them.
   */
  const lastCompletionLoad = useRef(new Map<string, number>());

  const session = sessions.find((s) => s.key === currentKey);
  const workspaceId = session?.workspaceId || workspaces.defaultId;
  const currentWs = workspaces.workspaces.find((w) => w.id === workspaceId);

  // Load history for current session key
  /** Stable across renders so memoized messages do not re-render. */
  const handleInspect = useCallback(
    (turn: HistoryTurn) => {
      setInspectingTurn(turn);
      if (!useConsoleStore.getState().inspectorOpen) toggleInspector();
    },
    [setInspectingTurn, toggleInspector],
  );

  const loadHistory = useCallback(async (key: string, coalesce = false) => {
    if (coalesce) {
      const now = Date.now();
      if (now - (lastCompletionLoad.current.get(key) ?? 0) < 1500) return;
      lastCompletionLoad.current.set(key, now);
    }
    const seq = ++historySeq.current;
    const out = await rpc<{ messages?: HistoryTurn[]; threadContext?: ThreadContext }>("session.history", { key });
    // Drop responses that lost the race with a newer load or Session switch.
    if (seq !== historySeq.current) return;
    if (useConsoleStore.getState().currentKey !== key) return;
    if (out.ok && Array.isArray(out.result?.messages)) {
      setMessages(out.result.messages);
      setSessionMessages(out.result.messages);
      setThreadContext(out.result.threadContext ?? null);
      if (out.result.messages.length > 0) {
        const lastTurnWithTools = [...out.result.messages].reverse().find((m) => m.tools && m.tools.length > 0);
        const lastAssistant = [...out.result.messages].reverse().find((m) => m.role === "assistant");
        setInspectingTurn(lastTurnWithTools ?? lastAssistant ?? null);
      } else {
        setInspectingTurn(null);
      }
    } else {
      setMessages([]);
      setSessionMessages([]);
      setThreadContext(null);
      setInspectingTurn(null);
    }
  }, [setSessionMessages, setThreadContext, setInspectingTurn]);

  useEffect(() => {
    void loadHistory(currentKey);
    setStreamText(null);
  }, [currentKey, loadHistory]);

  // Realtime SSE listener for streams. The Gateway tags every Console turn
  // (stdio included) with its Session key, so no stdio-specific fallback is needed.
  useEffect(() => {
    const unsubStream = sse.subscribe("session.stream", (data: any) => {
      if (!data) return;
      if (data.key !== currentKey) return;
      if (data.type === "delta") {
        setStreamText(data.markdown);
      } else if (data.type === "finish") {
        setStreamText(null);
        void loadHistory(currentKey, true);
      }
    });

    return () => {
      unsubStream();
    };
  }, [currentKey, loadHistory]);

  // Smart auto-scroll handling
  useEffect(() => {
    if (autoScroll && threadRef.current) {
      threadRef.current.scrollTo({ top: threadRef.current.scrollHeight, behavior: "smooth" });
    }
  }, [messages, streamText, autoScroll]);

  function handleScroll() {
    const el = threadRef.current;
    if (!el) return;
    const isBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setAutoScroll(isBottom);
    setShowScrollBottom(!isBottom);
  }

  function scrollToBottom() {
    if (threadRef.current) {
      threadRef.current.scrollTo({ top: threadRef.current.scrollHeight, behavior: "smooth" });
      setAutoScroll(true);
      setShowScrollBottom(false);
    }
  }

  async function mountWorkspace(nextId: string) {
    const out = await rpc<{ ok?: boolean; error?: string }>("session.mount", {
      key: currentKey,
      workspaceId: nextId,
    });
    if (out.ok && out.result?.ok !== false) {
      toast.success("工作区已挂载");
      await refreshSessions();
    } else {
      toast.error(String(out.ok ? out.result?.error : out.error));
    }
  }

  async function reloadLive() {
    const out = await rpc<{ ok?: boolean; error?: string; wasLive?: boolean }>("session.reload", {
      key: currentKey,
    });
    if (out.ok && out.result?.ok !== false) {
      toast.success(
        out.result?.wasLive ? "已丢弃 live 实例，下次发言会重新加载" : "当前无 live 实例，下次发言会新建",
      );
      await refreshSessions();
    } else {
      toast.error(String(out.ok ? out.result?.error : out.error));
    }
  }

  async function toggleSessionMode() {
    const isRemediation = session?.mode === "remediation";
    const nextMode = isRemediation ? "triage" : "remediation";
    const out = await rpc<{ ok?: boolean; mode?: string }>("session.mode.set", {
      key: currentKey,
      mode: nextMode,
    });
    if (out.ok) {
      toast.success(
        nextMode === "remediation"
          ? "已切换至【⚡ 处置模式】（已开启写入工具与自由命令行）"
          : "已切换至【🛡️ 排查模式】（默认安全只读，写入已关闭）",
      );
      await refreshSessions();
    } else {
      toast.error(String(out.error));
    }
  }

  async function handleRollbackTurn() {
    if (!confirm("确定要回退上一步排查推演吗？这将恢复至上一决策节点。")) return;
    const out = await rpc<{ ok?: boolean; message?: string }>("session.rollback", {
      key: currentKey,
    });
    if (out.ok) {
      toast.success(out.result?.message || "已回退上一步推演");
      await loadHistory(currentKey);
      await refreshSessions();
    } else {
      toast.error(String(out.error));
    }
  }

  async function startNewSession() {
    const out = await rpc<{ ok?: boolean; error?: string; id?: string }>("session.new", {
      key: currentKey,
    });
    if (out.ok && out.result?.ok !== false) {
      toast.success("已开启全新会话分支");
      await loadHistory(currentKey);
      await refreshSessions();
    } else {
      toast.error(String(out.ok ? out.result?.error : out.error));
    }
  }

  function exportMarkdown() {
    if (messages.length === 0) {
      toast.info("当前会话暂无消息可导出");
      return;
    }
    const md = messages
      .map((t) => {
        const role = t.role === "user" ? "Operator" : "Circle";
        const time = t.timestamp ? new Date(t.timestamp).toLocaleString("zh-CN") : "";
        let content = `### ${role} (${time})\n\n${t.text}\n`;
        if (t.thought) {
          content += `\n> **Thinking**:\n> ${t.thought.replace(/\n/g, "\n> ")}\n`;
        }
        if (t.tools && t.tools.length > 0) {
          content += `\n**Tool Calls**:\n` + t.tools.map((call) => `- \`${call.name}\`: status=${call.status}`).join("\n") + "\n";
        }
        return content;
      })
      .join("\n---\n\n");

    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `session-${currentKey.replace(/[^a-zA-Z0-9_-]/g, "_")}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Markdown 会话记录已导出");
  }

  async function cancelTurn() {
    if (!busy) return;
    await rpc("prompt.cancel");
    toast.info("已请求中断生成");
  }

  function appendError(text: string, key: string) {
    toast.error(text);
    // Only touch the thread if the Operator is still looking at this Session.
    if (useConsoleStore.getState().currentKey !== key) return;
    setMessages((prev) => [
      ...prev,
      {
        role: "assistant",
        text: `错误: ${text}`,
        timestamp: new Date().toISOString(),
      },
    ]);
  }

  async function handleSend(promptText: string) {
    if (!promptText.trim() || busy) return;

    const targetKey = currentKey;
    const userTurn: HistoryTurn = {
      role: "user",
      text: promptText,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userTurn]);
    setBusy(true);
    setRunningKey(targetKey);
    setStreamText(null);
    setAutoScroll(true);

    try {
      // `key` routes the prompt to the selected Session instead of always
      // using the stdio endpoint. The reply still streams back over stdio.
      const out = await rpc<string>("prompt", { text: promptText, key: targetKey });
      if (out.ok) {
        await loadHistory(targetKey, true);
      } else {
        appendError(String(out.error), targetKey);
      }
    } catch (err) {
      appendError(err instanceof Error ? err.message : String(err), targetKey);
    } finally {
      setBusy(false);
      setRunningKey(null);
      await refreshSessions();
    }
  }

  function handleSlashCommand(cmd: string) {
    if (cmd.startsWith("/new")) {
      void startNewSession();
    } else if (cmd.startsWith("/reload")) {
      void reloadLive();
    } else if (cmd.startsWith("/mode")) {
      void toggleSessionMode();
    } else if (cmd.startsWith("/undo") || cmd.startsWith("/rollback")) {
      void handleRollbackTurn();
    } else if (cmd.startsWith("/export")) {
      exportMarkdown();
    } else if (cmd.startsWith("/clear")) {
      setMessages([]);
      toast.info("已清空屏幕显示");
    }
  }

  const title = session ? originTitle(session) : currentKey;

  return (
    <section className="relative flex min-h-0 flex-1 flex-col bg-background">
      {/* Session Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/40 px-4 text-xs">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {/* Title & Badges */}
          <div className="flex items-center gap-2 shrink-0 max-w-[220px] lg:max-w-[340px] truncate">
            <span className="text-sm font-semibold tracking-tight text-foreground">会话</span>
            <span className="text-muted/40">/</span>
            {session?.running ? (
              <span className="relative flex size-2 shrink-0" title="正在运行推理/执行工具">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
              </span>
            ) : (
              <span className="size-2 rounded-full bg-muted/40 shrink-0" />
            )}

            <span className="font-semibold text-foreground text-sm truncate" title={title}>{title}</span>

            {session?.running ? (
              <Badge className="bg-emerald-500/15 text-emerald-400 shrink-0 py-0 text-3xs">运行中</Badge>
            ) : null}

            {session?.queued && session.queued > 0 ? (
              <Badge className="bg-amber-500/15 text-amber-400 shrink-0 py-0 text-3xs">排队 {session.queued}</Badge>
            ) : null}

            {session?.from?.channel ? (
              <span className="rounded bg-card px-1.5 py-0.5 text-3xs text-muted border border-border shrink-0">
                {originChannelLabel(session.from.channel)} · {originKindLabel(session.from.kind)}
              </span>
            ) : null}

            {session?.app ? (
              <span className="rounded bg-card px-1.5 py-0.5 text-3xs text-muted border border-border shrink-0">
                {session.app.name}
              </span>
            ) : null}

            {session?.currentId ? (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(session.currentId!);
                  toast.success("已复制会话 ID");
                }}
                className="hidden xl:inline-flex items-center gap-1 rounded bg-card px-1.5 py-0.5 text-3xs font-mono text-muted hover:text-foreground border border-border shrink-0 transition"
                title={`会话 ID: ${session.currentId} (点击复制)`}
              >
                <Hash className="size-2.5 text-emerald-400" />
                <span className="truncate max-w-[100px]">{session.currentId}</span>
                <Copy className="size-2.5" />
              </button>
            ) : null}
          </div>

          {/* Time & Workspace Selector */}
          <div className="hidden items-center gap-2.5 md:flex border-l border-border/60 pl-3 min-w-0 flex-1">
            <span className="text-muted text-xs shrink-0 font-medium">工作区:</span>
            <NativeSelect
              className="h-7 text-xs bg-card py-0 px-2.5 w-auto min-w-[140px] max-w-[280px] shrink-0"
              value={workspaceId}
              onChange={(e) => void mountWorkspace(e.target.value)}
              aria-label="挂载工作区"
            >
              {workspaces.workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                  {ws.id === workspaces.defaultId ? " (默认)" : ""}
                </option>
              ))}
            </NativeSelect>

            {currentWs ? (
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <code
                  className="flex-1 min-w-0 text-2xs font-mono text-muted/90 bg-black/40 px-2 py-0.5 rounded border border-border/40 truncate select-all"
                  title={currentWs.path}
                >
                  {currentWs.path}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(currentWs.path);
                    toast.success("已复制工作区路径");
                  }}
                  className="rounded p-1 text-muted/60 hover:text-foreground hover:bg-card shrink-0 transition"
                  title="复制工作区路径"
                >
                  <Copy className="size-3" />
                </button>
              </div>
            ) : null}

            {/* Time ago badge in header */}
            {session?.updatedAt || session?.createdAt ? (
              <span className="text-2xs text-muted/60 font-mono shrink-0 hidden lg:inline">
                活跃: {formatTimeAgo(session.updatedAt || session.createdAt)}
              </span>
            ) : null}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            onClick={toggleSessionMode}
            title={session?.mode === "remediation" ? "当前为处置模式（允许写入）。点击切换至排查只读模式" : "当前为排查模式（默认只读）。点击切换至处置模式"}
            className={`h-7 text-xs px-2 gap-1.5 font-medium border ${
              session?.mode === "remediation"
                ? "text-amber-400 bg-amber-500/10 border-amber-500/30 hover:bg-amber-500/20"
                : "text-emerald-400 bg-emerald-500/10 border-emerald-500/30 hover:bg-emerald-500/20"
            }`}
          >
            {session?.mode === "remediation" ? (
              <>
                <Zap className="size-3" />
                <span>处置模式 (可写)</span>
              </>
            ) : (
              <>
                <Shield className="size-3" />
                <span>排查模式 (只读)</span>
              </>
            )}
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={handleRollbackTurn}
            title="回退上一步排查推演，恢复至上一决策节点"
            className="h-7 text-xs px-2 gap-1 text-muted hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            <span className="hidden lg:inline">回退上步</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={reloadLive}
            title="丢弃内存中的 Live 实例"
            className="h-7 text-xs px-2 gap-1 text-muted hover:text-foreground"
          >
            <RefreshCw className="size-3" />
            <span className="hidden md:inline">重载 Live</span>
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={startNewSession}
            title="开启全新分支会话"
            className="h-7 text-xs px-2 gap-1 text-muted hover:text-foreground"
          >
            <Plus className="size-3" />
            <span className="hidden md:inline">新分支</span>
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={exportMarkdown}
            title="导出当前会话为 Markdown 文件"
            className="h-7 text-xs px-2 gap-1 text-muted hover:text-foreground"
          >
            <Download className="size-3" />
            <span className="hidden lg:inline">导出 MD</span>
          </Button>

          <Button
            variant={inspectorOpen ? "default" : "secondary"}
            size="sm"
            onClick={toggleInspector}
            title="展开/折叠右侧检查器"
            className="h-7 text-xs px-2 gap-1"
          >
            <PanelRight className="size-3" />
            <span className="hidden sm:inline">检查器</span>
          </Button>
        </div>
      </header>

      {/* Messages Thread */}
      <div
        ref={threadRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8"
      >
        <div className="mx-auto max-w-4xl space-y-4">
          {messages.length === 0 && !streamText ? (
            <div className="py-24 text-center">
              <div className="text-base font-semibold text-foreground/80 mb-1">
                Circle Operator Workspace
              </div>
              <p className="text-xs text-muted max-w-sm mx-auto">
                向 Circle 提问、下达任务或审查 Agent 执行过程。支持命令执行、文件改动与 Diff 查看。
              </p>
            </div>
          ) : null}

          {messages.map((turn, i) => (
            <ChatMessage key={turn.timestamp || i} turn={turn} onInspect={handleInspect} />
          ))}

          {/* Realtime Streaming Bubble */}
          {runningKey === currentKey ? (
            <ChatMessage
              key="live-stream-turn"
              turn={{
                role: "assistant",
                text: streamText ?? "",
                timestamp: new Date().toISOString(),
              }}
              isStreaming={true}
            />
          ) : null}
        </div>
      </div>

      {/* Floating Scroll to Bottom Button */}
      {showScrollBottom ? (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-24 right-8 flex size-8 items-center justify-center rounded-full bg-card border border-border shadow-md hover:bg-white/10 text-muted transition"
          title="回到底部"
        >
          <ArrowDown className="size-4" />
        </button>
      ) : null}

      {/* Composer Input */}
      <footer className="p-4 pt-1">
        <Composer
          busy={busy}
          onSend={(p) => void handleSend(p)}
          onCancel={() => void cancelTurn()}
          onSlashCommand={handleSlashCommand}
        />
      </footer>
    </section>
  );
}
