import type { ChartBlock, KpiBlock, RichBlock, TableBlock } from "./types.ts";

const CHART_TYPES = new Set(["line", "bar", "pie"]);
const ALIGNS = new Set(["left", "center", "right"]);
const TONES = new Set(["up", "down", "neutral"]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function isChartBlock(v: unknown): v is ChartBlock {
  if (!isPlainObject(v) || v.type !== "chart") return false;
  if (v.title !== undefined && typeof v.title !== "string") return false;
  if (typeof v.chartType !== "string" || !CHART_TYPES.has(v.chartType)) return false;
  if (!Array.isArray(v.categories) || v.categories.length === 0) return false;
  if (!v.categories.every((c) => typeof c === "string")) return false;
  if (!Array.isArray(v.series) || v.series.length === 0) return false;
  const n = v.categories.length;
  return v.series.every((s) => {
    if (!isPlainObject(s) || typeof s.name !== "string") return false;
    if (!Array.isArray(s.values) || s.values.length !== n) return false;
    return s.values.every(isFiniteNumber);
  });
}

export function isTableBlock(v: unknown): v is TableBlock {
  if (!isPlainObject(v) || v.type !== "table") return false;
  if (v.title !== undefined && typeof v.title !== "string") return false;
  if (!Array.isArray(v.columns) || v.columns.length === 0) return false;
  if (
    !v.columns.every((c) => {
      if (!isPlainObject(c) || typeof c.key !== "string" || typeof c.label !== "string") return false;
      if (!c.key.trim() || !c.label.trim()) return false;
      return c.align === undefined || (typeof c.align === "string" && ALIGNS.has(c.align));
    })
  ) {
    return false;
  }
  if (!Array.isArray(v.rows)) return false;
  return v.rows.every((row) => {
    if (!isPlainObject(row)) return false;
    return Object.values(row).every(
      (cell) => cell === null || typeof cell === "string" || isFiniteNumber(cell),
    );
  });
}

export function isKpiBlock(v: unknown): v is KpiBlock {
  if (!isPlainObject(v) || v.type !== "kpi") return false;
  if (!Array.isArray(v.items) || v.items.length === 0) return false;
  return v.items.every((it) => {
    if (!isPlainObject(it) || typeof it.label !== "string" || typeof it.value !== "string") return false;
    if (it.delta !== undefined && typeof it.delta !== "string") return false;
    return it.tone === undefined || (typeof it.tone === "string" && TONES.has(it.tone));
  });
}

export function isRichBlock(v: unknown): v is RichBlock {
  return isChartBlock(v) || isTableBlock(v) || isKpiBlock(v);
}

/** Pull a validated RichBlock from a present_* tool result (`details.block`). */
export function extractRichBlock(result: unknown): RichBlock | undefined {
  if (!isPlainObject(result)) return undefined;
  const details = isPlainObject(result.details) ? result.details : undefined;
  const candidate = details?.block ?? result.block;
  return isRichBlock(candidate) ? candidate : undefined;
}

/** Runner helper: collect from `tool_execution_end` only on success. */
export function extractRichBlockFromToolEnd(evt: unknown): RichBlock | undefined {
  if (!isPlainObject(evt)) return undefined;
  if (evt.type !== undefined && evt.type !== "tool_execution_end") return undefined;
  if (evt.isError) return undefined;
  return extractRichBlock(evt.result);
}
