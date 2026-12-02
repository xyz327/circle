import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  circleStateRoot,
  createDownloadToken,
  loadDownloadAudits,
  getDownloadSecret,
  createDownloadSessionCookie,
} from "@circle/channel-core";
import { listenDownloadServer } from "../src/download_server.ts";
import type { Gateway } from "../src/gateway.ts";

const stateRoot = mkdtempSync(join(tmpdir(), "circle-download-server-"));
process.env.CIRCLE_STATE_DIR = stateRoot;
process.on("exit", () => rmSync(stateRoot, { recursive: true, force: true }));

function httpGet(url: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = get(url, { headers: { connection: "close", ...headers }, agent: false }, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        req.destroy();
        resolve({ status: res.statusCode || 0, text: data });
      });
    });
    req.on("error", reject);
  });
}

// Prepare a mock reply file
const downloadsDir = join(circleStateRoot(), "downloads");
mkdirSync(downloadsDir, { recursive: true });
const replyId = `msg_test_${Date.now()}`;
writeFileSync(join(downloadsDir, `${replyId}.md`), "# Test Reply Content\nDetailed analysis here.", "utf8");

process.env.CIRCLE_DOWNLOAD_PORT = "0";

const mockGateway = {} as Gateway;

const server = await listenDownloadServer(mockGateway);
const address = server.address();
const port = typeof address === "object" && address ? address.port : 8789;

try {
  const secret = getDownloadSecret();
  const expires = Date.now() + 60000;
  const token = createDownloadToken({
    type: "reply",
    id: replyId,
    expires,
    chatId: "oc_test_audit",
    messageId: replyId,
    appId: "cli_app_audit",
  }, secret);

  const url = `http://127.0.0.1:${port}/api/download?type=reply&id=${replyId}&expires=${expires}&chatId=oc_test_audit&messageId=${replyId}&appId=cli_app_audit&token=${token}`;
  const response = await fetch(url, {
    headers: {
      "cf-connecting-ip": "203.0.113.195",
      "user-agent": "AuditAgent/1.0",
    },
  });
  const text = await response.text();
  assert.equal(response.status, 200);
  assert.match(text, /# Test Reply Content/);

  // Check audit log
  const audits = loadDownloadAudits({ chatId: "oc_test_audit" });
  assert.ok(audits.length >= 1);
  const latest = audits[0];
  assert.equal(latest.status, 200);
  assert.equal(latest.type, "reply");
  assert.equal(latest.targetId, replyId);
  assert.equal(latest.clientIp, "203.0.113.195");
  assert.equal(latest.userAgent, "AuditAgent/1.0");
  assert.equal(latest.chatId, "oc_test_audit");
  assert.equal(latest.messageId, replyId);
  assert.ok(latest.sizeBytes! > 0);

  // 2. Invalid token request
  const badUrl = `http://127.0.0.1:${port}/api/download?type=reply&id=${replyId}&expires=${expires}&chatId=oc_test_audit&messageId=${replyId}&appId=cli_app_audit&token=invalid_token`;
  const badResponse = await fetch(badUrl, {
    headers: {
      "x-forwarded-for": "198.51.100.22",
    },
  });
  assert.equal(badResponse.status, 403);

  const updatedAudits = loadDownloadAudits({ chatId: "oc_test_audit" });
  assert.equal(updatedAudits[0].status, 403);
  assert.equal(updatedAudits[0].clientIp, "198.51.100.22");
  assert.equal(updatedAudits[0].error, "Invalid download token");

  // 3. Download request with Feishu OAuth Ephemeral Session Cookie
  const sessionCookie = createDownloadSessionCookie({
    userOpenId: "ou_lisi",
    userName: "Li Si",
    targetId: replyId,
  }, secret);
  const oauthResponse = await fetch(url, {
    headers: {
      "cf-connecting-ip": "203.0.113.200",
      "user-agent": "AuditAgent/1.0",
      cookie: `circle_dl_session=${sessionCookie}`,
    },
  });
  assert.equal(oauthResponse.status, 200);

  const oauthAudits = loadDownloadAudits({ chatId: "oc_test_audit" });
  const oauthLatest = oauthAudits[0];
  assert.equal(oauthLatest.status, 200);
  assert.equal(oauthLatest.userName, "Li Si");
  assert.equal(oauthLatest.userOpenId, "ou_lisi");
  assert.equal(oauthLatest.authMode, "feishu_oauth");

  console.log("download_server check: PASS");
} finally {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}
