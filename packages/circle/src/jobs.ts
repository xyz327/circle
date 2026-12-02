/**
 * Scheduled jobs. A job is a shell command the gateway runs itself, on a cron
 * schedule, inside one workspace's directory — no model turn involved. State
 * lives in `~/.circle/jobs.json`, next to `workspaces.json`.
 *
 * The file keeps each job's last run, so the record outlives a gateway restart
 * and a missed fire is caught up once instead of replayed for every skipped minute.
 *
 * Every run is also appended to a daily log, `~/.circle/job-runs/YYYY-MM-DD.jsonl`,
 * one JSON object per line. That is the history; `lastRun` stays only as the
 * summary the console shows without opening a file.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { stateRoot } from "./paths.ts";
import { nextRun, parseCron, type CronExpr } from "./cron.ts";

export interface JobRun {
  /** The job this run belongs to. Present on history entries; absent on `lastRun`. */
  jobId?: string;
  /** When the run started. */
  at: number;
  /** "ok" ran clean, "error" exited non-zero, "timeout" was killed, "skipped" never ran. */
  status: "ok" | "error" | "timeout" | "skipped";
  /** Why a run was skipped, e.g. "dirty" or "overlap". */
  reason?: string;
  code: number | null;
  /** Truncated combined output, so the console can show what happened. */
  output: string;
  durationMs: number;
}

export interface Job {
  id: string;
  name: string;
  /** Workspace the command runs in; resolved to a directory at fire time. */
  workspaceId: string;
  /** 5-field cron expression, evaluated in local time. */
  cron: string;
  /** Shell command, run with `sh -c` in the workspace directory. */
  command: string;
  enabled: boolean;
  /** Skip the run when the workspace has uncommitted changes. */
  skipIfDirty: boolean;
  /** Hard cap on one run. The process is killed past it. */
  timeoutSec: number;
  createdAt: number;
  /** Next fire time. Recomputed on save and after every run. */
  nextRunAt: number | null;
  lastRun: JobRun | null;
}

export interface JobInput {
  name?: unknown;
  workspaceId?: unknown;
  cron?: unknown;
  command?: unknown;
  enabled?: unknown;
  skipIfDirty?: unknown;
  timeoutSec?: unknown;
}

const OUTPUT_LIMIT = 4000;
const DEFAULT_TIMEOUT_SEC = 300;
const MAX_TIMEOUT_SEC = 3600;

function filePath(): string {
  return join(stateRoot(), "jobs.json");
}

function runsDir(): string {
  return join(stateRoot(), "job-runs");
}

/** Local calendar day, so a file holds the runs from one day as the user sees it. */
function dayStamp(ms: number): string {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function runsFile(ms: number): string {
  return join(runsDir(), `${dayStamp(ms)}.jsonl`);
}

function jobId(): string {
  return `job_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
}

export function clampOutput(text: string): string {
  if (text.length <= OUTPUT_LIMIT) return text;
  return text.slice(text.length - OUTPUT_LIMIT);
}

/** When `cron` next fires at or after `from`, or null for an expression that never matches. */
export function computeNextRun(cron: string, from: Date): number | null {
  const expr = parseCron(cron);
  if (!expr) return null;
  return nextRun(expr, from)?.getTime() ?? null;
}

/** Parse and cache the cron expression; null when the job's cron is not valid. */
export function jobCron(job: Job): CronExpr | null {
  return parseCron(job.cron);
}

function num(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalize(raw: Partial<Job>, prev?: Job): Job | null {
  const cron = String(raw.cron ?? "").trim();
  const command = String(raw.command ?? "").trim();
  const workspaceId = String(raw.workspaceId ?? "").trim();
  if (!cron || !parseCron(cron) || !command || !workspaceId) return null;

  const timeoutSec = Math.min(MAX_TIMEOUT_SEC, Math.max(1, Math.round(num(raw.timeoutSec, DEFAULT_TIMEOUT_SEC))));
  const base: Job = {
    id: String(raw.id ?? "") || jobId(),
    name: String(raw.name ?? "").trim() || command,
    workspaceId,
    cron,
    command,
    enabled: raw.enabled === undefined ? true : raw.enabled === true,
    skipIfDirty: raw.skipIfDirty === true,
    timeoutSec,
    createdAt: num(raw.createdAt, Date.now()),
    nextRunAt: null,
    lastRun: null,
  };
  // A schedule change invalidates the stored fire time; otherwise keep it so a
  // restart does not push an overdue job back out into the future.
  const scheduleChanged = prev !== undefined && prev.cron !== base.cron;
  const storedNext = scheduleChanged ? null : num(raw.nextRunAt, NaN);
  base.nextRunAt = Number.isFinite(storedNext) ? storedNext : computeNextRun(base.cron, new Date());
  if (raw.lastRun && typeof raw.lastRun === "object") base.lastRun = raw.lastRun;
  return base;
}

export function loadJobs(): Job[] {
  try {
    if (!existsSync(filePath())) return [];
    const raw = JSON.parse(readFileSync(filePath(), "utf8")) as { jobs?: unknown };
    if (!Array.isArray(raw.jobs)) return [];
    return raw.jobs.flatMap((item) => {
      const job = item && typeof item === "object" ? normalize(item as Partial<Job>) : null;
      return job ? [job] : [];
    });
  } catch {
    return [];
  }
}

export function saveJobs(jobs: Job[]): void {
  mkdirSync(stateRoot(), { recursive: true });
  const target = filePath();
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify({ jobs }, null, 2) + "\n", "utf8");
  renameSync(tmp, target);
}

/** Keep only the fields the caller actually sent, so a partial update does not blank the rest. */
function readInput(input: JobInput): Partial<Job> {
  const out: Partial<Job> = {};
  if (input.name !== undefined) out.name = String(input.name);
  if (input.workspaceId !== undefined) out.workspaceId = String(input.workspaceId);
  if (input.cron !== undefined) out.cron = String(input.cron);
  if (input.command !== undefined) out.command = String(input.command);
  if (input.enabled !== undefined) out.enabled = input.enabled === true;
  if (input.skipIfDirty !== undefined) out.skipIfDirty = input.skipIfDirty === true;
  if (input.timeoutSec !== undefined) out.timeoutSec = Number(input.timeoutSec);
  return out;
}

/** Append a job. Throws when the cron, command, or workspace is missing or invalid. */
export function addJob(input: JobInput): Job {
  const job = normalize({ ...readInput(input), id: jobId(), createdAt: Date.now() });
  if (!job) throw new Error("job requires a workspace, a command, and a valid cron expression");
  const jobs = loadJobs();
  jobs.push(job);
  saveJobs(jobs);
  return job;
}

export function updateJob(id: string, input: JobInput): Job {
  const jobs = loadJobs();
  const index = jobs.findIndex((job) => job.id === id);
  if (index < 0) throw new Error(`unknown job ${id}`);
  const prev = jobs[index]!;
  const job = normalize(
    {
      ...prev,
      ...readInput(input),
      id: prev.id,
      createdAt: prev.createdAt,
      lastRun: prev.lastRun,
    },
    prev,
  );
  if (!job) throw new Error("job requires a workspace, a command, and a valid cron expression");
  jobs[index] = job;
  saveJobs(jobs);
  return job;
}

export function removeJob(id: string): void {
  const jobs = loadJobs();
  if (!jobs.some((job) => job.id === id)) throw new Error(`unknown job ${id}`);
  saveJobs(jobs.filter((job) => job.id !== id));
}

const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;

/** Append one run to that day's history file. A broken line never blocks the next one. */
export function appendRun(id: string, run: JobRun): void {
  const entry: JobRun = { ...run, jobId: id, output: clampOutput(run.output) };
  const dir = runsDir();
  mkdirSync(dir, { recursive: true });
  appendFileSync(runsFile(run.at), JSON.stringify(entry) + "\n", "utf8");
}

export interface RunQuery {
  /** Only runs of this job. Empty returns every job. */
  jobId?: string;
  /** How many days back to read, including today. */
  days?: number;
  /** Cap on the number of runs returned, newest first. */
  limit?: number;
}

/** Recent runs across the daily files, newest first. */
export function loadRuns(query: RunQuery = {}): JobRun[] {
  const days = Math.max(1, query.days ?? 7);
  const limit = Math.max(1, query.limit ?? 200);
  const earliest = new Date();
  earliest.setHours(0, 0, 0, 0);
  earliest.setDate(earliest.getDate() - (days - 1));
  const cutoff = dayStamp(earliest.getTime());

  let names: string[] = [];
  try {
    names = readdirSync(runsDir()).filter((name) => DAY_FILE.test(name) && name.slice(0, 10) >= cutoff);
  } catch {
    return [];
  }

  const runs: JobRun[] = [];
  for (const name of names.sort().reverse()) {
    let text = "";
    try {
      text = readFileSync(join(runsDir(), name), "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n").filter(Boolean).reverse();
    for (const line of lines) {
      try {
        const run = JSON.parse(line) as JobRun;
        if (!run || typeof run.at !== "number" || typeof run.status !== "string") continue;
        if (query.jobId && run.jobId !== query.jobId) continue;
        runs.push(run);
        if (runs.length >= limit) return runs;
      } catch {
        // A half-written line from a crash is skipped, not fatal.
      }
    }
  }
  return runs;
}

/** Record the outcome of a run and roll `nextRunAt` forward past `now`. */
export function recordRun(id: string, run: JobRun, now: Date): void {
  const jobs = loadJobs();
  const job = jobs.find((item) => item.id === id);
  if (!job) return;
  job.lastRun = { ...run, output: clampOutput(run.output) };
  job.nextRunAt = computeNextRun(job.cron, new Date(now.getTime() + 60_000));
  saveJobs(jobs);
  try {
    appendRun(id, run);
  } catch {
    // History is best-effort: a failed append must not lose the lastRun update.
  }
}
