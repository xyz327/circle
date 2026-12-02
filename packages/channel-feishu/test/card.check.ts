/**
 * Runnable self-check: Card JSON 2.0 shape for finish/processing cards.
 */
import assert from "node:assert/strict";
import { buildCard, buildClearedCard, CANCEL_ACTION } from "../src/card.ts";

const t = (key: string) => key;

const done = JSON.parse(
  buildCard(t, "done", "### Title\n\n| a | b |\n|---|---|\n| 1 | 2 |", ""),
);
assert.equal(done.schema, "2.0");
assert.equal(done.config?.width_mode, "fill");
assert.equal(done.config?.update_multi, true);
assert.equal(done.body?.elements?.[0]?.tag, "markdown");
assert.match(done.body.elements[0].content, /### Title/);
assert.match(done.body.elements[0].content, /\| a \| b \|/);
assert.equal(done.elements, undefined);
assert.equal(done.header?.template, "green");

const processing = JSON.parse(
  buildCard(t, "processing", "", "thinking…", "sub", true),
);
assert.equal(processing.schema, "2.0");
assert.equal(processing.body.elements[0].tag, "markdown");
assert.equal(processing.body.elements[1].tag, "div");
assert.equal(processing.body.elements[1].text?.content, "thinking…");
assert.equal(processing.body.elements[2].tag, "button");
assert.equal(processing.body.elements[2].value?.action, CANCEL_ACTION);
assert.equal(processing.header?.subtitle?.content, "sub");

const cleared = JSON.parse(buildClearedCard(t, "error"));
assert.equal(cleared.schema, "2.0");
assert.deepEqual(cleared.body?.elements, []);
assert.equal(cleared.header?.template, "red");

// Test download button on normal done card
const normalWithDownload = JSON.parse(
  buildCard(t, "done", "Reply text", "", undefined, false, undefined, undefined, "https://example.com/dl-reply")
);
const replyDlBtn = normalWithDownload.body?.elements?.find((el: any) => el.multi_url?.url === "https://example.com/dl-reply");
assert.ok(replyDlBtn, "download button should be present on normal done card");
assert.equal(replyDlBtn.text?.content, "card.downloadReply");

console.log("card.check.ts: ok");
