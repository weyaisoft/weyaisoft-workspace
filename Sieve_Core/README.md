# Sieve Core

Sieve keeps the right things in an agent's context and enforces the owner's rules. It is a policy layer for coding agents: Claude Code hooks load the rules, goals and open work that apply before execution, check each proposed tool call against the rules, record what really happened after it, repair what a compaction summary lost, and send a turn back when it ends on an unfinished commitment.

This project is the `Sieve_Core/` folder of the [weyaisoft/weyaisoft-workspace](https://github.com/weyaisoft/weyaisoft-workspace) monorepo. Work happens in worktrees; the shared checkout stays on `main`.

## Status and evidence

Sieve is used by agents in this repository. Features can be enabled independently, and the [known-fault catalogue](docs/reference-faults.md) and [open commitments](docs/open-commitments.md) distinguish demonstrated behaviour from unresolved work. This is not a claim that every enforcement path is reliable.

The [architecture overview](../docs/architecture.md#sieve-core) maps the hook lifecycle, configuration layers and optional extensions.

## Design

The core is built around **ten buckets** (`docs/design/buckets.md`) that classify what belongs in an agent's context — rules, goals and requirements, questions, decisions, commitments and tasks, actions, results and evidence, knowledge and facts, problems and corrections, current state — and **four hook moments** that wire them into Claude Code:

| Moment | Claude Code events | Job |
|---|---|---|
| Before execution | SessionStart, UserPromptSubmit | Load the rules, goals and open work that apply; ask for the read-back in the proposal itself |
| Before tool | PreToolUse, PermissionRequest | Check the proposed action; stop one that breaks a rule; hold changes until a read-back is confirmed |
| After tool | PostToolUse, PostToolUseFailure, PreCompact, PostCompact | Record what really happened; update state; repair what a compaction summary lost |
| On stop | Stop, SubagentStop, SessionEnd | Check completion and unfinished commitments |

The designs are in `docs/design/`: the buckets, the approval read-back, the core's configuration design, the model judge, and the visual atlas. `docs/reference-faults.md` catalogues the known faults the test suite tracks; `docs/open-commitments.md` records what is built, what is next and the open questions.

## Configuration

Everything Sieve enforces is editable files in three layers — the core (`packages/core/config/`), the user and the repo (`.sieve/config/`): settings, rules, hooks, buckets and instructions. Every pattern carries examples it must and must not match, and the tests run them all. `sieve explain` shows what each layer changed and where a value came from; `sieve rules` lists every rule with its kind, when it applies and what part of Sieve enforces it.

## Packages

One repository, three packages (Node 22+), published on npm as `sieve-core`, `sieve-core-cli` and `sieve-app`:

| Package | What it is |
|---|---|
| `sieve-core` (`packages/core`) | The core: configuration layers, hooks, rules, buckets, compaction repair, the on-stop check and the extensions. |
| `sieve-core-cli` (`packages/cli`) | The `sieve` command: `test`, `check`, `explain`, `install`, `setup`, `rules`, `skills`, `extensions`, `app`, and the record commands (`changes`, `where`, `units`, `governs`, `commitment`, `atlas`). |
| `sieve-app` (`packages/app`) | A local web app that displays and configures Sieve for one project; listens on 127.0.0.1 only. |

Extensions are optional parts outside the core: `evidence`, `guards`, `meaning` (search by meaning) and `visual` (declared screens captured in a hidden headless browser, region diffs, and visual done-claims; `docs/design/visual-atlas.md`). `sieve extensions` lists them and switches them per repo.

## Quick start

From the `Sieve_Core/` folder:

```sh
npm install
npm run build                                        # seals the build the hooks run
npx vitest run packages/core/test/approvals.test.ts --bail 1 # scoped tests
```

- `sieve test` runs every pattern's and list's examples over the merged layers.
- `sieve install` writes the Claude Code hooks for a project and the skills Sieve ships.
- `npx sieve app` starts the configuration app on 127.0.0.1 (port 7341 unless given).

Tests run scoped to the change; `npm test` runs the full suite. The project's own hooks run the last build that `npm run build` sealed, so rebuild after changing the core.

Sieve runs in this repository: agents working here use it, switched on piece by piece as each piece is built and tested here.