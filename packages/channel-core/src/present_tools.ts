/**
 * present_* tools: the model passes data intent; execute mirrors it into details.block.
 * Core never sees Feishu Card JSON / VChart spec here.
 */
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ChartBlock, TableBlock } from "./types.ts";
import { isChartBlock, isTableBlock } from "./rich_block.ts";

const presentGuidelines = [
  "When the user needs data analysis visuals, call present_chart (trend/compare/share) and/or present_table (rows).",
  "Do not emit VChart spec, Feishu Card JSON, or vendor component tags; still write a short markdown summary.",
  "Call present_* once per chart or table. Markdown remains the fallback for channels without rich blocks.",
];

const ChartParams = Type.Object({
  title: Type.Optional(Type.String({ description: "Optional chart title" })),
  chartType: Type.Union([Type.Literal("line"), Type.Literal("bar"), Type.Literal("pie")], {
    description: "line = trend, bar = compare, pie = share",
  }),
  categories: Type.Array(Type.String(), {
    minItems: 1,
    description: "X-axis labels (line/bar) or slice names (pie)",
  }),
  series: Type.Array(
    Type.Object({
      name: Type.String({ description: "Series legend name" }),
      values: Type.Array(Type.Number(), { description: "One value per category, same length as categories" }),
    }),
    { minItems: 1, description: "One or more numeric series" },
  ),
});

const TableParams = Type.Object({
  title: Type.Optional(Type.String({ description: "Optional table title" })),
  columns: Type.Array(
    Type.Object({
      key: Type.String({ description: "Row object key" }),
      label: Type.String({ description: "Column header" }),
      align: Type.Optional(
        Type.Union([Type.Literal("left"), Type.Literal("center"), Type.Literal("right")]),
      ),
    }),
    { minItems: 1 },
  ),
  rows: Type.Array(
    Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Null()])),
    { description: "One object per row; keys match columns[].key" },
  ),
});

function textResult(text: string, block?: ChartBlock | TableBlock) {
  return {
    content: [{ type: "text" as const, text }],
    details: block ? { block } : {},
  };
}

export const presentChartTool = defineTool({
  name: "present_chart",
  label: "Present chart",
  description:
    "Queue a chart for the IM reply (line / bar / pie). Pass categories + numeric series. Does not render in the model transcript; the channel maps it after finish.",
  promptSnippet: "Queue a line/bar/pie chart on the IM reply from categories + series",
  promptGuidelines: presentGuidelines,
  parameters: ChartParams,
  execute: async (_toolCallId, params) => {
    const block: ChartBlock = {
      type: "chart",
      chartType: params.chartType,
      categories: params.categories,
      series: params.series.map((s) => ({ name: s.name, values: s.values })),
    };
    if (params.title) block.title = params.title;
    if (!isChartBlock(block)) {
      return textResult("present_chart rejected: categories/series length mismatch or invalid numbers");
    }
    const names = block.series.map((s) => s.name).join(", ");
    return textResult(
      `chart queued: ${block.chartType}, ${block.categories.length} categories, series: ${names}`,
      block,
    );
  },
});

export const presentTableTool = defineTool({
  name: "present_table",
  label: "Present table",
  description:
    "Queue a table for the IM reply. Pass columns (key/label) and rows. Does not render in the model transcript; the channel maps it after finish.",
  promptSnippet: "Queue a table on the IM reply from columns + rows",
  parameters: TableParams,
  execute: async (_toolCallId, params) => {
    const block: TableBlock = {
      type: "table",
      columns: params.columns.map((c) => ({
        key: c.key,
        label: c.label,
        ...(c.align ? { align: c.align } : {}),
      })),
      rows: params.rows as TableBlock["rows"],
    };
    if (params.title) block.title = params.title;
    if (!isTableBlock(block)) {
      return textResult("present_table rejected: invalid columns or row cells");
    }
    return textResult(
      `table queued: ${block.columns.length} columns, ${block.rows.length} rows`,
      block,
    );
  },
});

export const presentTools = [presentChartTool, presentTableTool];
