import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  Clock,
  Cpu,
  ListTodo,
  FolderGit2,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  Settings,
  Terminal,
} from "lucide-react";
import { useConsoleStore } from "@/store/useConsoleStore";
import { sse } from "@/lib/sse";
import type { View } from "@/nav";

const NAV_ITEMS: Array<{ view: View; label: string; icon: any }> = [
  { view: "chat", label: "会话与对话 (Chats & Sessions)", icon: MessageSquare },
  { view: "workspaces", label: "工作区 (Workspaces)", icon: FolderGit2 },
  { view: "jobs", label: "定时任务 (Jobs)", icon: Clock },
  { view: "tasks", label: "修复任务 (Tasks)", icon: ListTodo },
  { view: "pi", label: "Pi 引擎 (Pi SDK)", icon: Cpu },
  { view: "settings", label: "系统配置 (Settings)", icon: Settings },
  { view: "logs", label: "实时日志 (Logs)", icon: Terminal },
];

export function ActivityBar() {
  const { view, setView, sidebarCollapsed, toggleSidebar } = useConsoleStore(
    useShallow((s) => ({
      view: s.view,
      setView: s.setView,
      sidebarCollapsed: s.sidebarCollapsed,
      toggleSidebar: s.toggleSidebar,
    })),
  );
  // Derived selectors: the poll rewrites `sessions`, but this only changes when
  // the boolean / label actually does.
  const anyRunning = useConsoleStore((s) => s.sessions.some((row) => row.running));
  const statusLabel = useConsoleStore((s) => s.status.label);
  const [sseStatus, setSseStatus] = useState(sse.getStatus());

  useEffect(() => {
    return sse.onStatusChange((s) => setSseStatus(s));
  }, []);

  return (
    <nav className="flex h-full w-12 shrink-0 flex-col items-center justify-between border-r border-border bg-[#0a0a0a] py-3 text-muted select-none">
      {/* Top Section */}
      <div className="flex flex-col items-center gap-4 w-full">
        {/* App Logo */}
        <div
          className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 font-bold text-xs ring-1 ring-emerald-500/30"
          title="Circle Operator Console"
        >
          C
        </div>

        {/* Navigation Icons */}
        <div className="flex flex-col items-center gap-1.5 w-full">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = view === item.view;
            const isChat = item.view === "chat";

            return (
              <button
                key={item.view}
                type="button"
                onClick={() => setView(item.view)}
                title={item.label}
                className={`group relative flex size-9 items-center justify-center rounded-lg transition-colors ${
                  isActive
                    ? "bg-card text-foreground text-emerald-400 shadow-xs"
                    : "hover:bg-card/60 hover:text-foreground"
                }`}
              >
                <Icon className="size-4.5" />

                {/* Left active line */}
                {isActive ? (
                  <span className="absolute left-0 h-4 w-0.5 rounded-r bg-emerald-400" />
                ) : null}

                {/* Badge for Chat if any session is running */}
                {isChat && anyRunning ? (
                  <span className="absolute top-1 right-1 size-2 rounded-full bg-emerald-400 animate-pulse ring-2 ring-background" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Section */}
      <div className="flex flex-col items-center gap-3 w-full">
        {/* Sidebar Toggle (Only relevant in Chat view) */}
        {view === "chat" ? (
          <button
            type="button"
            onClick={toggleSidebar}
            title={sidebarCollapsed ? "展开会话列表" : "折叠会话列表"}
            className="flex size-8 items-center justify-center rounded-lg hover:bg-card/60 hover:text-foreground transition"
          >
            {sidebarCollapsed ? <PanelLeft className="size-4" /> : <PanelLeftClose className="size-4" />}
          </button>
        ) : null}

        {/* SSE Connection Status Dot */}
        <div
          className="flex size-8 items-center justify-center"
          title={`SSE: ${sseStatus} · ${statusLabel}`}
        >
          <span
            className={`size-2.5 rounded-full ring-2 ring-black/40 ${
              sseStatus === "connected"
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]"
                : sseStatus === "connecting"
                ? "bg-amber-400 animate-pulse"
                : "bg-rose-500"
            }`}
          />
        </div>
      </div>
    </nav>
  );
}
