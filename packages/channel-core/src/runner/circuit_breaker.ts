export interface CircuitBreakerOptions {
  /** Cooldown time in ms after a model failure. Default: 5 minutes (300_000ms). */
  cooldownMs?: number;
}

export interface ModelFailureState {
  model: string;
  failedAt: number;
  failureCount: number;
  lastError?: string;
}

/**
 * What a failed turn should do to the breaker.
 *   - trip: the model itself failed (auth, 5xx, refusal). Take it out of rotation.
 *   - backoff: rate limited. The model is fine, so retry it once before tripping.
 *   - compact: the context window overflowed. Pi already compacts and retries
 *     once on its own; tripping the model would only push the next turn onto a
 *     weaker fallback that overflows again.
 */
export type FailureDisposition = "trip" | "backoff" | "compact";

export function classifyModelFailure(error: string): FailureDisposition {
  const text = error.toLowerCase();
  if (
    /context.?length|context window|maximum context|token limit|too many tokens|prompt is too long/.test(text) ||
    /max(?:imum)?[_ ]tokens|input is too long/.test(text)
  ) {
    return "compact";
  }
  if (/\b429\b|rate limit|too many requests|overloaded|throttl/.test(text)) {
    return "backoff";
  }
  return "trip";
}

/**
 * Circuit breaker for model endpoints.
 * When a model fails, it trips the breaker for 5 minutes (default cooldownMs).
 * During cooldown, the runner avoids selecting this model and falls back to alternates.
 * After cooldown expires, the breaker transitions to half-open, allowing a retry.
 */
export class CircuitBreaker {
  readonly cooldownMs: number;
  private readonly states = new Map<string, ModelFailureState>();
  /** Rate limits seen once and forgiven, so the next one trips. Keyed per model. */
  private readonly forgiven = new Set<string>();

  constructor(options?: CircuitBreakerOptions) {
    this.cooldownMs = options?.cooldownMs ?? 5 * 60 * 1000;
  }

  private normalizeKey(model?: string): string {
    return (model ?? "").trim().toLowerCase();
  }

  /**
   * Check if a model is currently tripped (within cooldown window).
   */
  isOpen(model?: string): boolean {
    const key = this.normalizeKey(model);
    const state = this.states.get(key);
    if (!state) return false;
    const elapsed = Date.now() - state.failedAt;
    if (elapsed < this.cooldownMs) {
      return true;
    }
    // Cooldown expired — reset to half-open / healthy
    this.states.delete(key);
    return false;
  }

  /**
   * Remaining cooldown in milliseconds (0 if not tripped).
   */
  getRemainingCooldownMs(model?: string): number {
    const key = this.normalizeKey(model);
    const state = this.states.get(key);
    if (!state) return 0;
    const remaining = this.cooldownMs - (Date.now() - state.failedAt);
    return remaining > 0 ? remaining : 0;
  }

  /**
   * Record a failure for a model, tripping the breaker for cooldownMs (5 mins).
   * A rate limit is forgiven once per model; the next one trips. A context
   * overflow never trips — the caller compacts and retries instead.
   * Returns what the caller should do.
   */
  recordFailure(model: string | undefined, error?: string): FailureDisposition {
    const key = this.normalizeKey(model);
    const disposition = classifyModelFailure(error ?? "");
    if (disposition === "compact") return "compact";
    if (disposition === "backoff" && !this.forgiven.has(key)) {
      this.forgiven.add(key);
      return "backoff";
    }
    this.forgiven.delete(key);
    const prev = this.states.get(key);
    this.states.set(key, {
      model: key,
      failedAt: Date.now(),
      failureCount: (prev?.failureCount ?? 0) + 1,
      lastError: error,
    });
    return "trip";
  }

  /**
   * Record a success for a model, resetting any tripped state.
   */
  recordSuccess(model?: string): void {
    const key = this.normalizeKey(model);
    this.states.delete(key);
    this.forgiven.delete(key);
  }

  /**
   * Get failure info if currently tripped.
   */
  getState(model?: string): ModelFailureState | undefined {
    if (this.isOpen(model)) {
      return this.states.get(this.normalizeKey(model));
    }
    return undefined;
  }

  /**
   * Return a snapshot of all currently tripped models.
   */
  getTrippedModels(): ModelFailureState[] {
    const out: ModelFailureState[] = [];
    for (const [key] of this.states) {
      if (this.isOpen(key)) {
        const state = this.states.get(key);
        if (state) out.push({ ...state });
      }
    }
    return out;
  }

  /**
   * Reset all model states.
   */
  reset(): void {
    this.states.clear();
    this.forgiven.clear();
  }
}
