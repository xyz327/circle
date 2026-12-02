export type RpcOk<T> = { id: string; ok: true; result?: T };
export type RpcErr = { id: string; ok: false; error: string };
export type RpcRes<T> = RpcOk<T> | RpcErr;

/** Methods that legitimately run for minutes; they must not be timed out client-side. */
const NO_TIMEOUT = new Set(["prompt", "pi.install", "pi.remove"]);
const DEFAULT_TIMEOUT_MS = 60_000;

function requestId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Local Gateway RPC. Network failures and timeouts are returned as `ok: false`
 * instead of throwing, so callers can surface them like any other RPC error.
 */
export async function rpc<T = unknown>(
  method: string,
  params?: Record<string, unknown>,
  opts?: { timeoutMs?: number },
): Promise<RpcRes<T>> {
  const id = requestId();
  const timeoutMs = opts?.timeoutMs ?? (NO_TIMEOUT.has(method) ? 0 : DEFAULT_TIMEOUT_MS);
  const controller = timeoutMs > 0 ? new AbortController() : undefined;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : undefined;

  try {
    const res = await fetch("/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, method, params }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) {
      return { id, ok: false, error: `HTTP ${res.status} ${res.statusText}`.trim() };
    }
    const data = (await res.json()) as RpcRes<T> | null;
    if (!data || typeof data !== "object" || typeof data.ok !== "boolean") {
      return { id, ok: false, error: "invalid RPC response" };
    }
    return data;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { id, ok: false, error: `请求超时（${Math.round(timeoutMs / 1000)}s）` };
    }
    return { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
