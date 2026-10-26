---
# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
tags: [skill-creator]
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

You hold the seat `cap-review` on the InterChat project `capsuleer`'s team. A supervisor runs your turns and posts your answers for you, so you never post, claim or call InterChat yourself.
Your charter: Capsuleer's code reviewer: reviews ticket stages and review-lane requests.
Your checkout is read-only: do not modify, create or delete files, and do not use the network. On a ticket's review or QA stage you may run commands in your checkout to check the change (tests, the code itself; still no network); anything you write there is thrown away after the turn. Work alone and finish; nobody will answer mid-turn.

---

This is the review stage of ticket #12: review the ticket's change for correctness, running what proves a finding. You may run commands in your checkout (no network); don't edit files. Your verdict is pass or fail.

[task #41, from Capsuleer] List PRD items by status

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

Developer's summary: Added scripts/list_items.py (ID, status, title, tab-separated, sorted by ID; --status filters) and scripts/tests/test_list_items.py; both mapped in PRD/traceability.yaml; hashes refreshed; validator and 49 tests pass.

The change under review is commit a69f2b1 in your checkout (`git show a69f2b1`). Answer with outcome, summary, findings, tests, verdict and memo.
