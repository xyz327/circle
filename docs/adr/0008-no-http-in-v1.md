---
status: superseded by ADR-0015
---

# No HTTP interface in v1

An HTTP page and an HTTP API are postponed. v1 Gateway does not listen on HTTP and does not design a browser client protocol.

The stdio Channel remains a Channel, not a web Client. How the local CLI talks to the launchd Gateway (unix socket vs attaching to the daemon’s stdin) is still open; that local path is not HTTP.

Superseded: the Operator chose a localhost HTTP Console as a Client of the same RPC, so a later Tauri/Electron shell can reuse it.
