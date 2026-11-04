<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->
# Claude Code instructions

## CRITICAL: features first (owner, 2026-11-04)

Land features owner can see and use, towards `PRD/goals.md`; fix a bug now only if it blocks a feature, breaks main
or loses data; put everything else on the triage board, `PRD/triage.md`. Every ticket carries `Advances: REQ-NNNN: <acceptance>` or
`Critical: ...`, and `scripts/ticket_check.py` must pass before it opens. The full rule is the first section of
`AGENTS.md`.

@AGENTS.md

`AGENTS.md` holds the repository rules for every agent (Claude Code and Codex). Change shared rules there, not
here, so both read the same version. Add only Claude-specific notes below.

## Claude-specific notes

- Each session starts with a brief of the records from the SessionStart hook (`.claude/settings.json` runs
  `scripts/session_brief.py`). Read the `memory.yaml`, `decisions.yaml` and `patterns.yaml` entries that bear on the
  work before starting, as `AGENTS.md` describes. Project facts live in the YAML records, not in Claude Code's own
  memory directory.
- Delegate through InterChat, as the team works now: tickets and tasks to the team's seats. Use agents-info
  sub-agents (`roadshow-progress:<role>-<effort>` types, roles in `agents.json`) only when owner asks for them; then
  load the `roadshow-progress:sub-agents` skill first and stay within the number agents.json sets.
- Use the validation environment in `temp/traceability-venv` (see `PRD/README.md`) for traceability checks.
- This session is Capsuleer's InterChat team lead (`Capsuleer`): use the `capsuleer-lead` skill for tickets, sign-off,
  pull requests and merges.
- Before asking owner a question, use the `wwud` skill to decide what you can and hand over only what is his.
