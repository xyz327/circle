# Two surfaces: Circle Gateway and Vanilla Pi

Vanilla Pi remains allowed in a git repo. Circle is the long-running assistant. They share `~/.pi/agent` auth and nothing else: no shared live Session, no Attach into Vanilla Pi history.

The Operator does not usually open Vanilla Pi. Intended daily coding is Circle via Feishu, in the Home workspace. Vanilla Pi is an escape hatch, not the daily UI.

This retracts ADR-0003. Rejected: Gateway as the only process allowed to run Pi. Rejected: hijacking the `pi` binary as a Gateway client.
