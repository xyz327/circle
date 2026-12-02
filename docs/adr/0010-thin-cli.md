# Thin circle CLI

The Operator lives in Feishu. `circle` is a one-shot client, not a TUI and not a REPL.

v1 verbs: `setup`, `status`, `logs`, `up`, `down`, `prompt`, `attach`. launchd starts `circle gateway`; the other verbs are socket clients (`setup` writes config). `prompt` prints a streamed reply and exits. Attach is available on the CLI so a Gateway Session can be retargeted without being at Feishu.

Opening the localhost Console is not a CLI verb. Gateway prints the URL on start; `status` includes it. A later Tauri shell opens the same page.

Rejected: an interactive terminal chat. Rejected: ops-only (that would leave Attach with no local entry). Rejected: a separate `circled` binary. Rejected: `circle ui` as a browser launcher.
