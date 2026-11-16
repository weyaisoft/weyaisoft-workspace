# weyaisoft-workspace

Weyaisoft's monorepo: one folder per project.

Set once per clone, at its root: `git config core.hooksPath .githooks`.

- `.githooks/pre-commit` runs the Fleet pre-commit (its secret scan) of every project folder with staged changes.
- `.githooks/post-checkout` prepares a new worktree made for one project (T3 puts it at
  `<worktrees>/<project folder>/<branch>`): it writes that project's session files at the worktree's top (`CLAUDE.md`,
  `.claude/settings.json`, `.claude/skills`), generated from the project's own and ignored by `.gitignore`, because a
  session there starts one folder above the project.
- `agents.json` lists the models the projects allow; each project's own `agents.json` holds its roles.
