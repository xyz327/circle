import { useEffect } from "react";
import { parseHash } from "@/lib/hashRoute";
import { useConsoleStore } from "@/store/useConsoleStore";

/**
 * Mirror the address bar into the store: runs once on mount and on every
 * `hashchange` (back/forward, hand-edited URLs, deep links).
 */
export function useHashRoute(): void {
  const applyRoute = useConsoleStore((s) => s.applyRoute);

  useEffect(() => {
    const sync = () => applyRoute(parseHash(window.location.hash));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [applyRoute]);
}
