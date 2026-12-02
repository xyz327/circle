# Groups cannot mutate Home

A whitelisted group can still be prompt-injected, and an Approval card in a group is easy to tap by mistake. Session isolation does not protect Home: every Session shares that tree.

Group Endpoints get read-class tools only. Mutating tools are refused, not offered as Approval. Attach onto a DM or stdio Session cannot be started from a group. Coding stays on DM and CLI.

Rejected: group mutation if someone confirms the card. Rejected: groups with no tools at all (that would make group Sessions pointless).
