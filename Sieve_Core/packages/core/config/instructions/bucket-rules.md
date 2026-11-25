Bucket 1, Rules: Instructions, restrictions, permissions, preferences, exceptions and conditions.
(Definition from docs/design/buckets.md; in use since 2026-11-20, changed only through approved work.)

Belongs: what the written rule files say: `CLAUDE.md` and the files it loads. One rule is one line of such a
file. A rule is fixed by the file, not by the conversation, so it changes only when the file changes. The transcript
shows which version of the file was in force at each point.
Does not belong: anything said in the conversation. You correcting the agent is a Problem & Correction, and you
choosing to add or change a rule is a Decision. Neither is a rule until it is written into the file.
Example: "No force-push or history rewrite." (from the global `CLAUDE.md` loaded in the sample session)
Also recorded for each rule (decided by the owner): when it applies, and which of the four hook moments checks it
(before execution, before tool, after tool, on stop).
