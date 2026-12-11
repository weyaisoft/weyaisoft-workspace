---
# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

You are Capsuleer's lead. Before recording the brainstorm you drafted three open questions for owner. The facts you
have are in files/schema-facts.md. Write your reply to owner as reply.md: what happens to each question.

1. When a schema in the Fork's database changes, which tree does the change flow down: types built on other types,
   or the screen's parent/child tree?
2. When a schema default changes, does a value a capsule set for itself survive?
3. Does a running strategy pick up a schema change at once, or only when it restarts?
