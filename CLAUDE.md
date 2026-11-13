# Claude Code instructions

@AGENTS.md

`AGENTS.md` holds the shared repository rules. Keep only Claude-specific instructions here.

- In T3 Code, start sub-agents with its `delegate_task` tool by the roles in `agents.json`. InterChat and roadshow-progress are not used there.
- `scripts/session_brief.py` prints the session brief. Preserve existing hooks, and use `update-config` when changing them.
