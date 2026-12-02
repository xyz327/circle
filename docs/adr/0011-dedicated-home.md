# Home is a dedicated tree

Feishu-driven coding can `write` and `bash` with the Operator’s uid. Pointing Home at the day-to-day work root would make every allowed Feishu message a change to the real workspace.

Home is `~/.circle/home` by default, created empty at setup. The Operator copies or worktree’s only the repos Circle should touch. Product code not placed there is unreachable from Circle; that is accepted.

Rejected: Home = the Operator’s main workspace. Rejected: Home = the Circle source tree by default. Rejected: no default path.
