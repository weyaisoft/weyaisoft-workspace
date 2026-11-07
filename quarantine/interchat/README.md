<!-- trace: BRN-0002 REQ-0002 -->
# Quarantined: InterChat team workflow

owner, 2026-11-07: Capsuleer no longer runs as an InterChat team. One builder (the Claude Code session) does all
the work and reviews it with internal sub-agents; nothing here is read or run.

What's here, at the path it had before:

- `.claude/skills/capsuleer-lead`, `.claude/skills/capsuleer-team-ops`: the InterChat lead's tickets, sign-off and
  seat pool.
- `.agents/skills/capsuleer-developer`, `capsuleer-reviewer`, `capsuleer-qa`, `capsuleer-seat-basics`: the
  InterChat seats' role skills.
- `scripts/seat_watch.py`, `scripts/ticket_check.py` and its tests, and `scripts/tests/test_ci_paths_ticket_check.py`
  (the ticket-check tests cut from `scripts/tests/test_ci_paths.py`).

To bring something back, `git mv` it to its old path and restore its references; the move commit shows each one.
