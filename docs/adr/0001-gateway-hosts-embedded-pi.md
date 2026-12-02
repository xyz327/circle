# Gateway hosts an embedded Pi

Circle must stay available when no TUI is open, and must accept more than one Channel. A Pi extension dies with the CLI, so Pi cannot be the host.

Gateway is the host process. Pi is embedded in-process with `createAgentSession`. Gateway multiplexes Channels and routes them onto Sessions; it is not a second agent. stdio is a Channel into Gateway, not a bypass around it.

Rejected: `pi --mode rpc` as the default (only if the host cannot run Node). Rejected: greenfield rewrite of `channel-core` (it is copied in, then the Pi-extension host is stripped). Rejected: keeping Pi CLI as the production host. Rejected: shipping Circle as a Pi extension and keeping `pi` alive as the daemon (Q26). Skills and extensions are reused by loading them into embedded sessions, not by hanging off a CLI `pi` process.
