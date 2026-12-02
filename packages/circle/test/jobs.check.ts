import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cronMatches, nextRun, parseCron } from "../src/cron.ts";

const tempStateDir = mkdtempSync(join(tmpdir(), "circle-jobs-test-"));
process.env.CIRCLE_STATE_DIR = tempStateDir;
process.env.CIRCLE_HOME = join(tempStateDir, "home");

const { addJob, appendRun, loadJobs, loadRuns, recordRun, removeJob, updateJob } = await import("../src/jobs.ts");
const { Scheduler } = await import("../src/scheduler.ts");

function at(iso: string): Date {
  return new Date(iso);
}

try {
  // --- cron matching -------------------------------------------------------
  const everyMorning = parseCron("0 9 * * *");
  assert.ok(everyMorning);
  assert.equal(cronMatches(everyMorning, at("2026-11-02T09:00:00")), true);
  assert.equal(cronMatches(everyMorning, at("2026-11-02T09:01:00")), false);

  const weekdays = parseCron("30 8 * * 1-5");
  assert.ok(weekdays);
  // 2026-11-02 is a Monday.
  assert.equal(cronMatches(weekdays, at("2026-11-02T08:30:00")), true);
  // 2026-11-01 is a Sunday.
  assert.equal(cronMatches(weekdays, at("2026-11-01T08:30:00")), false);

  const stepped = parseCron("*/15 * * * *");
  assert.ok(stepped);
  assert.equal(cronMatches(stepped, at("2026-11-02T00:45:00")), true);
  assert.equal(cronMatches(stepped, at("2026-11-02T00:46:00")), false);

  // Sunday is both 0 and 7.
  const sundays = parseCron("0 0 * * 7");
  assert.ok(sundays);
  assert.equal(cronMatches(sundays, at("2026-11-01T00:00:00")), true);

  // Both day fields pinned: cron ORs them. The 1st of a month, or any Monday.
  const either = parseCron("0 0 1 * 1");
  assert.ok(either);
  assert.equal(cronMatches(either, at("2026-11-01T00:00:00")), true);
  assert.equal(cronMatches(either, at("2026-11-02T00:00:00")), true);
  assert.equal(cronMatches(either, at("2026-11-03T00:00:00")), false);

  // Garbage is rejected rather than silently matching everything.
  assert.equal(parseCron("*"), null);
  assert.equal(parseCron("60 0 * * *"), null);
  assert.equal(parseCron("0 0 0 * *"), null);

  // The current minute never counts: a job firing at 09:00 rolls to tomorrow.
  const upcoming = nextRun(everyMorning!, at("2026-11-02T09:00:30"));
  assert.equal(upcoming?.getTime(), at("2026-11-03T09:00:00").getTime());
  const justBefore = nextRun(everyMorning!, at("2026-11-02T08:59:59"));
  assert.equal(justBefore?.getTime(), at("2026-11-02T09:00:00").getTime());

  // --- persistence ---------------------------------------------------------
  assert.deepEqual(loadJobs(), []);

  const created = addJob({
    name: "pull",
    workspaceId: "home",
    cron: "0 9 * * *",
    command: "git pull --ff-only",
    skipIfDirty: true,
  });
  assert.equal(created.name, "pull");
  assert.equal(created.skipIfDirty, true);
  assert.equal(created.timeoutSec, 300);
  assert.ok(created.nextRunAt);

  const stored = loadJobs();
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.command, "git pull --ff-only");

  // A broken cron is refused and changes nothing.
  assert.throws(() => addJob({ workspaceId: "home", cron: "nope", command: "true" }));
  assert.equal(loadJobs().length, 1);

  const edited = updateJob(created.id, { cron: "15 10 * * 1" });
  assert.equal(edited.cron, "15 10 * * 1");
  assert.notEqual(edited.nextRunAt, created.nextRunAt);

  recordRun(created.id, { at: 1, status: "ok", code: 0, output: "Already up to date.", durationMs: 12 }, at("2026-11-02T10:15:00"));
  const afterRun = loadJobs()[0];
  assert.equal(afterRun?.lastRun?.status, "ok");
  assert.ok((afterRun?.nextRunAt ?? 0) > at("2026-11-02T10:15:00").getTime());

  removeJob(created.id);
  assert.deepEqual(loadJobs(), []);
  assert.throws(() => removeJob(created.id));

  // --- daily history -------------------------------------------------------
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(10, 0, 0, 0);
  appendRun("job_old", { at: yesterday.getTime(), status: "error", code: 1, output: "yesterday", durationMs: 5 });
  appendRun("job_old", { at: Date.now(), status: "ok", code: 0, output: "today", durationMs: 4 });

  const history = loadRuns({ jobId: "job_old", days: 2 });
  assert.deepEqual(history.map((run) => run.output), ["today", "yesterday"]);
  // A different job's runs stay out of the query.
  assert.equal(loadRuns({ jobId: "job_other", days: 2 }).length, 0);
  // One day back stops at today's file.
  assert.deepEqual(loadRuns({ jobId: "job_old", days: 1 }).map((run) => run.output), ["today"]);

  // A truncated line from a crash is skipped instead of failing the read.
  const { appendFileSync } = await import("node:fs");
  const todayStamp = new Date();
  const stamp = `${todayStamp.getFullYear()}-${String(todayStamp.getMonth() + 1).padStart(2, "0")}-${String(todayStamp.getDate()).padStart(2, "0")}`;
  appendFileSync(join(tempStateDir, "job-runs", `${stamp}.jsonl`), "{\n", "utf8");
  assert.equal(loadRuns({ jobId: "job_old", days: 1 }).length, 1);

  // --- the scheduler's guards ---------------------------------------------
  const workspace = join(tempStateDir, "repo");
  mkdirSync(workspace, { recursive: true });
  addJob({ name: "echo", workspaceId: "repo", cron: "* * * * *", command: "echo hi", timeoutSec: 5 });
  const job = loadJobs()[0]!;

  const runs: Array<{ command: string }> = [];
  let dirty = false;
  const scheduler = new Scheduler({
    workspaces: { pathOf: (id) => (id === "repo" ? workspace : null) },
    dirty: async () => dirty,
    exec: async (command) => {
      runs.push({ command });
      return { code: 0, output: "hi\n", timedOut: false, durationMs: 3 };
    },
  });

  // A clean workspace runs the command and records the output.
  const ok = await scheduler.runNow(job.id);
  assert.equal(ok.status, "ok");
  assert.deepEqual(runs.map((run) => run.command), ["echo hi"]);
  assert.equal(loadJobs()[0]?.lastRun?.output, "hi");

  // Uncommitted changes skip the run entirely.
  updateJob(job.id, { skipIfDirty: true });
  dirty = true;
  const skipped = await scheduler.runNow(job.id);
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.reason, "dirty");
  assert.equal(runs.length, 1);

  // A workspace the catalog no longer knows is skipped, not crashed on.
  updateJob(job.id, { workspaceId: "gone", skipIfDirty: false });
  const missing = await scheduler.runNow(job.id);
  assert.equal(missing.reason, "missing workspace");

  // A non-zero exit is an error, not a throw.
  updateJob(job.id, { workspaceId: "repo" });
  const failing = new Scheduler({
    workspaces: { pathOf: () => workspace },
    exec: async () => ({ code: 2, output: "boom", timedOut: false, durationMs: 1 }),
  });
  const failed = await failing.runNow(job.id);
  assert.equal(failed.status, "error");
  assert.equal(failed.code, 2);

  console.log("circle jobs check: PASS");
} finally {
  rmSync(tempStateDir, { recursive: true, force: true });
}
