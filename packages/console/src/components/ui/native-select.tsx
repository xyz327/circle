import type { SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function NativeSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "h-9 w-full rounded-md border border-border bg-sidebar px-3 text-sm text-foreground outline-none focus:border-accent",
        className,
      )}
      {...props}
    />
  );
}
