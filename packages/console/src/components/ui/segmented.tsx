import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One option in a Segmented. `icon` renders before the label, `badge` after
 * it, so a tab can carry a count or a status glyph without reimplementing the
 * button chrome.
 */
export type Segment<T extends string | number> = {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
};

/**
 * The pill-shaped switcher used for view tabs and filter rows. `sm` is the
 * compact size for toolbars, `md` for page-level tabs.
 */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  size = "sm",
  className,
}: {
  value: T;
  options: ReadonlyArray<Segment<T>>;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex w-fit rounded-md border border-border/80 bg-card p-0.5",
        size === "md" ? "text-sm" : "text-xs",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              "flex items-center gap-1.5 rounded transition",
              size === "md" ? "px-3 py-1" : "px-2.5 py-1",
              active
                ? "bg-white/10 font-medium text-foreground"
                : "text-muted hover:text-foreground",
            )}
          >
            {option.icon}
            {option.label}
            {option.badge}
          </button>
        );
      })}
    </div>
  );
}
