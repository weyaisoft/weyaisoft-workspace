@../AGENTS.md

# Claude Code instructions

@AGENTS.md

`AGENTS.md` holds the shared repository rules. Keep only Claude-specific instructions here.

- In T3 Code, start sub-agents with its `delegate_task` tool by the roles in `agents.json`. InterChat and roadshow-progress are not used there.
- Pushing, pull requests, merging and pulling main are plain `git` and `gh`, by the steps in `AGENTS.md` ("This project is a folder of the monorepo"). The shared folder this session starts in stays on `main`: never create or switch a branch or commit there. Every branch, your own small changes included, is made with `git worktree add` and worked in that worktree.
- `scripts/session_brief.py` prints the session brief. Preserve existing hooks, and use `update-config` when changing them.
