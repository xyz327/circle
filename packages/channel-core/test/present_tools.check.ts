/**
 * Runnable self-check: present_* execute mirrors params into details.block.
 */
import assert from "node:assert/strict";
import { presentChartTool, presentTableTool, presentTools } from "../src/present_tools.ts";

assert.deepEqual(
  presentTools.map((t) => t.name),
  ["present_chart", "present_table"],
);

const ctx = {} as any;

const chartOk = await presentChartTool.execute(
  "c1",
  {
    title: "DAU",
    chartType: "bar",
    categories: ["a", "b"],
    series: [
      { name: "s1", values: [1, 2] },
      { name: "s2", values: [3, 4] },
    ],
  },
  undefined,
  undefined,
  ctx,
);
assert.match(String((chartOk.content as any)[0].text), /chart queued: bar/);
assert.equal((chartOk.details as any).block.type, "chart");
assert.equal((chartOk.details as any).block.chartType, "bar");
assert.equal((chartOk.details as any).block.title, "DAU");

const chartBad = await presentChartTool.execute(
  "c2",
  {
    chartType: "line",
    categories: ["a", "b"],
    series: [{ name: "s1", values: [1] }],
  },
  undefined,
  undefined,
  ctx,
);
assert.match(String((chartBad.content as any)[0].text), /rejected/);
assert.equal((chartBad.details as any).block, undefined);

const tableOk = await presentTableTool.execute(
  "t1",
  {
    title: "Top",
    columns: [
      { key: "name", label: "Name" },
      { key: "n", label: "N", align: "right" },
    ],
    rows: [{ name: "x", n: 1 }],
  },
  undefined,
  undefined,
  ctx,
);
assert.match(String((tableOk.content as any)[0].text), /table queued: 2 columns, 1 rows/);
assert.equal((tableOk.details as any).block.type, "table");
assert.equal((tableOk.details as any).block.columns[1].align, "right");

console.log("present_tools.check.ts: ok");
