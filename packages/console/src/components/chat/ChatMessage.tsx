import { memo } from "react";
import { Bot, PanelRight, User } from "lucide-react";
import type { HistoryTurn } from "@/lib/workspaces";
import { MarkdownContent } from "./MarkdownContent";
import { ThinkingBlock } from "./ThinkingBlock";
import { ToolCallCard } from "./ToolCallCard";

interface ChatMessageProps {
  turn: HistoryTurn;
  isStreaming?: boolean;
  onInspect?: (turn: HistoryTurn) => void;
}

/** Memoized: a streaming delta re-renders the live bubble, not the history. */
export const ChatMessage = memo(function ChatMessage({ turn, isStreaming, onInspect }: ChatMessageProps) {
  const isUser = turn.role === "user";

  if (isUser) {
    return (
      <div className="group relative flex gap-3 py-3">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-card border border-border text-muted">
          <User className="size-4 text-muted/80" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-semibold text-foreground/90">Operator</span>
            {turn.timestamp ? (
              <span className="text-[10px] text-muted/60">
                {new Date(turn.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            ) : null}
          </div>
          {turn.text ? (
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              {turn.text}
            </div>
          ) : null}
          {turn.images && turn.images.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {turn.images.map((img, idx) => {
                const src = img.data.startsWith("http") || img.data.startsWith("data:")
                  ? img.data
                  : `data:${img.mimeType};base64,${img.data}`;
                return (
                  <a
                    key={idx}
                    href={src}
                    target="_blank"
                    rel="noreferrer"
                    className="group relative block overflow-hidden rounded-lg border border-border/70 bg-black/40 transition hover:border-emerald-500/60 shadow-sm"
                    title="点击在新窗口查看大图"
                  >
                    <img
                      src={src}
                      alt={`用户上传图片 ${idx + 1}`}
                      className="max-h-52 max-w-xs object-contain"
                      loading="lazy"
                    />
                  </a>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const hasTools = turn.tools && turn.tools.length > 0;
  const hasThought = Boolean(turn.thought);

  return (
    <div className="group relative flex gap-3 py-3">
      <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-950/60 border border-emerald-500/30 text-emerald-400">
        <Bot className="size-4" />
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-emerald-400">Circle</span>
            {turn.model ? (
              <span
                className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[9px] text-muted/80 border border-border/40"
                title={`执行模型: ${turn.provider ? turn.provider + "/" : ""}${turn.model}`}
              >
                {turn.provider ? `${turn.provider}/${turn.model}` : turn.model}
              </span>
            ) : null}
            {turn.timestamp ? (
              <span className="text-[10px] text-muted/60">
                {new Date(turn.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </span>
            ) : null}
            {isStreaming ? (
              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400">
                <span className="size-1.5 rounded-full bg-emerald-400 animate-ping" />
                生成中…
              </span>
            ) : null}
          </div>

          {(hasTools || hasThought) && onInspect ? (
            <button
              type="button"
              onClick={() => onInspect(turn)}
              className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted hover:text-foreground hover:bg-card border border-transparent hover:border-border"
              title="在检查面板查看详细工具与上下文"
            >
              <PanelRight className="size-3" />
              <span>检查</span>
            </button>
          ) : null}
        </div>

        {/* Thought Chain */}
        {hasThought ? <ThinkingBlock thought={turn.thought!} isStreaming={isStreaming && !turn.text} /> : null}

        {/* Tool Executions */}
        {hasTools ? (
          <div className="space-y-1.5 my-2">
            {turn.tools!.map((tool, idx) => (
              <ToolCallCard key={tool.id || idx} tool={tool} />
            ))}
          </div>
        ) : null}

        {/* Main Text Content */}
        {turn.text ? (
          <MarkdownContent content={turn.text} />
        ) : isStreaming ? (
          <div className="flex items-center gap-1.5 text-xs text-muted py-1">
            <span className="size-1.5 rounded-full bg-emerald-400 animate-bounce" />
            <span className="size-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.2s]" />
            <span className="size-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.4s]" />
          </div>
        ) : null}
      </div>
    </div>
  );
});
