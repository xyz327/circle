import { create } from "zustand";
import { rpc } from "@/lib/rpc";
import { sse } from "@/lib/sse";
import { type Route, parseHash, pushRoute, replaceRoute } from "@/lib/hashRoute";
import type { View } from "@/nav";
import type { HistoryTurn, SessionRow, WorkspaceCatalog } from "@/lib/workspaces";

/** Session the Console opens on when the URL does not name one. */
const DEFAULT_KEY = "p2p_stdio";

// The URL is the source of truth for the initial view/session, so a refresh or
// a shared deep link lands on the same place.
const initialRoute: Route = typeof window === "undefined" ? { view: "chat" } : parseHash(window.location.hash);

// Polling re-fetches the same lists every few seconds. Keeping the previous
// references when nothing changed stops every subscriber re-rendering on a tick.
let lastSessionsSig = "";
let lastStatusSig = "";

export interface ConsoleStatus {
  configured?: boolean;
  active: number;
  label: string;
  apps: Array<{ id: string; name: string; state: string }>;
  chatKey?: string;
}

export interface PiModelInfo {
  provider: string;
  id: string;
  name?: string;
  reasoning?: boolean;
  contextWindow?: number;
}

interface ConsoleState {
  view: View;
  currentKey: string;
  sessions: SessionRow[];
  workspaces: WorkspaceCatalog;
  status: ConsoleStatus;
  sidebarCollapsed: boolean;
  inspectorOpen: boolean;
  inspectingTurn: HistoryTurn | null;
  sessionMessages: HistoryTurn[];
  threadContext: import("@/lib/workspaces").ThreadContext | null;

  availableModels: PiModelInfo[];
  defaultProvider: string;
  defaultModel: string;
  loadingModels: boolean;

  setView: (view: View) => void;
  setCurrentKey: (key: string) => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleInspector: () => void;
  setInspectorOpen: (open: boolean) => void;
  setInspectingTurn: (turn: HistoryTurn | null) => void;
  setSessionMessages: (messages: HistoryTurn[]) => void;
  setThreadContext: (context: import("@/lib/workspaces").ThreadContext | null) => void;
  /** Apply a route parsed from the address bar (hashchange / deep link). */
  applyRoute: (route: Route) => void;

  refreshSessions: () => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  refreshModels: () => Promise<void>;
  init: () => () => void;
}

export const useConsoleStore = create<ConsoleState>((set, get) => ({
  view: initialRoute.view,
  currentKey: initialRoute.key ?? DEFAULT_KEY,
  sessions: [],
  workspaces: { defaultId: "home", workspaces: [] },
  status: { active: 0, label: "…", apps: [] },
  sidebarCollapsed: false,
  inspectorOpen: false,
  inspectingTurn: null,
  sessionMessages: [],
  threadContext: null,

  availableModels: [],
  defaultProvider: "",
  defaultModel: "",
  loadingModels: false,

  setView: (view) => {
    set({ view });
    pushRoute(view, get().currentKey);
  },
  setCurrentKey: (currentKey) => {
    set({ currentKey, sessionMessages: [], threadContext: null, inspectingTurn: null });
    pushRoute("chat", currentKey);
  },
  applyRoute: (route) => {
    const s = get();
    const key = route.key;
    if (key !== undefined && key !== s.currentKey) {
      // A different Session: clear the previous transcript so no stale turns flash up.
      set({ view: route.view, currentKey: key, sessionMessages: [], threadContext: null, inspectingTurn: null });
      return;
    }
    if (s.view !== route.view) set({ view: route.view });
    // A bare `#/chat` keeps the current Session; put its key back in the URL.
    if (route.view === "chat" && key === undefined && s.currentKey) replaceRoute("chat", s.currentKey);
  },
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setInspectingTurn: (inspectingTurn) => set({ inspectingTurn }),
  setSessionMessages: (sessionMessages) => set({ sessionMessages }),
  setThreadContext: (threadContext) => set({ threadContext }),

  refreshSessions: async () => {
    const res = await rpc<SessionRow[]>("sessions");
    if (!res.ok || !Array.isArray(res.result)) return;
    const sig = JSON.stringify(res.result);
    if (sig === lastSessionsSig) return;
    lastSessionsSig = sig;
    set({ sessions: res.result });
  },

  refreshWorkspaces: async () => {
    const res = await rpc<WorkspaceCatalog>("workspaces.get");
    if (res.ok && res.result) {
      set({ workspaces: res.result });
    }
  },

  refreshModels: async () => {
    set({ loadingModels: true });
    try {
      const res = await rpc<{
        availableModels?: PiModelInfo[];
        defaultProvider?: string;
        defaultModel?: string;
      }>("pi.get");
      if (res.ok && res.result) {
        set({
          availableModels: res.result.availableModels ?? [],
          defaultProvider: res.result.defaultProvider ?? "",
          defaultModel: res.result.defaultModel ?? "",
        });
      }
    } finally {
      set({ loadingModels: false });
    }
  },

  refreshStatus: async () => {
    try {
      const res = await rpc<{
        configured?: boolean;
        active?: number;
        chatKey?: string;
        feishuApps?: Array<{ id: string; name: string; state: string }>;
      }>("status");
      if (!res.ok || !res.result) return;
      const r = res.result;
      const apps = Array.isArray(r.feishuApps) ? r.feishuApps : [];
      const connected = apps.filter((app) => app.state === "connected").length;
      const label =
        apps.length === 0
          ? r.configured
            ? "Feishu down"
            : "Not configured"
          : `${connected}/${apps.length} connected`;

      const nextStatus: ConsoleStatus = {
        configured: r.configured,
        active: Number(r.active) || 0,
        label,
        apps,
        chatKey: r.chatKey,
      };
      const sig = JSON.stringify(nextStatus);
      if (sig !== lastStatusSig) {
        lastStatusSig = sig;
        set({ status: nextStatus });
      }

      if (get().currentKey === DEFAULT_KEY && r.chatKey) {
        set({ currentKey: r.chatKey });
        replaceRoute(get().view, r.chatKey);
      }
    } catch {
      /* ignore */
    }
  },

  init: () => {
    void get().refreshStatus();
    void get().refreshSessions();
    void get().refreshWorkspaces();
    void get().refreshModels();

    const unsubSessionUpdate = sse.subscribe("session.update", () => {
      void get().refreshSessions();
      void get().refreshStatus();
    });

    const unsubStream = sse.subscribe("stdio.stream", (data: { type?: string }) => {
      // Deltas arrive several times per second; only a finished turn changes the list.
      if (data?.type === "finish") void get().refreshSessions();
    });

    const timer = setInterval(() => {
      void get().refreshStatus();
      void get().refreshSessions();
    }, 5000);

    return () => {
      unsubSessionUpdate();
      unsubStream();
      clearInterval(timer);
    };
  },
}));
