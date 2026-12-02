import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const MAX_RING = 200;

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Lightweight logger: keeps the last N lines in memory (for `/… debug`)
 * and, when enabled, appends everything at/above `level` to `<stateDir>/debug.log`.
 */
export class DebugLogger {
  private ring: string[] = [];
  private listeners = new Set<(line: string, level: LogLevel) => void>();
  private file: string;
  enabled: boolean;
  /** Minimum level recorded to ring / file. */
  level: LogLevel;

  constructor(enabled: boolean, stateDir: string, level: LogLevel = "debug") {
    this.enabled = enabled;
    this.level = level;
    this.file = join(stateDir, "debug.log");
    try {
      mkdirSync(dirname(this.file), { recursive: true });
    } catch {
      // logging must never throw
    }
  }

  debug(...parts: unknown[]): void {
    this.write("debug", parts);
  }

  info(...parts: unknown[]): void {
    this.write("info", parts);
  }

  warn(...parts: unknown[]): void {
    this.write("warn", parts);
  }

  error(...parts: unknown[]): void {
    this.write("error", parts);
  }

  /** Alias for `info` (keeps existing call sites working). */
  log(...parts: unknown[]): void {
    this.write("info", parts);
  }

  private write(level: LogLevel, parts: unknown[]): void {
    if (LEVEL_RANK[level] < LEVEL_RANK[this.level]) return;
    const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${parts
      .map((p) => (typeof p === "string" ? p : safeStringify(p)))
      .join(" ")}`;
    this.ring.push(line);
    if (this.ring.length > MAX_RING) this.ring.shift();
    console.log(line);
    for (const l of this.listeners) {
      try {
        l(line, level);
      } catch {
        // ignore listener error
      }
    }
    if (!this.enabled) return;
    try {
      appendFileSync(this.file, line + "\n", "utf8");
    } catch {
      // logging must never throw
    }
  }

  onLog(listener: (line: string, level: LogLevel) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  tail(n: number): string[] {
    return this.ring.slice(-n);
  }
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export { safeStringify };
