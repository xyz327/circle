import { useState } from "react";
import { ChevronRight, Sparkles } from "lucide-react";

interface ThinkingBlockProps {
  thought: string;
  isStreaming?: boolean;
}

export function ThinkingBlock({ thought, isStreaming }: ThinkingBlockProps) {
  const [open, setOpen] = useState(Boolean(isStreaming));

  if (!thought) return null;

  return (
    <div className="my-2 rounded-md border border-border/40 bg-card/40 transition-colors">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-muted hover:text-foreground"
      >
        <div className="flex items-center gap-1.5 font-medium">
          <Sparkles className={`size-3.5 ${isStreaming ? "animate-pulse text-amber-400" : "text-muted"}`} />
          <span>{isStreaming ? "正在思考中…" : "思考过程"}</span>
        </div>
        <div className="flex items-center gap-1 text-[11px] text-muted/70">
          <span>{open ? "收起" : "展开"}</span>
          <ChevronRight className={`size-3.5 transition-transform duration-200 ${open ? "rotate-90" : ""}`} />
        </div>
      </button>

      {open ? (
        <div className="border-t border-border/30 px-3.5 py-2.5 text-xs text-muted/90 leading-relaxed whitespace-pre-wrap font-mono bg-black/20">
          {thought}
        </div>
      ) : null}
    </div>
  );
}
