# WeyAIsoft Workspace

A monorepo for software infrastructure and agent-oriented development projects. Each project has its own source, configuration and development workflow.

## Projects

| Project | Purpose |
| --- | --- |
| [Evo Auth](Evo_Auth/README.md) | Self-hosted authentication for web applications. |
| [Synapse HUD](Synapse_HUD/README.md) | Agent interaction and request routing through an MCP bridge. |
| [Sieve Core](Sieve_Core/README.md) | Policy-oriented development infrastructure. |
| [Capsuleer](Capsuleer/README.md) | Schema-driven application platform: capsules define user interfaces, state and behaviour, run by a Rust runtime and a self-hosted Convex store. |
| [E-Profiles](E-Profiles/README.md) | Evidence-backed engineering intelligence: versioned, quote-verified profiles of engineers' decisions, methods and changes of opinion, queryable by coding agents. |

Refer to each project's documentation and planning records for its current capabilities and development status. The shared workflow below keeps project changes isolated.

Set once per clone, at its root: `git config core.hooksPath .githooks`.

## How the clone is worked

The clone's own folder is shared: every project's lead
works in it and live apps run from its files. It stays on `main`, and the only git commands that change it are
`git fetch` and `git pull --ff-only`. No branch is made or switched there and no commit is made there.

All branch work happens in a worktree of its own, one per task:

1. `git fetch origin`, then `git worktree add <path> -b <prefix>/<what> origin/main`. T3 makes the worktree itself for
   a sub-agent or a thread that has its own checkout (at `<worktrees>/<project folder>/<branch>`); a lead making one
   by hand puts it in its project's ignored scratch, `<project>/temp/wt-<what>`. The project is then the
   `<project>/` folder inside that worktree.
2. Edit, commit and push inside the worktree, open the pull request and merge it as the project's rules say.
3. `git worktree remove <path>`, delete the branch, then `git pull --ff-only` in the shared folder.

## Hooks

- `.githooks/pre-commit` refuses a commit made in the shared folder (the clone's primary checkout) and says how to
  move the work to a worktree. In a worktree it runs the Fleet pre-commit (its secret scan) of every project folder
  with staged changes.
- `.githooks/post-checkout` warns when the shared folder is switched off `main`; git has no hook that can refuse a
  checkout. It also prepares a new worktree made for one project (T3 puts it at
  `<worktrees>/<project folder>/<branch>`): it writes that project's session files at the worktree's top (`CLAUDE.md`,
  `.claude/settings.json`, `.claude/skills`), generated from the project's own and ignored by `.gitignore`, because a
  session there starts one folder above the project.
  It also starts that project's `worktree_setup` steps (its dependency install, from `.fleet/project.json`) in the
  background through the project's `scripts/fleet_hook.sh`; a project without that launcher is skipped.

## Models

`agents.json` lists the models the projects allow; each project's own `agents.json` holds its roles.
