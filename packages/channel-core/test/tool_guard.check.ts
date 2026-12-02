import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { ParallelRunner } from "../src/runner/parallel.ts";
import { DEFAULT_CORE_CONFIG, type CoreConfig, type ReplyTarget } from "../src/types.ts";
import { DebugLogger } from "../src/logger.ts";
import type { Channel } from "../src/channel.ts";

const tmp = mkdtempSync(join(tmpdir(), "runner-tool-guard-"));
const operatorBlocks = join(homedir(), ".circle", "bash-blocks.jsonl");
const operatorBlocksBefore = existsSync(operatorBlocks) ? statSync(operatorBlocks).mtimeMs : 0;
const approvals: string[] = [];

const channel: Channel = {
  name: "dummy",
  isRunning: true,
  async start() {},
  stop() {},
  onMessage() {},
  async createReply() {
    return { async render() {}, async finish() {} };
  },
  async requestApproval(target: ReplyTarget, toolName: string) {
    approvals.push(`${target.chatId}:${toolName}`);
    return true;
  },
};

const config: CoreConfig = {
  ...DEFAULT_CORE_CONFIG,
  model: "",
  allowedWritePaths: [".circle/cases/", ".agents/project/"],
};
const runner = new ParallelRunner({
  config,
  logger: new DebugLogger(false, tmp),
  cwd: tmp,
  stateDir: tmp,
  channel,
  approvalTimeoutMs: 100,
  workspaces: { defaultId: "home", pathOf: () => tmp },
});

const groupKey = "feishu:acme-bot:grp_oc_cls";
const dmKey = "feishu:acme-bot:dm_cls";
runner.setMode(groupKey, "triage");
runner.setMode(dmKey, "triage");

const groupGuard = (runner as any).buildToolCallGuard(groupKey, true);
const dmGuard = (runner as any).buildToolCallGuard(dmKey, false);
const cls = "python3 .agents/skills/cls-log-query/scripts/cls_search.py --query 'user.id:10001' --from 30m --limit 20";

const groupCls = await groupGuard("bash", { command: cls });
assert.equal(groupCls, undefined, "group triage must run a CLS skill script");

// Group triage uses the diagnostic check, so read-only probes run and only
// mutating commands are refused. The skills-only lockdown is opt-in now.
const groupEcho = await groupGuard("bash", { command: "echo test" });
assert.equal(groupEcho, undefined, "group triage must allow a read-only probe");

const groupPs = await groupGuard("bash", { command: "ps aux | grep nginx" });
assert.equal(groupPs, undefined, "group triage must allow process inspection");

const groupCurl = await groupGuard("bash", { command: "curl -s https://logs.internal/api/trace/123" });
assert.equal(groupCurl, undefined, "group triage must allow fetching evidence");

const groupRm = await groupGuard("bash", { command: "rm -rf /tmp/tool-guard" });
assert.equal(groupRm?.block, true);
assert.match(groupRm?.reason ?? "", /排查模式安全拦截/);

// A group session can never switch to remediation mode, so the refusal must
// not send the operator to /mode fix.
assert.doesNotMatch(
  groupRm?.reason ?? "",
  /\/mode fix/,
  "a group refusal must not point at a switch the group cannot make",
);

const groupGitPush = await groupGuard("bash", { command: "git push origin main" });
assert.equal(groupGitPush?.block, true, "group triage must still refuse a mutating git command");

const groupWriteBlocked = await groupGuard("write", { path: "a.ts" });
assert.equal(groupWriteBlocked?.block, true);
assert.match(groupWriteBlocked?.reason ?? "", /排查模式/);

// Configurable allowedWritePaths allows writing to .circle/cases/ even in group triage!
const groupWriteAllowed = await groupGuard("write", {
  path: ".circle/cases/acme/server/orders/2026-10-26-uid-10001-order-check.md",
  content: "report",
});
assert.equal(groupWriteAllowed, undefined, "group triage must allow writing to configured allowedWritePaths");

// Traversal attempts must still be blocked
const groupWriteTraversal = await groupGuard("write", {
  path: ".circle/cases/../../a.ts",
  content: "hacked",
});
assert.equal(groupWriteTraversal?.block, true);

// Bash redirection to allowedWritePaths is allowed in triage
const dmBashRedirectAllowed = await dmGuard("bash", {
  command: "python3 query.py > .circle/cases/out.md",
});
assert.equal(dmBashRedirectAllowed, undefined, "redirection to allowedWritePaths must be allowed");

const dmGit = await dmGuard("bash", { command: "git status" });
assert.equal(dmGit, undefined, "DM triage must allow a read-only diagnostic command");

const dmRm = await dmGuard("bash", { command: "rm -rf /tmp/tool-guard" });
assert.equal(dmRm?.block, true);
assert.match(dmRm?.reason ?? "", /排查模式安全拦截/);

const moved = await dmGuard("bash", { command: "mv a.ts b.ts" });
assert.equal(moved?.block, true);
assert.match(moved?.reason ?? "", /排查模式安全拦截/);

const piped = await dmGuard("bash", { command: "cat a.ts | tee b.ts" });
assert.equal(piped?.block, true, "a pipe into tee writes a file");

const quoted = await dmGuard("bash", { command: "grep 'rm -rf' app.log" });
assert.equal(quoted, undefined, "a quoted rm is the search text, not the command");

const dmWriteBlocked = await dmGuard("write", { path: "a.ts" });
assert.equal(dmWriteBlocked?.block, true);
assert.match(dmWriteBlocked?.reason ?? "", /排查模式/);

const dmWriteAllowed = await dmGuard("write", {
  path: ".circle/cases/acme/server/orders/2026-10-26-uid-10001-order-check.md",
});
assert.equal(dmWriteAllowed, undefined, "DM triage must allow writing to configured allowedWritePaths");

assert.equal(runner.setMode(dmKey, "remediation"), true);
(runner as any).currentTurn.set(dmKey, {
  prompt: "fix",
  target: { chatId: "oc_dm", messageId: "m1" },
  chatType: "p2p",
  chatId: "oc_dm",
});
const remGuard = (runner as any).buildToolCallGuard(dmKey, false);
const remBash = await remGuard("bash", { command: "echo hi" });
assert.equal(remBash, undefined);
assert.deepEqual(approvals, ["oc_dm:bash"]);

// The guard records blocks beside the runner's own state, never in the
// operator's ~/.circle. These cases used to fill the Console block list.
const recorded = readFileSync(join(tmp, "bash-blocks.jsonl"), "utf8");
assert.match(recorded, /"blocked":"mv"/);
assert.match(recorded, /"blocked":"tee"/);
assert.equal(
  existsSync(operatorBlocks) ? statSync(operatorBlocks).mtimeMs : 0,
  operatorBlocksBefore,
  "a test run must not append to the operator's block list",
);

runner.stopAll();
console.log("tool guard check: PASS");
