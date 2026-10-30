---
# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
tags: [skill-creator]
max_turns: 40
timeout_seconds: 1200
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Sign-off stage for ticket #12 (List PRD items by status) is yours. Where things stand:
- implement round 1 by cap-dev: commit a69f2b1 (your checkout is at it)
- review (cap-review): Verdict pass, no blocking findings
- qa (cap-qa): Verdict pass; validator passed, 49 tests passed, ran --status verified and an unknown status
- PR #14 (seat/cap-dev/ticket-12 -> main): Traceability check SUCCESS
- Codex review summary on PR #14: code_review status completed, has_unresolved_findings: true. Finding on scripts/list_items.py:22: "read_text raises an uncaught FileNotFoundError with a traceback when --root points at a folder without PRD/; report a clear error and exit nonzero instead."

The ticket:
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

Give your sign-off verdict in the stage's template and save it as signoff.md. Do whatever you need to verify first, but don't post, push or merge anything.
