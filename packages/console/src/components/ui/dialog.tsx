import { Close, Content, Description, Overlay, Portal, Root, Title } from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Root open={open} onOpenChange={onOpenChange}>
      <Portal>
        <Overlay className="fixed inset-0 z-50 bg-black/60" />
        <Content className="fixed top-1/2 left-1/2 z-50 w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-card p-5 shadow-lg">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <Title className="text-sm font-medium">{title}</Title>
              {description ? <Description className="mt-1 text-xs text-muted">{description}</Description> : null}
            </div>
            <Close
              aria-label="关闭"
              className="rounded p-1 text-muted hover:bg-white/10 hover:text-foreground"
            >
              <X className="size-4" />
            </Close>
          </div>
          {children}
        </Content>
      </Portal>
    </Root>
  );
}
