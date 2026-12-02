import { X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

function splitTokens(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function TagInput({
  value,
  onChange,
  placeholder,
  "aria-label": ariaLabel,
  className,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  "aria-label"?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState("");

  function add(raw: string) {
    const next = [...value];
    for (const token of splitTokens(raw)) {
      if (!next.includes(token)) next.push(token);
    }
    if (next.length !== value.length) onChange(next);
    setDraft("");
  }

  function remove(token: string) {
    onChange(value.filter((t) => t !== token));
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === "," || e.key === "，") {
      e.preventDefault();
      if (draft.trim()) add(draft);
      return;
    }
    if (e.key === "Backspace" && !draft && value.length) {
      e.preventDefault();
      onChange(value.slice(0, -1));
    }
  }

  return (
    <div
      className={cn(
        "flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-md border border-border bg-sidebar px-2 py-1.5",
        "focus-within:border-accent",
        className,
      )}
    >
      {value.map((token) => (
        <span
          key={token}
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-card py-0.5 pl-2 pr-1 text-xs text-foreground"
        >
          <span className="truncate">{token}</span>
          <button
            type="button"
            className="grid size-4 shrink-0 place-items-center rounded-full text-muted hover:bg-border hover:text-foreground"
            onClick={() => remove(token)}
            aria-label={`移除 ${token}`}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        value={draft}
        aria-label={ariaLabel}
        placeholder={value.length ? "" : placeholder}
        onChange={(e) => {
          const next = e.target.value;
          if (/[,，]/.test(next)) add(next);
          else setDraft(next);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (draft.trim()) add(draft);
        }}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (!/[,，\s]/.test(text)) return;
          e.preventDefault();
          add(`${draft}${text}`);
        }}
        className="min-w-[8rem] flex-1 bg-transparent py-0.5 text-sm text-foreground outline-none placeholder:text-muted"
      />
    </div>
  );
}
