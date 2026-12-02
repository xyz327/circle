# Circle

A long-running assistant for a single person (the Operator). It stays up as a background process and is reached through Feishu, a local web console, or a small CLI. The agent engine is [Pi](https://pi.dev) (`@earendil-works/pi-coding-agent`), embedded in-process.

Feishu is the intended daily surface. The console and CLI are local escape hatches on the same machine.

## What it does

- One Gateway process owns the conversation sessions, holds the turn lock, and routes messages. Each Feishu chat gets its own session; nothing is shared unless you explicitly attach one endpoint to another session.
- Direct messages can edit files and run shell commands, but only after you approve the action on a Feishu card. Approval cards expire after five minutes, and silence is a denial.
- Group chats are read-only. They cannot modify anything, even with approval.
- Work happens inside workspaces. The default one, Home, is an empty directory at `~/.circle/home`. Circle can only touch repositories you place there.
- A localhost web console (React) shows sessions, workspaces, logs, scheduled jobs, and settings.
- A task MCP server lets other agents hand findings to Circle and pick up fix tasks.

## Requirements

- macOS. `circle up` / `circle down` install a launchd agent; there is no systemd or Windows service support.
- Node.js 22 or newer, and pnpm 11.
- A Feishu (or Lark) custom app with bot capability.
- Pi model credentials already set up in `~/.pi/agent` (`pi` installed and authenticated). Circle reads them from there and does not keep its own copy.

## Install

```bash
git clone git@github.com:xyz327/circle.git && cd circle
pnpm install
pnpm circle setup      # writes the Feishu app id and secret to ~/.circle/config.json
pnpm circle gateway    # run in the foreground to verify
```

`circle setup` prints the remaining Feishu console steps: enable the bot, grant `im:message`, `im:message:send_as_bot`, and `im:message.reaction:write`, choose long-connection event delivery, and subscribe to `im.message.receive_v1`.

To keep it running in the background:

```bash
pnpm circle up         # installs and loads the launchd agent
pnpm circle status
pnpm circle logs
pnpm circle down
```

The console is served on `127.0.0.1:8787` and its URL is printed by `circle status`. It binds to localhost only.

## Layout

| Package | Role |
|---|---|
| `@circle/app` | Gateway, CLI, Unix socket, localhost HTTP, launchd install |
| `@circle/channel-core` | Channel and Reply contracts, session runner, tool policy |
| `@circle/channel-feishu` | Feishu transport, cards, approval flow |
| `@circle/mcp` | Task MCP server (Streamable HTTP) |
| `@circle/console` | Localhost web console |

All state lives under `~/.circle/` (override with `CIRCLE_STATE_DIR`): config, channel credentials, the workspace catalog, the session map, and `gateway.sock`.

## Develop

```bash
pnpm dev        # gateway and console together
pnpm check      # typecheck, lint, test
```

Tests use the built-in `node --test` runner. See `docs/adr/` for the decisions behind the design and `docs/glossary.md` for the vocabulary.

## Documentation

| Document | Contents |
|---|---|
| [CLI](docs/cli.md) | Commands, ports, and the task MCP |
| [Configuration](docs/configuration.md) | `~/.circle/` layout, config fields, environment variables |
| [Glossary](docs/glossary.md) | The vocabulary, from Operator and Session down to download tokens |
| [Add a channel](docs/add-channel.md) | What a new channel must implement, and which files to touch |
| [Decisions](docs/adr/) | Architecture decision records |

## Scope

This is a personal project built for one Operator on one Mac. Channels are not a plugin registry yet: Feishu is wired directly into the Gateway, and adding another channel means editing it (see `docs/add-channel.md`).

## License

[MIT](LICENSE)
