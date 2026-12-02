import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  circleStateRoot,
  createDownloadSessionCookie,
  decodeOAuthState,
  recordDownloadAudit,
  verifyDownloadSessionCookie,
  verifyDownloadToken,
} from "@circle/channel-core";
import type { Gateway } from "./gateway.ts";
import { downloadHost, downloadPort } from "./paths.ts";

export function listenDownloadServer(gateway: Gateway): Promise<Server> {
  const host = downloadHost();
  const port = downloadPort();
  const server = createServer((req, res) => {
    void handleDownloadRequest(req, res, gateway);
  });
  return new Promise((resolveListen, reject) => {
    server.listen(port, host, () => resolveListen(server));
    server.on("error", reject);
  });
}

function extractClientIp(req: IncomingMessage): string {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) return cfIp.trim();
  const xForwardedFor = req.headers["x-forwarded-for"];
  if (typeof xForwardedFor === "string" && xForwardedFor.trim()) {
    return xForwardedFor.split(",")[0]!.trim();
  }
  return req.socket.remoteAddress || "unknown";
}

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  const parts = header.split(";");
  for (const part of parts) {
    const [rawKey, ...rawVals] = part.trim().split("=");
    if (rawKey) {
      out[rawKey.trim()] = decodeURIComponent(rawVals.join("="));
    }
  }
  return out;
}

async function exchangeFeishuOAuthCode(options: {
  appId: string;
  appSecret: string;
  code: string;
  redirectUri: string;
  domain?: string;
}): Promise<{ openId: string; name: string } | null> {
  const host = options.domain === "lark" ? "https://open.larksuite.com" : "https://open.feishu.cn";
  try {
    const res = await fetch(`${host}/open-apis/authen/v2/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: options.appId,
        client_secret: options.appSecret,
        code: options.code,
        redirect_uri: options.redirectUri,
      }),
    });
    const data = (await res.json()) as any;
    if (data?.code === 0 && data?.data) {
      const openId = data.data.open_id || "";
      const name = data.data.name || data.data.en_name || openId;
      return { openId, name };
    }
    return null;
  } catch {
    return null;
  }
}

async function handleDownloadRequest(req: IncomingMessage, res: ServerResponse, gateway: Gateway): Promise<void> {
  // CORS headers
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }

  const url = new URL(req.url || "/", `http://${downloadHost()}:${downloadPort()}`);

  if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(
      JSON.stringify({ status: "ok", service: "circle-download", time: Date.now() }),
    );
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/download") {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (code && state) {
      await handleOAuthCallback(req, res, gateway, url, code, state);
      return;
    }
    handleFileDownload(req, res, gateway, url);
    return;
  }

  // Reject all other endpoints — explicitly no /rpc, no /events, no console assets
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("not found");
}

async function handleOAuthCallback(
  req: IncomingMessage,
  res: ServerResponse,
  gateway: Gateway,
  url: URL,
  code: string,
  state: string,
): Promise<void> {
  const clientIp = extractClientIp(req);
  const userAgent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined;
  const stateParams = decodeOAuthState(state);
  const typeParam = stateParams.type;
  const type: "case" | "reply" | "unknown" = typeParam === "case" || typeParam === "reply" ? typeParam : "unknown";
  const targetId = stateParams.id || stateParams.caseId || "";

  if (!stateParams.type || !stateParams.expires || !stateParams.token) {
    recordDownloadAudit({
      status: 400,
      type,
      targetId,
      clientIp,
      userAgent,
      error: "Invalid OAuth state parameters",
    });
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Invalid OAuth state");
    return;
  }

  const { appId, appSecret, domain } = gateway.getDownloadOauthCredentials();
  if (!appId || !appSecret) {
    recordDownloadAudit({
      status: 500,
      type,
      targetId,
      clientIp,
      userAgent,
      error: "Download OAuth credentials not configured",
    });
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" }).end("OAuth not configured");
    return;
  }

  const redirectUri = `${url.origin}${url.pathname}`;
  const exchanged = await exchangeFeishuOAuthCode({
    appId,
    appSecret,
    code,
    redirectUri,
    domain,
  });

  if (!exchanged) {
    recordDownloadAudit({
      status: 403,
      type,
      targetId,
      clientIp,
      userAgent,
      error: "Feishu OAuth authorization code invalid or expired",
    });
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("OAuth authentication failed");
    return;
  }

  // Mint ephemeral session cookie (10 min)
  const sessionCookie = createDownloadSessionCookie({
    userOpenId: exchanged.openId,
    userName: exchanged.name,
    targetId,
  });

  // Build clean redirect URL without code/state
  const cleanUrl = new URL(url.origin + url.pathname);
  for (const [k, v] of Object.entries(stateParams)) {
    cleanUrl.searchParams.set(k, v);
  }

  // 302 Found redirect with HttpOnly cookie
  res.writeHead(302, {
    Location: cleanUrl.toString(),
    "Set-Cookie": `circle_dl_session=${sessionCookie}; Path=/api/download; HttpOnly; SameSite=Lax`,
  }).end();
}

function handleFileDownload(req: IncomingMessage, res: ServerResponse, _gateway: Gateway, url: URL): void {
  const typeParam = url.searchParams.get("type");
  const type: "case" | "reply" | "unknown" = typeParam === "case" || typeParam === "reply" ? typeParam : "unknown";
  const expires = Number(url.searchParams.get("expires") || "0");
  const token = url.searchParams.get("token") || "";
  const chatId = url.searchParams.get("chatId") || undefined;
  const messageId = url.searchParams.get("messageId") || undefined;
  const appId = url.searchParams.get("appId") || undefined;
  const senderId = url.searchParams.get("senderId") || undefined;
  const clientIp = extractClientIp(req);
  const userAgent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : undefined;

  const cookies = parseCookies(typeof req.headers.cookie === "string" ? req.headers.cookie : undefined);
  const session = cookies.circle_dl_session ? verifyDownloadSessionCookie(cookies.circle_dl_session) : null;
  const isOauth = Boolean(session);
  const authMode: "signed_token" | "feishu_oauth" = isOauth ? "feishu_oauth" : "signed_token";
  const userName = session?.userName;
  const userOpenId = session?.userOpenId;

  if (!typeParam || !expires || !token) {
    recordDownloadAudit({
      status: 400,
      type,
      targetId: url.searchParams.get("id") || url.searchParams.get("caseId") || "",
      clientIp,
      userAgent,
      chatId,
      messageId,
      appId,
      senderId,
      userName,
      userOpenId,
      authMode,
      error: "Missing download parameters",
    });
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Missing download parameters");
    return;
  }

  if (Date.now() > expires) {
    recordDownloadAudit({
      status: 403,
      type,
      targetId: url.searchParams.get("id") || url.searchParams.get("caseId") || "",
      clientIp,
      userAgent,
      chatId,
      messageId,
      appId,
      senderId,
      userName,
      userOpenId,
      authMode,
      error: "Download link has expired",
    });
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Download link has expired");
    return;
  }

  if (type === "case") {
    const caseId = url.searchParams.get("caseId") || "";
    const workspacePath = url.searchParams.get("workspacePath") || "";
    if (!verifyDownloadToken({ type: "case", id: caseId, extra: workspacePath, expires, chatId, messageId, appId, senderId }, token)) {
      recordDownloadAudit({
        status: 403,
        type: "case",
        targetId: caseId,
        clientIp,
        userAgent,
        chatId,
        messageId,
        appId,
        senderId,
        userName,
        userOpenId,
        authMode,
        error: "Invalid download token",
      });
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Invalid download token");
      return;
    }
    if (caseId.includes("..") || !caseId.endsWith(".md")) {
      recordDownloadAudit({
        status: 400,
        type: "case",
        targetId: caseId,
        clientIp,
        userAgent,
        chatId,
        messageId,
        appId,
        senderId,
        userName,
        userOpenId,
        authMode,
        error: "Invalid case path",
      });
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Invalid case path");
      return;
    }
    const resolvedPath = resolve(workspacePath, caseId);
    if (!existsSync(resolvedPath)) {
      recordDownloadAudit({
        status: 404,
        type: "case",
        targetId: caseId,
        clientIp,
        userAgent,
        chatId,
        messageId,
        appId,
        senderId,
        userName,
        userOpenId,
        authMode,
        error: "File not found",
      });
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("File not found");
      return;
    }
    const content = readFileSync(resolvedPath);
    const filename = caseId.split("/").pop() || "case.md";
    recordDownloadAudit({
      status: 200,
      type: "case",
      targetId: caseId,
      filename,
      sizeBytes: content.length,
      clientIp,
      userAgent,
      chatId,
      messageId,
      appId,
      senderId,
      userName,
      userOpenId,
      authMode,
    });
    res.writeHead(200, {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${encodeURIComponent(filename)}"`,
      "Content-Length": content.length,
      "Cache-Control": "private, no-cache",
    });
    res.end(content);
    return;
  }

  if (type === "reply") {
    const id = url.searchParams.get("id") || "";
    if (!verifyDownloadToken({ type: "reply", id, expires, chatId, messageId, appId, senderId }, token)) {
      recordDownloadAudit({
        status: 403,
        type: "reply",
        targetId: id,
        clientIp,
        userAgent,
        chatId,
        messageId,
        appId,
        senderId,
        userName,
        userOpenId,
        authMode,
        error: "Invalid download token",
      });
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Invalid download token");
      return;
    }
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "_");
    const filePath = join(circleStateRoot(), "downloads", `${safeId}.md`);
    if (!existsSync(filePath)) {
      recordDownloadAudit({
        status: 404,
        type: "reply",
        targetId: id,
        clientIp,
        userAgent,
        chatId,
        messageId,
        appId,
        senderId,
        userName,
        userOpenId,
        authMode,
        error: "Reply download not found",
      });
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Reply download not found");
      return;
    }
    const content = readFileSync(filePath);
    const filename = `reply-${safeId}.md`;
    recordDownloadAudit({
      status: 200,
      type: "reply",
      targetId: id,
      filename,
      sizeBytes: content.length,
      clientIp,
      userAgent,
      chatId,
      messageId,
      appId,
      senderId,
      userName,
      userOpenId,
      authMode,
    });
    res.writeHead(200, {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="${encodeURIComponent(filename)}"`,
      "Content-Length": content.length,
      "Cache-Control": "private, no-cache",
    });
    res.end(content);
    return;
  }

  recordDownloadAudit({
    status: 400,
    type: "unknown",
    targetId: "",
    clientIp,
    userAgent,
    chatId,
    messageId,
    appId,
    senderId,
    userName,
    userOpenId,
    authMode,
    error: "Unknown download type",
  });
  res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Unknown download type");
}
