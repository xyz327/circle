/**
 * Gateway RPC for the fix-task queue: create, claim, close, and the stale filter.
 * The queue file follows CIRCLE_STATE_DIR, same as the MCP server.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatch } from "../src/dispatch.ts";
import { createGateway } from "../src/gateway.ts";

const dir = mkdtempSync(join(tmpdir(), "circle-tasks-rpc-"));
process.env.CIRCLE_STATE_DIR = dir;
process.env.CIRCLE_HOME = join(dir, "home");

const gateway = await createGateway();

try {
  const created = await dispatch(gateway, {
    id: "1",
    method: "tasks.create",
    params: {
      workspaceId: "demo-app",
      caseId: ".circle/cases/billing.md",
      title: "账单金额取了错误的字段",
      scope: "只改 amount.ts",
      createdBy: "triage",
    },
  });
  assert.equal(created.ok, true);
  const id = (created.result as { id: string }).id;

  const bad = await dispatch(gateway, {
    id: "2",
    method: "tasks.list",
    params: { status: "nope" },
  });
  assert.equal(bad.ok, false);

  const open = await dispatch(gateway, {
    id: "3",
    method: "tasks.list",
    params: { status: "open", staleAfterMs: 0 },
  });
  assert.equal(open.ok, true);
  const rows = open.result as Array<{ id: string; stale: boolean }>;
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.id, id);
  assert.equal(rows[0]?.stale, true);

  const fresh = await dispatch(gateway, {
    id: "4",
    method: "tasks.list",
    params: { staleOnly: true, staleAfterMs: 24 * 60 * 60 * 1000 },
  });
  assert.equal(fresh.ok, true);
  if (fresh.ok) assert.deepEqual(fresh.result, []);

  const claim = await dispatch(gateway, {
    id: "5",
    method: "tasks.claim",
    params: { id, claimedBy: "editor" },
  });
  assert.equal(claim.ok, true);

  const stolen = await dispatch(gateway, {
    id: "6",
    method: "tasks.claim",
    params: { id, claimedBy: "someone-else" },
  });
  assert.equal(stolen.ok, false);
  assert.match(stolen.error ?? "", /editor/);

  const wrong = await dispatch(gateway, {
    id: "7",
    method: "tasks.close",
    params: { id, actor: "someone-else", outcome: "done" },
  });
  assert.equal(wrong.ok, false);

  const closed = await dispatch(gateway, {
    id: "8",
    method: "tasks.close",
    params: { id, actor: "editor", outcome: "done", resolution: "MR !12" },
  });
  assert.equal(closed.ok, true);
  assert.equal((closed.result as { status: string }).status, "done");
  assert.equal((closed.result as { resolution: string }).resolution, "MR !12");

  const settled = await dispatch(gateway, {
    id: "9",
    method: "tasks.list",
    params: { staleOnly: true, staleAfterMs: 0 },
  });
  assert.equal(settled.ok, true);
  if (settled.ok) assert.deepEqual(settled.result, []);

  console.log("tasks rpc check: PASS");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
