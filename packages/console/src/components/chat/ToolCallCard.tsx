import { useState } from "react";
import { CheckCircle2, ChevronRight, FileCode, FileText, Loader2, Terminal, XCircle } from "lucide-react";
import type { HistoryToolCall } from "@/lib/workspaces";
import { DiffViewer } from "./DiffViewer";

export function ToolCallCard({ tool }: { tool: HistoryToolCall }) {
  const [open, setOpen] = useState(tool.status === "error");

  const isBash = tool.name === "bash";
  const isEdit = tool.name === "edit" || tool.name === "write";
  const isRead = tool.name === "read";

  const bashCmd = isBash ? String(tool.args?.command ?? "") : "";
  const filePath = String(tool.args?.path ?? tool.args?.file ?? tool.args?.filePath ?? "");

  const statusIcon =
    tool.status === "running" ? (
      <Loader2 className="size-3.5 animate-spin text-amber-400" />
    ) : tool.status === "error" ? (
      <XCircle className="size-3.5 text-rose-400" />
    ) : (
      <CheckCircle2 className="size-3.5 text-emerald-400" />
    );

  const titleText = isBash
    ? `bash: ${bashCmd.slice(0, 40)}${bashCmd.length > 40 ? "…" : ""}`
    : isEdit
    ? `${tool.name}: ${filePath}`
    : isRead
    ? `read: ${filePath}`
    : tool.name;

  return (
    <div className="my-2 overflow-hidden rounded-md border border-border/60 bg-[#121212] font-mono text-xs shadow-xs">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between border-b border-border/30 bg-card/50 px-3 py-2 text-left hover:bg-card"
      >
        <div className="flex items-center gap-2 min-w-0">
          {statusIcon}
          {isBash ? (
            <Terminal className="size-3.5 text-muted shrink-0" />
          ) : isEdit ? (
            <FileCode className="size-3.5 text-muted shrink-0" />
          ) : isRead ? (
            <FileText className="size-3.5 text-muted shrink-0" />
          ) : null}
          <span className="truncate font-semibold text-foreground/90">{titleText}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-muted/70 text-[11px]">
          <span className="uppercase text-[10px] tracking-wide">{tool.status}</span>
          <ChevronRight className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
        </div>
      </button>

      {open ? (
        <div className="p-3 text-xs space-y-2 bg-black/30">
          {isBash && bashCmd ? (
            <div className="rounded bg-black/60 p-2 font-mono text-emerald-400 border border-border/30">
              <span className="text-muted/60 select-none mr-2">$</span>
              {bashCmd}
            </div>
          ) : null}

          {isEdit && tool.args?.diff ? (
            <DiffViewer diffText={String(tool.args.diff)} filePath={filePath} />
          ) : isEdit && (tool.args?.oldText || tool.args?.newText) ? (
            <DiffViewer
              oldText={String(tool.args.oldText ?? "")}
              newText={String(tool.args.newText ?? "")}
              filePath={filePath}
            />
          ) : (
            <>
              {tool.args && Object.keys(tool.args).length > 0 && !isBash ? (
                <div>
                  <div className="text-[11px] text-muted mb-1 font-sans">Parameters:</div>
                  <pre className="max-h-40 overflow-auto rounded bg-card/40 p-2 text-[11px] text-muted/90">
                    {JSON.stringify(tool.args, null, 2)}
                  </pre>
                </div>
              ) : null}

              {tool.result !== undefined ? (
                <div>
                  <div className="text-[11px] text-muted mb-1 font-sans">Output / Result:</div>
                  <pre className="max-h-60 overflow-auto rounded bg-card/60 p-2 font-mono text-[11px] text-foreground/80 whitespace-pre-wrap border border-border/30">
                    {typeof tool.result === "string" ? tool.result : JSON.stringify(tool.result, null, 2)}
                  </pre>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
