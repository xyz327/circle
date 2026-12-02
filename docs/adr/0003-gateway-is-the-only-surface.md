---
status: superseded by ADR-0005
---

# Gateway is the only surface

The Operator forbade the upstream `pi` TUI as a way to talk to Pi. All work goes through Circle Channels (Feishu and stdio). That keeps one host, one Session map, one Home workspace, one tool policy.

Cost: the stdio Channel has to replace the TUI for coding. Feishu cards are not a coding UI. Vanilla `pi` in some other git repo is also gone; Pi tools only see the Home workspace.

Rejected: keeping vanilla `pi` as a parallel host. Rejected: making the upstream `pi` binary a Gateway client.

Superseded: the Operator chose to keep Vanilla Pi for repo-local coding. Circle is the daemon for Channels, not the only way to run Pi.
