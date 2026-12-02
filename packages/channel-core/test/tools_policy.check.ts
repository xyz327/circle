import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  extractPathFromArgs,
  isPathAllowed,
  loadGlobalToolsPolicy,
  loadWorkspaceToolsPolicy,
  normalizeBindingToolsPolicy,
  resolveEffectiveToolsPolicy,
} from "../src/runner/tools_policy.ts";

const normalized = normalizeBindingToolsPolicy({
  preset: "custom",
  bashPolicy: "unrestricted",
  mutatingPolicy: "deny",
  tools: ["read", " bash ", 1],
  allowedBashCommands: ["Echo", "date", "rm -rf", "../bad"],
  allowedWritePaths: [".circle/cases/", " .agents/project/ ", "reports/*.md"],
  extra: "nope",
});
assert.deepEqual(normalized, {
  preset: "custom",
  bashPolicy: "unrestricted",
  mutatingPolicy: "deny",
  tools: ["read", "bash"],
  allowedBashCommands: ["echo", "date"],
  allowedWritePaths: [".circle/cases/", ".agents/project/", "reports/*.md"],
});
assert.equal(normalizeBindingToolsPolicy({ preset: "yolo" }), undefined);
assert.equal(normalizeBindingToolsPolicy({}), undefined);

// Path allowlist checks
assert.equal(isPathAllowed(".circle/cases/acme/server/orders/foo.md", [".circle/cases/"]), true);
assert.equal(isPathAllowed(".circle/cases/acme/server/orders/foo.md", [".circle/cases"]), true);
assert.equal(isPathAllowed("server/billing/main.go", [".circle/cases/"]), false);
assert.equal(isPathAllowed(".circle/cases/../../etc/passwd", [".circle/cases/"]), false);
assert.equal(isPathAllowed("reports/2026-10-26.md", ["reports/*.md"]), true);
assert.equal(isPathAllowed("reports/2026-10-26.txt", ["reports/*.md"]), false);
assert.equal(isPathAllowed("/ws/.circle/cases/foo.md", [".circle/cases/"], "/ws"), true);

// Extract path from tool args
assert.equal(extractPathFromArgs({ path: "foo.md" }), "foo.md");
assert.equal(extractPathFromArgs({ file_path: "bar.ts" }), "bar.ts");
assert.equal(extractPathFromArgs({ filePath: "baz.go" }), "baz.go");
assert.equal(extractPathFromArgs(null), undefined);
assert.equal(extractPathFromArgs({}), undefined);

const session = { preset: "triage" as const, bashPolicy: "strict" as const };
const binding = { preset: "custom" as const, bashPolicy: "disabled" as const, allowedWritePaths: [".circle/cases/"] };
const global = { preset: "custom" as const, bashPolicy: "unrestricted" as const };
// session inherits allowedWritePaths from binding
const resolved = resolveEffectiveToolsPolicy(session, binding, global);
assert.equal(resolved?.preset, "triage");
assert.deepEqual(resolved?.allowedWritePaths, [".circle/cases/"]);
assert.equal(resolveEffectiveToolsPolicy(undefined, binding, global), binding);
assert.equal(resolveEffectiveToolsPolicy(undefined, undefined, global), global);
assert.equal(resolveEffectiveToolsPolicy(undefined, undefined, undefined), undefined);

// Workspace tools policy
const wsDir = mkdtempSync(join(tmpdir(), "circle-ws-policy-"));
mkdirSync(join(wsDir, ".circle"), { recursive: true });
writeFileSync(join(wsDir, ".circle", "config.json"), JSON.stringify({
  allowedWritePaths: [".circle/cases/", ".agents/wiki/"],
}));
const wsLoaded = loadWorkspaceToolsPolicy(wsDir);
assert.deepEqual(wsLoaded?.allowedWritePaths, [".circle/cases/", ".agents/wiki/"]);

const dir = mkdtempSync(join(tmpdir(), "circle-tools-policy-"));
const settings = join(dir, "settings.json");
writeFileSync(settings, JSON.stringify({
  defaultProvider: "magpie",
  defaultToolsPolicy: { bashPolicy: "unrestricted", mutatingPolicy: "deny", preset: "custom" },
}));
assert.equal(loadGlobalToolsPolicy(settings)?.bashPolicy, "unrestricted");
assert.equal(loadGlobalToolsPolicy(join(dir, "missing.json")), undefined);

console.log("tools policy check: PASS");
