import { createConnection } from "node:net";
import { socketPath } from "./paths.ts";
import type { RpcRequest, RpcResponse } from "./protocol.ts";

export function rpc(method: string, params?: Record<string, unknown>): Promise<RpcResponse> {
  const req: RpcRequest = { id: String(Date.now()), method, params };
  return new Promise((resolve, reject) => {
    const sock = createConnection(socketPath());
    let buf = "";
    sock.on("connect", () => {
      sock.write(JSON.stringify(req) + "\n");
    });
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      try {
        resolve(JSON.parse(buf.slice(0, nl)) as RpcResponse);
      } catch (err) {
        reject(err);
      }
      sock.end();
    });
    sock.on("error", (err) => {
      reject(new Error(`cannot reach gateway (${socketPath()}): ${err.message}`));
    });
  });
}
