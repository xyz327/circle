/**
 * Runnable self-check: RichBlock validation + tool_execution_end extraction.
 */
import assert from "node:assert/strict";
import {
  extractRichBlock,
  extractRichBlockFromToolEnd,
  isChartBlock,
  isKpiBlock,
  isRichBlock,
  isTableBlock,
} from "../src/rich_block.ts";

const chart = {
  type: "chart",
  chartType: "line",
  categories: ["Mon", "Tue"],
  series: [{ name: "a", values: [1, 2] }],
};
assert.equal(isChartBlock(chart), true);
assert.equal(isRichBlock(chart), true);
assert.equal(isChartBlock({ ...chart, series: [{ name: "a", values: [1] }] }), false);
assert.equal(isChartBlock({ ...chart, chartType: "radar" }), false);

const table = {
  type: "table",
  columns: [{ key: "name", label: "Name", align: "left" }],
  rows: [{ name: "x" }, { name: 1 }, { name: null }],
};
assert.equal(isTableBlock(table), true);
assert.equal(isTableBlock({ ...table, columns: [{ key: "", label: "x" }] }), false);

const kpi = {
  type: "kpi",
  items: [{ label: "DAU", value: "12", tone: "up" }],
};
assert.equal(isKpiBlock(kpi), true);
assert.equal(isRichBlock({ type: "feishu", tag: "chart" }), false);

const result = { content: [{ type: "text", text: "queued" }], details: { block: chart } };
assert.deepEqual(extractRichBlock(result), chart);
assert.equal(extractRichBlock({ details: {} }), undefined);
assert.deepEqual(
  extractRichBlockFromToolEnd({ type: "tool_execution_end", isError: false, result }),
  chart,
);
assert.equal(
  extractRichBlockFromToolEnd({ type: "tool_execution_end", isError: true, result }),
  undefined,
);

console.log("rich_block.check.ts: ok");
