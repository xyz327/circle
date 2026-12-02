import assert from "node:assert/strict";
import {
  createDownloadToken,
  verifyDownloadToken,
  buildDownloadUrl,
  getDownloadSecret,
  encodeOAuthState,
  decodeOAuthState,
  buildFeishuOAuthAuthorizeUrl,
  createDownloadSessionCookie,
  verifyDownloadSessionCookie,
} from "../src/download_token.ts";

const secret = getDownloadSecret();
assert.ok(secret && secret.length >= 32, "secret should be a valid string");

// 1. Valid token
const expires = Date.now() + 60000;
const payload = { type: "case" as const, id: ".circle/cases/test.md", extra: "/tmp/ws", expires };
const token = createDownloadToken(payload, secret);
assert.equal(verifyDownloadToken(payload, token, secret), true);

// 2. Tampered id
assert.equal(verifyDownloadToken({ ...payload, id: ".circle/cases/other.md" }, token, secret), false);

// 3. Expired token
const expiredPayload = { ...payload, expires: Date.now() - 1000 };
const expiredToken = createDownloadToken(expiredPayload, secret);
assert.equal(verifyDownloadToken(expiredPayload, expiredToken, secret), false);

// 4. URL Builder
const urlStr = buildDownloadUrl("https://circle.example.com", payload);
const parsed = new URL(urlStr);
assert.equal(parsed.origin, "https://circle.example.com");
assert.equal(parsed.pathname, "/api/download");
assert.equal(parsed.searchParams.get("type"), "case");
assert.equal(parsed.searchParams.get("caseId"), ".circle/cases/test.md");
assert.equal(parsed.searchParams.get("workspacePath"), "/tmp/ws");
assert.equal(parsed.searchParams.get("token"), token);

// 5. Audit metadata bound token & tampering protection
const auditPayload = {
  ...payload,
  chatId: "oc_chat123",
  messageId: "om_msg456",
  appId: "cli_app789",
};
const auditToken = createDownloadToken(auditPayload, secret);
assert.equal(verifyDownloadToken(auditPayload, auditToken, secret), true);
// Tampering chatId should fail
assert.equal(verifyDownloadToken({ ...auditPayload, chatId: "oc_tampered" }, auditToken, secret), false);

// 6. URL Builder with audit params
const auditUrl = buildDownloadUrl("https://circle.example.com", auditPayload);
const parsedAudit = new URL(auditUrl);
assert.equal(parsedAudit.searchParams.get("chatId"), "oc_chat123");
assert.equal(parsedAudit.searchParams.get("messageId"), "om_msg456");
assert.equal(parsedAudit.searchParams.get("appId"), "cli_app789");
assert.equal(parsedAudit.searchParams.get("token"), auditToken);

// 7. OAuth State Encoding & Decoding
const rawParams = { type: "reply", id: "msg_123", expires: "1800000", token: "tok_abc" };
const encodedState = encodeOAuthState(rawParams);
const decodedParams = decodeOAuthState(encodedState);
assert.equal(decodedParams.type, "reply");
assert.equal(decodedParams.id, "msg_123");
assert.equal(decodedParams.token, "tok_abc");

// 8. Feishu OAuth Authorize URL
const authUrl = buildFeishuOAuthAuthorizeUrl({
  domain: "feishu",
  appId: "cli_app123",
  redirectUri: "https://circle.example.com/api/download",
  state: encodedState,
});
const parsedAuthUrl = new URL(authUrl);
assert.equal(parsedAuthUrl.origin, "https://open.feishu.cn");
assert.equal(parsedAuthUrl.pathname, "/open-apis/authen/v1/authorize");
assert.equal(parsedAuthUrl.searchParams.get("client_id"), "cli_app123");
assert.equal(parsedAuthUrl.searchParams.get("redirect_uri"), "https://circle.example.com/api/download");
assert.equal(parsedAuthUrl.searchParams.get("state"), encodedState);

// 9. Ephemeral Session Cookie
const cookie = createDownloadSessionCookie({
  userOpenId: "ou_user123",
  userName: "Zhang San",
  targetId: "msg_123",
}, secret);
const verifiedSession = verifyDownloadSessionCookie(cookie, secret);
assert.ok(verifiedSession);
assert.equal(verifiedSession.userOpenId, "ou_user123");
assert.equal(verifiedSession.userName, "Zhang San");
assert.equal(verifiedSession.targetId, "msg_123");

// Tampered cookie
assert.equal(verifyDownloadSessionCookie(cookie + "tamper", secret), null);

// Expired cookie
const expiredCookie = createDownloadSessionCookie({
  userOpenId: "ou_user123",
  userName: "Zhang San",
  targetId: "msg_123",
}, secret, -1000);
assert.equal(verifyDownloadSessionCookie(expiredCookie, secret), null);

console.log("download_token check: PASS");
