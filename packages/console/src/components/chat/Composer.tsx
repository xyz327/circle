import { useEffect, useRef, useState } from "react";
import { ArrowUp, CornerDownLeft, Square } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ComposerProps {
  busy: boolean;
  onSend: (text: string) => void;
  onCancel: () => void;
  onSlashCommand?: (cmd: string) => void;
}

const SLASH_COMMANDS = [
  { cmd: "/new", desc: "开启全新会话分支" },
  { cmd: "/reload", desc: "丢弃内存 Live 实例并重新加载" },
  { cmd: "/clear", desc: "清空当前界面消息记录" },
];

export function Composer({ busy, onSend, onCancel, onSlashCommand }: ComposerProps) {
  const [text, setText] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [showSlash, setShowSlash] = useState(false);
  const [sendWithEnter, setSendWithEnter] = useState(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextH = Math.min(Math.max(el.scrollHeight, 40), 220);
    el.style.height = `${nextH}px`;
  }, [text]);

  // Handle slash commands popup
  useEffect(() => {
    if (text.startsWith("/") && text.length <= 8 && !text.includes(" ")) {
      setShowSlash(true);
    } else {
      setShowSlash(false);
    }
  }, [text]);

  function handleSend() {
    const trimmed = text.trim();
    if (!trimmed || busy) return;

    if (trimmed.startsWith("/") && onSlashCommand) {
      const parts = trimmed.split(" ");
      const cmd = parts[0];
      if (cmd === "/new" || cmd === "/reload" || cmd === "/clear") {
        setText("");
        onSlashCommand(trimmed);
        return;
      }
    }

    setHistory((prev) => [trimmed, ...prev.filter((p) => p !== trimmed)].slice(0, 50));
    setHistoryIndex(-1);
    setText("");
    onSend(trimmed);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Escape" && busy) {
      e.preventDefault();
      onCancel();
      return;
    }

    if (sendWithEnter) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    } else {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        handleSend();
      }
    }

    // Up arrow to recall history when input is empty
    if (e.key === "ArrowUp" && text === "" && history.length > 0) {
      e.preventDefault();
      const nextIndex = Math.min(historyIndex + 1, history.length - 1);
      setHistoryIndex(nextIndex);
      setText(history[nextIndex]);
    } else if (e.key === "ArrowDown" && historyIndex >= 0) {
      e.preventDefault();
      const nextIndex = historyIndex - 1;
      setHistoryIndex(nextIndex);
      setText(nextIndex >= 0 ? history[nextIndex] : "");
    }
  }

  function selectSlash(cmd: string) {
    setShowSlash(false);
    if (cmd === "/clear") {
      setText("");
      onSlashCommand?.(cmd);
      return;
    }
    setText(cmd + " ");
    textareaRef.current?.focus();
  }

  return (
    <div className="relative mx-auto w-full max-w-4xl">
      {/* Slash command autocomplete bubble */}
      {showSlash ? (
        <div className="absolute bottom-full mb-2 w-72 overflow-hidden rounded-lg border border-border bg-card p-1.5 shadow-xl">
          <div className="px-2 py-1 text-[11px] font-medium text-muted">快捷指令 (Slash commands)</div>
          {SLASH_COMMANDS.map((item) => (
            <button
              key={item.cmd}
              type="button"
              onClick={() => selectSlash(item.cmd)}
              className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition hover:bg-white/10"
            >
              <span className="font-mono font-semibold text-emerald-400">{item.cmd}</span>
              <span className="text-[11px] text-muted">{item.desc}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="group relative rounded-xl border border-border/80 bg-card p-2.5 shadow-lg transition-colors focus-within:border-emerald-500/60 focus-within:ring-1 focus-within:ring-emerald-500/30">
        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          placeholder="问点什么，或输入 / 唤起快捷指令…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          className="w-full resize-none bg-transparent px-2 text-sm leading-relaxed text-foreground placeholder:text-muted/60 focus:outline-hidden"
        />

        <div className="mt-1 flex items-center justify-between border-t border-border/30 pt-1.5 px-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSendWithEnter(!sendWithEnter)}
              className="flex items-center gap-1 text-[11px] text-muted/70 hover:text-muted transition"
              title="切换发送快捷键"
            >
              <CornerDownLeft className="size-3" />
              <span>{sendWithEnter ? "Enter 发送 · Shift+Enter 换行" : "Cmd/Ctrl+Enter 发送"}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {busy ? (
              <Button
                size="sm"
                variant="destructive"
                className="h-7 px-2.5 text-xs font-medium"
                onClick={onCancel}
                title="中断当前生成 (Esc)"
              >
                <Square className="size-3 fill-current mr-1" />
                停止
              </Button>
            ) : (
              <Button
                size="icon"
                disabled={!text.trim()}
                onClick={handleSend}
                className="size-7 rounded-lg"
                title={sendWithEnter ? "发送 (Enter)" : "发送 (Cmd+Enter)"}
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
