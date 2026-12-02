# CLI talks to Gateway over a Unix socket

launchd has no Operator stdin. v1 has no HTTP. The CLI is a separate process from the Gateway.

The Gateway listens on `~/.circle/gateway.sock`. The CLI is a client of that socket. The protocol only covers the thin CLI verbs.

Rejected: localhost TCP (it drifts toward HTTP). Rejected: stdio attached to the daemon process.
