# Circle

A long-running assistant for a single Operator. The intended way to reach it is Feishu. Vanilla Pi is an allowed escape hatch, not the daily driver.

## Language

**Circle**:
The assistant as a product: one Operator-facing identity that stays up independently of any terminal. Reached through the Gateway. Intended coding entry is Feishu, inside the Home workspace.
_Avoid_: agent program, bot, “the agent” (when you mean the product), vanilla pi

**Gateway**:
The long-running host process (launchd). It owns Channels, routes inbound messages to Sessions, and holds the turn lock. It embeds Pi via the SDK and loads skills/extensions through `createAgentSessionServices` from `~/.pi/agent` (same packages as `pi install`). It is not a Pi extension. It listens on a Unix socket for the CLI and on `127.0.0.1` HTTP for the Console and future native shells.
_Avoid_: proxy, bot server, Pi host, Pi extension, public server

**Pi**:
The agent engine (`AgentSession` via the pi.dev SDK). Circle embeds it in the Gateway. Vanilla Pi also runs it, outside Circle, when the Operator explicitly opens it.
_Avoid_: the agent (ambiguous), subprocess, RPC

**Vanilla Pi**:
The upstream `pi` TUI/CLI. Allowed in a git repo. Not a Circle Channel. Not on the Gateway Session map. Not the intended daily surface: the Operator does not usually open it.
_Avoid_: Circle, stdio Channel, the daily coding UI

**Operator**:
The single human allowed to talk to Circle. Feishu allowlists and the local Unix socket / localhost Console identify this person.
_Avoid_: user, tenant, account

**Channel**:
A transport that carries Operator messages in and Pi events out. v1 Channels are Feishu and stdio. A Channel is not a Session. The Console is not a Channel. Adding one: `docs/add-channel.md`.
_Avoid_: IM, adapter (when you mean the Channel itself), stdio直连, vanilla pi, HTTP, Console

**Client**:
A local caller of the Gateway RPC (`status`, `logs`, `prompt`, `prompt.cancel`, `attach`, `session.mount`, `session.history`, `session.resume`, `workspaces.*`). The CLI is a Client over the Unix socket. The Console and a future Tauri/Electron shell are Clients over localhost HTTP.
_Avoid_: Channel, new Session, bot

**Console**:
The localhost Codex-style web Client (Vite + React): sidebar, thread, composer, Sessions, Workspaces, Settings, and a Pi page.
_Avoid_: dashboard as product name, Feishu replacement, Channel

**CLI**:
The `circle` binary. launchd runs `circle gateway`. The Operator uses `setup`, `status`, `logs`, `up`, `down`, `prompt`, `attach`. One-shot `prompt`, no REPL, no editor, not Vanilla Pi, not an extension host, not a browser launcher. Open the Console at the URL from `circle status` (or a future Tauri shell).
_Avoid_: pi, REPL, dashboard, TUI, circled, `circle ui`

**stdio Channel**:
The Channel whose client is the CLI (and Console `prompt`) talking to the running Gateway. Distinct from Pi’s `pi --mode rpc` stdio. Console stop and CLI Ctrl+C call `prompt.cancel`, which invokes the Runner abort the same way a Feishu card Cancel does.
_Avoid_: stdio直连, RPC, Pi stdio, vanilla pi, HTTP interface, Console

**Endpoint**:
A Channel-specific address that maps to a Session: one Feishu chat, or the stdio client’s current binding. Default mapping is 1:1. Endpoints do not share a Session unless the Operator Attaches.
_Avoid_: chat, channel, conversation

**Session**:
One Pi conversation (a JSONL session tree) owned by the Gateway. Born 1:1 with an Endpoint. Isolation is the default. Vanilla Pi session files are not Sessions in this sense.
_Avoid_: chat, channel, conversation (when you mean this persisted Pi tree), vanilla pi history

**Origin**:
Where an Endpoint / Session was born, filled by the Channel on `IncomingMessage.from` and persisted on the Session map (`KeyState.from`). Feishu sets the group name or DM counterpart; stdio sets `Chat`. Console Sessions show this title so the Operator can tell the source without reading the raw logicalKey. Later IM Channels fill the same field. New Pi JSONL titles get a `[origin]` prefix; the original session name is kept. If that name is empty, the first 50 characters of this turn become the title, then the prefix is applied.
_Avoid_: Workspace, Attach, JSONL session name (unless they happen to match)

**Attach**:
The Operator operation that retargets an Endpoint onto an existing Gateway Session born on another Endpoint. Can be started from the CLI, Console, or a Feishu DM. Cannot be started from a Feishu group. Cannot target a Vanilla Pi session file.
_Avoid_: join, resume, continue (when you mean this retarget)

**DM**:
A Feishu direct message with the Operator. The intended coding Endpoint. Mutating tools are allowed after Approval.
_Avoid_: chat, session, group

**Group**:
A Feishu group or topic Endpoint. Isolated Session. Read-class tools only. Cannot mutate Home, even with Approval. Cannot Attach onto a DM or stdio Session.
_Avoid_: chat, channel, coding entry

**Home workspace**:
The default Workspace: a dedicated directory at `~/.circle/home`, created empty at setup. Separate from the Operator’s day-to-day work tree. Always present in the catalog and cannot be removed. New Sessions mount here until the Operator picks another Workspace. Vanilla Pi, if opened, uses whatever repo it was launched in instead.
_Avoid_: cwd, project, repo (when you mean this root), the operator’s main workspace

**Workspace**:
A named directory Circle may use as Pi cwd. Catalog: `~/.circle/workspaces.json`. Home is always in it. The Operator can add other absolute roots and Mount a Session onto one. Tools and bash follow the mounted Workspace, not Attach.
_Avoid_: Home (when you mean a non-Home root), cwd, Attach, project

**Mount**:
Bind a Session (a logicalKey) to a Workspace so the next turn’s tools run in that tree. Does not change which JSONL conversation is current. Distinct from Attach (Endpoint → Session).
_Avoid_: Attach, join, cwd switch (when you mean this operation)

**Approval**:
A Feishu card the Operator must accept before a DM Session runs a mutating tool (`write`, `edit`, `bash`). Read-class tools do not ask. Unanswered cards are denied after five minutes. Silence is not consent. The stdio Channel does not use Approval cards: the Operator is already at the machine.
_Avoid_: permission popup, trust dialog (Pi TUI), auto-approve

**Circle state**:
Gateway config, Channel credentials, the Workspace catalog, the Session map, and the local socket (`gateway.sock`), stored under `~/.circle/`.
_Avoid_: `~/.pi/agent/.circle/`

**Pi auth**:
Model keys and `models.json` consumed by the SDK from `~/.pi/agent`. Not duplicated into Circle state.
_Avoid_: Circle credentials (when you mean provider API keys)
