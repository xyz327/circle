/**
 * Two views of the same task queue.
 *
 * `submit` is what a triage session gets: it can record a fix that someone
 * else should make, and nothing else. `implement` is what a session that is
 * allowed to change code gets: it can see the queue, claim one task, and close it.
 * The split is the tool list, not a check inside a shared tool.
 */
import { TaskError, TaskStore, type CreateTaskInput, type ListedTask, type Task, type TaskStatus } from "./tasks.ts";
import { type McpTool, type ToolResult } from "./protocol.ts";

export type McpRole = "submit" | "implement";

const STATUSES: readonly TaskStatus[] = ["open", "claimed", "done", "dropped"];

function textResult(value: unknown, isError = false): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
    structuredContent: isError ? undefined : (value as Record<string, unknown>),
    isError,
  };
}

function guard(run: () => Promise<unknown> | unknown): Promise<ToolResult> {
  return Promise.resolve()
    .then(run)
    .then((value) => textResult(value))
    .catch((err: unknown) => {
      if (err instanceof TaskError) return textResult({ error: err.message }, true);
      throw err;
    });
}

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value : "";
}

function taskView(task: Task | ListedTask): Record<string, unknown> {
  const listed = task as Partial<ListedTask>;
  return {
    id: task.id,
    workspaceId: task.workspaceId,
    caseId: task.caseId,
    title: task.title,
    scope: task.scope,
    suggestion: task.suggestion ?? null,
    status: task.status,
    createdBy: task.createdBy,
    createdAt: task.createdAt,
    claimedBy: task.claimedBy ?? null,
    claimedAt: task.claimedAt ?? null,
    resolution: task.resolution ?? null,
    closedAt: task.closedAt ?? null,
    ageMs: typeof listed.ageMs === "number" ? listed.ageMs : null,
    stale: typeof listed.stale === "boolean" ? listed.stale : null,
  };
}

function numberArg(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key];
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

export function toolsForRole(role: McpRole, store: TaskStore): McpTool[] {
  const create: McpTool = {
    definition: {
      name: "tasks_create",
      title: "提交修复任务",
      description:
        "排查结束后，把需要有编辑权限的人处理的修复记录下来。只提交，不改产品代码。suggestion 里的 diff 只是建议，不会被应用。",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string", description: "工作区 id" },
          caseId: { type: "string", description: "已落盘的案例相对路径，如 .circle/cases/issue-123.md" },
          title: { type: "string", description: "一句话说明要修什么" },
          scope: { type: "string", description: "要改哪些路径，以及明确不改什么" },
          suggestion: { type: "string", description: "建议的 unified diff，可省略" },
          createdBy: { type: "string", description: "提交人，用会话或操作者的名字" },
        },
        required: ["workspaceId", "caseId", "title", "scope", "createdBy"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    call: (args) =>
      guard(() => {
        const input: CreateTaskInput = {
          workspaceId: stringArg(args, "workspaceId"),
          caseId: stringArg(args, "caseId"),
          title: stringArg(args, "title"),
          scope: stringArg(args, "scope"),
          suggestion: stringArg(args, "suggestion") || undefined,
          createdBy: stringArg(args, "createdBy"),
        };
        return { task: taskView(store.create(input)) };
      }),
  };

  const list: McpTool = {
    definition: {
      name: "tasks_list",
      title: "查看修复任务",
      description:
        "列出修复任务，最新的在前。未完成（open 或 claimed）且创建时间超过阈值的任务带 stale=true，默认 24 小时。用 staleOnly 只看这些长时间未处理的任务。",
      inputSchema: {
        type: "object",
        properties: {
          workspaceId: { type: "string", description: "只看这个工作区，可省略" },
          status: { type: "string", enum: [...STATUSES], description: "只看这个状态，可省略" },
          staleOnly: { type: "boolean", description: "只返回长时间未处理的任务" },
          staleAfterHours: { type: "number", description: "超过多少小时算未处理，默认 24" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    call: (args) =>
      guard(() => {
        const status = stringArg(args, "status");
        if (status && !STATUSES.includes(status as TaskStatus)) {
          throw new TaskError(`不认识的状态: ${status}`);
        }
        const hours = numberArg(args, "staleAfterHours");
        const tasks = store.list({
          workspaceId: stringArg(args, "workspaceId") || undefined,
          status: (status || undefined) as TaskStatus | undefined,
          staleOnly: args.staleOnly === true || args.staleOnly === "true",
          staleAfterMs: hours !== undefined && hours >= 0 ? hours * 60 * 60 * 1000 : undefined,
        });
        return { tasks: tasks.map(taskView) };
      }),
  };

  const claim: McpTool = {
    definition: {
      name: "tasks_claim",
      title: "认领修复任务",
      description: "认领一条待处理的任务。已被别人认领时会失败，不会两人同时拿到。认领本身不修改任何产品代码。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "任务 id" },
          claimedBy: { type: "string", description: "认领人，用有编辑权限的会话或操作者名字" },
        },
        required: ["id", "claimedBy"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    call: (args) => guard(() => ({ task: taskView(store.claim(stringArg(args, "id"), stringArg(args, "claimedBy"))) })),
  };

  const close: McpTool = {
    definition: {
      name: "tasks_close",
      title: "结束修复任务",
      description:
        "由认领人结束任务。done 表示改动已落地，resolution 写 commit 或 MR；dropped 表示不做了，resolution 写原因。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "任务 id" },
          actor: { type: "string", description: "必须是这条任务的认领人" },
          outcome: { type: "string", enum: ["done", "dropped"], description: "done 落地，dropped 放弃" },
          resolution: { type: "string", description: "commit、MR，或放弃的原因" },
        },
        required: ["id", "actor", "outcome"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    call: (args) =>
      guard(() => {
        const outcome = stringArg(args, "outcome");
        if (outcome !== "done" && outcome !== "dropped") throw new TaskError(`outcome 只能是 done 或 dropped`);
        return {
          task: taskView(
            store.close(stringArg(args, "id"), stringArg(args, "actor"), outcome, stringArg(args, "resolution") || undefined),
          ),
        };
      }),
  };

  return role === "submit" ? [create] : [list, claim, close];
}

export function instructionsFor(role: McpRole): string {
  if (role === "submit") {
    return "排查模式只提交修复任务。把 caseId 指到已经写好的排查案例，不要在这里改产品代码。";
  }
  return "先 tasks_list 看 open 和 stale 的任务，优先处理创建时间过久的。再 tasks_claim。落地后用 tasks_close 标成 done，并写上 commit 或 MR。";
}
