import { mkdirSync, unlinkSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { dirname } from "node:path";
import { dispatch } from "./dispatch.ts";
import type { Gateway } from "./gateway.ts";
import { socketPath } from "./paths.ts";
import type { RpcRequest, RpcResponse } from "./protocol.ts";

export function listen(gateway: Gateway): Promise<Server> {
  const path = socketPath();
  mkdirSync(dirname(path), { recursive: true });
  try {
    unlinkSync(path);
  } catch {
    /* missing is fine */
  }

  const server = createServer((sock) => {
    let buf = "";
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        void handleLine(gateway, line).then((res) => {
          sock.write(JSON.stringify(res) + "\n");
        });
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.listen(path, () => resolve(server));
    server.on("error", reject);
  });
}

async function handleLine(gateway: Gateway, line: string): Promise<RpcResponse> {
  let req: RpcRequest;
  try {
    req = JSON.parse(line) as RpcRequest;
  } catch {
    return { id: "?", ok: false, error: "invalid json" };
  }
  return dispatch(gateway, req);
}
