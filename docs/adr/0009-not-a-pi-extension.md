# Circle is not a Pi extension

A Pi extension cannot outlive the `pi` process: factories must not start daemons, and timers are unref’d. The Operator needs Feishu to survive without a TUI.

Gateway remains the launchd host and embeds Pi with `createAgentSession`. Skills, AGENTS.md, prompt templates, and installed extensions are loaded via `createAgentSessionServices` from `~/.pi/agent` and the Home workspace, including packages from `pi install`. The Console Pi page installs and removes those packages with `DefaultPackageManager`. It does not spawn the `pi` CLI.

Rejected: Circle as a Pi extension. Rejected: launchd running `pi --mode rpc` as the daemon. Rejected: two boots (TUI extension plus Gateway).
