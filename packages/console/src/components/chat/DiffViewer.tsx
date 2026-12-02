import { useMemo, useState } from "react";
import { diffLines } from "diff";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

interface DiffViewerProps {
  oldText?: string;
  newText?: string;
  diffText?: string;
  filePath?: string;
}

interface DiffLine {
  value: string;
  added?: boolean;
  removed?: boolean;
}

export function DiffViewer({ oldText = "", newText = "", diffText, filePath }: DiffViewerProps) {
  const [copied, setCopied] = useState(false);

  const changes = useMemo<DiffLine[]>(() => {
    if (diffText) {
      const lines = diffText.split("\n");
      return lines.map((l) => ({
        value: l + "\n",
        added: l.startsWith("+"),
        removed: l.startsWith("-"),
      }));
    }
    return diffLines(oldText, newText).map((c) => ({
      value: c.value,
      added: c.added,
      removed: c.removed,
    }));
  }, [oldText, newText, diffText]);

  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const c of changes) {
      const count = c.value.split("\n").filter(Boolean).length;
      if (c.added) added += count;
      if (c.removed) removed += count;
    }
    return { added, removed };
  }, [changes]);

  async function copyDiff() {
    const raw = diffText || changes.map((c) => (c.added ? "+ " : c.removed ? "- " : "  ") + c.value).join("");
    try {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      toast.success("已复制 Diff");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("复制失败");
    }
  }

  return (
    <div className="overflow-hidden rounded-md border border-border/60 bg-[#0d0d0d] font-mono text-xs">
      <div className="flex items-center justify-between border-b border-border/40 bg-card/40 px-3 py-1.5 text-[11px] text-muted">
        <div className="flex items-center gap-2">
          {filePath ? <span className="font-semibold text-foreground/90">{filePath}</span> : <span>Diff</span>}
          <div className="flex items-center gap-1.5 text-[10px]">
            {stats.added > 0 ? <span className="text-emerald-400 font-medium">+{stats.added}</span> : null}
            {stats.removed > 0 ? <span className="text-rose-400 font-medium">-{stats.removed}</span> : null}
          </div>
        </div>
        <button
          type="button"
          onClick={copyDiff}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted transition hover:bg-border/40 hover:text-foreground"
        >
          {copied ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>

      <div className="max-h-[400px] overflow-auto py-1">
        {changes.map((part, index) => {
          const bg = part.added
            ? "bg-emerald-950/30 text-emerald-300"
            : part.removed
            ? "bg-rose-950/30 text-rose-300"
            : "text-muted/80";
          const sign = part.added ? "+" : part.removed ? "-" : " ";

          return (
            <div key={index} className={`flex px-3 py-0.5 leading-tight hover:bg-white/5 ${bg}`}>
              <span className="w-5 select-none text-muted/40 text-center font-bold">{sign}</span>
              <pre className="flex-1 whitespace-pre-wrap break-all font-mono">{part.value}</pre>
            </div>
          );
        })}
      </div>
    </div>
  );
}
