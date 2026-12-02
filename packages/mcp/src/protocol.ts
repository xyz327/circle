/**
 * The slice of MCP Streamable HTTP that Pi's client speaks.
 *
 * Pi POSTs one JSON-RPC message and accepts either `application/json` or
 * `text/event-stream` back. It sends `notifications/initialized` with no body
 * expected, then opens a GET SSE stream which a server may refuse with 405.
 * Session continuity is the `Mcp-Session-Id` header, echoed after `initialize`.
 *
 * Spec: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
 */
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export const PROTOCOL_VERSION = "2025-11-25";
const ACCEPTED_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: unknown;
}

interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

export interface ToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

export interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}

export interface McpTool {
  definition: ToolDefinition;
  call(args: Record<string, unknown>): Promise<ToolResult> | ToolResult;
}

export interface McpServerInfo {
  name: string;
  version: string;
  title?: string;
}

interface Session {
  id: string;
  initialized: boolean;
}

function rpcError(id: string | number | null, code: number, message: string): string {
  return JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } });
}

function isRequest(value: unknown): value is JsonRpcRequest {
  if (!value || typeof value !== "object") return false;
  const message = value as Partial<JsonRpcRequest>;
  const idOk = typeof message.id === "string" || typeof message.id === "number";
  return message.jsonrpc === "2.0" && idOk && typeof message.method === "string";
}

function isNotification(value: unknown): value is JsonRpcNotification {
  if (!value || typeof value !== "object" || "id" in value) return false;
  const message = value as Partial<JsonRpcNotification>;
  return message.jsonrpc === "2.0" && typeof message.method === "string";
}

async function readBody(req: IncomingMessage, limit = 1_000_000): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) throw new Error("请求体超过 1MB");
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res: ServerResponse, status: number, body: string, sessionId?: string): void {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(body)),
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  res.writeHead(status, headers);
  res.end(body);
}

function sendEmpty(res: ServerResponse, status: number): void {
  res.writeHead(status);
  res.end();
}

/**
 * One MCP endpoint. Tools are fixed at construction: a submit server and an
 * edit server are two instances, not one server that filters per request.
 */
export class McpHttpServer {
  private readonly sessions = new Map<string, Session>();
  private readonly info: McpServerInfo;
  private readonly tools: readonly McpTool[];
  private readonly instructions?: string;

  constructor(info: McpServerInfo, tools: readonly McpTool[], instructions?: string) {
    this.info = info;
    this.tools = tools;
    this.instructions = instructions;
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    if (method === "GET") {
      // No server-to-client stream. Pi treats 405 as "this server has none".
      sendEmpty(res, 405);
      return;
    }
    if (method === "DELETE") {
      const id = req.headers["mcp-session-id"];
      if (typeof id === "string") this.sessions.delete(id);
      sendEmpty(res, 204);
      return;
    }
    if (method !== "POST") {
      sendEmpty(res, 405);
      return;
    }

    const accept = String(req.headers.accept ?? "");
    if (accept && !accept.includes("application/json") && !accept.includes("text/event-stream")) {
      sendJson(res, 406, rpcError(null, INVALID_REQUEST, "Accept 需包含 application/json 或 text/event-stream"));
      return;
    }

    let parsed: unknown;
    try {
      const raw = await readBody(req);
      parsed = raw.trim() ? JSON.parse(raw) : null;
    } catch (err) {
      sendJson(res, 400, rpcError(null, PARSE_ERROR, err instanceof Error ? err.message : "无法解析请求"));
      return;
    }

    if (Array.isArray(parsed)) {
      sendJson(res, 400, rpcError(null, INVALID_REQUEST, "暂不支持批量 JSON-RPC"));
      return;
    }
    if (isNotification(parsed)) {
      if (parsed.method === "notifications/initialized") {
        const session = this.sessionFrom(req);
        if (session) session.initialized = true;
      }
      sendEmpty(res, 202);
      return;
    }
    if (!isRequest(parsed)) {
      sendJson(res, 400, rpcError(null, INVALID_REQUEST, "不是合法的 JSON-RPC 请求"));
      return;
    }

    try {
      const result = await this.dispatch(req, parsed);
      sendJson(
        res,
        200,
        JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result }),
        this.sessionFrom(req)?.id,
      );
    } catch (err) {
      const code = (err as { code?: number }).code ?? INTERNAL_ERROR;
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 200, rpcError(parsed.id, code, message), this.sessionFrom(req)?.id);
    }
  }

  private sessionFrom(req: IncomingMessage): Session | undefined {
    const header = req.headers["mcp-session-id"];
    return typeof header === "string" ? this.sessions.get(header) : undefined;
  }

  private async dispatch(req: IncomingMessage, message: JsonRpcRequest): Promise<unknown> {
    if (message.method === "initialize") return this.initialize(req, message);
    const session = this.requireSession(req);
    switch (message.method) {
      case "ping":
        return {};
      case "tools/list":
        return { tools: this.tools.map((tool) => tool.definition) };
      case "tools/call":
        return await this.callTool(message.params);
      default:
        throw this.fail(METHOD_NOT_FOUND, `不支持的方法: ${message.method}`, session);
    }
  }

  private initialize(req: IncomingMessage, message: JsonRpcRequest): unknown {
    const params = (message.params ?? {}) as { protocolVersion?: unknown };
    const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
    if (!ACCEPTED_VERSIONS.has(requested)) {
      throw this.fail(INVALID_PARAMS, `不支持的协议版本: ${requested || "未提供"}`);
    }
    const session: Session = { id: randomBytes(16).toString("hex"), initialized: false };
    this.sessions.set(session.id, session);
    // The response header is read off the request, so attach it before returning.
    Object.defineProperty(req.headers, "mcp-session-id", { value: session.id, writable: true });
    return {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: this.info,
      instructions: this.instructions,
    };
  }

  private requireSession(req: IncomingMessage): Session {
    const session = this.sessionFrom(req);
    if (!session) throw this.fail(INVALID_REQUEST, "缺少或无效的 Mcp-Session-Id");
    return session;
  }

  private async callTool(params: unknown): Promise<ToolResult> {
    const record = (params ?? {}) as { name?: unknown; arguments?: unknown };
    const name = typeof record.name === "string" ? record.name : "";
    const tool = this.tools.find((item) => item.definition.name === name);
    if (!tool) throw this.fail(INVALID_PARAMS, `没有这个工具: ${name || "未提供"}`);
    const args = record.arguments;
    if (args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args))) {
      throw this.fail(INVALID_PARAMS, "arguments 必须是对象");
    }
    return await tool.call((args ?? {}) as Record<string, unknown>);
  }

  private fail(code: number, message: string, _session?: Session): Error & { code: number } {
    const error = new Error(message) as Error & { code: number };
    error.code = code;
    return error;
  }
}
