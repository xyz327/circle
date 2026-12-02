/**
 * Runs the jobs in `jobs.json`. One timer, set for the soonest job, drives
 * everything; each fire re-reads the file, runs whatever is due, and reschedules.
 *
 * Two guards matter more than the timer itself:
 * - a job still running from its last fire is skipped (`overlap`), never stacked;
 * - a job flagged `skipIfDirty` is skipped while its workspace has uncommitted
 *   changes, so a pull never lands on files a live session is editing.
 *
 * A gateway restart catches a missed fire up once: an overdue job runs on the
 * first tick, then its next fire is computed forward from now.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { loadJobs, recordRun, type Job, type JobRun } from "./jobs.ts";

const TICK_MS = 15_000;
const MAX_SLEEP_MS = 60_000;
const OUTPUT_CAP = 64_000;

export interface WorkspaceLookup {
  /** Directory a workspace's jobs run in, or null when the workspace is gone. */
  pathOf(id: string): string | null | undefined;
}

export interface SchedulerOptions {
  workspaces: WorkspaceLookup;
  /** Called after every run, so the gateway can push the result to the console. */
  onRun?: (job: Job, run: JobRun) => void;
  log?: (message: string) => void;
  /** Override for tests. Defaults to spawning `sh -c`. */
  exec?: CommandRunner;
  /** Override for tests. Defaults to `git status --porcelain`. */
  dirty?: (cwd: string) => Promise<boolean>;
}

export interface CommandResult {
  code: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
}

export type CommandRunner = (command: string, cwd: string, timeoutSec: number) => Promise<CommandResult>;

/** Run `command` through the user's shell in `cwd`, killing it after `timeoutSec`. */
export function runCommand(command: string, cwd: string, timeoutSec: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = "";
    let settled = false;
    const child = spawn("/bin/sh", ["-c", command], {
      cwd,
      // A fresh environment keeps the gateway's own variables out of the job,
      // while PATH and HOME stay so git and friends still resolve.
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", LANG: process.env.LANG ?? "" },
    });

    const finish = (code: number | null, timedOut: boolean) => {
      if (settled) return;
      settled = true;
      resolve({ code, output, timedOut, durationMs: Date.now() - started });
    };

    const killer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(null, true);
    }, timeoutSec * 1000);

    const collect = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.length > OUTPUT_CAP) output = output.slice(output.length - OUTPUT_CAP);
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.on("error", (err) => {
      clearTimeout(killer);
      output += String(err);
      finish(null, false);
    });
    child.on("close", (code) => {
      clearTimeout(killer);
      finish(code, false);
    });
  });
}

async function workspaceDirty(cwd: string): Promise<boolean> {
  if (!existsSync(`${cwd}/.git`)) return false;
  const result = await runCommand("git status --porcelain", cwd, 30);
  return result.output.trim().length > 0;
}

export class Scheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private readonly running = new Set<string>();
  private readonly opts: SchedulerOptions;
  private readonly exec: CommandRunner;
  private readonly dirty: (cwd: string) => Promise<boolean>;

  constructor(opts: SchedulerOptions) {
    this.opts = opts;
    this.exec = opts.exec ?? runCommand;
    this.dirty = opts.dirty ?? workspaceDirty;
  }

  start(): void {
    this.stopped = false;
    this.scheduleNext();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Re-arm the timer after jobs were added or edited, so a sooner job is not missed. */
  poke(): void {
    if (!this.stopped) this.scheduleNext();
  }

  /** Run one job immediately, ignoring its schedule. Used by the console's "run now". */
  async runNow(id: string): Promise<JobRun> {
    const job = loadJobs().find((item) => item.id === id);
    if (!job) throw new Error(`unknown job ${id}`);
    return this.fire(job, new Date());
  }

  private scheduleNext(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.stopped) return;

    const now = Date.now();
    let soonest = now + MAX_SLEEP_MS;
    for (const job of loadJobs()) {
      if (!job.enabled || job.nextRunAt === null || this.running.has(job.id)) continue;
      if (job.nextRunAt < soonest) soonest = job.nextRunAt;
    }
    const delay = Math.max(TICK_MS, soonest - now);
    this.timer = setTimeout(() => void this.tick(), delay);
  }

  private async tick(): Promise<void> {
    this.timer = null;
    if (this.stopped) return;
    const now = new Date();
    const due = loadJobs().filter(
      (job) => job.enabled && job.nextRunAt !== null && job.nextRunAt <= now.getTime() && !this.running.has(job.id),
    );
    await Promise.all(due.map((job) => this.fire(job, now)));
    if (!this.stopped) this.scheduleNext();
  }

  private async fire(job: Job, now: Date): Promise<JobRun> {
    if (this.running.has(job.id)) return this.skip(job, now, "overlap");
    this.running.add(job.id);
    try {
      const cwd = this.opts.workspaces.pathOf(job.workspaceId);
      if (!cwd) return this.skip(job, now, "missing workspace");
      if (!existsSync(cwd)) return this.skip(job, now, "workspace directory missing");
      if (job.skipIfDirty && (await this.dirty(cwd))) return this.skip(job, now, "dirty");

      this.opts.log?.(`job ${job.id} start: ${job.command}`);
      const result = await this.exec(job.command, cwd, job.timeoutSec);
      const run: JobRun = {
        at: now.getTime(),
        status: result.timedOut ? "timeout" : result.code === 0 ? "ok" : "error",
        code: result.code,
        output: result.output.trim(),
        durationMs: result.durationMs,
      };
      recordRun(job.id, run, now);
      this.opts.onRun?.(job, run);
      this.opts.log?.(`job ${job.id} ${run.status} (${run.durationMs}ms)`);
      return run;
    } finally {
      this.running.delete(job.id);
    }
  }

  private skip(job: Job, now: Date, reason: string): JobRun {
    const run: JobRun = { at: now.getTime(), status: "skipped", reason, code: null, output: "", durationMs: 0 };
    recordRun(job.id, run, now);
    this.opts.onRun?.(job, run);
    this.opts.log?.(`job ${job.id} skipped: ${reason}`);
    return run;
  }
}
