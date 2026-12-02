import { readFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { createGateway } from "./gateway.ts";
import { installLaunchd, uninstallLaunchd } from "./launchd.ts";
import { rpc } from "./client.ts";
import { listen } from "./socket.ts";
import { listenHttp } from "./http.ts";
import { listenDownloadServer } from "./download_server.ts";
import { consoleUrl, downloadHost, downloadPort, gatewayLogPath, mcpHost, mcpImplementUrl, mcpPort, mcpSubmitUrl } from "./paths.ts";
import { runSetup } from "./setup.ts";
import { startMcpServer } from "@circle/mcp";

function ensurePath(): void {
  const nodeDir = dirname(process.execPath);
  const current = process.env.PATH ?? "";
  const parts = current ? current.split(":") : [];
  if (!parts.includes(nodeDir)) {
    process.env.PATH = [nodeDir, current].filter(Boolean).join(":");
  }
}

const USAGE = `circle — Circle Gateway CLI

  circle setup       写入飞书 appId/appSecret 到 ~/.circle/config.json
  circle gateway     run the daemon in the foreground
  circle up          install launchd and start（含修复任务 MCP）
  circle down        unload launchd（一并停掉 MCP）
  circle status
  circle logs
  circle prompt <text>
  circle attach [session-key]

Task MCP (started with gateway/up):
  CIRCLE_MCP_HOST   default 0.0.0.0
  CIRCLE_MCP_PORT   default 8788
  endpoints         /mcp/submit  /mcp/implement
`;

async function main(): Promise<void> {
  ensurePath();
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case "setup":
      await runSetup();
      return;
    case "gateway":
      await runGateway();
      return;
    case "up": {
      const plist = installLaunchd();
      console.log(`loaded ${plist}`);
      return;
    }
    case "down":
      uninstallLaunchd();
      console.log("unloaded");
      return;
    case "status":
      print(await rpc("status"));
      return;
    case "logs": {
      const path = gatewayLogPath();
      if (existsSync(path)) process.stdout.write(readFileSync(path, "utf8"));
      else print(await rpc("logs"));
      return;
    }
    case "prompt": {
      const text = rest.join(" ").trim();
      if (!text) {
        console.error("usage: circle prompt <text>");
        process.exit(1);
      }
      const pending = rpc("prompt", { text });
      const onInt = () => {
        void rpc("prompt.cancel").catch(() => {});
      };
      process.on("SIGINT", onInt);
      try {
        print(await pending);
      } finally {
        process.off("SIGINT", onInt);
      }
      return;
    }
    case "attach": {
      const toKey = rest[0] ?? "";
      print(await rpc("attach", { toKey }));
      return;
    }
    case "-h":
    case "--help":
    case "help":
    case undefined:
      console.log(USAGE);
      return;
    default:
      console.error(`unknown command: ${cmd}\n`);
      console.log(USAGE);
      process.exit(1);
  }
}

function print(res: { ok: boolean; result?: unknown; error?: string }): void {
  if (!res.ok) {
    console.error(res.error);
    process.exit(1);
  }
  const v = res.result;
  console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
}

async function runGateway(): Promise<void> {
  const gw = await createGateway();
  await gw.start();
  const sock = await listen(gw);
  const http = await listenHttp(gw);
  const download = await listenDownloadServer(gw);
  const mcp = await startMcpServer({ host: mcpHost(), port: mcpPort() });
  console.error(`[circle] console ${consoleUrl()} (localhost only)`);
  console.error(`[circle] download server http://${downloadHost()}:${downloadPort()} (dedicated for tunnel/external downloads)`);
  console.error(`[circle] mcp submit ${mcpSubmitUrl()}`);
  console.error(`[circle] mcp implement ${mcpImplementUrl()}`);
  if (mcpHost() === "0.0.0.0") {
    console.error(`[circle] mcp listening on 0.0.0.0:${mcpPort()} (LAN reachable)`);
  }
  const shutdown = () => {
    gw.stop();
    sock.close();
    http.close();
    download.close();
    mcp.server.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
