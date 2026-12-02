import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { Toaster } from "sonner";
import { ActivityBar } from "@/components/layout/ActivityBar";
import { Sidebar } from "@/components/layout/Sidebar";
import { InspectorPanel } from "@/components/inspector/InspectorPanel";
import { ChatView } from "@/views/ChatView";
import { JobsView } from "@/views/JobsView";
import { TasksView } from "@/views/TasksView";
import { LogsView } from "@/views/LogsView";
import { PiView } from "@/views/PiView";
import { SettingsView } from "@/views/SettingsView";
import { WorkspacesView } from "@/views/WorkspacesView";
import { useConsoleStore } from "@/store/useConsoleStore";
import { useHashRoute } from "@/lib/useHashRoute";

export default function App() {
  const { view, init, refreshStatus } = useConsoleStore(
    useShallow((s) => ({ view: s.view, init: s.init, refreshStatus: s.refreshStatus })),
  );
  useHashRoute();

  useEffect(() => {
    const cleanup = init();
    return () => cleanup();
  }, [init]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground antialiased font-sans">
      {/* Fixed 48px Activity Bar */}
      <ActivityBar />

      {/* Unified Sessions & Chats Sidebar (only for Chat view) */}
      {view === "chat" ? <Sidebar /> : null}

      {/* Main Stage */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {view === "chat" ? <ChatView /> : null}
        {view === "workspaces" ? <WorkspacesView /> : null}
        {view === "jobs" ? <JobsView /> : null}
        {view === "tasks" ? <TasksView /> : null}
        {view === "pi" ? <PiView /> : null}
        {view === "settings" ? <SettingsView onSaved={() => void refreshStatus()} /> : null}
        {view === "logs" ? <LogsView /> : null}
      </main>

      {/* Collapsible 320px Inspector Panel */}
      <InspectorPanel />

      <Toaster theme="dark" richColors position="bottom-right" />
    </div>
  );
}
