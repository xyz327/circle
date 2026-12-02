import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ensureBindingProfileDir,
  inspectBindingProfile,
  removeBindingMcp,
  removeBindingSkill,
  saveBindingMcp,
  saveBindingSkill,
  toggleBindingMcp,
  toggleBindingSkill,
  saveBindingToolsPolicy,
  loadBindingToolsPolicy,
} from "../src/binding_profile.ts";

const tmp = mkdtempSync(join(tmpdir(), "circle-binding-profile-"));

try {
  const customDir = join(tmp, "bot_profile");

  // 1. Ensure dir
  const dir = ensureBindingProfileDir("botA", "oc_chat", customDir);
  assert.equal(dir, customDir);

  // 2. Initial inspect
  const p1 = inspectBindingProfile("botA", "oc_chat", customDir);
  assert.equal(p1.exists, true);
  assert.equal(p1.skills.length, 0);
  assert.equal(p1.mcp.servers.length, 0);

  // 3. Save MCP
  const p2 = saveBindingMcp("botA", "oc_chat", "my-server", { command: "node", args: ["server.js"] }, customDir);
  assert.equal(p2.mcp.servers.length, 1);
  assert.equal(p2.mcp.servers[0].name, "my-server");
  assert.equal(p2.mcp.servers[0].enabled, true);

  // 4. Toggle MCP
  const p3 = toggleBindingMcp("botA", "oc_chat", "my-server", false, customDir);
  assert.equal(p3.mcp.servers[0].enabled, false);

  // 5. Save Skill
  const p4 = saveBindingSkill(
    "botA",
    "oc_chat",
    "code-audit",
    "# Audit Skill\nDo code audit carefully.",
    "Audits PR code",
    false,
    customDir
  );
  assert.equal(p4.skills.length, 1);
  assert.equal(p4.skills[0].name, "code-audit");
  assert.equal(p4.skills[0].description, "Audits PR code");
  assert.equal(p4.skills[0].disableModelInvocation, false);

  // 6. Toggle Skill
  const p5 = toggleBindingSkill("botA", "oc_chat", "code-audit", true, customDir);
  assert.equal(p5.skills[0].disableModelInvocation, true);

  // 7. Remove Skill
  const p6 = removeBindingSkill("botA", "oc_chat", "code-audit", customDir);
  assert.equal(p6.skills.length, 0);

  // 8. Remove MCP
  const p7 = removeBindingMcp("botA", "oc_chat", "my-server", customDir);
  assert.equal(p7.mcp.servers.length, 0);

  // 9. Save & Load Tools Policy
  const p8 = saveBindingToolsPolicy(
    "botA",
    "oc_chat",
    {
      preset: "full",
      mutatingPolicy: "allow",
      bashPolicy: "unrestricted",
      tools: ["read", "write", "edit", "bash"],
    },
    customDir
  );
  assert.equal(p8.toolsPolicy?.preset, "full");
  assert.equal(p8.toolsPolicy?.mutatingPolicy, "allow");
  assert.equal(p8.toolsPolicy?.bashPolicy, "unrestricted");

  const loadedPolicy = loadBindingToolsPolicy(customDir);
  assert.equal(loadedPolicy?.preset, "full");
  assert.equal(loadedPolicy?.mutatingPolicy, "allow");

  // 10. A binding policy is normalized exactly like the global default.
  saveBindingToolsPolicy(
    "botA",
    "oc_chat",
    {
      preset: "custom",
      mutatingPolicy: "allow",
      allowedBashCommands: ["Echo", "echo", " date "],
      allowedWritePaths: [".circle/cases/", ".circle/cases/"],
      unknownField: true,
    } as any,
    customDir
  );
  const onDisk = JSON.parse(readFileSync(join(customDir, "tools.json"), "utf8"));
  assert.deepEqual(onDisk.allowedBashCommands, ["echo", "date"]);
  assert.deepEqual(onDisk.allowedWritePaths, [".circle/cases/"]);
  assert.equal(onDisk.unknownField, undefined, "unknown fields must not be written");

  // Illegal values are refused rather than silently written.
  assert.throws(
    () => saveBindingToolsPolicy("botA", "oc_chat", { preset: "everything" } as any, customDir),
    /工具策略无效/
  );

  // A hand-edited file is normalized on read too.
  writeFileSync(
    join(customDir, "tools.json"),
    JSON.stringify({ preset: "everything", bashPolicy: "yolo", mutatingPolicy: "allow" })
  );
  const normalizedOnRead = loadBindingToolsPolicy(customDir);
  assert.equal(normalizedOnRead?.preset, undefined);
  assert.equal(normalizedOnRead?.bashPolicy, undefined);
  assert.equal(normalizedOnRead?.mutatingPolicy, "allow");

  console.log("binding_profile check: PASS");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
