/**
 * `circle-mcp --port 8788`
 *
 * One Streamable HTTP process. Roles are paths on that port:
 * `/mcp/submit` for triage, `/mcp/implement` for editors.
 * State: `~/.circle/tasks.json` (override with `CIRCLE_STATE_DIR`).
 */
import { startMcpServer } from "./http.ts";

interface Flags {
  port: number;
  host: string;
}

function fail(message: string): never {
  console.error(message);
  console.error("用法: circle-mcp [--port 8788] [--host 127.0.0.1]");
  console.error("端点: /mcp/submit  排查提交");
  console.error("      /mcp/implement  认领与完成");
  process.exit(1);
}

function parseArgs(argv: string[]): Flags {
  let port = 8788;
  let host = "127.0.0.1";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--port" && next) {
      port = Number(next);
      if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`端口不合法: ${next}`);
      i++;
    } else if (arg === "--host" && next) {
      host = next;
      i++;
    } else if (arg === "-h" || arg === "--help") {
      fail("circle-mcp 用 HTTP 提供修复任务队列");
    } else if (arg === "--role") {
      fail("角色改由路径区分：/mcp/submit 与 /mcp/implement，不再使用 --role");
    } else {
      fail(`不认识的参数: ${arg}`);
    }
  }
  return { port, host };
}

const flags = parseArgs(process.argv.slice(2));
const running = await startMcpServer(flags);
console.log(`circle-mcp 监听 ${running.baseUrl}`);
console.log(`  提交  ${running.submitUrl}`);
console.log(`  处理  ${running.implementUrl}`);
