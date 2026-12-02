/**
 * Task queue: create, list, and the claim that only one editor can win.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskError, TaskStore } from "../src/tasks.ts";

const dir = mkdtempSync(join(tmpdir(), "circle-mcp-tasks-"));
const store = new TaskStore(join(dir, "tasks.json"));

try {
  assert.deepEqual(store.list(), []);

  const created = store.create({
    workspaceId: "demo-app",
    caseId: ".circle/cases/billing.md",
    title: "账单金额取了错误的字段",
    scope: "只改 packages/billing/src/amount.ts，不动结算入口",
    suggestion: "--- a/amount.ts\n+++ b/amount.ts\n",
    createdBy: "triage-bot",
  });
  assert.equal(created.status, "open");
  assert.ok(created.id.startsWith("task_"));

  assert.throws(() => store.create({ ...created, title: "  " } as never), TaskError);

  const listed = store.list({ workspaceId: "demo-app", status: "open" });
  assert.equal(listed.length, 1);
  assert.equal(store.list({ workspaceId: "other" }).length, 0);

  const claimed = store.claim(created.id, "editor-a");
  assert.equal(claimed.status, "claimed");
  assert.equal(claimed.claimedBy, "editor-a");
  assert.throws(() => store.claim(created.id, "editor-b"), /editor-a/);

  assert.throws(() => store.close(created.id, "editor-b", "done", "abc"), /editor-a/);
  const done = store.close(created.id, "editor-a", "done", "commit abc123");
  assert.equal(done.status, "done");
  assert.equal(done.resolution, "commit abc123");
  assert.throws(() => store.close(created.id, "editor-a", "dropped"), /尚未认领/);

  const second = store.create({
    workspaceId: "demo-app",
    caseId: ".circle/cases/login.md",
    title: "登录超时没有重试",
    scope: "packages/auth/src/retry.ts",
    createdBy: "triage-bot",
  });
  assert.throws(() => store.close(second.id, "editor-a", "dropped"), /尚未认领/);
  store.claim(second.id, "editor-a");
  const dropped = store.close(second.id, "editor-a", "dropped", "已由别的改动覆盖");
  assert.equal(dropped.status, "dropped");

  assert.throws(() => store.claim("task_missing", "editor-a"), /不存在/);

  const aged = store.list({ now: created.createdAt + 25 * 60 * 60 * 1000, staleAfterMs: 24 * 60 * 60 * 1000 });
  const doneRow = aged.find((task) => task.id === created.id);
  const openRow = aged.find((task) => task.id === second.id);
  assert.equal(doneRow?.stale, false);
  assert.ok((doneRow?.ageMs ?? 0) > 24 * 60 * 60 * 1000);
  assert.equal(openRow?.status, "dropped");
  assert.equal(openRow?.stale, false);

  const pending = store.create({
    workspaceId: "demo-app",
    caseId: ".circle/cases/stale.md",
    title: "放了很久的修复",
    scope: "packages/stale/src/a.ts",
    createdBy: "triage-bot",
  });
  const fresh = store.list({ now: pending.createdAt + 60 * 1000, staleAfterMs: 24 * 60 * 60 * 1000, staleOnly: true });
  assert.equal(fresh.length, 0);
  const overdue = store.list({
    now: pending.createdAt + 25 * 60 * 60 * 1000,
    staleAfterMs: 24 * 60 * 60 * 1000,
    staleOnly: true,
  });
  assert.deepEqual(overdue.map((task) => task.id), [pending.id]);
  assert.equal(overdue[0]?.stale, true);
  store.claim(pending.id, "editor-a");
  const still = store.list({
    now: pending.createdAt + 26 * 60 * 60 * 1000,
    staleAfterMs: 24 * 60 * 60 * 1000,
    staleOnly: true,
  });
  assert.equal(still[0]?.status, "claimed");
  assert.equal(still[0]?.stale, true);


  // A corrupt file reads as an empty queue instead of taking the process down.
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(dir, "tasks.json"), "{not json");
  assert.deepEqual(store.list(), []);

  console.log("tasks check: PASS");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
