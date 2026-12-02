import type { View } from "@/nav";

export const VIEWS: readonly View[] = ["chat", "workspaces", "jobs", "tasks", "pi", "settings", "logs"];

export interface Route {
  view: View;
  /** Session key, only meaningful on `#/chat/<key>`. */
  key?: string;
}

const DEFAULT_VIEW: View = "chat";

/**
 * `#/chat/<encoded key>` → { view: "chat", key }
 * `#/settings`          → { view: "settings" }
 * Anything unrecognised falls back to the chat view.
 */
export function parseHash(hash: string): Route {
  const path = hash.replace(/^#\/?/, "");
  const [head, ...rest] = path.split("/");
  if (!(VIEWS as readonly string[]).includes(head)) return { view: DEFAULT_VIEW };
  const view = head as View;
  if (view !== "chat") return { view };

  const raw = rest.join("/");
  if (!raw) return { view };
  try {
    const key = decodeURIComponent(raw).trim();
    return key ? { view, key } : { view };
  } catch {
    // Malformed percent-encoding: keep the view, drop the key.
    return { view };
  }
}

export function routeHash(view: View, key?: string): string {
  if (view !== "chat") return `#/${view}`;
  return key ? `#/chat/${encodeURIComponent(key)}` : "#/chat";
}

/** Push a history entry so the browser back/forward buttons walk the views. */
export function pushRoute(view: View, key?: string): void {
  const next = routeHash(view, key);
  // Assigning the hash it already has is a no-op, so callers need no guard.
  if (window.location.hash !== next) window.location.hash = next;
}

/** Rewrite the URL in place, without adding a history entry (inferred defaults). */
export function replaceRoute(view: View, key?: string): void {
  const next = routeHash(view, key);
  if (window.location.hash === next) return;
  window.history.replaceState(null, "", next);
}
