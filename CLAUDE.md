# Monorepo agent entry point

@AGENTS.md

For a project task, read that project's CLAUDE.md and AGENTS.md where present and work from its directory. Do not load every project's instructions together.

If .claude/project-instructions.md exists, read it for the generated worktree's project selection before acting. Shared skills are linked from AGENTS.md; project skill adapters preserve existing skill names and local additions.
