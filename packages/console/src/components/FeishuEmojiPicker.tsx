import { Ban } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { FEISHU_EMOJIS, feishuEmoji } from "@/lib/feishu-emojis";

export function FeishuEmojiPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState({ top: 0, left: 0, width: 0 });
  const trigger = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const current = feishuEmoji(value);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return FEISHU_EMOJIS;
    return FEISHU_EMOJIS.filter((e) => e.type.toLowerCase().includes(needle));
  }, [q]);

  function close() {
    setOpen(false);
    setQ("");
  }

  function place(): boolean {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return false;
    if (r.bottom < 8 || r.top > window.innerHeight - 8) return false;
    const width = Math.max(r.width, 288);
    const panelH = 280;
    const below = window.innerHeight - r.bottom;
    const top = below < panelH && r.top > panelH ? r.top - panelH - 6 : r.bottom + 6;
    setPos({ top, left: r.left, width });
    return true;
  }

  function toggle() {
    if (open) {
      close();
      return;
    }
    if (!place()) return;
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onDoc = (ev: MouseEvent) => {
      const t = ev.target as Node;
      if (trigger.current?.contains(t) || panel.current?.contains(t)) return;
      close();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") close();
    };
    const onScroll = (ev: Event) => {
      const t = ev.target;
      if (t instanceof Node && panel.current?.contains(t)) return;
      if (!place()) close();
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  function pick(next: string) {
    onChange(next);
    close();
  }

  return (
    <div ref={trigger}>
      <Button
        type="button"
        variant="secondary"
        className="h-10 w-full justify-start gap-2.5 px-2.5 font-normal"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        {current ? (
          <img src={current.src} alt="" className="size-6 object-contain" />
        ) : (
          <Ban className="size-4 text-muted" />
        )}
        <span className={cn("truncate", value ? "text-foreground" : "text-muted")}>
          {value || "不发表情"}
        </span>
      </Button>
      {open
        ? createPortal(
            <div
              ref={panel}
              role="dialog"
              aria-label="选择飞书表情"
              className="fixed z-50 rounded-lg border border-border bg-sidebar p-2 shadow-lg"
              style={{ top: pos.top, left: pos.left, width: pos.width }}
            >
              <Input
                autoFocus
                value={q}
                placeholder="搜索 emoji_type，例如 OnIt"
                onChange={(e) => setQ(e.target.value)}
                className="mb-2 h-8"
              />
              <button
                type="button"
                className={cn(
                  "mb-2 flex h-8 items-center gap-2 rounded-md px-2 text-xs hover:bg-card",
                  !value ? "bg-card text-foreground" : "text-muted",
                )}
                onClick={() => pick("")}
              >
                <Ban className="size-3.5" />
                不发表情
              </button>
              <div className="grid max-h-56 grid-cols-8 gap-0.5 overflow-auto">
                {filtered.map((e) => (
                  <button
                    key={e.type}
                    type="button"
                    title={e.type}
                    className={cn(
                      "grid aspect-square place-items-center rounded-md p-1 hover:bg-card",
                      e.type === value && "bg-card ring-1 ring-accent",
                    )}
                    onClick={() => pick(e.type)}
                  >
                    <img src={e.src} alt={e.type} className="size-6 object-contain" />
                  </button>
                ))}
              </div>
              {filtered.length === 0 ? (
                <p className="px-1 py-3 text-center text-xs text-muted">没有匹配的表情</p>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
