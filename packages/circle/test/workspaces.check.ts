import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempStateDir = mkdtempSync(join(tmpdir(), "circle-ws-test-"));
process.env.CIRCLE_STATE_DIR = tempStateDir;
process.env.CIRCLE_HOME = join(tempStateDir, "home");

const {
  loadWorkspaces,
  addWorkspace,
  removeWorkspace,
  setDefaultWorkspace,
  renameWorkspace,
  inspectWorkspaceConfig,
  saveWorkspaceCircleConfig,
  removeWorkspaceCircleConfig,
  saveWorkspacePiSettings,
  removeWorkspacePiSettings,
  saveWorkspacePiMcp,
  toggleWorkspacePiMcp,
  removeWorkspacePiMcp,
  syncWorkspaceRootMcp,
  saveWorkspaceSkill,
  toggleWorkspaceSkill,
  removeWorkspaceSkill,
  saveWorkspaceAgentsMd,
  removeWorkspaceAgentsMd,
  HOME_WORKSPACE_ID,
} = await import("../src/workspaces.ts");

try {
  // 1. Initial load has Home workspace
  const cat1 = loadWorkspaces();
  assert.equal(cat1.defaultId, HOME_WORKSPACE_ID);
  assert.equal(cat1.workspaces.length, 1);
  assert.equal(cat1.workspaces[0].id, HOME_WORKSPACE_ID);
  assert.equal(cat1.workspaces[0].summary?.exists, true);

  // 2. Add a new workspace
  const wsDir = join(tempStateDir, "my-project");
  const ws = addWorkspace("My Project", wsDir);
  assert.equal(ws.name, "My Project");
  assert.equal(ws.path, wsDir);

  const cat2 = loadWorkspaces();
  assert.equal(cat2.workspaces.length, 2);

  // 3. Rename workspace
  renameWorkspace(ws.id, "Renamed Project");
  const catRename = loadWorkspaces();
  assert.equal(catRename.workspaces.find((w: any) => w.id === ws.id)?.name, "Renamed Project");

  // 4. Initial config inspect on empty workspace
  const initialInspect = inspectWorkspaceConfig(ws.id);
  assert.equal(initialInspect.workspace.exists, true);
  assert.equal(initialInspect.circle.exists, false);
  assert.equal(initialInspect.pi.settings.exists, false);
  assert.equal(initialInspect.pi.mcp.exists, false);
  assert.equal(initialInspect.pi.skills.length, 0);
  assert.equal(initialInspect.pi.agentsMd.exists, false);

  // 5. Circle Config: Save & Remove
  saveWorkspaceCircleConfig(ws.id, {
    config: {
      model: "anthropic/claude-3-5-sonnet",
      language: "zh",
      runType: "parallel",
    },
  });
  const afterCircle = inspectWorkspaceConfig(ws.id);
  assert.equal(afterCircle.circle.exists, true);
  assert.equal(afterCircle.circle.parsed.model, "anthropic/claude-3-5-sonnet");

  removeWorkspaceCircleConfig(ws.id);
  assert.equal(inspectWorkspaceConfig(ws.id).circle.exists, false);

  // 6. Pi Settings: Save & Remove
  saveWorkspacePiSettings(ws.id, {
    settings: {
      defaultProvider: "anthropic",
      defaultModel: "claude-3-5-sonnet",
      defaultThinkingLevel: "medium",
    },
  });
  const afterPi = inspectWorkspaceConfig(ws.id);
  assert.equal(afterPi.pi.settings.exists, true);
  assert.equal(afterPi.pi.settings.parsed.defaultProvider, "anthropic");

  removeWorkspacePiSettings(ws.id);
  assert.equal(inspectWorkspaceConfig(ws.id).pi.settings.exists, false);

  // 7. Pi MCP: Save, Toggle, Remove
  saveWorkspacePiMcp(ws.id, "memory", {
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
    enabled: true,
  });
  let afterMcp = inspectWorkspaceConfig(ws.id);
  assert.equal(afterMcp.pi.mcp.exists, true);
  assert.equal(afterMcp.pi.mcp.servers.length, 1);
  assert.equal(afterMcp.pi.mcp.servers[0].name, "memory");
  assert.equal(afterMcp.pi.mcp.servers[0].enabled, true);

  toggleWorkspacePiMcp(ws.id, "memory", false);
  afterMcp = inspectWorkspaceConfig(ws.id);
  assert.equal(afterMcp.pi.mcp.servers[0].enabled, false);

  removeWorkspacePiMcp(ws.id, "memory");
  afterMcp = inspectWorkspaceConfig(ws.id);
  assert.equal(afterMcp.pi.mcp.servers.length, 0);


  // 7.1 MCP Fallback: Read root .mcp.json when .pi/mcp.json does not exist
  const rootMcpFile = join(wsDir, ".mcp.json");
  writeFileSync(rootMcpFile, JSON.stringify({
    mcpServers: {
      "root-tool": {
        command: "node",
        args: ["server.js"],
        enabled: true,
      },
    },
  }, null, 2));

  const afterRootMcp = inspectWorkspaceConfig(ws.id);
  assert.equal(afterRootMcp.pi.mcp.exists, true);
  assert.equal(afterRootMcp.pi.mcp.source, "root");
  assert.equal(afterRootMcp.pi.mcp.servers.length, 1);
  assert.equal(afterRootMcp.pi.mcp.servers[0].name, "root-tool");

  // Sync root .mcp.json to .pi/mcp.json
  syncWorkspaceRootMcp(ws.id);
  const afterSyncMcp = inspectWorkspaceConfig(ws.id);
  assert.equal(afterSyncMcp.pi.mcp.exists, true);
  assert.equal(afterSyncMcp.pi.mcp.source, "pi");
  assert.equal(afterSyncMcp.pi.mcp.servers[0].name, "root-tool");

  // Removing server when root .mcp.json exists should keep .pi/mcp.json with empty servers to override root
  const afterRemoveWithRoot = removeWorkspacePiMcp(ws.id, "root-tool");
  assert.equal(afterRemoveWithRoot.pi.mcp.exists, true);
  assert.equal(afterRemoveWithRoot.pi.mcp.source, "pi");
  assert.equal(afterRemoveWithRoot.pi.mcp.servers.length, 0);

  // Clean up files for next tests
  rmSync(rootMcpFile, { force: true });
  const piMcpFile = join(wsDir, ".pi", "mcp.json");
  if (existsSync(piMcpFile)) rmSync(piMcpFile, { force: true });
  // 8. Pi Skills: Save, Toggle, Remove
  saveWorkspaceSkill(
    ws.id,
    "project-deploy",
    "Deploy instructions here...",
    "Deploy project to production",
    false,
  );
  let afterSkill = inspectWorkspaceConfig(ws.id);
  assert.equal(afterSkill.pi.skills.length, 1);
  assert.equal(afterSkill.pi.skills[0].name, "project-deploy");
  assert.equal(afterSkill.pi.skills[0].description, "Deploy project to production");
  assert.equal(afterSkill.pi.skills[0].disableModelInvocation, false);

  toggleWorkspaceSkill(ws.id, "project-deploy", true);
  afterSkill = inspectWorkspaceConfig(ws.id);
  assert.equal(afterSkill.pi.skills[0].disableModelInvocation, true);

  removeWorkspaceSkill(ws.id, "project-deploy");
  afterSkill = inspectWorkspaceConfig(ws.id);
  assert.equal(afterSkill.pi.skills.length, 0);

  // 9. AGENTS.md: Save & Remove
  saveWorkspaceAgentsMd(ws.id, "# Custom Agent Instructions\nDo clean work.");
  let afterAgents = inspectWorkspaceConfig(ws.id);
  assert.equal(afterAgents.pi.agentsMd.exists, true);
  assert.match(afterAgents.pi.agentsMd.content, /Custom Agent Instructions/);

  removeWorkspaceAgentsMd(ws.id);
  afterAgents = inspectWorkspaceConfig(ws.id);
  assert.equal(afterAgents.pi.agentsMd.exists, false);

  // 10. Set default workspace
  setDefaultWorkspace(ws.id);
  const cat3 = loadWorkspaces();
  assert.equal(cat3.defaultId, ws.id);

  // 11. Remove workspace and ensure default falls back to home
  removeWorkspace(ws.id);
  const cat4 = loadWorkspaces();
  assert.equal(cat4.defaultId, HOME_WORKSPACE_ID);
  assert.equal(cat4.workspaces.length, 1);

  // 12. Cannot remove home
  assert.throws(() => removeWorkspace(HOME_WORKSPACE_ID), /cannot remove Home/);

  console.log("circle workspaces check: PASS");
} finally {
  rmSync(tempStateDir, { recursive: true, force: true });
}
