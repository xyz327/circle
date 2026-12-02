import type { TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "min-h-11 w-full resize-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted",
        className,
      )}
      {...props}
    />
  );
}
