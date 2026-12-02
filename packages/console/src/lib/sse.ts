type EventHandler = (data: any) => void;
type ConnectionStatus = "connected" | "connecting" | "disconnected";

class SseManager {
  private es: EventSource | null = null;
  private listeners = new Map<string, Set<EventHandler>>();
  private statusListeners = new Set<(status: ConnectionStatus) => void>();
  private status: ConnectionStatus = "disconnected";
  private reconnectTimer: any = null;
  private retryCount = 0;

  constructor() {
    this.connect();
  }

  private setStatus(status: ConnectionStatus) {
    if (this.status === status) return;
    this.status = status;
    for (const cb of this.statusListeners) {
      try {
        cb(status);
      } catch {
        /* ignore */
      }
    }
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  onStatusChange(cb: (status: ConnectionStatus) => void): () => void {
    this.statusListeners.add(cb);
    cb(this.status);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  connect() {
    if (typeof window === "undefined" || typeof EventSource === "undefined") return;
    if (this.es) {
      this.es.close();
      this.es = null;
    }
    clearTimeout(this.reconnectTimer);
    this.setStatus("connecting");

    try {
      const es = new EventSource("/events");
      this.es = es;

      es.onopen = () => {
        this.retryCount = 0;
        this.setStatus("connected");
      };

      es.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data) as { event: string; data: any };
          if (!payload || !payload.event) return;
          const handlers = this.listeners.get(payload.event);
          if (handlers) {
            for (const handler of handlers) {
              try {
                handler(payload.data);
              } catch {
                /* handler error ignored */
              }
            }
          }
          // Also dispatch to wildcard listeners
          const wildcards = this.listeners.get("*");
          if (wildcards) {
            for (const handler of wildcards) {
              try {
                handler(payload);
              } catch {
                /* handler error ignored */
              }
            }
          }
        } catch {
          /* parse error ignored */
        }
      };

      es.onerror = () => {
        this.setStatus("disconnected");
        es.close();
        this.es = null;
        const delay = Math.min(1000 * Math.pow(1.5, this.retryCount++), 15000);
        this.reconnectTimer = setTimeout(() => this.connect(), delay);
      };
    } catch {
      this.setStatus("disconnected");
    }
  }

  subscribe(event: string, handler: EventHandler): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }
}

export const sse = new SseManager();
