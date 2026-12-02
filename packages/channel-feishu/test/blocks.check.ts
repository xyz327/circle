/**
 * Runnable self-check: RichBlock → Card JSON 2.0 chart/table elements.
 */
import assert from "node:assert/strict";
import { mapRichBlocksToElements } from "../src/blocks.ts";
import { buildCard } from "../src/card.ts";

const chart = {
  type: "chart" as const,
  title: "DAU",
  chartType: "line" as const,
  categories: ["Mon", "Tue"],
  series: [
    { name: "a", values: [1, 2] },
    { name: "b", values: [3, 4] },
  ],
};
const table = {
  type: "table" as const,
  title: "Top",
  columns: [
    { key: "name", label: "Name" },
    { key: "n", label: "N", align: "right" as const },
  ],
  rows: [{ name: "x", n: 10 }],
};

const els = mapRichBlocksToElements([
  chart,
  table,
  { type: "kpi", items: [{ label: "DAU", value: "1" }] },
]);
assert.equal(els[0].tag, "chart");
assert.equal(els[0].chart_spec.type, "line");
assert.equal(els[0].chart_spec.title.text, "DAU");
assert.equal(els[0].chart_spec.seriesField, "series");
assert.equal(els[0].chart_spec.data.values.length, 4);
assert.equal(els[1].tag, "markdown");
assert.match(els[1].content, /\*\*Top\*\*/);
assert.equal(els[2].tag, "table");
assert.equal(els[2].page_size, 10);
assert.equal(els[2].columns[1].horizontal_align, "right");
assert.equal(els[2].columns[1].data_type, "number");
assert.equal(els.length, 3, "kpi must be ignored");

const pie = mapRichBlocksToElements([
  {
    type: "chart",
    chartType: "pie",
    categories: ["x", "y"],
    series: [
      { name: "share", values: [10, 90] },
      { name: "ignored", values: [1, 2] },
    ],
  },
]);
assert.equal(pie[0].chart_spec.type, "pie");
assert.equal(pie[0].chart_spec.categoryField, "type");
assert.deepEqual(pie[0].chart_spec.data.values, [
  { type: "x", value: 10 },
  { type: "y", value: 90 },
]);

const t = (key: string) => key;
const done = JSON.parse(
  buildCard(t, "done", "summary", "", undefined, false, [chart, table]),
);
assert.equal(done.body.elements[0].tag, "markdown");
assert.equal(done.body.elements[1].tag, "chart");
assert.equal(done.body.elements[2].tag, "markdown");
assert.equal(done.body.elements[3].tag, "table");

const processing = JSON.parse(
  buildCard(t, "processing", "partial", "thinking", undefined, false, [chart]),
);
assert.equal(
  processing.body.elements.some((el: any) => el.tag === "chart"),
  false,
  "blocks must not appear on streaming cards",
);

console.log("blocks.check.ts: ok");
