<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->
@AGENTS.md

## Claude Code notes

- The SessionStart hook prints a brief of the records; read the entries that bear on the work.
- The Stop hook `scripts/records_drift.py` won't let a turn end while a merge or task is unrecorded; update the
  records it names. The Stop hook `scripts/stale_tasks.py` won't let a turn end while a finished background task
  may still show as running in the agents panel; close the ids it names with `mcp__roadshow-progress__background`.
- Reviews and checks use this session's Agent tool only (Claude models); never Codex, GPT, `claude -p` or any
  outside agent.
- Skills: `capsuleer-build`, `capsuleer-review`, `capsuleer-records`, `housekeeping`, `wwud`, `unslop`, `humanizer`.
