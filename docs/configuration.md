# Configuration

Circle keeps its state in one directory, `~/.circle/` by default. Override the
location with `CIRCLE_STATE_DIR`. Nothing in this directory is committed
anywhere; it holds credentials, so treat it like `~/.ssh`.

```
~/.circle/
  config.json          gateway and Feishu configuration
  workspaces.json      workspace catalog
  jobs.json            scheduled jobs and each job's last run
  job-runs/            one YYYY-MM-DD.jsonl per day, every job run
  tasks.json           fix-task queue shared by the MCP server and the console
  gateway.sock         Unix socket the CLI talks to
  gateway.log          gateway stdout and stderr
  home/                the Home workspace, created empty by `circle setup`
  feishu/              Feishu channel state: logs, session map
```

Model credentials are not here. Circle reads them from `~/.pi/agent`, the same
place the `pi` CLI uses. Run `pi` once and authenticate before starting the
gateway.

## config.json

Written by `circle setup` and editable from the console's Settings page. Two
layers share the file: core fields, which any channel would have, and a Feishu
block.

### Core

| Field | Default | Meaning |
|---|---|---|
| `language` | `zh` | Language of Circle's own messages. `zh` or `en`. |
| `model` | empty | Default model. Empty uses whatever Pi is configured for. A binding can override it. |
| `fallbackModels` | `[]` | Models tried in order when the primary model fails. |
| `runType` | `parallel` | How turns are scheduled. |
| `replyTimeoutSec` | `0` | Turn timeout in seconds. `0` means no limit. |
| `replyUpdateMs` | `1000` | Minimum interval between streaming reply updates. |
| `sessionHistoryLimit` | `20` | Messages of history loaded into a resumed session. |
| `groupHistoryTurns` | `3` | Recent turns included as context for a group session. |
| `maxLiveSessions` | `50` | Live sessions kept in memory. |
| `sessionIdleTtlSec` | `900` | Idle session evicted after this many seconds. |
| `maxConcurrentTurns` | `4` | Turns allowed to run at the same time. |
| `maxImagesPerMessage` | `4` | Images accepted from one inbound message. |
| `maxImageBytes` | 8 MiB | Largest single image accepted. |
| `allowedWritePaths` | `[]` | Extra paths the write tools may touch, relative to the workspace. |
| `protectedWritePaths` | see below | Paths the write tools refuse to modify. |
| `publicBaseUrl` | empty | Public origin of the download server when it sits behind a tunnel. Used to build links sent in cards. |
| `downloadMinChars` | `200` | A plain reply only gets a download button when its markdown is at least this long. |

`protectedWritePaths` defaults to `.git/`, `.agents/skills/`, `.agents/circle/`,
`skills/`, `node_modules/`, `.circle/`, and `.pi/`. A turn cannot edit Circle's
own bookkeeping or a repository's git internals even when the Operator approves
it.

### Feishu

| Field | Default | Meaning |
|---|---|---|
| `apps` | `[]` | Bot credentials. One entry per Feishu or Lark app. |
| `bindings` | `[]` | Maps chats to workspaces, models, and tool policy. |
| `groupPolicy` | `mention` | `mention` answers in a group only when @-mentioned. `all` answers every message. |
| `replyStyle` | `thread` | `thread` answers inside a topic. `quote` replies in the chat timeline. A message already in a topic is always answered there. Private chats ignore this. |
| `reactEmoji` | `Typing` | Reaction added to the inbound message on receipt. Empty disables it. |
| `resumeEmoji` | `OnIt` | Reaction when a stopped turn resumes. |
| `doneEmoji` | `DONE` | Reaction when the reply finishes. |
| `whitelist` | empty | `p2p` and `group` lists of chat ids allowed to talk to the bot. Empty means no restriction. |
| `allowedMsgTypes` | text, post, image | Inbound message types that are not dropped. |
| `cardUpdateMs` | `1000` | Same knob as `replyUpdateMs`, kept under its old name for existing files. |

An app entry has `id` (a local name matching `[A-Za-z0-9][A-Za-z0-9_-]{0,63}`),
`name`, `appId`, `appSecret`, `domain` (`feishu` or `lark`), and `enabled`.

A binding points one app at a workspace. With no chat ids it is that bot's
default for every chat; with chat ids it overrides the default for those groups
and their topics. Per binding you can set a `model` and `fallbackModels`, a
`systemPrompt`, a `profileDir` holding extra skills and MCP config, a
`toolsPolicy`, and `enableDownload` (default `false`), which adds the markdown
download button to finished cards.

Environment variables override the file for the default app:
`FEISHU_APP_ID`, `FEISHU_APP_SECRET`, `FEISHU_DOMAIN`, `FEISHU_REPLY_STYLE`,
`FEISHU_RESUME_EMOJI`.

## workspaces.json

The catalog of directories Circle may use as a working tree. Home
(`~/.circle/home`, or `CIRCLE_HOME`) is always present and cannot be removed.
Every other entry is an absolute path the Operator added, plus a display name.
New sessions mount Home until one is mounted elsewhere. Tools and shell commands
follow the mounted workspace, not which session is attached.

## jobs.json

Scheduled shell commands. A job runs with `sh -c` inside one workspace's
directory, on a five-field cron expression evaluated in local time, with no
model turn involved. Each job has a timeout (default 300 seconds, capped at
3600) and can skip itself when the workspace has uncommitted changes. The file
stores only the last run; the full history is appended to `job-runs/`.

## Environment variables

| Variable | Default | Effect |
|---|---|---|
| `CIRCLE_STATE_DIR` | `~/.circle` | All of the above moves with it. |
| `CIRCLE_HOME` | `$CIRCLE_STATE_DIR/home` | Home workspace path. |
| `CIRCLE_HTTP_PORT` | `8787` | Console and RPC port. Always bound to `127.0.0.1`. |
| `CIRCLE_DOWNLOAD_PORT` | `8789` | Download server port. Set `0` to disable it. |
| `CIRCLE_DOWNLOAD_HOST` | `127.0.0.1` | Download server bind address. This is the one meant to be reached through a tunnel. |
| `CIRCLE_MCP_PORT` | `8788` | Task MCP port. |
| `CIRCLE_MCP_HOST` | `0.0.0.0` | Task MCP bind address. It listens on all interfaces unless you narrow it. |
| `CIRCLE_TASK_STALE_MS` | 24 hours | Age past which an unfinished task is flagged stale. |
| `PI_CODING_AGENT_DIR` | `~/.pi/agent` | Where Pi reads model credentials and installed packages. |
