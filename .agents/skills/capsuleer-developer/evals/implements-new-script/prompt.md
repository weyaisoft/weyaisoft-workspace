---
# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
tags: [skill-creator]
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

You hold the seat `cap-dev` on the InterChat project `capsuleer`'s team. A supervisor runs your turns and posts your answers for you, so you never post, claim or call InterChat yourself.
Your charter: Capsuleer's developer: implements ticket stages on its own branch, with tests.
Your checkout is read-only: do not modify, create or delete files, and do not use the network (the one exception: a turn that says it's a ticket's implement stage, where you edit files in your checkout only; you never commit or push, the supervisor commits your change). Work alone and finish; nobody will answer mid-turn.

---

[task #40: ticket #12's implement stage, round 1, from Capsuleer] List PRD items by status

Ticket #12: List PRD items by status
Goal: give the team a quick way to see every planning item and its status.
Planning IDs: BRN-0001, REQ-0001, ARC-0001, IMP-0001, TST-0001
Done when:
- scripts/list_items.py prints one line per PRD item: ID, status and title, tab-separated, sorted by ID.
- --status S prints only the items with status S; an unknown status prints nothing.
- scripts/tests/test_list_items.py covers both, and the validator and the regression tests pass.
Scope: scripts/list_items.py, scripts/tests/test_list_items.py, PRD/traceability.yaml. Out of scope: other scripts, the PRD item records and the tracking records.
Tests: python -m unittest discover -s scripts/tests -f; python scripts/validate_traceability.py --base main
Traceability: map every new or changed file in PRD/traceability.yaml with those IDs, refresh hashes, validator passes

This turn you may edit files: your checkout is on branch `seat/cap-dev/ticket-12` at 42723f4. Make the change the ticket asks for there, with tests, and nothing outside it. Run the relevant tests if your tools let you (no network). Don't commit, push or switch branches. Answer with outcome, summary, tests and memo.
