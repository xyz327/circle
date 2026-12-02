/**
 * Runnable self-check: Feishu caps a card at 5 table components total and
 * counts markdown tables against it (ErrCode 11310 "card table number over
 * limit"). Rich blocks and the reply body must share one budget.
 */
import assert from "node:assert/strict";
import type { RichBlock } from "@circle/channel-core";
import {
  CARD_TABLE_LIMIT,
  clampMarkdownTables,
  countMarkdownTables,
  mapRichBlocksToElements,
} from "../src/blocks.ts";
import { buildCard, degradeCardTables } from "../src/card.ts";

const t = (key: string) => key;

function table(i: number): RichBlock {
  return {
    type: "table",
    columns: [
      { key: "a", label: "A" },
      { key: "b", label: "B" },
    ],
    rows: [{ a: String(i), b: `row${i}` }],
  };
}

/** Total table components a card would send: table elements + markdown tables. */
function cardTableCount(card: string): number {
  const els = JSON.parse(card).body.elements;
  let n = 0;
  for (const el of els) {
    if (el.tag === "table") n++;
    else if (el.tag === "markdown" && typeof el.content === "string") {
      n += countMarkdownTables(el.content);
    }
  }
  return n;
}

function mdTable(i: number): string {
  return `| h${i} |\n|---|\n| v${i} |`;
}

assert.equal(CARD_TABLE_LIMIT, 5);

// --- markdown-only: 8 tables → only 5 remain tables, rest become code blocks
const manyTables = Array.from({ length: 8 }, (_, i) => mdTable(i)).join("\n\n");
assert.equal(countMarkdownTables(manyTables), 8);
const clamped = clampMarkdownTables(manyTables, CARD_TABLE_LIMIT);
assert.equal(countMarkdownTables(clamped), 5, "clamp keeps exactly the budget");
assert.match(clamped, /```\n\| h5 \|/, "overflow table becomes a code block");
assert.match(clamped, /\| v7 \|/, "overflow table keeps its data");
assert.equal(clamped.split("```").length % 2, 1, "fences stay balanced");

// no-op when already within budget
assert.equal(clampMarkdownTables(mdTable(0), 5), mdTable(0));
assert.equal(clampMarkdownTables("plain text", 5), "plain text");
assert.equal(clampMarkdownTables(manyTables, 0).includes("| h0 |"), true, "max 0 fences everything");

// tables inside fenced code are not counted
const inCode = "```\n| a |\n|---|\n| 1 |\n```";
assert.equal(countMarkdownTables(inCode), 0);
assert.equal(clampMarkdownTables(inCode, 0), inCode, "code-fence content is left alone");

// --- shared budget: markdown tables + rich table components ≤ 5
const mixed = `${mdTable(0)}\n\n${mdTable(1)}\n\n${mdTable(2)}`;
const mixedCard = buildCard(t, "done", mixed, "", undefined, false, [
  table(1),
  table(2),
  table(3),
  table(4),
]);
assert.equal(cardTableCount(mixedCard), CARD_TABLE_LIMIT, "combined tables stay at the limit");

// rich blocks alone: overflow renders as fenced text, never dropped
const manyBlocks = Array.from({ length: 8 }, (_, i) => table(i));
const blockEls = mapRichBlocksToElements(manyBlocks, CARD_TABLE_LIMIT);
const tableEls = blockEls.filter((el) => el.tag === "table");
assert.equal(tableEls.length, 5, "rich table components capped at the budget");
const textFallback = blockEls.filter(
  (el) => el.tag === "markdown" && el.content.startsWith("```"),
);
assert.equal(textFallback.length, 3, "overflow rich tables degrade to text instead of vanishing");
assert.match(textFallback[0]!.content, /5 \| row5/, "degraded rich table keeps its rows");

// budget 0 → no table components at all
assert.equal(
  mapRichBlocksToElements(manyBlocks, 0).some((el) => el.tag === "table"),
  false,
  "zero budget emits no table component",
);

// explicit budget respected
assert.equal(mapRichBlocksToElements(manyBlocks, 2).filter((el) => el.tag === "table").length, 2);

// --- processing cards clamp too (no blocks, but streamed markdown counts)
const processing = JSON.parse(buildCard(t, "processing", manyTables, "thinking"));
assert.equal(
  countMarkdownTables(processing.body.elements[0].content),
  5,
  "streaming card clamps its markdown tables",
);

// --- degradeCardTables: last resort → zero table components
const hostile = buildCard(t, "done", manyTables, "", undefined, false, manyBlocks);
assert.ok(cardTableCount(hostile) > 0);
const degraded = degradeCardTables(hostile);
assert.equal(cardTableCount(degraded), 0, "degrade leaves no table components");
assert.match(degraded, /\| v7 \|/, "degrade keeps the data as text");
const degradedEls = JSON.parse(degraded).body.elements;
assert.ok(degradedEls.every((el: any) => el.tag !== "table"), "no table elements remain");

// idempotent + passthrough
assert.equal(degradeCardTables(degraded), degraded, "degrade is idempotent");
assert.equal(degradeCardTables("not json"), "not json", "non-JSON input passes through");

console.log("table_limit.check.ts: ok");
