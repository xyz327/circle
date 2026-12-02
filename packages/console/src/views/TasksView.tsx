import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Check, ChevronDown, ChevronRight, Copy, ListTodo, Plus, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Page, PageLede, PageTitle } from "@/components/ui/page";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { rpc } from "@/lib/rpc";
import { useConsoleStore } from "@/store/useConsoleStore";

const STATUSES = ["open", "claimed", "done", "dropped"] as const;
type TaskStatus = (typeof STATUSES)[number];

interface FixTask {
  id: string;
  workspaceId: string;
  caseId: string;
  title: string;
  scope: string;
  suggestion?: string | null;
  status: TaskStatus;
  createdBy: string;
  createdAt: number;
  claimedBy?: string | null;
  claimedAt?: number | null;
  resolution?: string | null;
  closedAt?: number | null;
  ageMs: number;
  stale: boolean;
}

const STATUS_LABEL: Record<TaskStatus, string> = {
  open: "待认领",
  claimed: "处理中",
  done: "已完成",
  dropped: "已放弃",
};

function formatAge(ms: number): string {
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60_000))} 分钟`;
  if (hours < 48) return `${hours} 小时`;
  return `${Math.floor(hours / 24)} 天`;
}

function formatTime(ms: number | null | undefined): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString();
}

const MCP_PORT = 8788;
const BASE_URL = `http://127.0.0.1:${MCP_PORT}`;
const SUBMIT_URL = `${BASE_URL}/mcp/submit`;
const IMPLEMENT_URL = `${BASE_URL}/mcp/implement`;

const START_MCP = `circle up`;
const START_MCP_FOREGROUND = `circle gateway`;
const START_MCP_ENV = `CIRCLE_MCP_HOST=0.0.0.0 CIRCLE_MCP_PORT=${MCP_PORT} circle up`;

const SUBMIT_MCP_JSON = `{
  "mcpServers": {
    "circle-tasks-submit": {
      "type": "http",
      "url": "${SUBMIT_URL}",
      "description": "排查结束后提交修复任务，不改产品代码"
    }
  }
}`;

const IMPLEMENT_MCP_JSON = `{
  "mcpServers": {
    "circle-tasks-implement": {
      "type": "http",
      "url": "${IMPLEMENT_URL}",
      "description": "认领并结束修复任务"
    }
  }
}`;

async function copyText(label: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制${label}`);
  } catch {
    toast.error("复制失败");
  }
}

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted">{title}</span>
        <Button size="sm" variant="ghost" onClick={() => void copyText(title, code)}>
          <Copy className="size-3.5" />
          复制
        </Button>
      </div>
      <pre className="overflow-auto rounded-md border border-border bg-sidebar p-3 text-xs leading-5">{code}</pre>
    </div>
  );
}

export function TasksView() {
  const workspaces = useConsoleStore(useShallow((s) => s.workspaces.workspaces));
  const [tasks, setTasks] = useState<FixTask[] | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<TaskStatus | "all">("all");
  const [workspaceId, setWorkspaceId] = useState("");
  const [staleOnly, setStaleOnly] = useState(false);
  const [staleHours, setStaleHours] = useState("24");
  const [actor, setActor] = useState("operator");
  const [busyId, setBusyId] = useState("");
  const [revision, setRevision] = useState(0);
  const [resolution, setResolution] = useState<Record<string, string>>({});
  const [showCreate, setShowCreate] = useState(false);
  const [showMcpGuide, setShowMcpGuide] = useState(false);
  const [draft, setDraft] = useState({
    workspaceId: "",
    caseId: "",
    title: "",
    scope: "",
    suggestion: "",
  });

  const parsedHours = Number(staleHours);
  const hours = staleHours.trim() === "" || !Number.isFinite(parsedHours) ? 24 : Math.max(0, parsedHours);
  const staleAfterMs = hours * 3_600_000;

  useEffect(() => {
    let stale = false;
    async function load() {
      const res = await rpc<FixTask[]>("tasks.list", {
        ...(workspaceId ? { workspaceId } : {}),
        ...(status !== "all" ? { status } : {}),
        staleOnly,
        staleAfterMs,
      });
      if (stale) return;
      if (!res.ok || !Array.isArray(res.result)) {
        setTasks([]);
        setError(res.ok ? "读取失败" : res.error);
        return;
      }
      setError("");
      setTasks(res.result);
    }
    void load();
    return () => {
      stale = true;
    };
  }, [status, workspaceId, staleOnly, staleAfterMs, revision]);

  function workspaceName(id: string): string {
    return workspaces.find((item) => item.id === id)?.name ?? id;
  }

  async function act(id: string, run: () => Promise<{ ok: boolean; error?: string }>) {
    const who = actor.trim();
    if (!who) {
      toast.error("先填操作者");
      return;
    }
    setBusyId(id);
    const res = await run();
    setBusyId("");
    if (!res.ok) {
      toast.error(res.error || "操作失败");
      return;
    }
    setRevision((value) => value + 1);
  }

  async function createTask() {
    const who = actor.trim();
    if (!who) {
      toast.error("先填操作者");
      return;
    }
    setBusyId("create");
    const res = await rpc("tasks.create", {
      workspaceId: draft.workspaceId.trim(),
      caseId: draft.caseId.trim(),
      title: draft.title.trim(),
      scope: draft.scope.trim(),
      suggestion: draft.suggestion.trim(),
      createdBy: who,
    });
    setBusyId("");
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setDraft({ workspaceId: draft.workspaceId, caseId: "", title: "", scope: "", suggestion: "" });
    setShowCreate(false);
    toast.success("已提交修复任务");
    setRevision((value) => value + 1);
  }

  const staleCount = (tasks ?? []).filter((task) => task.stale).length;

  return (
    <Page width="xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <PageTitle>修复任务</PageTitle>
          <PageLede>
            排查会话提交的修复需求。完成要标成已完成；创建超过 {hours} 小时还没结束的，记为长时间未处理。
            {tasks ? ` 当前 ${tasks.length} 条${staleCount ? `，${staleCount} 条已超时` : ""}。` : ""}
          </PageLede>
        </div>
        <Button variant="secondary" onClick={() => setShowCreate((open) => !open)}>
          <Plus className="size-4" />
          新建任务
        </Button>
      </div>

      <Card className="mb-4">
        <CardBody className="grid gap-4">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 text-left"
            onClick={() => setShowMcpGuide((open) => !open)}
            aria-expanded={showMcpGuide}
          >
            <div>
              <h2 className="text-sm font-medium">MCP 接入</h2>
              <p className="mt-1 text-sm text-muted">
                {showMcpGuide
                  ? "circle up / circle gateway 会一并启动修复任务 MCP。角色靠路径区分：排查接 /mcp/submit，有编辑权限的会话接 /mcp/implement。"
                  : "点击展开启动与 mcp.json 配置。circle up 会一起拉起 MCP；排查接 /mcp/submit，处理接 /mcp/implement。"}
              </p>
            </div>
            {showMcpGuide ? <ChevronDown className="size-4 shrink-0 text-muted" /> : <ChevronRight className="size-4 shrink-0 text-muted" />}
          </button>
          {showMcpGuide ? (
            <>
              <div className="grid gap-3 md:grid-cols-2">
                <CodeBlock title="日常启动" code={START_MCP} />
                <CodeBlock title="前台调试" code={START_MCP_FOREGROUND} />
              </div>
              <CodeBlock title="局域网可访问（默认已是 0.0.0.0）" code={START_MCP_ENV} />
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-md border border-border p-3">
                  <div className="mb-2 text-sm font-medium">排查侧 · /mcp/submit</div>
                  <p className="mb-3 text-xs text-muted">工具：<code>tasks_create</code>。把这段写进排查会话的工作区 <code>.pi/mcp.json</code>。</p>
                  <CodeBlock title="mcp.json" code={SUBMIT_MCP_JSON} />
                </div>
                <div className="rounded-md border border-border p-3">
                  <div className="mb-2 text-sm font-medium">处理侧 · /mcp/implement</div>
                  <p className="mb-3 text-xs text-muted">工具：<code>tasks_list</code>、<code>tasks_claim</code>、<code>tasks_close</code>。私聊或处置模式才挂这条路径。</p>
                  <CodeBlock title="mcp.json" code={IMPLEMENT_MCP_JSON} />
                </div>
              </div>
              <div className="rounded-md border border-border/80 bg-sidebar/40 p-3 text-xs text-muted">
                <div>端点：提交 <code>{SUBMIT_URL}</code>，处理 <code>{IMPLEMENT_URL}</code>。</div>
                <div className="mt-1">局域网把主机改成机器 IP，例如 <code>http://10.0.0.2:{MCP_PORT}/mcp/implement</code>。浏览器 GET 该路径返回 405 是正常的，客户端走 POST。</div>
                <div className="mt-1">不要做单独的 <code>/mcp/list</code>。工具清单是路径上的 MCP <code>tools/list</code>，接哪条路径就只看到哪一组工具。</div>
                <div className="mt-1">Pi 用 <code>type: "http"</code> 接 Streamable HTTP。<code>circle up</code> 起来后，会话里才会出现对应工具。</div>
                <div className="mt-1">状态流转：<code>open → claimed → done/dropped</code>。创建超过阈值仍未结束的任务会标成长时间未处理。</div>
              </div>
            </>
          ) : null}
        </CardBody>
      </Card>

      <Card className="mb-4">
        <CardBody className="grid gap-4 md:grid-cols-4">
          <div className="grid gap-1.5">
            <Label>工作区</Label>
            <NativeSelect value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
              <option value="">全部</option>
              {workspaces.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label>状态</Label>
            <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as TaskStatus | "all")}>
              <option value="all">全部</option>
              {STATUSES.map((item) => (
                <option key={item} value={item}>
                  {STATUS_LABEL[item]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label>超时阈值（小时）</Label>
            <Input
              inputMode="numeric"
              value={staleHours}
              onChange={(e) => setStaleHours(e.target.value)}
              aria-label="超时阈值小时"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>操作者</Label>
            <Input value={actor} onChange={(e) => setActor(e.target.value)} aria-label="操作者" />
          </div>
          <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 md:col-span-2">
            <span className="text-sm">只看长时间未处理</span>
            <Switch checked={staleOnly} onCheckedChange={setStaleOnly} />
          </label>
        </CardBody>
      </Card>

      {showCreate ? (
        <Card className="mb-4">
          <CardBody className="grid gap-3">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="grid gap-1.5">
                <Label>工作区 id</Label>
                <Input
                  value={draft.workspaceId}
                  onChange={(e) => setDraft({ ...draft, workspaceId: e.target.value })}
                  placeholder="repo"
                />
              </div>
              <div className="grid gap-1.5">
                <Label>案例路径</Label>
                <Input
                  value={draft.caseId}
                  onChange={(e) => setDraft({ ...draft, caseId: e.target.value })}
                  placeholder=".circle/cases/issue-123.md"
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>标题</Label>
              <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </div>
            <div className="grid gap-1.5">
              <Label>范围</Label>
              <Textarea
                className="min-h-20 rounded-md border border-border bg-sidebar px-3 py-2"
                value={draft.scope}
                onChange={(e) => setDraft({ ...draft, scope: e.target.value })}
                placeholder="要改哪些路径，以及不改什么"
              />
            </div>
            <div className="grid gap-1.5">
              <Label>建议 diff（可选，不会自动应用）</Label>
              <Textarea
                className="min-h-24 rounded-md border border-border bg-sidebar px-3 py-2 font-mono text-xs"
                value={draft.suggestion}
                onChange={(e) => setDraft({ ...draft, suggestion: e.target.value })}
              />
            </div>
            <div className="flex justify-end">
              <Button disabled={busyId === "create"} onClick={() => void createTask()}>
                提交
              </Button>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {error ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}

      {tasks === null ? (
        <p className="text-sm text-muted">读取中…</p>
      ) : tasks.length === 0 ? (
        <Card>
          <CardBody className="flex items-center gap-3 text-sm text-muted">
            <ListTodo className="size-4" />
            没有符合条件的修复任务。
          </CardBody>
        </Card>
      ) : (
        <div className="grid gap-3">
          {tasks.map((task) => (
            <Card key={task.id}>
              <CardBody className="grid gap-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-medium">{task.title}</h2>
                      <Badge>{STATUS_LABEL[task.status]}</Badge>
                      {task.stale ? (
                        <Badge className="border-amber-500/40 text-amber-300">
                          超过 {formatAge(task.ageMs)} 未处理
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {workspaceName(task.workspaceId)} · {task.caseId} · {task.createdBy} 提交于{" "}
                      {formatTime(task.createdAt)}
                      {task.claimedBy ? ` · ${task.claimedBy} 认领` : ""}
                    </p>
                  </div>
                  <span className="text-xs text-muted">已存在 {formatAge(task.ageMs)}</span>
                </div>
                <p className="whitespace-pre-wrap text-sm">{task.scope}</p>
                {task.suggestion ? (
                  <pre className="overflow-auto rounded-md border border-border bg-sidebar p-3 text-xs">{task.suggestion}</pre>
                ) : null}
                {task.resolution ? (
                  <p className="text-xs text-muted">
                    结果：{task.resolution}
                    {task.closedAt ? ` · ${formatTime(task.closedAt)}` : ""}
                  </p>
                ) : null}
                {task.status === "open" ? (
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyId === task.id}
                      onClick={() =>
                        void act(task.id, async () => {
                          const res = await rpc("tasks.claim", { id: task.id, claimedBy: actor.trim() });
                          if (res.ok) toast.success("已认领");
                          return res;
                        })
                      }
                    >
                      <UserRound className="size-3.5" />
                      认领
                    </Button>
                  </div>
                ) : null}
                {task.status === "claimed" ? (
                  <div className="grid gap-2 md:grid-cols-[1fr_auto_auto]">
                    <Input
                      value={resolution[task.id] ?? ""}
                      onChange={(e) => setResolution({ ...resolution, [task.id]: e.target.value })}
                      placeholder="commit、MR，或放弃原因"
                      aria-label="处理结果"
                    />
                    <Button
                      size="sm"
                      disabled={busyId === task.id}
                      onClick={() =>
                        void act(task.id, async () => {
                          const res = await rpc("tasks.close", {
                            id: task.id,
                            actor: actor.trim(),
                            outcome: "done",
                            resolution: resolution[task.id] ?? "",
                          });
                          if (res.ok) toast.success("已标记完成");
                          return res;
                        })
                      }
                    >
                      <Check className="size-3.5" />
                      标记完成
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyId === task.id}
                      onClick={() =>
                        void act(task.id, async () => {
                          const res = await rpc("tasks.close", {
                            id: task.id,
                            actor: actor.trim(),
                            outcome: "dropped",
                            resolution: resolution[task.id] ?? "",
                          });
                          if (res.ok) toast.success("已放弃");
                          return res;
                        })
                      }
                    >
                      放弃
                    </Button>
                  </div>
                ) : null}
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </Page>
  );
}
