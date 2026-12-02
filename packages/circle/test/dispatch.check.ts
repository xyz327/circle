import assert from "node:assert/strict";
import { dispatch } from "../src/dispatch.ts";
import type { Gateway } from "../src/gateway.ts";

const mockGateway: Gateway = {
  start: async () => {},
  stop: () => {},
  status: () => ({ ok: true, state: "mock" }),
  logs: (n = 80) => [`mock log line (n=${n})`],
  prompt: async (text: string) => `echo: ${text}`,
  cancelPrompt: () => ({ ok: true }),
  attach: (toKey: string) => ({ ok: toKey === "target_key" }),
  sessions: () => [{ key: "p2p_stdio" }],
  mount: (key: string, wsId: string, systemPrompt?: string) => ({ ok: wsId !== "invalid" }),
  history: (key: string) => ({ messages: [{ who: "You", text: "hello" }] }),
  resume: (key: string, sid: string) => ({ ok: sid !== "invalid" }),
  reloadSession: (key: string) => ({ ok: Boolean(key), wasLive: key === "live_key" }),
  newSession: async (key: string, name?: string) =>
    key ? { ok: true, id: "s1", name } : { ok: false, error: "missing key" },
  resetLive: () => ({ ok: true }),
  getWorkspaces: () => ({ defaultId: "home", workspaces: [{ id: "home", name: "Home", path: "/tmp" }] }),
  addWorkspace: (name: string, path: string) => ({ defaultId: "home", workspaces: [{ id: "ws1", name, path }] }),
  removeWorkspace: (id: string) => ({ defaultId: "home", workspaces: [] }),
  setDefaultWorkspace: (id: string) => ({ defaultId: id, workspaces: [] }),
  renameWorkspace: (id: string, name: string) => ({ defaultId: "home", workspaces: [{ id, name, path: "/tmp" }] }),
  createWorkspaceDir: (id: string) => ({ defaultId: "home", workspaces: [] }),
  getWorkspaceConfig: (id: string) => ({
    workspace: { id, name: "mock", path: "/tmp", exists: true, isGit: false },
    circle: { exists: false, path: "/tmp/.circle/config.json", rawJson: "", parsed: {} },
    pi: {
      settings: { exists: false, path: "/tmp/.pi/settings.json", rawJson: "", parsed: {} },
      mcp: { exists: false, path: "/tmp/.pi/mcp.json", rawJson: "", servers: [] },
      skills: [],
      agentsMd: { exists: false, path: "/tmp/AGENTS.md", content: "" },
    },
  }),
  saveWorkspaceCircleConfig: async (id: string) => ({ message: "saved circle", detail: {} as any }),
  removeWorkspaceCircleConfig: async (id: string) => ({ message: "removed circle", detail: {} as any }),
  saveWorkspacePiSettings: async (id: string) => ({ message: "saved pi settings", detail: {} as any }),
  removeWorkspacePiSettings: async (id: string) => ({ message: "removed pi settings", detail: {} as any }),
  saveWorkspacePiMcp: async (id: string, name: string) => ({ message: `saved mcp ${name}`, detail: {} as any }),
  toggleWorkspacePiMcp: async (id: string, name: string, enabled: boolean) => ({ message: `toggled mcp ${name} ${enabled}`, detail: {} as any }),
  removeWorkspacePiMcp: async (id: string, name: string) => ({ message: `removed mcp ${name}`, detail: {} as any }),
  syncWorkspaceRootMcp: async (id: string) => ({ message: "synced mcp", detail: {} as any }),
  saveWorkspaceSkill: async (id: string, name: string) => ({ message: `saved skill ${name}`, detail: {} as any }),
  removeWorkspaceSkill: async (id: string, name: string) => ({ message: `removed skill ${name}`, detail: {} as any }),
  toggleWorkspaceSkill: async (id: string, name: string, dis: boolean) => ({ message: `toggled skill ${name} ${dis}`, detail: {} as any }),
  saveWorkspaceAgentsMd: async (id: string) => ({ message: "saved agents.md", detail: {} as any }),
  removeWorkspaceAgentsMd: async (id: string) => ({ message: "removed agents.md", detail: {} as any }),
  getSessionMode: (key: string) => ({ mode: key === "rem_key" ? "remediation" : "triage", isGroup: false }),
  setSessionMode: (key: string, mode: "triage" | "remediation") => ({ ok: true, mode }),
  rollbackSession: async (key: string) => ({ ok: true, message: "rolled back" }),
  getConfig: () => ({ path: "", core: {} as any, channels: {} as any }),
  setConfig: async () => ({ message: "ok", config: {} as any }),
  piGet: async () => ({ extensions: [] }),
  bashBlocks: () => [],
  piInstall: async () => ({ ok: true }),
  piRemove: async () => ({ ok: true }),
  piUpdateSettings: async (patch: any) => ({ message: "updated", patch }),
  piSetAuth: async (providerId: string, apiKey: string) => ({ message: `auth ${providerId}` }),
  piRemoveAuth: async (providerId: string) => ({ message: `removed ${providerId}` }),
  piSaveSkill: async (name: string) => ({ message: `saved skill ${name}` }),
  piRemoveSkill: async (name: string) => ({ message: `removed skill ${name}` }),
  piToggleSkill: async (name: string, disabled: boolean) => ({ message: `toggled ${name} ${disabled}` }),
  piSaveMcp: async (name: string) => ({ message: `saved mcp ${name}` }),
  piToggleMcp: async (name: string, enabled: boolean) => ({ message: `toggled mcp ${name} ${enabled}` }),
  piRemoveMcp: async (name: string) => ({ message: `removed mcp ${name}` }),
  piSaveCustomProvider: async (provider: any) => ({ message: `saved custom provider ${provider.id}` }),
  piRemoveCustomProvider: async (providerId: string) => ({ message: `removed custom provider ${providerId}` }),
  piUpdateModelsJson: async (raw: string) => ({ message: "updated models.json" }),
  getBindingProfile: async (app: string, chatId?: string) => ({
    app,
    chatId: chatId || "",
    profilePath: `/mock/${app}_${chatId || "default"}`,
    exists: true,
    skills: [],
    mcp: { exists: false, path: "", rawJson: "", servers: [] },
  }),
  saveBindingMcp: async (app: string, chatId: string, name: string) => ({ message: `saved mcp ${name}`, detail: {} as any }),
  toggleBindingMcp: async (app: string, chatId: string, name: string, enabled: boolean) => ({ message: `toggled mcp ${name} ${enabled}`, detail: {} as any }),
  removeBindingMcp: async (app: string, chatId: string, name: string) => ({ message: `removed mcp ${name}`, detail: {} as any }),
  saveBindingSkill: async (app: string, chatId: string, name: string) => ({ message: `saved skill ${name}`, detail: {} as any }),
  removeBindingSkill: async (app: string, chatId: string, name: string) => ({ message: `removed skill ${name}`, detail: {} as any }),
  toggleBindingSkill: async (app: string, chatId: string, name: string, dis: boolean) => ({ message: `toggled skill ${name} ${dis}`, detail: {} as any }),
  ensureBindingProfileDir: async (app: string, chatId?: string) => ({ profilePath: `/mock/${app}_${chatId || "default"}` }),
  saveBindingToolsPolicy: async (app: string, chatId: string, policy: any) => ({ message: "saved policy", detail: {} as any }),
  getJobs: () => [],
  addJob: (input) => ({ id: "job_1", name: String(input.name ?? ""), cron: String(input.cron ?? "") }) as any,
  updateJob: (id) => ({ id }) as any,
  removeJob: () => ({ ok: true }),
  runJob: async (id) => ({ at: 0, status: "ok", code: 0, output: id, durationMs: 1 }),
  jobRuns: (query) => [{ at: 1, status: "ok", code: 0, output: query.jobId ?? "all", durationMs: 1 }],
  downloadAudits: (query) => [{ id: "aud_test", at: 1, timestamp: "2026-11-06T00:00:00Z", status: 200, type: "reply" as const, targetId: "om_1", clientIp: "127.0.0.1" }],
  getDownloadOauthCredentials: () => ({ appId: "cli_mock", appSecret: "sec_mock", domain: "feishu" }),
  listTasks: () => [],
  createTask: (input) => ({ id: "task_1", ...input, status: "open", createdAt: 1 }),
  claimTask: (id, claimedBy) => ({ id, claimedBy, status: "claimed" }) as any,
  closeTask: (id, actor, outcome) => ({ id, actor, status: outcome }) as any,
  feishuListChats: async () => [{ id: "oc_test", name: "Test Group", app: "default" }],
  feishuResolveEntities: async (ids: string[]) => ({ [ids[0] || "ou_1"]: { id: ids[0] || "ou_1", name: "Alice", kind: "dm" } }),
  subscribeEvents: () => () => {},
};

// 1. Status RPC
const res1 = await dispatch(mockGateway, { id: "1", method: "status" });
assert.equal(res1.ok, true);
assert.deepEqual(res1.result, { ok: true, state: "mock" });

// 2. Logs RPC
const res2 = await dispatch(mockGateway, { id: "2", method: "logs", params: { n: 10 } });
assert.equal(res2.ok, true);
assert.deepEqual(res2.result, ["mock log line (n=10)"]);

// 3. Prompt RPC
const res3 = await dispatch(mockGateway, { id: "3", method: "prompt", params: { text: "hello world" } });
assert.equal(res3.ok, true);
assert.equal(res3.result, "echo: hello world");

// 4. Prompt Missing Text
const res4 = await dispatch(mockGateway, { id: "4", method: "prompt", params: {} });
assert.equal(res4.ok, false);
assert.match(res4.error!, /missing text/);

// 5. Unknown Method
const res5 = await dispatch(mockGateway, { id: "5", method: "unknown.method" as any });
assert.equal(res5.ok, false);
assert.match(res5.error!, /unknown method/);


// 6. Pi Settings RPC
const res6 = await dispatch(mockGateway, { id: "6", method: "pi.settings.update", params: { defaultProvider: "cursor" } });
assert.equal(res6.ok, true);

// 7. Pi Skills Save RPC
const res7 = await dispatch(mockGateway, { id: "7", method: "pi.skills.save", params: { name: "test-skill", content: "# Test" } });
assert.equal(res7.ok, true);

// 8. Pi Auth Set RPC
const res8 = await dispatch(mockGateway, { id: "8", method: "pi.auth.set", params: { providerId: "openai", apiKey: "sk-test" } });
assert.equal(res8.ok, true);

// 9. Pi MCP Save RPC
const res9 = await dispatch(mockGateway, { id: "9", method: "pi.mcp.save", params: { name: "fs", config: { command: "npx" } } });
assert.equal(res9.ok, true);


// 10. Pi Custom Provider RPC
const res10 = await dispatch(mockGateway, { id: "10", method: "pi.custom_provider.save", params: { id: "my-openai", baseUrl: "https://api.test/v1" } });
assert.equal(res10.ok, true);

// 11. Pi Models JSON RPC
const res11 = await dispatch(mockGateway, { id: "11", method: "pi.models_json.update", params: { rawJson: '{"providers":{}}' } });
assert.equal(res11.ok, true);


// 12. Workspace Config RPCs
const res12 = await dispatch(mockGateway, { id: "12", method: "workspaces.config.get", params: { id: "home" } });
assert.equal(res12.ok, true);
assert.equal((res12.result as any).workspace.id, "home");

const res13 = await dispatch(mockGateway, { id: "13", method: "workspaces.config.saveCircle", params: { id: "home", rawJson: "{}" } });
assert.equal(res13.ok, true);

const res14 = await dispatch(mockGateway, { id: "14", method: "workspaces.config.savePiSettings", params: { id: "home", rawJson: "{}" } });
assert.equal(res14.ok, true);

const res15 = await dispatch(mockGateway, { id: "15", method: "workspaces.config.savePiMcp", params: { id: "home", name: "fs", config: {} } });
assert.equal(res15.ok, true);

const res15b = await dispatch(mockGateway, { id: "15b", method: "workspaces.config.syncMcp", params: { id: "home" } });
assert.equal(res15b.ok, true);

const res16 = await dispatch(mockGateway, { id: "16", method: "workspaces.config.saveSkill", params: { id: "home", name: "ws-skill", content: "skill" } });
assert.equal(res16.ok, true);

const res17 = await dispatch(mockGateway, { id: "17", method: "workspaces.config.saveAgentsMd", params: { id: "home", content: "# Hello" } });
assert.equal(res17.ok, true);

// 18. Binding Profile RPCs
const res18 = await dispatch(mockGateway, { id: "18", method: "binding.profile.get", params: { app: "botA", chatId: "oc_1" } });
assert.equal(res18.ok, true);
assert.equal((res18.result as any).app, "botA");

const res19 = await dispatch(mockGateway, { id: "19", method: "binding.profile.saveMcp", params: { app: "botA", chatId: "oc_1", name: "fs", config: {} } });
assert.equal(res19.ok, true);

const res20 = await dispatch(mockGateway, { id: "20", method: "binding.profile.saveSkill", params: { app: "botA", chatId: "oc_1", name: "review", content: "# Review" } });
assert.equal(res20.ok, true);

const res21 = await dispatch(mockGateway, { id: "21", method: "binding.profile.ensureDir", params: { app: "botA", chatId: "oc_1" } });
assert.equal(res21.ok, true);

const res21b = await dispatch(mockGateway, { id: "21b", method: "binding.profile.saveToolsPolicy", params: { app: "botA", chatId: "oc_1", policy: { preset: "readonly" } } });
assert.equal(res21b.ok, true);

// 22. Feishu list chats & resolve entities RPC
const res22 = await dispatch(mockGateway, { id: "22", method: "feishu.chats.list" });
assert.equal(res22.ok, true);
assert.equal(Array.isArray(res22.result), true);
assert.equal((res22.result as any[])[0]?.id, "oc_test");

const res23 = await dispatch(mockGateway, { id: "23", method: "feishu.entities.resolve", params: { ids: ["ou_1"] } });
assert.equal(res23.ok, true);
assert.equal((res23.result as any)["ou_1"]?.name, "Alice");

// 23b. Scheduled jobs
const res23b = await dispatch(mockGateway, { id: "23b", method: "jobs.add", params: { name: "pull", cron: "0 9 * * *" } });
assert.equal(res23b.ok, true);
assert.equal((res23b.result as any).id, "job_1");

const res23c = await dispatch(mockGateway, { id: "23c", method: "jobs.run", params: {} });
assert.equal(res23c.ok, false);
assert.match(res23c.error!, /missing id/);

const res23d = await dispatch(mockGateway, { id: "23d", method: "jobs.run", params: { id: "job_1" } });
assert.equal(res23d.ok, true);
assert.equal((res23d.result as any).status, "ok");

const res23e = await dispatch(mockGateway, { id: "23e", method: "jobs.runs", params: { jobId: "job_1", days: 7 } });
assert.equal(res23e.ok, true);
assert.equal((res23e.result as any[])[0]?.output, "job_1");

// 23f. Download audits
const res23f = await dispatch(mockGateway, { id: "23f", method: "downloads.audits", params: { type: "reply" } });
assert.equal(res23f.ok, true);
assert.equal((res23f.result as any[])[0]?.id, "aud_test");

// 24. Session Mode & Rollback RPCs
const res24a = await dispatch(mockGateway, { id: "24a", method: "session.mode.get", params: { key: "k1" } });
assert.equal(res24a.ok, true);
assert.equal((res24a.result as any).mode, "triage");

const res24b = await dispatch(mockGateway, { id: "24b", method: "session.mode.set", params: { key: "k1", mode: "remediation" } });
assert.equal(res24b.ok, true);
assert.equal((res24b.result as any).mode, "remediation");

const res24c = await dispatch(mockGateway, { id: "24c", method: "session.rollback", params: { key: "k1" } });
assert.equal(res24c.ok, true);
assert.equal((res24c.result as any).message, "rolled back");

console.log("circle dispatch check: PASS");
