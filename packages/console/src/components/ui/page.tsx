import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

type PageProps = HTMLAttributes<HTMLDivElement> & {
  /**
   * Page width constraint:
   * - "full": (default) uses the full main stage without artificial constraints.
   * - "xl": generous 1280px max-width with mx-auto.
   * - "md": legacy narrow 768px max-width.
   */
  width?: "md" | "lg" | "xl" | "full";
};

export function Page({ className, width = "full", ...props }: PageProps) {
  return (
    <div
      className={cn(
        "w-full flex-1 overflow-auto px-6 py-6 lg:px-10 lg:py-8",
        width === "full"
          ? "max-w-none"
          : width === "xl"
          ? "mx-auto max-w-7xl"
          : width === "lg"
          ? "mx-auto max-w-5xl"
          : "mx-auto max-w-3xl",
        className,
      )}
      {...props}
    />
  );
}

export function PageTitle({ children }: { children: string }) {
  return <h1 className="text-xl font-semibold tracking-tight">{children}</h1>;
}

export function PageLede({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 mb-6 text-sm text-muted">{children}</p>;
}
