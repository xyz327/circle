# CLI

`circle` is a thin client plus the gateway process itself. There is no REPL and
no editor; the conversation happens in Feishu or the console.

```
circle setup                write Feishu app id and secret to ~/.circle/config.json
circle gateway              run the gateway in the foreground
circle up                   install and load the launchd agent
circle down                 unload the launchd agent
circle status               gateway, channel, and console status
circle logs                 print the gateway log
circle prompt <text>        send one turn and print the result
circle attach [session-key] point the local endpoint at an existing session
```

`setup` creates `~/.circle/` and the empty Home workspace, then asks for the
Feishu app id, app secret, and domain. Passing nothing and pressing enter keeps
the current value. The same credentials can come from `FEISHU_APP_ID` and
`FEISHU_APP_SECRET`, which override the file.

`up` and `down` only work on macOS. `up` writes a launchd plist that runs
`circle gateway` and loads it, so the gateway comes back at login and restarts
if it exits. The plist references the node binary and the source tree by
absolute path, which means moving the checkout or upgrading node requires
running `up` again.

`prompt` sends a single turn over the local Unix socket and waits. Ctrl-C
cancels it the same way the cancel button on a Feishu card does. There is no
approval step on this path, because the Operator is already at the keyboard.

`attach` with no key prints the choices; with a key it retargets the local
endpoint onto that session. Attaching changes which conversation you are in,
not which workspace the tools run against.

From a checkout without installing, prefix the commands with `pnpm`, as in
`pnpm circle status`.

## What the gateway listens on

All four start with the gateway and stop with it.

| Port | Bind | Serves |
|---|---|---|
| `8787` | `127.0.0.1` only | The console, `POST /rpc`, and `GET /events`. Never expose this. |
| `8788` | `0.0.0.0` | Task MCP at `/mcp/submit` and `/mcp/implement`. Reachable on the LAN. |
| `8789` | `127.0.0.1` | Markdown downloads at `GET /api/download`, plus `/health`. |
| Unix socket | `~/.circle/gateway.sock` | Same RPC as `/rpc`, used by the CLI. |

The RPC surface behind `/rpc` and the socket covers session control (`prompt`,
`prompt.cancel`, `attach`, `sessions`, `session.mount`, `session.history`,
`session.resume`, `session.rollback`, `session.new`), the workspace catalog,
workspace and binding configuration, scheduled jobs, the fix-task queue,
download audit lookup, and Pi settings. The console is the supported client for
all of it; the commands above are the ones meant to be typed.

## Task MCP

The MCP server exposes one task queue through two endpoints with different
tools, so a session that only triages cannot also edit.

`/mcp/submit` gets `tasks_create`. It records a fix against a workspace and a
case file that already exists in that workspace. The suggestion it carries is a
unified diff that nobody applies automatically.

`/mcp/implement` gets `tasks_list`, `tasks_claim`, and `tasks_close`. Claiming
is exclusive, and only the claimer can close a task. `done` means the change
landed and the resolution should name the commit or merge request; `dropped`
means it will not be done and the resolution should say why.

Tasks move through `open`, `claimed`, `done`, and `dropped`. An unfinished task
older than 24 hours is marked stale. The queue is stored in
`~/.circle/tasks.json`, so the console and the MCP server see the same data.
