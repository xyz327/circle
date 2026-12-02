/**
 * Map channel-agnostic RichBlock[] to Feishu Card JSON 2.0 body.elements.
 * Unknown types (e.g. kpi) are skipped — markdown is the fallback.
 */
import type { ChartBlock, RichBlock, TableBlock } from "@circle/channel-core";

const MAX_CHART = 5;
/**
 * Feishu hard limit: one card may contain at most 5 table components total
 * (ErrCode 11310 "card table number over limit"), and markdown tables inside
 * a `markdown` element count toward that budget too.
 */
export const CARD_TABLE_LIMIT = 5;

/**
 * Map rich blocks to card elements. `tableBudget` is the number of table
 * components still available on the card (Feishu counts markdown tables
 * against the same 5-table limit, so callers pass the leftover budget).
 */
export function mapRichBlocksToElements(
  blocks: RichBlock[] | undefined,
  tableBudget: number = CARD_TABLE_LIMIT,
): any[] {
  if (!blocks?.length) return [];
  const budget = Math.max(0, tableBudget);
  const out: any[] = [];
  let charts = 0;
  let tables = 0;
  let i = 0;
  for (const block of blocks) {
    if (block.type === "chart") {
      if (charts >= MAX_CHART) continue;
      charts++;
      i++;
      out.push(chartElement(block, i));
      continue;
    }
    if (block.type === "table") {
      i++;
      if (tables >= budget) {
        // Over budget: keep the data as fenced text instead of dropping it.
        out.push({ tag: "markdown", content: "```\n" + tableText(block) + "\n```" });
        continue;
      }
      tables++;
      const els = tableElements(block, i);
      for (const el of els) out.push(el);
    }
  }
  return out;
}

/** Plain-text rendering of a table block (fallback when table components are exhausted). */
function tableText(block: TableBlock): string {
  return textTable(
    block.columns.map((c) => c.label),
    block.rows.map((row) =>
      block.columns.map((c) => {
        const v = row[c.key];
        return v === null || v === undefined ? "" : String(v);
      }),
    ),
  );
}

/** Aligned `a | b` text rendering shared by the overflow and degrade paths. */
export function textTable(head: string[], body: string[][]): string {
  const widths = head.map((h, i) =>
    Math.max(h.length, ...body.map((r) => (r[i] ?? "").length)),
  );
  const fmt = (cells: string[]) =>
    cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join(" | ").trimEnd();
  return [fmt(head), fmt(widths.map((w) => "-".repeat(w))), ...body.map(fmt)].join("\n");
}

const TABLE_CELL = /^:?-+:?$/;

function isTableSeparator(line: string): boolean {
  const t = line.trim();
  if (!t.includes("|") || !t.includes("-")) return false;
  const cells = t.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => TABLE_CELL.test(c));
}

function isTableRow(line: string): boolean {
  return line.includes("|") && !line.trim().startsWith("```");
}

/**
 * Line ranges [start, end) of GFM tables in `markdown`, skipping fenced code.
 */
function markdownTableRanges(markdown: string): Array<[number, number]> {
  const lines = markdown.split("\n");
  const ranges: Array<[number, number]> = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const sep = lines[i + 1];
    if (sep === undefined || !isTableRow(line) || !isTableSeparator(sep)) continue;
    let end = i + 2;
    while (end < lines.length && isTableRow(lines[end]!)) end++;
    ranges.push([i, end]);
    i = end - 1;
  }
  return ranges;
}

/** Number of markdown tables in the reply body. */
export function countMarkdownTables(markdown: string): number {
  return markdownTableRanges(markdown).length;
}

/**
 * Keep the first `max` markdown tables as tables; convert any overflow into
 * fenced code blocks so the card still carries the data without tripping
 * Feishu's 5-table-per-card limit (ErrCode 11310).
 */
export function clampMarkdownTables(markdown: string, max: number): string {
  const ranges = markdownTableRanges(markdown);
  if (ranges.length <= Math.max(0, max)) return markdown;
  const lines = markdown.split("\n");
  const out: string[] = [];
  let cursor = 0;
  let seen = 0;
  for (const [start, end] of ranges) {
    for (; cursor < start; cursor++) out.push(lines[cursor]!);
    if (seen < max) {
      for (; cursor < end; cursor++) out.push(lines[cursor]!);
    } else {
      out.push("```", ...lines.slice(start, end), "```");
      cursor = end;
    }
    seen++;
  }
  for (; cursor < lines.length; cursor++) out.push(lines[cursor]!);
  return out.join("\n");
}

function chartElement(block: ChartBlock, i: number): Record<string, unknown> {
  const spec =
    block.chartType === "pie" ? pieSpec(block) : cartesianSpec(block);
  return {
    tag: "chart",
    element_id: `chart_${i}`,
    color_theme: "brand",
    chart_spec: spec,
  };
}

function cartesianSpec(block: ChartBlock): Record<string, unknown> {
  const multi = block.series.length > 1;
  const values: { x: string; y: number; series: string }[] = [];
  for (let i = 0; i < block.categories.length; i++) {
    const x = block.categories[i]!;
    for (const s of block.series) {
      values.push({ x, y: s.values[i] ?? 0, series: s.name });
    }
  }
  const spec: Record<string, unknown> = {
    type: block.chartType,
    data: { values },
    xField: multi ? ["x", "series"] : "x",
    yField: "y",
  };
  if (block.title) spec.title = { text: block.title };
  if (multi) {
    spec.seriesField = "series";
    spec.legends = { visible: true, orient: "bottom" };
  }
  return spec;
}

function pieSpec(block: ChartBlock): Record<string, unknown> {
  // ponytail: pie uses the first series only; extra series stay in markdown fallback.
  const series = block.series[0]!;
  const values = block.categories.map((category, i) => ({
    type: category,
    value: series.values[i] ?? 0,
  }));
  const spec: Record<string, unknown> = {
    type: "pie",
    data: { values },
    valueField: "value",
    categoryField: "type",
    outerRadius: 0.9,
    legends: { visible: true, orient: "bottom" },
    label: { visible: true },
  };
  if (block.title) spec.title = { text: block.title };
  return spec;
}

function tableElements(block: TableBlock, i: number): Record<string, unknown>[] {
  const els: Record<string, unknown>[] = [];
  if (block.title?.trim()) {
    els.push({ tag: "markdown", content: `**${block.title.trim()}**` });
  }
  const columns = block.columns.map((c) => {
    const dataType = inferDataType(c.key, block.rows);
    const col: Record<string, unknown> = {
      name: c.key,
      display_name: c.label,
      data_type: dataType,
      width: "auto",
    };
    if (c.align) col.horizontal_align = c.align;
    return col;
  });
  const keys = block.columns.map((c) => c.key);
  const rows = block.rows.map((row) => {
    const out: Record<string, string | number> = {};
    for (const key of keys) {
      const v = row[key];
      if (v === null || v === undefined) continue;
      out[key] = v;
    }
    return out;
  });
  els.push({
    tag: "table",
    element_id: `table_${i}`,
    page_size: 10,
    row_height: "low",
    header_style: { bold: true, text_align: "left" },
    columns,
    rows,
  });
  return els;
}

function inferDataType(key: string, rows: TableBlock["rows"]): "text" | "number" {
  let saw = false;
  for (const row of rows) {
    const v = row[key];
    if (v === null || v === undefined) continue;
    saw = true;
    if (typeof v !== "number" || !Number.isFinite(v)) return "text";
  }
  return saw ? "number" : "text";
}
