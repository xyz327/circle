import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatch } from "./dispatch.ts";
import type { Gateway } from "./gateway.ts";
import { httpHost, httpPort } from "./paths.ts";
import type { RpcRequest } from "./protocol.ts";

const DIST_DIR = fileURLToPath(new URL("../../console/dist/", import.meta.url));

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json",
};

export function listenHttp(gateway: Gateway): Promise<Server> {
  const host = httpHost();
  const port = httpPort();
  const server = createServer((req, res) => {
    void handle(req, res, gateway);
  });
  return new Promise((resolveListen, reject) => {
    server.listen(port, host, () => resolveListen(server));
    server.on("error", reject);
  });
}

function cors(req: IncomingMessage, res: ServerResponse, gateway?: Gateway): boolean {
  const origin = req.headers.origin;
  const publicBaseUrl = gateway?.getConfig()?.core?.publicBaseUrl;
  if (origin && !allowedOrigin(origin, publicBaseUrl)) {
    res.writeHead(403).end("forbidden origin");
    return false;
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  return true;
}

function allowedOrigin(origin: string, publicBaseUrl?: string): boolean {
  try {
    const u = new URL(origin);
    if (u.protocol === "tauri:") return true;
    if (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "tauri.localhost") {
      return u.protocol === "http:" || u.protocol === "https:";
    }
    if (publicBaseUrl) {
      const pub = new URL(publicBaseUrl);
      if (u.origin === pub.origin) return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function handle(req: IncomingMessage, res: ServerResponse, gateway: Gateway): Promise<void> {
  if (!cors(req, res, gateway)) return;
  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }

  const url = new URL(req.url || "/", `http://${httpHost()}:${httpPort()}`);

  if (req.method === "POST" && url.pathname === "/rpc") {
    const body = await readBody(req);
    let rpcReq: RpcRequest;
    try {
      rpcReq = JSON.parse(body) as RpcRequest;
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" }).end(
        JSON.stringify({ id: "?", ok: false, error: "invalid json" }),
      );
      return;
    }
    const out = await dispatch(gateway, rpcReq);
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(out));
    return;
  }

  if (req.method === "GET" && url.pathname === "/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
    });
    res.write(`data: ${JSON.stringify({ event: "connected", data: { time: Date.now() } })}\n\n`);

    const unsubscribe = gateway.subscribeEvents((ev) => {
      try {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      } catch {
        /* ignore write after close */
      }
    });

    const ping = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        /* ignore */
      }
    }, 20_000);

    req.on("close", () => {
      clearInterval(ping);
      unsubscribe();
    });
    return;
  }

  if (req.method === "GET" && serveConsole(url.pathname, res)) return;

  res.writeHead(404).end("not found");
}

function serveConsole(pathname: string, res: ServerResponse): boolean {
  const root = resolve(DIST_DIR);
  if (!existsSync(join(root, "index.html"))) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" }).end(
      "Console is not built. Run: pnpm --filter @circle/console build\n",
    );
    return true;
  }
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
  const file = resolve(root, rel);
  const inside = file === root || file.startsWith(root + sep);
  if (!inside) return false;

  if (existsSync(file) && statSync(file).isFile()) {
    const ext = extname(file);
    const cache = ext === ".html" ? "no-store" : "public, max-age=31536000, immutable";
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": cache });
    res.end(readFileSync(file));
    return true;
  }

  if (!extname(rel)) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(readFileSync(join(root, "index.html")));
    return true;
  }
  return false;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
