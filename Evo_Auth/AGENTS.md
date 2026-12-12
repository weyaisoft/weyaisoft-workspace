Shared repository obligations and procedures: [root AGENTS.md](../AGENTS.md). Project-specific requirements below remain applicable.

# Evo Auth: repository instructions

These rules apply to both hosts. Talk: plain English, short, answer first. UK time. No timescales. Ask inline, no popups.

## Hard lines

- No secrets in code, commits or logs. Never commit `.env`.
- No personal identifiers in anything committed — names or handles, personal hostnames, private-network addresses, account, tenant or session IDs — in code, comments, docs, records or commit messages. This repository publishes to the monorepo as it stands; use neutral role terms ("the owner", "linux-host") and RFC 5737 documentation addresses where one is needed.
- Every child process starts hidden: no visible terminal, console or window.
- No force-push or history rewrite.
- No writes outside the repo (scratch and temp excepted). Other projects on this machine are read-only.
- Tests run fail-fast.
- Only models in `agents.json`.
- No timescales or time framing.

## Workflow

Load the `workflow` skill before briefing, starting a sub-agent or merging, `implementation` before building, `reviewing` before a review, `testing-evaluating` before writing or running tests or saying how work turned out, `debugging` when a cause is unknown, `unslop` for prose, and `prd-spec` to turn an idea into a spec.

- Work runs in three lanes (the owner, 16 November 2026). A build lane is: the orchestrator (the main session) briefs; an implementor builds on a branch and hands over proof; reviewer A reviews and fixes; reviewer B reviews and fixes; A and B alternate until one comes back clean, at most 5 loops; then the orchestrator merges. Lanes 1 and 2 are build lanes. Lane 3 is kept for VM work (browser runs, screenshots) and other support work (design attacks, records passes), and takes a third build when it is free.
- A lane does not wait for another lane's merge: it builds from main, and its reviewer joins main in before the last round.
- **Briefs match the current systems** (the owner, 16 November 2026). A brief to a sub-agent never contradicts the current tool APIs, rules, skills, hooks or a newer project memory. An old brief is never rerun as it stands: before any reuse it is checked against all of those, and one that bypasses any of them is discarded and written fresh. Where those systems clash with each other and it causes a problem, the orchestrator feeds it back to the Fleet maintainers and reports it to the owner.
- What the orchestrator does itself (records marks, design-document commits, a small review finding) is its own review. A security finding is never dismissed as an edge case.
- Critical and security findings and ordinary bugs are fixed in the review. Edge cases are listed as triage, not fixed. Handle a case only if it has happened, or if a normal user doing a normal thing on a normal setup will plausibly hit it; whoever raises a case says how a real user gets there.
- The orchestrator's final review looks at anything visible on screen, at desktop size, then merges with `gh pr merge <number> --merge` (the steps are under "This project is a folder of the monorepo").
- Tests are scoped to the change, using the smallest set that demonstrates correctness. There is no repository-wide test suite. Say what ran and why the rest did not.
- Done means the owner can see and use it.
- Sub-agents run by this repository's `agents.json`: auth logic and its review go to the Opus 5.5 high roles, well-specified work to Sonnet 5.5, mechanical work to Haiku 5.5. At most 3 at once: one per lane.

## What is particular to this repository

- **This project is a folder of the monorepo.** Evo_Auth is the `Evo_Auth/` folder of the monorepo `weyaisoft/weyaisoft-workspace` (default branch `main`). `Synapse_HUD/` beside it is another lead's: never change, build, run or commit anything there. Work is plain `git` and `gh` (16 November 2026); the sync script and its skill are gone. Branches are still reviewed locally first, as the workflow says.
  - Once per clone, at the clone's root: `git config core.hooksPath .githooks`, so the root pre-commit runs this folder's Fleet pre-commit.
  - The primary checkout stays on `main`. The only git commands that change it are `git fetch` and `git pull --ff-only`: no branch is created or switched there and no commit is made there. The live Synapse HUD runs from its working tree, and a switch swaps files under it and under the other lead. All branch work happens in its own worktree, the orchestrator's own small changes (records marks, design-document commits, rules) included.
  - Branch: `git -C "<workspace-root>" fetch origin`, then `git -C "<workspace-root>" worktree add <path> -b auth/<what> origin/main`, with `<path>` under `<worktrees>/Evo_Auth/`, where T3 puts sub-agents' checkouts. Edit and commit inside `<path>/Evo_Auth`. Commits change only files under `Evo_Auth/`.
  - Publish, from the worktree: `git push -u origin auth/<what>`, then `gh pr create --base main --title "Evo_Auth: <what>" --body "..."`.
  - Merge, after review and checks: `gh pr merge <number> --merge` (a merge commit only, never squash or rebase), then `git -C "<workspace-root>" worktree remove <path>`, delete the branch, then `git pull --ff-only` in the shared folder.
  - Triage findings: `gh issue create --title "Evo_Auth: <what>" --body "..."`, now that the monorepo has an issue tracker (DEC-0013 kept them in the task's item only until one existed). There is no CI.
  - Sub-agent checkouts: T3 starts a sub-agent that has its own checkout at the checkout's top, one folder above `Evo_Auth/`. The root `.githooks/post-checkout` writes this project's session files there (`CLAUDE.md`, `.claude/settings.json`, `.claude/skills`: generated copies git ignores), and the sub-agent is told to work in `Evo_Auth/` inside its checkout. The same hook starts the dependency install that `.fleet/project.json` declares (`pnpm install --frozen-lockfile --prefer-offline`) in the background, and a shell call made before it finishes is handed back with a message saying so: run it again. Nothing builds the packages: the sub-agent's first step is `pnpm build`, from its own `Evo_Auth/` folder. Say both in every brief. A worktree made from a commit before 16 November 2026's fix (issue 202) installs nothing and needs the install run by hand.
- **Publishing is the owner's act each time:** a release tag, a tarball upload, npm. No agent tags, uploads or publishes. The release script prepares and checks only: its dry run makes the tarballs and notes, and `pnpm run release --tag-check` reads only and prints the two tag commands for him to run (review 21's tag ruling). Its old tag-and-upload step is retired and refuses.
- **Design gaps are settled with the spec's author** (DEC-0001), from the spec and its reviews under `.design/`, not by asking the owner. Product direction is the owner's (`decisions.json`).
- **The planning records** are `PRD/brainstorm.json`, `prd.json`, `architecture.json` and `implementation.json` (`PRD/README.md`). Check them with `scripts/validate_planning.py --base <ref>` and `scripts/validate_records.py`. Requirement tracing is retired: `PRD/traceability.json`, its scripts and `trace:` comments are unused and not maintained. Hand-kept tracking is retired too: `memory.json`, `changelog.json` and `patterns.json` are unused; progress is read from Git, durable choices go in `decisions.json` and known traps in `pitfalls.json`.
- **UI is desktop only.** New screens, states and entries in the approved look are built straight into the existing components and shown to the owner as screenshots of the built screen. No mockup is drawn for them. A mockup under `PRD/mockups/` is only for a look or layout the owner has not approved yet.
- **Servers and VMs run on the Ubuntu server**, through the `fleet-server` and `fleet-vm` skills, never on the developer workstation. Test processes are short-lived, hidden and on 127.0.0.1.
- **Convex:** local backend only, on 127.0.0.1. No Convex login, account or cloud deployment.

## Project facts

- A pnpm workspace on Node 26.3 and pnpm 10.16, strict TypeScript. Packages: `packages/core` (`@evo-auth/core`, no runtime dependency, Web-standard globals only), `packages/convex`, `packages/react`, `packages/server` (Node HTTP and SQLite). Examples: `examples/tanstack-convex`, `examples/tanstack-server`. Browser tests: `tests/acceptance/`. Guides: `docs/`. Scratch: `temp/` (ignored).
- Default branch `main`.
- Install and build: `pnpm install --frozen-lockfile`, `pnpm build`.
- Tests by package, with a folder to narrow and `--bail 1` to fail fast: `pnpm test:core test/tokens --bail 1`, `pnpm test:convex`, `pnpm test:react`, `pnpm test:server`. Browser cases: `pnpm exec playwright test <spec files>`, headless only.
- Other checks: `pnpm lint`, `pnpm check:docs`, `pnpm check:snippets`, `node tests/acceptance/exports/check-exports.mjs` (after a build).
- Python for the record scripts: the PC's shared interpreter under `~/.fleet/python`. Never bare `python`.
- Run the second example: `examples/tanstack-server/README.md`. Run the server for real: `docs/server.md`.
