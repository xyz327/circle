import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Clock, Copy, History, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Page, PageLede, PageTitle } from "@/components/ui/page";
import { Switch } from "@/components/ui/switch";
import { rpc } from "@/lib/rpc";
import { sse } from "@/lib/sse";
import { useConsoleStore } from "@/store/useConsoleStore";

interface JobRun {
  at: number;
  status: "ok" | "error" | "timeout" | "skipped";
  reason?: string;
  code: number | null;
  output: string;
  durationMs: number;
}

interface HistoryRun extends JobRun {
  jobId?: string;
}

interface Job {
  id: string;
  name: string;
  workspaceId: string;
  cron: string;
  command: string;
  enabled: boolean;
  skipIfDirty: boolean;
  timeoutSec: number;
  nextRunAt: number | null;
  lastRun: JobRun | null;
}

const STATUS_LABEL: Record<JobRun["status"], string> = {
  ok: "成功",
  error: "失败",
  timeout: "超时",
  skipped: "跳过",
};

const STATUS_CLASS: Record<JobRun["status"], string> = {
  ok: "text-emerald-400",
  error: "text-red-400",
  timeout: "text-amber-400",
  skipped: "text-muted",
};

const REASON_LABEL: Record<string, string> = {
  dirty: "工作区有未提交改动",
  overlap: "上次还在运行",
  "missing workspace": "工作区不存在",
  "workspace directory missing": "工作区目录不存在",
};

const RANGES = [1, 7, 14, 30] as const;
const RUN_LIMIT = 500;

function formatTime(ms: number | null): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString();
}

function dayLabel(ms: number): string {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`;
}

function reasonLabel(reason: string | undefined): string {
  if (!reason) return "";
  return REASON_LABEL[reason] ?? reason;
}

function RunList({
  jobs,
  jobId,
  onJobId,
  workspaceName,
}: {
  jobs: Job[];
  jobId: string;
  onJobId: (id: string) => void;
  workspaceName: (id: string) => string;
}) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(14);
  const [status, setStatus] = useState<JobRun["status"] | "all">("all");
  const [runs, setRuns] = useState<HistoryRun[] | null>(null);
  const [error, setError] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    async function load() {
      const res = await rpc<HistoryRun[]>("jobs.runs", {
        ...(jobId ? { jobId } : {}),
        days,
        limit: RUN_LIMIT,
      });
      if (stale) return;
      if (!res.ok || !Array.isArray(res.result)) {
        setRuns([]);
        setError(res.ok ? "读取失败" : res.error);
        return;
      }
      setError("");
      setRuns(res.result);
    }
    void load();
    const unsub = sse.subscribe("job.run", () => {
      void load();
    });
    return () => {
      stale = true;
      unsub();
    };
  }, [jobId, days]);

  const visible = (runs ?? []).filter((run) => status === "all" || run.status === status);
  const groups = new Map<string, Array<{ run: HistoryRun; key: string }>>();
  visible.forEach((run, index) => {
    const key = `${run.jobId ?? ""}-${run.at}-${index}`;
    const day = dayLabel(run.at);
    const list = groups.get(day);
    const row = { run, key };
    if (list) list.push(row);
    else groups.set(day, [row]);
  });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect className="w-44" value={jobId} onChange={(e) => onJobId(e.target.value)}>
          <option value="">全部任务</option>
          {jobs.map((job) => (
            <option key={job.id} value={job.id}>
              {job.name}
            </option>
          ))}
        </NativeSelect>
        <div className="flex rounded-md border border-border/80 bg-card p-0.5 text-[11px]">
          {(["all", "ok", "error", "timeout", "skipped"] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setStatus(id)}
              className={`rounded px-2 py-1 ${status === id ? "bg-white/10 font-medium text-foreground" : "text-muted hover:text-foreground"}`}
            >
              {id === "all" ? "全部" : STATUS_LABEL[id]}
            </button>
          ))}
        </div>
        <div className="flex rounded-md border border-border/80 bg-card p-0.5 text-[11px]">
          {RANGES.map((range) => (
            <button
              key={range}
              type="button"
              onClick={() => setDays(range)}
              className={`rounded px-2 py-1 ${days === range ? "bg-white/10 font-medium text-foreground" : "text-muted hover:text-foreground"}`}
            >
              {range}天
            </button>
          ))}
        </div>
        <span className="text-xs text-muted">
          {runs === null ? "读取中…" : `${visible.length} 条`}
          {runs && runs.length >= RUN_LIMIT ? `，只显示最近 ${RUN_LIMIT} 条` : ""}
        </span>
      </div>

      {error ? <p className="mt-4 text-sm text-red-400">{error}</p> : null}
      {runs !== null && visible.length === 0 ? (
        <p className="px-1 py-8 text-sm text-muted">{runs.length === 0 ? "这个范围内没有执行记录。" : "没有符合筛选的记录。"}</p>
      ) : null}

      <div className="mt-4 flex flex-col gap-4">
        {[...groups.entries()].map(([day, list]) => (
          <section key={day}>
            <h2 className="mb-1.5 text-[11px] font-medium text-muted">{day}</h2>
            <ul className="flex flex-col gap-1.5">
              {list.map(({ run, key }) => {
                const job = jobs.find((item) => item.id === run.jobId);
                const why = reasonLabel(run.reason);
                const open = openKey === key;
                return (
                  <li key={key} className="rounded-md border border-border bg-card">
                    <button
                      type="button"
                      className="flex w-full flex-col gap-1 px-3 py-2 text-left text-xs md:grid md:grid-cols-[9rem_minmax(0,1.4fr)_4.5rem_4.5rem_4.5rem] md:items-center md:gap-3"
                      onClick={() => setOpenKey(open ? null : key)}
                    >
                      <span className="font-mono text-muted">{new Date(run.at).toLocaleTimeString()}</span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-foreground">{job?.name ?? "已删除的任务"}</span>
                        <span className="block truncate text-muted">
                          {job ? `${workspaceName(job.workspaceId)} · ${job.command}` : run.jobId}
                        </span>
                      </span>
                      <span className={STATUS_CLASS[run.status]}>
                        {STATUS_LABEL[run.status]}
                        {why ? `：${why}` : ""}
                      </span>
                      <span className="text-muted">{run.code === null ? "—" : `退出码 ${run.code}`}</span>
                      <span className="text-muted">{formatDuration(run.durationMs)}</span>
                    </button>
                    {open && run.output ? (
                      <pre className="max-h-64 overflow-auto border-t border-border bg-sidebar p-3 font-mono text-[11px] text-muted">
                        {run.output}
                      </pre>
                    ) : null}
                    {open && !run.output ? (
                      <p className="border-t border-border px-3 py-2 text-[11px] text-muted">这次执行没有输出。</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

export function JobsView() {
  const { workspaces, refreshWorkspaces } = useConsoleStore(
    useShallow((s) => ({ workspaces: s.workspaces, refreshWorkspaces: s.refreshWorkspaces })),
  );
  const [jobs, setJobs] = useState<Job[]>([]);
  const [name, setName] = useState("");
  const [cron, setCron] = useState("0 9 * * *");
  const [command, setCommand] = useState("git pull --ff-only");
  const [workspaceId, setWorkspaceId] = useState("");
  const [skipIfDirty, setSkipIfDirty] = useState(true);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<"add" | "edit" | "copy">("add");
  const [copyExtras, setCopyExtras] = useState<{ timeoutSec: number; enabled: boolean } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [tab, setTab] = useState<"jobs" | "runs">("jobs");
  const [jobFilter, setJobFilter] = useState("");

  const workspaceName = (id: string) => workspaces.workspaces.find((w) => w.id === id)?.name ?? id;

  function fill(job: Job) {
    setName(job.name);
    setCron(job.cron);
    setCommand(job.command);
    setWorkspaceId(job.workspaceId);
    setSkipIfDirty(job.skipIfDirty);
  }

  function resetForm() {
    setFormMode("add");
    setCopyExtras(null);
    setEditingId(null);
    setName("");
    setCron("0 9 * * *");
    setCommand("git pull --ff-only");
    setWorkspaceId("");
    setSkipIfDirty(true);
  }

  function closeForm() {
    setFormOpen(false);
    resetForm();
  }

  function openAdd() {
    resetForm();
    setFormOpen(true);
  }

  async function load() {
    const res = await rpc<Job[]>("jobs.list");
    if (res.ok && Array.isArray(res.result)) setJobs(res.result);
  }

  useEffect(() => {
    void refreshWorkspaces();
    void load();
    return sse.subscribe("job.run", () => {
      void load();
    });
    // Load once on mount; later updates arrive through the job.run event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function add() {
    const target = workspaceId || workspaces.defaultId;
    if (!target || !cron.trim() || !command.trim()) return;
    const payload = {
      name: name.trim(),
      workspaceId: target,
      cron: cron.trim(),
      command: command.trim(),
      skipIfDirty,
      ...(formMode === "copy" && copyExtras ? copyExtras : {}),
    };
    const mode = formMode;
    setAdding(true);
    const res = mode === "edit" && editingId
      ? await rpc<Job>("jobs.update", { id: editingId, ...payload })
      : await rpc<Job>("jobs.add", payload);
    setAdding(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    closeForm();
    await load();
    toast.success(mode === "edit" ? "任务已保存" : mode === "copy" ? "任务已复制" : "任务已添加");
  }

  function edit(job: Job) {
    setFormMode("edit");
    setCopyExtras(null);
    setEditingId(job.id);
    fill(job);
    setFormOpen(true);
  }

  function copy(job: Job) {
    setFormMode("copy");
    setEditingId(null);
    setCopyExtras({ timeoutSec: job.timeoutSec, enabled: job.enabled });
    fill({ ...job, name: job.name ? `${job.name} 副本` : "副本" });
    setFormOpen(true);
  }

  async function toggle(job: Job) {
    const res = await rpc("jobs.update", { id: job.id, enabled: !job.enabled });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    await load();
  }

  async function runNow(job: Job) {
    const res = await rpc<JobRun>("jobs.run", { id: job.id });
    if (!res.ok || !res.result) {
      toast.error(res.ok ? "运行失败" : res.error);
      return;
    }
    const run = res.result;
    if (run.status === "ok") toast.success(`${job.name}：完成`);
    else toast.error(`${job.name}：${STATUS_LABEL[run.status]}${run.reason ? `（${run.reason}）` : ""}`);
    await load();
  }

  async function remove(job: Job) {
    if (!window.confirm(`删除任务「${job.name}」？`)) return;
    const res = await rpc("jobs.remove", { id: job.id });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    await load();
  }

  return (
    <Page width="xl">
      <PageTitle>定时任务</PageTitle>
      <PageLede>
        到点由 gateway 直接在工作区目录里跑命令，不经过模型。表达式按本机时区计算，五段：分 时 日 月 周。每次执行写入按天保存的历史。
      </PageLede>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex w-fit rounded-md border border-border/80 bg-card p-0.5 text-sm">
        {(
          [
            ["jobs", "任务"],
            ["runs", "执行历史"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded px-3 py-1 ${tab === id ? "bg-white/10 font-medium text-foreground" : "text-muted hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "jobs" ? (
        <Button onClick={openAdd}>
          <Plus className="size-4" /> 添加任务
        </Button>
      ) : null}
      </div>

      {tab === "runs" ? (
        <RunList jobs={jobs} jobId={jobFilter} onJobId={setJobFilter} workspaceName={workspaceName} />
      ) : (
        <div className="flex flex-col gap-3">
        {jobs.length === 0 ? (
          <p className="px-1 py-6 text-sm text-muted">还没有任务。</p>
        ) : null}
        {jobs.map((job) => (
          <Card key={job.id}>
            <CardBody>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Clock className="size-4 shrink-0 text-emerald-400" />
                    <span className="truncate font-medium">{job.name}</span>
                    <Badge>{job.enabled ? "启用" : "已停用"}</Badge>
                    {job.lastRun ? (
                      <Badge>
                        上次{STATUS_LABEL[job.lastRun.status]}
                        {job.lastRun.reason ? `：${job.lastRun.reason}` : ""}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 truncate font-mono text-xs text-muted">
                    {job.cron} · {workspaceName(job.workspaceId)} · {job.command}
                  </p>
                  <p className="mt-1 text-xs text-muted">下次运行：{formatTime(job.nextRunAt)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Switch checked={job.enabled} onCheckedChange={() => void toggle(job)} />
                  <Button
                    variant="ghost"
                    size="sm"
                    title="修改这个任务"
                    onClick={() => edit(job)}
                  >
                    <Pencil className="size-4" /> 修改
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="复制成一个新任务"
                    onClick={() => copy(job)}
                  >
                    <Copy className="size-4" /> 复制
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="查看这个任务的执行历史"
                    onClick={() => {
                      setJobFilter(job.id);
                      setTab("runs");
                    }}
                  >
                    <History className="size-4" /> 历史
                  </Button>
                  <Button variant="ghost" size="icon" title="立即运行" onClick={() => void runNow(job)}>
                    <Play className="size-4" />
                  </Button>
                  <Button variant="ghost" size="icon" title="删除" onClick={() => void remove(job)}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
            </CardBody>
          </Card>
        ))}
      </div>
      )}

      <Dialog
        open={formOpen}
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
        title={formMode === "edit" ? "修改任务" : formMode === "copy" ? "复制任务" : "添加任务"}
        description="表达式按本机时区计算，五段：分 时 日 月 周。"
      >
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <div>
            <Label htmlFor="job-name">名称</Label>
            <Input id="job-name" value={name} placeholder="每日拉取代码" onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="job-cron">Cron</Label>
            <Input id="job-cron" value={cron} onChange={(e) => setCron(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="job-workspace">工作区</Label>
            <NativeSelect id="job-workspace" value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
              <option value="">默认工作区</option>
              {workspaces.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div>
            <Label htmlFor="job-command">命令</Label>
            <Input id="job-command" value={command} onChange={(e) => setCommand(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm text-muted">
            <Switch checked={skipIfDirty} onCheckedChange={setSkipIfDirty} />
            工作区有未提交改动时跳过
          </label>
          <div className="flex items-end justify-end gap-2">
            <Button type="button" variant="secondary" onClick={closeForm}>
              取消
            </Button>
            <Button type="submit" disabled={adding}>
              {formMode === "add" ? <Plus className="size-4" /> : formMode === "copy" ? <Copy className="size-4" /> : <Pencil className="size-4" />}
              {formMode === "edit" ? "保存修改" : formMode === "copy" ? "保存" : "添加任务"}
            </Button>
          </div>
        </form>
      </Dialog>
    </Page>
  );
}
