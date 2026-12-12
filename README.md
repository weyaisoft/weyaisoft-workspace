# WeyAIsoft Workspace

Software infrastructure for building applications, governing coding agents, retrieving engineering evidence and connecting people with autonomous development systems.

Five independent projects explore a common engineering approach: explicit schemas, inspectable behaviour, reproducible evidence and clear boundaries between components. Each has its own source, dependencies and validation workflow.

## Explore the projects

| Project | Engineering focus | Implementation status | Start here |
| --- | --- | --- | --- |
| [Capsuleer](Capsuleer/README.md) | Schema-driven application runtime; Rust, WebAssembly and web UI | Working shell and seven documented demo worlds | [Fernhouse demo](Capsuleer/README.md#demo-fernhouse) · [Manual](Capsuleer/docs/manual/README.md) |
| [Sieve Core](Sieve_Core/README.md) | Agent lifecycle policies, context management and configurable extensions; TypeScript/Node | Implemented and used in development; known faults tracked | [Design](Sieve_Core/docs/design/core-config.md) · [Known faults](Sieve_Core/docs/reference-faults.md) |
| [E-Profiles](E-Profiles/README.md) | Evidence-based engineering intelligence and retrieval; Python | Research bootstrap with measured retrieval; decision benefit not established | [Agent interface](E-Profiles/docs/AGENT-INTERFACE.md) · [Experiments](E-Profiles/research/EXPERIMENTS.md) |
| [Evo Auth](Evo_Auth/README.md) | Self-hosted authentication; TypeScript, Convex and Node/SQLite | Package implementations and reference applications | [Quick start](Evo_Auth/README.md#quick-start) · [Security model](Evo_Auth/docs/security-model.md) |
| [Synapse HUD](Synapse_HUD/README.md) | Human-agent interaction and Windows desktop integration; Python/WebView2 | Implemented desktop framework; feature-specific evidence and checks | [Overview](Synapse_HUD/README.md) · [Recorded interaction tests](Synapse_HUD/docs/evidence/bell-mute/final/README.md) |

## See the work

[![Capsuleer Fernhouse: plant-care application built from capsules](Capsuleer/docs/manual/img/fernhouse-today-1440.png)](Capsuleer/README.md#demo-fernhouse)

*Fernhouse is an exported demonstration world built through Capsuleer's agent tool. The project README documents the seven demo worlds and their launch commands.*

For a technical review, start with the [architecture overview](docs/architecture.md) and [engineering evidence index](docs/engineering-evidence.md). These explain the projects independently; the workspace does not imply that every project is integrated into a single product.

## Development

Projects use their own installation and test commands. There is no single workspace-wide build or test command. Read the relevant project's README and contributor instructions before changing its files.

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


The root also runs a [public-content checker](scripts/check_public_content.py) on staged additions and commit messages. Configure the ignored `.public-content-patterns` file in the primary checkout; conventional linked worktrees inherit those patterns and can add local patterns. Without active patterns the checker warns and skips. See [publication checks](docs/publication.md) for setup and limitations.

## Models

`agents.json` lists the models the projects allow; each project's own `agents.json` holds its roles.
