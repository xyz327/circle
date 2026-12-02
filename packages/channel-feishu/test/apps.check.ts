/**
 * Multi-app config merge, group bindings, and legacy session-key migration.
 */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const globalDir = mkdtempSync(join(tmpdir(), "feishu-apps-"));
const projectDir = mkdtempSync(join(tmpdir(), "feishu-apps-project-"));

delete process.env.FEISHU_APP_ID;
delete process.env.FEISHU_APP_SECRET;
delete process.env.FEISHU_DOMAIN;
process.env.CIRCLE_STATE_DIR = globalDir;

writeFileSync(
  join(globalDir, "config.json"),
  JSON.stringify({
    feishu: {
      apps: [
        { id: "default", name: "Main", appId: "cli_g", appSecret: "sg", domain: "feishu", enabled: true },
        { id: "repo", name: "Repo", appId: "cli_r", appSecret: "sr", domain: "lark", enabled: true },
      ],
      bindings: [{ app: "repo", chatId: "oc_old", workspaceId: "ws_old" }],
    },
  }),
);

mkdirSync(join(projectDir, ".circle"), { recursive: true });
writeFileSync(
  join(projectDir, ".circle", "config.json"),
  JSON.stringify({
    feishu: {
      apps: [{ id: "repo", name: "Repo", appId: "cli_p" }],
      bindings: [{ app: "repo", chatId: "oc_new", workspaceId: "ws_new" }],
    },
  }),
);

const { boundFallbackModels, boundModel, boundProfileDir, boundSystemPrompt, boundToolsPolicy, boundWorkspace, configApi, defaultFeishuBindingProfileDir, migrateLegacySessionKeys } = await import("../src/config.ts").then(async (config) => {
  const sessions = await import("../src/sessions.ts");
  return { ...config, ...sessions };
});

const cfg = configApi.load(projectDir);
assert.deepEqual(
  cfg.apps.map((app) => app.id),
  ["repo"],
  "project apps list replaces the global list",
);
assert.equal(cfg.apps[0].appId, "cli_p");
assert.equal(cfg.apps[0].appSecret, "sr", "omitted secret keeps the previous app's secret");
assert.equal(cfg.apps[0].domain, "lark", "omitted domain keeps the previous app's domain");
assert.deepEqual(cfg.bindings, [{ app: "repo", chatId: "oc_new", workspaceId: "ws_new" }]);
assert.equal(boundWorkspace(cfg, "repo", "oc_new"), "ws_new");
assert.equal(boundWorkspace(cfg, "repo", "oc_old"), undefined);
assert.equal(
  boundWorkspace(
    {
      bindings: [
        { app: "repo", chatId: "", workspaceId: "ws_all" },
        { app: "repo", chatId: "oc_new", workspaceId: "ws_one" },
      ],
    },
    "repo",
    "oc_new",
  ),
  "ws_one",
  "group id overrides the bot default",
);
assert.equal(
  boundWorkspace(
    {
      bindings: [
        { app: "repo", chatId: "oc_new", workspaceId: "ws_one" },
        { app: "repo", chatId: "", workspaceId: "ws_all" },
      ],
    },
    "repo",
    "oc_other",
  ),
  "ws_all",
  "empty group id is the bot default",
);

writeFileSync(
  join(projectDir, ".circle", "config.json"),
  JSON.stringify({
    feishu: {
      bindings: [
        { app: "repo", chatId: "", workspaceId: "ws_all" },
        { app: "repo", chatId: "oc_one", workspaceId: "ws_one" },
      ],
    },
  }),
);
const optionalGroup = configApi.load(projectDir);
assert.deepEqual(
  optionalGroup.bindings.map((binding) => binding.chatId),
  ["", "oc_one"],
  "empty group id is kept",
);
assert.equal(boundWorkspace(optionalGroup, "repo", "oc_one"), "ws_one");
assert.equal(boundWorkspace(optionalGroup, "repo", "oc_other"), "ws_all");

// One rule can cover several groups.
writeFileSync(
  join(projectDir, ".circle", "config.json"),
  JSON.stringify({
    feishu: {
      bindings: [
        { app: "repo", chatId: "", workspaceId: "ws_all" },
        { app: "repo", chatId: "oc_a", chatIds: ["oc_a", "oc_b"], workspaceId: "ws_multi", systemPrompt: "多群人设" },
      ],
    },
  }),
);
const multiGroup = configApi.load(projectDir);
assert.deepEqual(multiGroup.bindings[1], {
  app: "repo",
  chatId: "oc_a",
  chatIds: ["oc_a", "oc_b"],
  workspaceId: "ws_multi",
  systemPrompt: "多群人设",
});
assert.equal(boundWorkspace(multiGroup, "repo", "oc_a"), "ws_multi");
assert.equal(boundWorkspace(multiGroup, "repo", "oc_b"), "ws_multi", "every listed group matches the rule");
assert.equal(boundWorkspace(multiGroup, "repo", "oc_c"), "ws_all");
assert.equal(boundSystemPrompt(multiGroup, "repo", "oc_b"), "多群人设");
assert.ok(
  boundProfileDir(multiGroup, "repo", "oc_b").includes("repo_oc_a"),
  "groups in one rule share the first group's capability profile",
);

// System prompt binding checks
const promptBindings = {
  bindings: [
    { app: "botA", chatId: "", workspaceId: "ws_base", systemPrompt: "基础通用人设" },
    { app: "botA", chatId: "oc_group_1", workspaceId: "ws_frontend", systemPrompt: "前端群专属定位" },
    { app: "botA", chatId: "oc_group_2", workspaceId: "ws_backend" },
  ],
};
assert.equal(
  boundSystemPrompt(promptBindings, "botA", "oc_group_1"),
  "前端群专属定位",
  "specific group binding prompt is independent without inheritance",
);
assert.equal(
  boundSystemPrompt(promptBindings, "botA", "oc_group_2"),
  undefined,
  "specific group binding without prompt does not inherit default prompt",
);
assert.equal(
  boundSystemPrompt(promptBindings, "botA", "oc_other"),
  "基础通用人设",
  "uses default binding prompt for unlisted chat",
);

const standalonePromptBindings = {
  bindings: [
    { app: "botB", chatId: "oc_alone", workspaceId: "ws_alone", systemPrompt: "独立群定位" },
  ],
};
assert.equal(
  boundSystemPrompt(standalonePromptBindings, "botB", "oc_alone"),
  "独立群定位",
  "uses specific prompt when no default prompt",
);
assert.equal(
  boundSystemPrompt(standalonePromptBindings, "botB", "oc_none"),
  undefined,
  "undefined when no matching prompt",
);

const profileBindings = {
  bindings: [
    { app: "botC", chatId: "", workspaceId: "ws_default" },
    { app: "botC", chatId: "oc_special", workspaceId: "ws_special", profileDir: "/custom/profile" },
  ],
};
assert.equal(
  boundProfileDir(profileBindings, "botC", "oc_special"),
  "/custom/profile",
  "uses custom profileDir when configured",
);
assert.ok(
  boundProfileDir(profileBindings, "botC", "oc_other").includes("botC_default"),
  "falls back to default profile dir when no specific profileDir",
);

// Tools policy binding checks
const policyBindings = {
  bindings: [
    { app: "botD", chatId: "", workspaceId: "ws_default", toolsPolicy: { preset: "default" as const } },
    { app: "botD", chatId: "oc_dev", workspaceId: "ws_dev", toolsPolicy: { preset: "full" as const, mutatingPolicy: "allow" as const } },
  ],
};
assert.equal(boundToolsPolicy(policyBindings, "botD", "oc_dev")?.preset, "full");
assert.equal(boundToolsPolicy(policyBindings, "botD", "oc_dev")?.mutatingPolicy, "allow");
assert.equal(boundToolsPolicy(policyBindings, "botD", "oc_other")?.preset, "default");

// Model binding checks
const modelBindings = {
  bindings: [
    { app: "botE", chatId: "", workspaceId: "ws_default", model: "claude-haiku-5" },
    { app: "botE", chatId: "oc_expert", workspaceId: "ws_expert", model: "claude-opus-5", fallbackModels: ["claude-sonnet-5"] },
    { app: "botE", chatId: "oc_plain", workspaceId: "ws_plain" },
  ],
};
assert.equal(boundModel(modelBindings, "botE", "oc_expert"), "claude-opus-5", "specific group uses its private model");
assert.deepEqual(boundFallbackModels(modelBindings, "botE", "oc_expert"), ["claude-sonnet-5"], "specific group uses its private fallback models");
assert.equal(boundModel(modelBindings, "botE", "oc_plain"), undefined, "specific group without model returns undefined to fall back to global");
assert.equal(boundModel(modelBindings, "botE", "oc_other"), "claude-haiku-5", "unlisted chat uses default binding model");

process.env.FEISHU_APP_ID = "cli_env";
process.env.FEISHU_APP_SECRET = "senv";
process.env.FEISHU_DOMAIN = "feishu";
const withEnv = configApi.load(projectDir);
const fallback = withEnv.apps.find((app) => app.id === "default");
assert.ok(fallback, "FEISHU_APP_ID creates the default app");
assert.equal(fallback.appId, "cli_env");
assert.equal(fallback.appSecret, "senv");
assert.equal(fallback.domain, "feishu");
assert.ok(withEnv.apps.some((app) => app.id === "repo" && app.appSecret === "sr"));

const stateDir = join(globalDir, "feishu");
mkdirSync(stateDir, { recursive: true });
writeFileSync(
  join(stateDir, "sessions-map.json"),
  JSON.stringify({
    version: 2,
    keys: {
      p2p_stdio: { currentId: "chat", sessions: [], workspaceId: "home", from: { channel: "stdio", kind: "stdio", title: "Chat" } },
      grp_oc_1: { currentId: "g", sessions: [], workspaceId: "home", from: { channel: "feishu", kind: "group", title: "群" } },
      "feishu:repo:grp_oc_2": { currentId: "kept", sessions: [], workspaceId: "ws_new" },
      shared: { currentId: "s", sessions: [], workspaceId: "home" },
    },
  }),
);

assert.equal(migrateLegacySessionKeys(stateDir, "default"), 1);
const migrated = JSON.parse(readFileSync(join(stateDir, "sessions-map.json"), "utf8")) as {
  keys: Record<string, { currentId: string }>;
};
assert.equal(migrated.keys.p2p_stdio.currentId, "chat", "stdio key stays put");
assert.equal(migrated.keys.shared.currentId, "s", "global key stays put");
assert.equal(migrated.keys["feishu:default:grp_oc_1"].currentId, "g");
assert.equal(migrated.keys["feishu:repo:grp_oc_2"].currentId, "kept");
assert.equal(migrated.keys.grp_oc_1, undefined);
assert.equal(migrateLegacySessionKeys(stateDir, "default"), 0, "second pass is a no-op");

console.log("feishu apps check: PASS");
