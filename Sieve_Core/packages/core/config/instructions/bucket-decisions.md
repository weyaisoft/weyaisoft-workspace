Bucket 4, Decisions: Historical decisions, current decisions, reasoning, rejected alternatives and superseded decisions.
(Definition from docs/design/buckets.md; in use since 2026-11-20, changed only through approved work.)

Belongs: one choice being settled, by you or by the agent, with the reasoning (the entry's `reason`) and
whatever was turned down (each its own entry, status `rejected`, with why, linked to the choice made instead).
Does not belong: a line of a rule file (Rules). A decision to add or change a rule is filed here; the rule itself
arrives in Rules only through the rule file. A standing choice the owner states in the conversation ("use tabs in Go
files") is a decision too: nothing said in the conversation is a rule.
Examples: "Approve rule 10" · "use what i said --claude-review or --codex-review ignore review-model that was a
mistake" (a decision, a rejected alternative and a correction in one message)
