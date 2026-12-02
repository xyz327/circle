import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { circleStateRoot } from "./config.ts";

export interface DownloadTokenPayload {
  type: "case" | "reply";
  id: string;
  extra?: string;
  expires: number;
  chatId?: string;
  messageId?: string;
  appId?: string;
  senderId?: string;
}

let cachedSecret: string | null = null;

export function getDownloadSecret(): string {
  if (cachedSecret) return cachedSecret;
  const root = circleStateRoot();
  const secretPath = join(root, ".download_secret");
  try {
    if (existsSync(secretPath)) {
      cachedSecret = readFileSync(secretPath, "utf8").trim();
      if (cachedSecret) return cachedSecret;
    }
  } catch {
    // fallback to generate
  }
  const secret = randomBytes(32).toString("hex");
  try {
    mkdirSync(root, { recursive: true });
    writeFileSync(secretPath, secret, { encoding: "utf8", mode: 0o600 });
  } catch {
    // ignore write errors
  }
  cachedSecret = secret;
  return secret;
}

export function createDownloadToken(payload: DownloadTokenPayload, secret = getDownloadSecret()): string {
  if (payload.chatId || payload.messageId || payload.appId || payload.senderId) {
    const data = `${payload.type}:${payload.id}:${payload.extra ?? ""}:${payload.expires}:${payload.chatId ?? ""}:${payload.messageId ?? ""}:${payload.appId ?? ""}:${payload.senderId ?? ""}`;
    return createHmac("sha256", secret).update(data).digest("hex");
  }
  const legacyData = `${payload.type}:${payload.id}:${payload.extra ?? ""}:${payload.expires}`;
  return createHmac("sha256", secret).update(legacyData).digest("hex");
}

export function verifyDownloadToken(payload: DownloadTokenPayload, token: string, secret = getDownloadSecret()): boolean {
  if (!token || Date.now() > payload.expires) return false;
  const expected = createDownloadToken(payload, secret);
  if (expected.length === token.length && timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(token, "hex"))) {
    return true;
  }
  if (payload.chatId || payload.messageId || payload.appId || payload.senderId) {
    const legacyExpected = createDownloadToken({
      type: payload.type,
      id: payload.id,
      extra: payload.extra,
      expires: payload.expires,
    }, secret);
    if (legacyExpected.length === token.length && timingSafeEqual(Buffer.from(legacyExpected, "hex"), Buffer.from(token, "hex"))) {
      return true;
    }
  }
  return false;
}

export function buildDownloadUrl(baseUrl: string, payload: DownloadTokenPayload): string {
  const root = (baseUrl || "http://127.0.0.1:4140").replace(/\/+$/, "");
  const token = createDownloadToken(payload);
  const u = new URL(`${root}/api/download`);
  u.searchParams.set("type", payload.type);
  if (payload.type === "case") {
    u.searchParams.set("caseId", payload.id);
    if (payload.extra) u.searchParams.set("workspacePath", payload.extra);
  } else {
    u.searchParams.set("id", payload.id);
  }
  u.searchParams.set("expires", String(payload.expires));
  if (payload.chatId) u.searchParams.set("chatId", payload.chatId);
  if (payload.messageId) u.searchParams.set("messageId", payload.messageId);
  if (payload.appId) u.searchParams.set("appId", payload.appId);
  if (payload.senderId) u.searchParams.set("senderId", payload.senderId);
  u.searchParams.set("token", token);
  return u.toString();
}

export function encodeOAuthState(params: Record<string, string>): string {
  const q = new URLSearchParams(params).toString();
  return Buffer.from(q, "utf8").toString("base64url");
}

export function decodeOAuthState(state: string): Record<string, string> {
  try {
    const raw = Buffer.from(state, "base64url").toString("utf8");
    const parsed = new URLSearchParams(raw);
    const out: Record<string, string> = {};
    for (const [k, v] of parsed.entries()) {
      out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function buildFeishuOAuthAuthorizeUrl(options: {
  domain?: "feishu" | "lark";
  appId: string;
  redirectUri: string;
  state: string;
}): string {
  const host = options.domain === "lark" ? "https://open.larksuite.com" : "https://open.feishu.cn";
  const u = new URL(`${host}/open-apis/authen/v1/authorize`);
  u.searchParams.set("client_id", options.appId);
  u.searchParams.set("redirect_uri", options.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("state", options.state);
  return u.toString();
}

export interface DownloadSessionData {
  userOpenId: string;
  userName: string;
  targetId: string;
}

export function createDownloadSessionCookie(
  data: DownloadSessionData,
  secret = getDownloadSecret(),
  ttlMs = 10 * 60 * 1000,
): string {
  const payload = JSON.stringify({
    ...data,
    exp: Date.now() + ttlMs,
  });
  const body = Buffer.from(payload, "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("hex");
  return `${body}.${sig}`;
}

export function verifyDownloadSessionCookie(
  cookieValue: string,
  secret = getDownloadSecret(),
): DownloadSessionData | null {
  if (!cookieValue || !cookieValue.includes(".")) return null;
  const [body, sig] = cookieValue.split(".");
  if (!body || !sig) return null;
  const expectedSig = createHmac("sha256", secret).update(body).digest("hex");
  if (expectedSig.length !== sig.length || !timingSafeEqual(Buffer.from(expectedSig, "hex"), Buffer.from(sig, "hex"))) {
    return null;
  }
  try {
    const json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!json || typeof json.exp !== "number" || Date.now() > json.exp) {
      return null;
    }
    return {
      userOpenId: String(json.userOpenId || ""),
      userName: String(json.userName || ""),
      targetId: String(json.targetId || ""),
    };
  } catch {
    return null;
  }
}
