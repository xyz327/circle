/**
 * Streamable HTTP: /mcp/submit only creates, /mcp/implement only takes what
 * was created, and a second claim loses. Both paths share one process.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMcpServer } from "../src/http.ts";
import { PROTOCOL_VERSION } from "../src/protocol.ts";
import { TaskStore } from "../src/tasks.ts";

const dir = mkdtempSync(join(tmpdir(), "circle-mcp-http-"));
const store = new TaskStore(join(dir, "tasks.json"));

interface RpcResult {
  status: number;
  sessionId?: string;
  body: { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

async function rpc(
  url: string,
  method: string,
  params: unknown,
  sessionId?: string,
  id: number = 1,
): Promise<RpcResult> {
  const headers: Record<string, string> = {
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  return {
    status: response.status,
    sessionId: response.headers.get("mcp-session-id") ?? undefined,
    body: (await response.json()) as RpcResult["body"],
  };
}

async function open(url: string): Promise<string> {
  const opened = await rpc(url, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "check", version: "0" },
  });
  assert.equal(opened.status, 200);
  assert.equal((opened.body.result as { protocolVersion: string }).protocolVersion, PROTOCOL_VERSION);
  assert.ok(opened.sessionId);
  const noted = await fetch(url, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": opened.sessionId!,
    },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  });
  assert.equal(noted.status, 202);
  return opened.sessionId!;
}

const running = await startMcpServer({ port: 0, store });

try {
  const discovery = await fetch(`${running.baseUrl}/mcp`);
  assert.equal(discovery.status, 200);
  const discovered = (await discovery.json()) as { endpoints: { submit: string; implement: string } };
  assert.deepEqual(discovered.endpoints, { submit: "/mcp/submit", implement: "/mcp/implement" });

  const submitSession = await open(running.submitUrl);
  const implementSession = await open(running.implementUrl);

  const submitTools = await rpc(running.submitUrl, "tools/list", {}, submitSession);
  const submitNames = ((submitTools.body.result as { tools: { name: string }[] }).tools).map((tool) => tool.name);
  assert.deepEqual(submitNames, ["tasks_create"]);

  const implementTools = await rpc(running.implementUrl, "tools/list", {}, implementSession);
  const implementNames = ((implementTools.body.result as { tools: { name: string }[] }).tools).map((tool) => tool.name);
  assert.deepEqual(implementNames, ["tasks_list", "tasks_claim", "tasks_close"]);

  // A triage session cannot see or take the queue, even if it asks.
  const denied = await rpc(
    running.submitUrl,
    "tools/call",
    { name: "tasks_claim", arguments: { id: "x", claimedBy: "a" } },
    submitSession,
  );
  assert.ok(denied.body.error);

  const created = await rpc(
    running.submitUrl,
    "tools/call",
    {
      name: "tasks_create",
      arguments: {
        workspaceId: "demo-app",
        caseId: ".circle/cases/billing.md",
        title: "账单金额取了错误的字段",
        scope: "只改 amount.ts",
        createdBy: "triage-bot",
      },
    },
    submitSession,
  );
  assert.equal(created.body.result?.isError, false);
  const taskId = (
    (created.body.result?.structuredContent as { task: { id: string } }).task
  ).id;

  const missing = await rpc(running.implementUrl, "tools/list", {});
  assert.equal(missing.status, 200);
  assert.ok(missing.body.error);

  const first = await rpc(
    running.implementUrl,
    "tools/call",
    { name: "tasks_claim", arguments: { id: taskId, claimedBy: "editor-a" } },
    implementSession,
  );
  assert.equal((first.body.result?.structuredContent as { task: { status: string } }).task.status, "claimed");

  const second = await rpc(
    running.implementUrl,
    "tools/call",
    { name: "tasks_claim", arguments: { id: taskId, claimedBy: "editor-b" } },
    implementSession,
  );
  assert.equal(second.body.result?.isError, true);

  const closed = await rpc(
    running.implementUrl,
    "tools/call",
    { name: "tasks_close", arguments: { id: taskId, actor: "editor-a", outcome: "done", resolution: "MR !12" } },
    implementSession,
  );
  const closedTask = (closed.body.result?.structuredContent as { task: { status: string; resolution: string } }).task;
  assert.equal(closedTask.status, "done");
  assert.equal(closedTask.resolution, "MR !12");

  const get = await fetch(running.implementUrl);
  assert.equal(get.status, 405);

  console.log("http check: PASS");
} finally {
  await new Promise((resolve) => running.server.close(() => resolve(undefined)));
  rmSync(dir, { recursive: true, force: true });
}
