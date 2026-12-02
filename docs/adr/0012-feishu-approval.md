# Mutating tools require Feishu Approval

Pi has no permission popups. Circle’s Operator is in Feishu, not watching a TUI, so a prompt-injected or mistaken message would run `bash` as the Operator inside Home.

On a DM Session, `write`, `edit`, and `bash` wait on an Approval card. Read-class tools run without asking. An unanswered card is denied after five minutes. Silence is not consent.

The stdio Channel does not use Approval cards: `circle prompt` runs only when the Operator is at the machine.

Rejected: full trust on Feishu because “Pi does it that way”. Rejected: wait forever. Rejected: timeout auto-approve. Rejected: a sandbox as the v1 answer.
