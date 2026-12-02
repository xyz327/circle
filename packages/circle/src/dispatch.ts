import { existsSync, openSync, readSync, closeSync, statSync } from "node:fs";
import { TaskError, type TaskStatus } from "@circle/mcp";
import type { Gateway } from "./gateway.ts";
import { gatewayLogPath } from "./paths.ts";
import type { RpcRequest, RpcResponse } from "./protocol.ts";

export async function dispatch(gateway: Gateway, req: RpcRequest): Promise<RpcResponse> {
  try {
    switch (req.method) {
      case "status":
        return { id: req.id, ok: true, result: gateway.status() };
      case "logs":
        return { id: req.id, ok: true, result: gateway.logs(Number(req.params?.n) || 80) };
      case "prompt": {
        const text = String(req.params?.text ?? "");
        if (!text) return { id: req.id, ok: false, error: "missing text" };
        const key = typeof req.params?.key === "string" ? req.params.key : undefined;
        const result = await gateway.prompt(text, key);
        return { id: req.id, ok: true, result };
      }
      case "prompt.cancel": {
        const out = gateway.cancelPrompt();
        if (!out.ok) return { id: req.id, ok: false, error: out.error ?? "nothing to cancel" };
        return { id: req.id, ok: true, result: out };
      }
      case "attach": {
        const toKey = String(req.params?.toKey ?? "");
        if (!toKey) return { id: req.id, ok: true, result: gateway.sessions() };
        return { id: req.id, ok: true, result: gateway.attach(toKey) };
      }
      case "sessions":
        return { id: req.id, ok: true, result: gateway.sessions() };
      case "session.mount": {
        const workspaceId = String(req.params?.workspaceId ?? "").trim();
        const systemPrompt = typeof req.params?.systemPrompt === "string" ? req.params.systemPrompt : undefined;
        if (!workspaceId) return { id: req.id, ok: false, error: "missing workspaceId" };
        return {
          id: req.id,
          ok: true,
          result: gateway.mount(String(req.params?.key ?? ""), workspaceId, systemPrompt),
        };
      }
      case "session.history": {
        const key = String(req.params?.key ?? "");
        const sid = String(req.params?.id ?? "").trim();
        return { id: req.id, ok: true, result: gateway.history(key, sid || undefined) };
      }
      case "session.resume": {
        const sessionId = String(req.params?.id ?? "").trim();
        if (!sessionId) return { id: req.id, ok: false, error: "missing id" };
        return {
          id: req.id,
          ok: true,
          result: gateway.resume(String(req.params?.key ?? ""), sessionId),
        };
      }
      case "session.reload": {
        const key = String(req.params?.key ?? "").trim();
        if (!key) return { id: req.id, ok: false, error: "missing key" };
        return { id: req.id, ok: true, result: gateway.reloadSession(key) };
      }
      case "session.mode.get": {
        const key = String(req.params?.key ?? "").trim();
        if (!key) return { id: req.id, ok: false, error: "missing key" };
        return { id: req.id, ok: true, result: gateway.getSessionMode(key) };
      }
      case "session.mode.set": {
        const key = String(req.params?.key ?? "").trim();
        const mode = String(req.params?.mode ?? "").trim();
        if (!key) return { id: req.id, ok: false, error: "missing key" };
        if (mode !== "triage" && mode !== "remediation") {
          return { id: req.id, ok: false, error: "mode must be triage or remediation" };
        }
        const res = gateway.setSessionMode(key, mode as "triage" | "remediation");
        if (!res.ok) return { id: req.id, ok: false, error: res.error || "failed to set session mode" };
        return { id: req.id, ok: true, result: res };
      }
      case "session.rollback": {
        const key = String(req.params?.key ?? "").trim();
        if (!key) return { id: req.id, ok: false, error: "missing key" };
        const result = await gateway.rollbackSession(key);
        if (!result.ok) return { id: req.id, ok: false, error: result.message || "rollback failed" };
        return { id: req.id, ok: true, result };
      }
      case "session.new": {
        const key = String(req.params?.key ?? "").trim();
        if (!key) return { id: req.id, ok: false, error: "missing key" };
        const name = String(req.params?.name ?? "").trim();
        return {
          id: req.id,
          ok: true,
          result: await gateway.newSession(key, name || undefined),
        };
      }
      case "sessions.resetLive":
        return { id: req.id, ok: true, result: gateway.resetLive() };
      case "workspaces.get":
        return { id: req.id, ok: true, result: gateway.getWorkspaces() };
      case "workspaces.add": {
        const path = String(req.params?.path ?? "").trim();
        if (!path) return { id: req.id, ok: false, error: "missing path" };
        return {
          id: req.id,
          ok: true,
          result: gateway.addWorkspace(String(req.params?.name ?? ""), path),
        };
      }
      case "workspaces.remove": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: gateway.removeWorkspace(id) };
      }
      case "workspaces.setDefault": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: gateway.setDefaultWorkspace(id) };
      }
      case "workspaces.rename": {
        const id = String(req.params?.id ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: gateway.renameWorkspace(id, name) };
      }
      case "workspaces.createDir": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: gateway.createWorkspaceDir(id) };
      }
      case "workspaces.config.get": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: gateway.getWorkspaceConfig(id) };
      }
      case "workspaces.config.saveCircle": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: await gateway.saveWorkspaceCircleConfig(id, req.params ?? {}) };
      }
      case "workspaces.config.removeCircle": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: await gateway.removeWorkspaceCircleConfig(id) };
      }
      case "workspaces.config.savePiSettings": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: await gateway.saveWorkspacePiSettings(id, req.params ?? {}) };
      }
      case "workspaces.config.removePiSettings": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: await gateway.removeWorkspacePiSettings(id) };
      }
      case "workspaces.config.savePiMcp": {
        const id = String(req.params?.id ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const config = (req.params?.config && typeof req.params.config === "object") ? (req.params.config as Record<string, unknown>) : {};
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.saveWorkspacePiMcp(id, name, config) };
      }
      case "workspaces.config.togglePiMcp": {
        const id = String(req.params?.id ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const enabled = Boolean(req.params?.enabled);
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.toggleWorkspacePiMcp(id, name, enabled) };
      }
      case "workspaces.config.removePiMcp": {
        const id = String(req.params?.id ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.removeWorkspacePiMcp(id, name) };
      }
      case "workspaces.config.syncMcp": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: await gateway.syncWorkspaceRootMcp(id) };
      }
      case "workspaces.config.saveSkill": {
        const id = String(req.params?.id ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const content = String(req.params?.content ?? "");
        const description = req.params?.description !== undefined ? String(req.params.description) : undefined;
        const disableModelInvocation = req.params?.disableModelInvocation !== undefined ? Boolean(req.params.disableModelInvocation) : undefined;
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.saveWorkspaceSkill(id, name, content, description, disableModelInvocation) };
      }
      case "workspaces.config.removeSkill": {
        const id = String(req.params?.id ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.removeWorkspaceSkill(id, name) };
      }
      case "workspaces.config.toggleSkill": {
        const id = String(req.params?.id ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const disableModelInvocation = Boolean(req.params?.disableModelInvocation);
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.toggleWorkspaceSkill(id, name, disableModelInvocation) };
      }
      case "workspaces.config.saveAgentsMd": {
        const id = String(req.params?.id ?? "").trim();
        const content = String(req.params?.content ?? "");
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: await gateway.saveWorkspaceAgentsMd(id, content) };
      }
      case "workspaces.config.removeAgentsMd": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: await gateway.removeWorkspaceAgentsMd(id) };
      }
      case "binding.profile.get": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = req.params?.chatId !== undefined ? String(req.params.chatId).trim() : undefined;
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        return { id: req.id, ok: true, result: await gateway.getBindingProfile(app, chatId, customDir) };
      }
      case "binding.profile.saveMcp": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = String(req.params?.chatId ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const config = (req.params?.config && typeof req.params.config === "object") ? (req.params.config as Record<string, unknown>) : {};
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.saveBindingMcp(app, chatId, name, config, customDir) };
      }
      case "binding.profile.toggleMcp": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = String(req.params?.chatId ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const enabled = Boolean(req.params?.enabled);
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.toggleBindingMcp(app, chatId, name, enabled, customDir) };
      }
      case "binding.profile.removeMcp": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = String(req.params?.chatId ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.removeBindingMcp(app, chatId, name, customDir) };
      }
      case "binding.profile.saveSkill": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = String(req.params?.chatId ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const content = String(req.params?.content ?? "");
        const description = req.params?.description !== undefined ? String(req.params.description) : undefined;
        const disableModelInvocation = req.params?.disableModelInvocation !== undefined ? Boolean(req.params.disableModelInvocation) : undefined;
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.saveBindingSkill(app, chatId, name, content, description, disableModelInvocation, customDir) };
      }
      case "binding.profile.removeSkill": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = String(req.params?.chatId ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.removeBindingSkill(app, chatId, name, customDir) };
      }
      case "binding.profile.toggleSkill": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = String(req.params?.chatId ?? "").trim();
        const name = String(req.params?.name ?? "").trim();
        const disableModelInvocation = Boolean(req.params?.disableModelInvocation);
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        if (!name) return { id: req.id, ok: false, error: "missing name" };
        return { id: req.id, ok: true, result: await gateway.toggleBindingSkill(app, chatId, name, disableModelInvocation, customDir) };
      }
      case "binding.profile.saveToolsPolicy": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = String(req.params?.chatId ?? "").trim();
        const policy = (req.params?.policy && typeof req.params.policy === "object") ? (req.params.policy as any) : {};
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        return { id: req.id, ok: true, result: await gateway.saveBindingToolsPolicy(app, chatId, policy, customDir) };
      }
      case "binding.profile.ensureDir": {
        const app = String(req.params?.app ?? "").trim();
        const chatId = req.params?.chatId !== undefined ? String(req.params.chatId).trim() : undefined;
        const customDir = req.params?.customDir !== undefined ? String(req.params.customDir).trim() : undefined;
        if (!app) return { id: req.id, ok: false, error: "missing app" };
        return { id: req.id, ok: true, result: await gateway.ensureBindingProfileDir(app, chatId, customDir) };
      }
      case "feishu.chats.list": {
        const appId = typeof req.params?.app === "string" ? req.params.app : undefined;
        return { id: req.id, ok: true, result: await gateway.feishuListChats(appId) };
      }
      case "feishu.entities.resolve": {
        const ids = Array.isArray(req.params?.ids) ? req.params.ids.filter((x): x is string => typeof x === "string") : [];
        const appId = typeof req.params?.app === "string" ? req.params.app : undefined;
        return { id: req.id, ok: true, result: await gateway.feishuResolveEntities(ids, appId) };
      }
      case "jobs.list":
        return { id: req.id, ok: true, result: gateway.getJobs() };
      case "jobs.add":
        return { id: req.id, ok: true, result: gateway.addJob(req.params ?? {}) };
      case "jobs.update": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: gateway.updateJob(id, req.params ?? {}) };
      }
      case "jobs.remove": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: gateway.removeJob(id) };
      }
      case "jobs.run": {
        const id = String(req.params?.id ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: await gateway.runJob(id) };
      }
      case "jobs.runs": {
        const jobId = String(req.params?.jobId ?? "").trim();
        const days = Number(req.params?.days);
        const limit = Number(req.params?.limit);
        return {
          id: req.id,
          ok: true,
          result: gateway.jobRuns({
            ...(jobId ? { jobId } : {}),
            ...(Number.isFinite(days) ? { days } : {}),
            ...(Number.isFinite(limit) ? { limit } : {}),
          }),
        };
      }
      case "downloads.audits": {
        const type = typeof req.params?.type === "string" ? req.params.type : undefined;
        const chatId = typeof req.params?.chatId === "string" ? req.params.chatId : undefined;
        const days = Number(req.params?.days);
        const limit = Number(req.params?.limit);
        return {
          id: req.id,
          ok: true,
          result: gateway.downloadAudits({
            ...(type ? { type } : {}),
            ...(chatId ? { chatId } : {}),
            ...(Number.isFinite(days) ? { days } : {}),
            ...(Number.isFinite(limit) ? { limit } : {}),
          }),
        };
      }
      case "tasks.list": {
        const workspaceId = String(req.params?.workspaceId ?? "").trim();
        const status = String(req.params?.status ?? "").trim();
        const staleAfterMs = Number(req.params?.staleAfterMs);
        if (status && status !== "open" && status !== "claimed" && status !== "done" && status !== "dropped") {
          return { id: req.id, ok: false, error: `不认识的状态: ${status}` };
        }
        return {
          id: req.id,
          ok: true,
          result: gateway.listTasks({
            ...(workspaceId ? { workspaceId } : {}),
            ...(status ? { status: status as TaskStatus } : {}),
            staleOnly: req.params?.staleOnly === true,
            ...(Number.isFinite(staleAfterMs) && staleAfterMs >= 0 ? { staleAfterMs } : {}),
          }),
        };
      }
      case "tasks.create":
        return {
          id: req.id,
          ok: true,
          result: gateway.createTask({
            workspaceId: String(req.params?.workspaceId ?? ""),
            caseId: String(req.params?.caseId ?? ""),
            title: String(req.params?.title ?? ""),
            scope: String(req.params?.scope ?? ""),
            suggestion: typeof req.params?.suggestion === "string" ? req.params.suggestion : undefined,
            createdBy: String(req.params?.createdBy ?? ""),
          }),
        };
      case "tasks.claim": {
        const id = String(req.params?.id ?? "").trim();
        const claimedBy = String(req.params?.claimedBy ?? "").trim();
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        return { id: req.id, ok: true, result: gateway.claimTask(id, claimedBy) };
      }
      case "tasks.close": {
        const id = String(req.params?.id ?? "").trim();
        const actor = String(req.params?.actor ?? "").trim();
        const outcome = String(req.params?.outcome ?? "").trim();
        const resolution = typeof req.params?.resolution === "string" ? req.params.resolution : undefined;
        if (!id) return { id: req.id, ok: false, error: "missing id" };
        if (outcome !== "done" && outcome !== "dropped") {
          return { id: req.id, ok: false, error: "outcome 只能是 done 或 dropped" };
        }
        return { id: req.id, ok: true, result: gateway.closeTask(id, actor, outcome, resolution) };
      }
      case "config.get":
        return { id: req.id, ok: true, result: gateway.getConfig() };
      case "config.set":
        return { id: req.id, ok: true, result: await gateway.setConfig(req.params ?? {}) };
      case "pi.bashBlocks": {
        const limit = Number(req.params?.limit);
        return { id: req.id, ok: true, result: gateway.bashBlocks(Number.isFinite(limit) ? limit : 50) };
      }
      case "pi.get":
        return { id: req.id, ok: true, result: await gateway.piGet() };
      case "pi.install": {
        const source = String(req.params?.source ?? "").trim();
        if (!source) return { id: req.id, ok: false, error: "missing source" };
        return { id: req.id, ok: true, result: await gateway.piInstall(source) };
      }
      case "pi.remove": {
        const source = String(req.params?.source ?? "").trim();
        if (!source) return { id: req.id, ok: false, error: "missing source" };
        return { id: req.id, ok: true, result: await gateway.piRemove(source) };
      }
      case "pi.settings.update": {
        return { id: req.id, ok: true, result: await gateway.piUpdateSettings(req.params ?? {}) };
      }
      case "pi.auth.set": {
        const providerId = String(req.params?.providerId ?? "").trim();
        const apiKey = String(req.params?.apiKey ?? "").trim();
        const type = req.params?.type ? String(req.params.type) : "api_key";
        if (!providerId || !apiKey) return { id: req.id, ok: false, error: "missing providerId or apiKey" };
        return { id: req.id, ok: true, result: await gateway.piSetAuth(providerId, apiKey, type) };
      }
      case "pi.auth.remove": {
        const providerId = String(req.params?.providerId ?? "").trim();
        if (!providerId) return { id: req.id, ok: false, error: "missing providerId" };
        return { id: req.id, ok: true, result: await gateway.piRemoveAuth(providerId) };
      }
      case "pi.skills.save": {
        const name = String(req.params?.name ?? "").trim();
        const content = String(req.params?.content ?? "");
        const description = req.params?.description !== undefined ? String(req.params.description) : undefined;
        const disableModelInvocation = req.params?.disableModelInvocation !== undefined ? Boolean(req.params.disableModelInvocation) : undefined;
        if (!name) return { id: req.id, ok: false, error: "missing skill name" };
        return { id: req.id, ok: true, result: await gateway.piSaveSkill(name, content, description, disableModelInvocation) };
      }
      case "pi.skills.remove": {
        const name = String(req.params?.name ?? "").trim();
        if (!name) return { id: req.id, ok: false, error: "missing skill name" };
        return { id: req.id, ok: true, result: await gateway.piRemoveSkill(name) };
      }
      case "pi.skills.toggle": {
        const name = String(req.params?.name ?? "").trim();
        const disableModelInvocation = Boolean(req.params?.disableModelInvocation);
        if (!name) return { id: req.id, ok: false, error: "missing skill name" };
        return { id: req.id, ok: true, result: await gateway.piToggleSkill(name, disableModelInvocation) };
      }
      case "pi.mcp.save": {
        const name = String(req.params?.name ?? "").trim();
        const config = (req.params?.config ?? {}) as Record<string, unknown>;
        if (!name) return { id: req.id, ok: false, error: "missing mcp server name" };
        return { id: req.id, ok: true, result: await gateway.piSaveMcp(name, config) };
      }
      case "pi.mcp.toggle": {
        const name = String(req.params?.name ?? "").trim();
        const enabled = Boolean(req.params?.enabled);
        if (!name) return { id: req.id, ok: false, error: "missing mcp server name" };
        return { id: req.id, ok: true, result: await gateway.piToggleMcp(name, enabled) };
      }
      case "pi.mcp.remove": {
        const name = String(req.params?.name ?? "").trim();
        if (!name) return { id: req.id, ok: false, error: "missing mcp server name" };
        return { id: req.id, ok: true, result: await gateway.piRemoveMcp(name) };
      }
      case "pi.custom_provider.save": {
        const provider = (req.params?.provider ?? req.params ?? {}) as Record<string, unknown>;
        if (!provider.id) return { id: req.id, ok: false, error: "missing provider id" };
        return { id: req.id, ok: true, result: await gateway.piSaveCustomProvider(provider) };
      }
      case "pi.custom_provider.remove": {
        const providerId = String(req.params?.providerId ?? req.params?.id ?? "").trim();
        if (!providerId) return { id: req.id, ok: false, error: "missing providerId" };
        return { id: req.id, ok: true, result: await gateway.piRemoveCustomProvider(providerId) };
      }
      case "pi.models_json.update": {
        const rawJson = String(req.params?.rawJson ?? "").trim();
        if (!rawJson) return { id: req.id, ok: false, error: "missing rawJson" };
        return { id: req.id, ok: true, result: await gateway.piUpdateModelsJson(rawJson) };
      }
      default:
        return { id: req.id, ok: false, error: `unknown method ${req.method}` };
    }
  } catch (err) {
    if (err instanceof TaskError) return { id: req.id, ok: false, error: err.message };
    return { id: req.id, ok: false, error: String(err) };
  }
}

export function readLogTail(n = 80): string[] {
  const path = gatewayLogPath();
  if (!existsSync(path)) return [];
  const maxLines = Math.max(1, n);
  try {
    const stats = statSync(path);
    if (stats.size === 0) return [];

    const bufferSize = Math.min(stats.size, Math.max(64 * 1024, maxLines * 500));
    const fd = openSync(path, "r");
    const buffer = Buffer.alloc(bufferSize);
    const position = Math.max(0, stats.size - bufferSize);
    readSync(fd, buffer, 0, bufferSize, position);
    closeSync(fd);

    const content = buffer.toString("utf8");
    const lines = content.split(/\r?\n/).filter(Boolean);
    if (position > 0 && lines.length > 1) {
      lines.shift();
    }
    return lines.slice(-maxLines);
  } catch {
    return [];
  }
}
