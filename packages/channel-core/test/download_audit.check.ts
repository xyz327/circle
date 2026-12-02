import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  recordDownloadAudit,
  loadDownloadAudits,
  downloadAuditsDir,
  type DownloadAuditRecord,
} from "../src/download_audit.ts";

// Keep audits out of the operator's real ~/.circle; the module reads the state
// root lazily, so setting this before the first record is enough.
const previousStateRoot = process.env.CIRCLE_STATE_DIR;
const stateRoot = mkdtempSync(join(tmpdir(), "circle-download-audit-"));
process.env.CIRCLE_STATE_DIR = stateRoot;
process.on("exit", () => {
  if (previousStateRoot === undefined) delete process.env.CIRCLE_STATE_DIR;
  else process.env.CIRCLE_STATE_DIR = previousStateRoot;
  rmSync(stateRoot, { recursive: true, force: true });
});

assert.equal(downloadAuditsDir().startsWith(stateRoot), true);

// 1. Record audits
const rec1 = recordDownloadAudit({
  status: 200,
  type: "reply",
  targetId: "om_111",
  filename: "reply-om_111.md",
  sizeBytes: 1024,
  clientIp: "1.2.3.4",
  userAgent: "Mozilla/5.0",
  chatId: "oc_group_a",
  messageId: "om_111",
  appId: "cli_app1",
});

const rec2 = recordDownloadAudit({
  status: 403,
  type: "case",
  targetId: ".circle/cases/sample.md",
  clientIp: "5.6.7.8",
  chatId: "oc_group_b",
  error: "Invalid download token",
});

assert.ok(rec1.id.startsWith("aud_"));
assert.ok(rec2.id.startsWith("aud_"));
assert.equal(rec1.status, 200);
assert.equal(rec2.status, 403);

// 2. Read back audits (newest first)
const all = loadDownloadAudits();
assert.equal(all.length, 2);
assert.equal(all[0].id, rec2.id);
assert.equal(all[1].id, rec1.id);

// 3. Filter by type
const caseAudits = loadDownloadAudits({ type: "case" });
assert.equal(caseAudits.length, 1);
assert.equal(caseAudits[0].type, "case");
assert.equal(caseAudits[0].status, 403);

// 4. Filter by chatId
const groupAAudits = loadDownloadAudits({ chatId: "oc_group_a" });
assert.equal(groupAAudits.length, 1);
assert.equal(groupAAudits[0].chatId, "oc_group_a");
assert.equal(groupAAudits[0].sizeBytes, 1024);

console.log("download_audit check: PASS");
