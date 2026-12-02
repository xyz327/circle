---
status: superseded by ADR-0008
---

# Gateway exposes a client API from v1

The Gateway is a launchd daemon. A later HTTP page must be able to talk to the same process without inventing a second host. Process-stdin as the only local interface would make that page a rewrite.

v1 therefore exposes a programmatic API. The stdio CLI is a client of that API. An HTTP page is a later client of the same API, not a new Channel invented from scratch.

Bind address, auth, and whether the HTTP page is a console or a Channel are still open.

Superseded: the Operator postponed any HTTP interface. v1 does not design or serve HTTP.
