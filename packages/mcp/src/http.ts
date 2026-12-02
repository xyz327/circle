/**
 * Loopback HTTP listener for the task MCP.
 *
 * One process, one port, two paths. Pi points `mcp.json` at a single URL, so
 * the role is which path the session connects to — not which port it opens.
 *
 * - `/mcp/submit`     triage: create only
 * - `/mcp/implement`  editors: list, claim, close
 *
 * A bare `/mcp` does not expose tools. Listing tools is the MCP method
 * `tools/list` on one of those paths, not a third HTTP route.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { McpHttpServer, type McpServerInfo } from "./protocol.ts";
import { TaskStore } from "./tasks.ts";
import { instructionsFor, toolsForRole, type McpRole } from "./tools.ts";

export interface ListenOptions {
  port: number;
  host?: string;
  store?: TaskStore;
  version?: string;
}

export interface RunningServer {
  server: Server;
  /** Base URL without a role path, e.g. http://127.0.0.1:8788 */
  baseUrl: string;
  submitUrl: string;
  implementUrl: string;
}

function roleFromPath(pathname: string): McpRole | undefined {
  if (pathname === "/mcp/submit") return "submit";
  if (pathname === "/mcp/implement") return "implement";
  return undefined;
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(text)),
  });
  res.end(text);
}

export function startMcpServer(options: ListenOptions): Promise<RunningServer> {
  const host = options.host ?? "127.0.0.1";
  const store = options.store ?? new TaskStore();
  const version = options.version ?? "0.1.0";

  const endpoints: Record<McpRole, McpHttpServer> = {
    submit: new McpHttpServer(
      {
        name: "circle-tasks-submit",
        version,
        title: "Circle 修复任务提交",
      } satisfies McpServerInfo,
      toolsForRole("submit", store),
      instructionsFor("submit"),
    ),
    implement: new McpHttpServer(
      {
        name: "circle-tasks-implement",
        version,
        title: "Circle 修复任务处理",
      } satisfies McpServerInfo,
      toolsForRole("implement", store),
      instructionsFor("implement"),
    ),
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const pathname = (req.url ?? "/").split("?")[0] || "/";
    if (pathname === "/" || pathname === "/mcp") {
      writeJson(res, 200, {
        service: "circle-tasks-mcp",
        endpoints: {
          submit: "/mcp/submit",
          implement: "/mcp/implement",
        },
        note: "把排查会话接到 /mcp/submit，把有编辑权限的会话接到 /mcp/implement。工具列表走 MCP 的 tools/list，不是单独的 HTTP 路径。",
      });
      return;
    }

    const role = roleFromPath(pathname);
    if (!role) {
      writeJson(res, 404, {
        error: "未知路径",
        endpoints: ["/mcp/submit", "/mcp/implement"],
      });
      return;
    }

    void endpoints[role].handle(req, res).catch((err: unknown) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      writeJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, host, () => {
      server.off("error", reject);
      const addr = server.address();
      const port = addr && typeof addr === "object" ? addr.port : options.port;
      const baseUrl = `http://${host}:${port}`;
      resolve({
        server,
        baseUrl,
        submitUrl: `${baseUrl}/mcp/submit`,
        implementUrl: `${baseUrl}/mcp/implement`,
      });
    });
  });
}
