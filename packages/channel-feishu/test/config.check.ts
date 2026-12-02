/**
 * Runnable self-check for config precedence (project > global > env).
 */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const globalDir = mkdtempSync(join(tmpdir(), "feishu-global-"));
const projectDir = mkdtempSync(join(tmpdir(), "feishu-project-"));

process.env.CIRCLE_STATE_DIR = globalDir;
delete process.env.FEISHU_APP_ID;
delete process.env.FEISHU_APP_SECRET;

writeFileSync(
  join(globalDir, "config.json"),
  JSON.stringify({
    debug: true,
    feishu: {
      appId: "G",
      appSecret: "sg",
      groupPolicy: "all",
      reactEmoji: "G",
      whitelist: { p2p: [], group: ["g1"] },
    },
  }),
);

mkdirSync(join(projectDir, ".circle"), { recursive: true });
writeFileSync(
  join(projectDir, ".circle", "config.json"),
  JSON.stringify({ feishu: { appId: "P", reactEmoji: "P" } }),
);

process.env.FEISHU_DOMAIN = "lark";

const { configApi } = await import("../src/config.ts");
const cfg = configApi.load(projectDir);

const app = cfg.apps.find((item) => item.id === "default");
assert.ok(app, "legacy appId becomes the default app");
assert.equal(cfg.apps.length, 1, "legacy fields do not invent extra apps");
assert.equal(app.appId, "P", "project appId should win over global");
assert.equal(app.appSecret, "sg", "global appSecret should be inherited");
assert.equal(app.domain, "lark", "env domain overrides the default app");
assert.equal(cfg.groupPolicy, "all", "global groupPolicy applies when project omits it");
assert.equal(cfg.replyStyle, "thread", "default replyStyle is thread when unset");
assert.equal(cfg.reactEmoji, "P", "project reactEmoji overrides global");
assert.equal(cfg.doneEmoji, "DONE", "default doneEmoji when unset");
assert.equal(cfg.resumeEmoji, "OnIt", "default resumeEmoji when unset");
assert.deepEqual(cfg.whitelist.group, ["g1"], "nested whitelist inherited from global");
assert.equal(cfg.debug, true, "core field parsed from top level");
assert.equal(cfg.language, "zh", "default applies when unset everywhere");
assert.equal(cfg.runType, "parallel", "default runType is parallel");
assert.equal(cfg.cardUpdateMs, cfg.replyUpdateMs, "cardUpdateMs mirrors replyUpdateMs");

const outPath = join(projectDir, ".circle", "roundtrip.json");
configApi.save(outPath, cfg);
const raw = JSON.parse(readFileSync(outPath, "utf8")) as Record<string, any>;
assert.ok(raw.feishu && typeof raw.feishu === "object", "channel fields nested under feishu");
assert.equal(raw.feishu.apps[0].appId, "P", "appId persisted on the default app");
assert.equal(raw.feishu.apps[0].appSecret, "sg", "inherited secret is saved with the app");
assert.equal(raw.debug, true, "core field persisted at top level");
assert.ok(!("appId" in raw), "no channel field leaks to top level");
assert.ok(!("appId" in raw.feishu), "legacy appId is not written back");
assert.ok(!("feishu" in (raw.feishu as object)), "no double nesting");

process.env.FEISHU_RESUME_EMOJI = "REPLAY";
process.env.FEISHU_REPLY_STYLE = "quote";
const resumed = configApi.load(projectDir);
assert.equal(resumed.resumeEmoji, "REPLAY", "env resumeEmoji overrides default");
assert.equal(resumed.replyStyle, "quote", "env replyStyle overrides the default");
delete process.env.FEISHU_RESUME_EMOJI;
delete process.env.FEISHU_REPLY_STYLE;

console.log("config precedence check: PASS");
