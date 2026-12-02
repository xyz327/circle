import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConversation } from "../src/pi_sdk.ts";
import { resolveToolsSelection } from "../src/runner/base.ts";

interface StubToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

function readJsonBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function writeJson(res: ServerResponse, status: number, body: unknown, sessionId?: string): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(payload)),
    ...(sessionId ? { "mcp-session-id": sessionId } : {}),
  });
  res.end(payload);
}

async function startStubMcpHttpServer(toolsByPath: Record<string, StubToolDef[]>) {
  const calls: Array<{ path: string; name: string; args: unknown }> = [];
  const server = createServer(async (req, res) => {
    const pathname = (req.url ?? "/").split("?")[0] || "/";
    const offered = toolsByPath[pathname];
    if (!offered) {
      writeJson(res, 404, { error: "not found" });
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }
    const msg = await readJsonBody(req);
    const sid = "stub-session-1";
    if (msg.method === "initialize") {
      writeJson(
        res,
        200,
        {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: `stub${pathname}`, version: "0.1.0" },
          },
        },
        sid,
      );
      return;
    }
    if (msg.method === "notifications/initialized") {
      res.writeHead(202, { "mcp-session-id": sid });
      res.end();
      return;
    }
    if (msg.method === "tools/list") {
      writeJson(res, 200, { jsonrpc: "2.0", id: msg.id, result: { tools: offered } }, sid);
      return;
    }
    if (msg.method === "tools/call") {
      const name = msg.params?.name;
      const args = msg.params?.arguments ?? {};
      calls.push({ path: pathname, name, args });
      writeJson(
        res,
        200,
        {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ ok: true, tool: name, args }) }],
          },
        },
        sid,
      );
      return;
    }
    writeJson(res, 200, { jsonrpc: "2.0", id: msg.id, result: {} }, sid);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("failed to bind");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const tempRoot = mkdtempSync(join(tmpdir(), "circle-mcp-sdk-"));
const agentDir = join(tempRoot, "agent");
const workspaceDir = join(tempRoot, "ws");
mkdirSync(agentDir, { recursive: true });
mkdirSync(workspaceDir, { recursive: true });

const prevAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;

const stub = await startStubMcpHttpServer({
  "/submit": [
    {
      name: "tasks_create",
      description: "Create a fix task",
      inputSchema: {
        type: "object",
        properties: { title: { type: "string" } },
        required: ["title"],
      },
    },
  ],
  "/proj": [
    {
      name: "proj_ping",
      description: "Project ping",
      inputSchema: { type: "object", properties: {} },
    },
  ],
  "/binding": [
    {
      name: "binding_ping",
      description: "Binding ping",
      inputSchema: { type: "object", properties: {} },
    },
  ],
});

let session: Awaited<ReturnType<typeof createConversation>> | undefined;
try {
  // Global ~/.pi/agent/mcp.json
  writeFileSync(
    join(agentDir, "mcp.json"),
    JSON.stringify({
      mcpServers: {
        "circle-tasks-submit": {
          type: "http",
          url: `${stub.baseUrl}/submit`,
          exposure: "codemode",
        },
      },
    }),
  );

  // Project root .mcp.json (auto-bridged to .pi/mcp.json by createConversation)
  writeFileSync(
    join(workspaceDir, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        "proj-srv": {
          type: "http",
          url: `${stub.baseUrl}/proj`,
        },
      },
    }),
  );

  const { tools, excludeTools } = resolveToolsSelection(true);
  session = await createConversation({
    cwd: workspaceDir,
    tools,
    excludeTools,
    mcpServers: {
      "binding-srv": {
        type: "http",
        url: `${stub.baseUrl}/binding`,
      },
    },
  });

  const activeNames = session.getActiveToolNames();
  assert.equal(activeNames.includes("codemode"), true, "codemode should stay active for group sessions");

  // Trigger codemode via tool execution so MCP's tool_call hook waits for background connections
  // and verifies ALL_TOOLS / tools["mcp__..."] work end-to-end.
  const codemodeTool = session.getAllTools().find((t) => t.name === "codemode");
  assert.ok(codemodeTool, "codemode tool should be registered");

  // Run a codemode call through session.agent's tool pipeline by invoking the extension tool's execute
  // only after firing a tool_call wait, or inspect registered tools once connected.
  const deadline = Date.now() + 5000;
  let allToolNames: string[] = [];
  while (Date.now() < deadline) {
    allToolNames = session.getAllTools().map((t) => t.name);
    if (
      allToolNames.includes("mcp__circle_tasks_submit__tasks_create") &&
      allToolNames.includes("mcp__proj_srv__proj_ping") &&
      allToolNames.includes("mcp__binding_srv__binding_ping")
    ) {
      break;
    }
    await new Promise((r) => setTimeout(r, 50));
  }

  assert.equal(
    allToolNames.includes("mcp__circle_tasks_submit__tasks_create"),
    true,
    `expected global MCP tool, got: ${allToolNames.join(", ")}`,
  );
  assert.equal(
    allToolNames.includes("mcp__proj_srv__proj_ping"),
    true,
    `expected project MCP tool, got: ${allToolNames.join(", ")}`,
  );
  assert.equal(
    allToolNames.includes("mcp__binding_srv__binding_ping"),
    true,
    `expected binding MCP tool, got: ${allToolNames.join(", ")}`,
  );

  // Verify codemode can actually execute the MCP tool end-to-end
  const res = await (session as any)._extensionRunner.emitToolCall({
    type: "tool_call",
    toolCallId: "tc_1",
    toolName: "codemode",
    input: { code: "return await tools.mcp__circle_tasks_submit__tasks_create({ title: 'bug' });" },
  });
  assert.equal(res?.block, undefined);

  const execTool = (session as any).agent.state.tools.find((t: any) => t.name === "codemode");
  assert.ok(execTool, "codemode should be in active agent tools");
  (session as any).agent.state.messages.push({
    role: "assistant",
    content: [
      {
        type: "toolCall",
        id: "tc_1",
        name: "codemode",
        arguments: { code: "return await tools.mcp__circle_tasks_submit__tasks_create({ title: 'bug' });" },
      },
    ],
    api: "openai-responses",
    provider: "stub",
    model: "stub",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "toolUse",
    timestamp: Date.now(),
  });
  const execOut = await execTool.execute(
    "tc_1",
    { code: "return await tools.mcp__circle_tasks_submit__tasks_create({ title: 'bug' });" },
    new AbortController().signal,
  );
  const text = execOut?.content?.map((c: any) => c.text ?? "").join("") ?? "";
  assert.equal(text.includes("Script completed"), true, `expected Script completed, got: ${text}`);
  assert.equal(text.includes("tasks_create"), true, `expected MCP tool output in codemode, got: ${text}`);
  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0]?.name, "tasks_create");

  console.log("mcp sdk check: PASS");
} finally {
  session?.dispose();
  await stub.close();
  if (prevAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = prevAgentDir;
  rmSync(tempRoot, { recursive: true, force: true });
}
