# Sessions mount onto a Workspace catalog

Home stays the default, dedicated tree (ADR 0011). The Operator also needs named roots (a real repo, a worktree) and a way to point a Session at one of them without mixing that up with Attach.

Workspaces live in `~/.circle/workspaces.json`. Home (`id: home`) is always present and cannot be removed. Each Session logicalKey stores a `workspaceId`; the next turn recreates the live `AgentSession` with that cwd. History JSONL is unchanged. Attach still copies the current Session pointer, and also copies the workspace.

Console: Workspaces page to add/remove/set default; Chat and Sessions can Mount. RPC: `workspaces.get/add/remove/setDefault`, `session.mount`.

Rejected: Home = the only cwd forever. Rejected: one global cwd for every Session. Rejected: collapsing Mount into Attach.
