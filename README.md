# WeyAIsoft Workspace

Software infrastructure for building applications, governing coding agents, retrieving engineering evidence and connecting people with autonomous development systems.

Six independent projects explore a common engineering approach: explicit schemas, inspectable behaviour, reproducible evidence and clear boundaries between components. Each has its own source, dependencies and validation workflow.

## Explore the projects

| Project | Engineering focus | Implementation status | Start here |
| --- | --- | --- | --- |
| [Capsuleer](Capsuleer/README.md) | Schema-driven application runtime; Rust, WebAssembly and web UI | Working shell and seven documented demo worlds | [Fernhouse demo](Capsuleer/README.md#demo-fernhouse) · [Manual](Capsuleer/docs/manual/README.md) |
| [Sieve Core](Sieve_Core/README.md) | Agent lifecycle policies, context management and configurable extensions; TypeScript/Node | Implemented and used in development; known faults tracked | [Design](Sieve_Core/docs/design/core-config.md) · [Known faults](Sieve_Core/docs/reference-faults.md) |
| [Sieve Harness](Sieve_Harness/README.md) | Small local coding harness with source-backed context and replaceable tools | Terminal MVP and opt-in integrated increment verified in bounded trials | [Usage](Sieve_Harness/docs/integrated-runtime.md) · [Evidence and limits](Sieve_Harness/docs/integrated-acceptance.md) |
| [E-Profiles](E-Profiles/README.md) | Evidence-based engineering intelligence and retrieval; Python | Research bootstrap with measured retrieval; decision benefit not established | [Agent interface](E-Profiles/docs/AGENT-INTERFACE.md) · [Experiments](E-Profiles/research/EXPERIMENTS.md) |
| [Evo Auth](Evo_Auth/README.md) | Self-hosted authentication; TypeScript, Convex and Node/SQLite | Package implementations and reference applications | [Quick start](Evo_Auth/README.md#quick-start) · [Security model](Evo_Auth/docs/security-model.md) |
| [Synapse HUD](Synapse_HUD/README.md) | Human-agent interaction and Windows desktop integration; Python/WebView2 | Implemented desktop framework; feature-specific evidence and checks | [Overview](Synapse_HUD/README.md) · [Recorded interaction tests](Synapse_HUD/docs/evidence/bell-mute/final/README.md) |

## See the work

[![Capsuleer Fernhouse: plant-care application built from capsules](Capsuleer/docs/manual/img/fernhouse-today-1440.png)](Capsuleer/README.md#demo-fernhouse)

*Fernhouse is an exported demonstration world built through Capsuleer's agent tool. The project README documents the seven demo worlds and their launch commands.*

For a technical review, start with the [architecture overview](docs/architecture.md) and [engineering evidence index](docs/engineering-evidence.md). These explain the projects independently; the workspace does not imply that every project is integrated into a single product.

## Development

Read [root AGENTS.md](AGENTS.md) for shared development obligations and the active project's instructions for domain rules and commands. [Shared skills](.agents/skills/) maintain common research, testing/evaluation, implementation, review, schema, coordination and cleanup procedures. Project staffing, provider choices, review requirements and retention exceptions remain local. There is no single workspace-wide build or test command.

Set once per clone, at its root: `git config core.hooksPath .githooks`.

## How the clone is worked

The primary checkout stays on `main` and only fast-forwards. Branch work happens in dedicated worktrees. Follow [the shared workflow](docs/agent-workflow.md) for branch, commit, push, PR, merge and immediate cleanup. Root AGENTS.md is the authoritative shared policy; project instructions supply prefixes, verification commands and explicit exceptions.

## Hooks

- `.githooks/pre-commit` refuses a commit made in the shared folder (the clone's primary checkout) and says how to
  move the work to a worktree. In a worktree it runs the Fleet pre-commit (its secret scan) of every project folder
  with staged changes.
- `.githooks/post-checkout` warns when the shared folder is switched off `main`; git has no hook that can refuse a
  checkout. It prepares project selection, missing settings and skill adapters under the ignored root `.claude/`
  directory in recognized new project worktrees. The tracked root `CLAUDE.md` imports the shared policy; generated
  metadata references the original project/shared sources without replacing existing user files.
  It also starts that project's `worktree_setup` steps (its dependency install, from `.fleet/project.json`) in the
  background through the project's `scripts/fleet_hook.sh`; a project without that launcher is skipped.


The root also runs a [public-content checker](scripts/check_public_content.py) on staged additions and commit messages. Configure the ignored `.public-content-patterns` file in the primary checkout; conventional linked worktrees inherit those patterns and can add local patterns. Without active patterns the checker warns and skips. See [publication checks](docs/publication.md) for setup and limitations.

## Models

Existing `agents.json` files describe the role/model policies they actually configure. Project and explicit session restrictions still apply; do not infer a provider or staffing profile for a project without one. This unification changes no existing role bindings or quotas.
