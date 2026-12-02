/**
 * Fix tasks handed from a read-only triage session to someone who can edit.
 *
 * One file, `~/.circle/tasks.json`, shared by every role of the MCP server.
 * A claim is compare-and-set on the task status, so two editors cannot both
 * walk away holding the same task. The file is rewritten atomically.
 *
 * A task points at a case that already exists on disk. It never copies the
 * investigation, and it never applies the suggested diff.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type TaskStatus = "open" | "claimed" | "done" | "dropped";

export interface Task {
  id: string;
  /** Workspace the finding belongs to. Callers filter on it; the file holds every workspace. */
  workspaceId: string;
  /** Relative case path, e.g. `.circle/cases/issue-123.md`. Evidence stays in that file. */
  caseId: string;
  title: string;
  /** What to change, and what to leave alone. */
  scope: string;
  /** Suggested unified diff. Advisory only: claiming a task does not apply it. */
  suggestion?: string;
  status: TaskStatus;
  createdBy: string;
  createdAt: number;
  claimedBy?: string;
  claimedAt?: number;
  /** Commit, MR, or note left when the task is finished. */
  resolution?: string;
  closedAt?: number;
}

export interface CreateTaskInput {
  workspaceId: string;
  caseId: string;
  title: string;
  scope: string;
  suggestion?: string;
  createdBy: string;
}

export class TaskError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaskError";
  }
}

/** Unfinished tasks older than this are marked stale. Override with CIRCLE_TASK_STALE_MS. */
export const DEFAULT_STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export function staleAfterMs(override?: number): number {
  if (override !== undefined && Number.isFinite(override) && override >= 0) return override;
  const fromEnv = Number(process.env.CIRCLE_TASK_STALE_MS);
  if (Number.isFinite(fromEnv) && fromEnv >= 0) return fromEnv;
  return DEFAULT_STALE_AFTER_MS;
}

export interface ListedTask extends Task {
  /** Milliseconds since createdAt. */
  ageMs: number;
  /** Open or claimed, and older than the stale window. Done and dropped are never stale. */
  stale: boolean;
}

export interface TaskQuery {
  workspaceId?: string;
  status?: TaskStatus;
  /** Keep only tasks the stale window has already caught. */
  staleOnly?: boolean;
  staleAfterMs?: number;
  now?: number;
}

export function annotateTask(task: Task, now = Date.now(), afterMs = staleAfterMs()): ListedTask {
  const ageMs = Math.max(0, now - task.createdAt);
  const unfinished = task.status === "open" || task.status === "claimed";
  return { ...task, ageMs, stale: unfinished && ageMs >= afterMs };
}

export function defaultTasksPath(): string {
  const root = process.env.CIRCLE_STATE_DIR || join(homedir(), ".circle");
  return join(root, "tasks.json");
}

function taskId(now: number): string {
  return `task_${now.toString(36)}_${randomBytes(3).toString("hex")}`;
}

function requiredText(value: unknown, label: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new TaskError(`${label}不能为空`);
  return text;
}

function optionalText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text || undefined;
}

const STATUSES: readonly TaskStatus[] = ["open", "claimed", "done", "dropped"];

function isTask(value: unknown): value is Task {
  if (!value || typeof value !== "object") return false;
  const task = value as Partial<Task>;
  return (
    typeof task.id === "string" &&
    typeof task.workspaceId === "string" &&
    typeof task.caseId === "string" &&
    typeof task.title === "string" &&
    typeof task.scope === "string" &&
    typeof task.status === "string" &&
    STATUSES.includes(task.status) &&
    typeof task.createdBy === "string" &&
    typeof task.createdAt === "number"
  );
}

export class TaskStore {
  private readonly file: string;

  constructor(file = defaultTasksPath()) {
    this.file = file;
  }

  load(): Task[] {
    if (!existsSync(this.file)) return [];
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as { tasks?: unknown };
      if (!Array.isArray(raw.tasks)) return [];
      return raw.tasks.filter(isTask);
    } catch {
      return [];
    }
  }

  private save(tasks: Task[]): void {
    mkdirSync(join(this.file, ".."), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ tasks }, null, 2) + "\n", "utf8");
    renameSync(tmp, this.file);
  }

  /** Read, mutate, write. The mutation sees the latest file, not a stale copy. */
  private update(mutate: (tasks: Task[]) => Task): Task {
    const tasks = this.load();
    const changed = mutate(tasks);
    this.save(tasks);
    return changed;
  }

  create(input: CreateTaskInput, now = Date.now()): Task {
    const task: Task = {
      id: taskId(now),
      workspaceId: requiredText(input.workspaceId, "workspaceId"),
      caseId: requiredText(input.caseId, "caseId"),
      title: requiredText(input.title, "title"),
      scope: requiredText(input.scope, "scope"),
      suggestion: optionalText(input.suggestion),
      status: "open",
      createdBy: requiredText(input.createdBy, "createdBy"),
      createdAt: now,
    };
    this.update((tasks) => {
      tasks.push(task);
      return task;
    });
    return task;
  }

  list(query: TaskQuery = {}): ListedTask[] {
    const now = query.now ?? Date.now();
    const afterMs = staleAfterMs(query.staleAfterMs);
    return this.load()
      .filter((task) => !query.workspaceId || task.workspaceId === query.workspaceId)
      .filter((task) => !query.status || task.status === query.status)
      .map((task) => annotateTask(task, now, afterMs))
      .filter((task) => !query.staleOnly || task.stale)
      .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  }

  /**
   * Take an open task. Refused when it is already claimed, finished, or gone,
   * so a second editor hears about the first instead of sharing it.
   */
  claim(id: string, claimedBy: string, now = Date.now()): Task {
    const who = requiredText(claimedBy, "claimedBy");
    return this.update((tasks) => {
      const task = tasks.find((item) => item.id === id);
      if (!task) throw new TaskError(`任务不存在: ${id}`);
      if (task.status !== "open") {
        const holder = task.claimedBy ? `，已由 ${task.claimedBy} 认领` : "";
        throw new TaskError(`任务不是待认领状态 (${task.status}${holder})`);
      }
      task.status = "claimed";
      task.claimedBy = who;
      task.claimedAt = now;
      return task;
    });
  }

  /**
   * Close a task the caller holds. `done` records where the change landed;
   * `dropped` records why it was not made. An open task cannot be closed,
   * and nobody else can close a task they did not claim.
   */
  close(id: string, actor: string, outcome: "done" | "dropped", resolution?: string, now = Date.now()): Task {
    const who = requiredText(actor, "actor");
    return this.update((tasks) => {
      const task = tasks.find((item) => item.id === id);
      if (!task) throw new TaskError(`任务不存在: ${id}`);
      if (task.status !== "claimed" || task.claimedBy !== who) {
        throw new TaskError(
          task.status === "claimed"
            ? `只有认领人 ${task.claimedBy} 能结束这条任务`
            : `任务尚未认领，不能标记为 ${outcome}`,
        );
      }
      task.status = outcome;
      task.resolution = optionalText(resolution);
      task.closedAt = now;
      return task;
    });
  }
}
