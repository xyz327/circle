/**
 * Runnable self-check for core i18n + merge with channel dicts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createT } from "../src/i18n.ts";

const zh = createT("zh");
const en = createT("en");

assert.equal(zh("run.started"), "已开始", "zh core lookup");
assert.equal(en("run.started"), "started", "en core lookup");
assert.equal(zh("run.tool", { name: "bash" }), "正在调用工具: bash…", "zh interpolation");
assert.equal(en("run.tool", { name: "bash" }), "running tool: bash…", "en interpolation");
assert.match(zh("run.tool"), /\{name\}/, "missing param keeps placeholder");
assert.equal(zh("__nope__"), "__nope__", "unknown key falls back to key");

const withChannel = createT("zh", {
  zh: { "card.title.done": "✅ 已完成" },
  en: { "card.title.done": "✅ Done" },
});
assert.equal(withChannel("card.title.done"), "✅ 已完成", "channel dict merge");
assert.equal(withChannel("run.started"), "已开始", "core keys still work");

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "i18n");
const zhKeys = Object.keys(JSON.parse(readFileSync(join(dir, "zh.json"), "utf8"))).sort();
const enKeys = Object.keys(JSON.parse(readFileSync(join(dir, "en.json"), "utf8"))).sort();
assert.deepEqual(zhKeys, enKeys, "zh and en key sets must match");

console.log(`i18n check: PASS (${zhKeys.length} core keys)`);
