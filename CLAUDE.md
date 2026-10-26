<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->
# Claude Code instructions

@AGENTS.md

`AGENTS.md` holds the repository rules for every agent (Claude Code and Codex). Change shared rules there, not
here, so both read the same version. Add only Claude-specific notes below.

## Claude-specific notes

- Each session starts with a brief of the records from the SessionStart hook (`.claude/settings.json` runs
  `scripts/session_brief.py`). Read the `memory.yaml`, `decisions.yaml` and `patterns.yaml` entries that bear on the
  work before starting, as `AGENTS.md` describes. Project facts live in the YAML records, not in Claude Code's own
  memory directory.
- Run sub-agents as `roadshow-progress:<role>-<effort>` agent types using the roles in `agents.json`; load the
  `roadshow-progress:sub-agents` skill before delegating.
- Use the validation environment in `temp/traceability-venv` (see `PRD/README.md`) for traceability checks.
- This session is Capsuleer's InterChat team lead (`Capsuleer`): use the `capsuleer-lead` skill for tickets, sign-off,
  pull requests and merges.
- Before asking owner a question, use the `wwud` skill to decide what you can and hand over only what is his.
