/**
 * Runnable self-check for feishu channel i18n merged with core.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createT, loadChannelDicts } from "@circle/channel-core";

const i18nDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "i18n");
const dicts = loadChannelDicts(i18nDir);
const zh = createT("zh", dicts);
const en = createT("en", dicts);

assert.equal(zh("card.title.done"), "✅ 已完成", "zh card lookup");
assert.equal(en("card.title.done"), "✅ Done", "en card lookup");
assert.equal(zh("setup.appId"), "飞书 App ID:", "feishu-specific key");
assert.equal(zh("run.tool", { name: "bash" }), "正在调用工具: bash…", "core key via merge");
assert.equal(zh("bridge.started"), "桥接已启动", "core command key resolves via merge");

const zhKeys = Object.keys(JSON.parse(readFileSync(join(i18nDir, "zh.json"), "utf8"))).sort();
const enKeys = Object.keys(JSON.parse(readFileSync(join(i18nDir, "en.json"), "utf8"))).sort();
assert.deepEqual(zhKeys, enKeys, "zh and en key sets must match");

console.log(`feishu i18n check: PASS (${zhKeys.length} channel keys)`);
