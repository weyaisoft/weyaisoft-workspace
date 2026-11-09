<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->
@AGENTS.md

## Claude Code notes

- The SessionStart hook prints a brief of the records; read the entries that bear on the work.
- The Stop hook `scripts/records_drift.py` won't let a turn end while a merge or task is unrecorded; update the
  records it names. The Stop hook `scripts/stale_tasks.py` names background tasks that have ended without a stop
  through the roadshow-progress mod, since the agents panel may still show them as running; close those ids with
  `mcp__roadshow-progress__background`. The Stop hook `scripts/keep_moving.py` won't let a turn end while
  memory.yaml's `remaining_goals` task is open and nothing runs in the background: land what passed its gates and
  start the next slice.
- Reviews and checks use this session's Agent tool only (Claude models); never Codex, GPT, `claude -p` or any
  outside agent.
- Keep tool output small (pattern `keep_tool_output_small`): search instead of reading whole files, read only the
  part you need, show only the end of long logs, and let sub-agents do bulk reading and send back conclusions.
- Skills: `capsuleer-build`, `capsuleer-review`, `capsuleer-records`, `housekeeping`, `wwud`, `unslop`, `humanizer`.
