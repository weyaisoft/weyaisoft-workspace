<!-- trace: BRN-0002 REQ-0002 -->
# Handover

Written 2026-11-09 at 18:13 GMT, when owner moved Capsuleer's work from Claude Code to T3 Code. Read this file
first, then `AGENTS.md` (the rules) and the records it names. memory.yaml's `handover` context entry links here.
Replace this file at the next handover; Git keeps the old ones.

## Check first

- GitHub no longer runs the whole suite after a merge (decision `no_github_push_run`); merges gate on the local
  gates only. The timing tests' heap growth that crashed its last runs is on `PRD/triage.md`.

## Where the work is

- The order is decision `goal_build_order`: goals 12 to 17, then 20 to 27. Goal 27 is CAS release acceptance.
  Goals 18, 19 and 12 are done. memory.yaml task `remaining_goals` tracks the whole run.
- Goal 13 (REQ-0041) is done: run traces, the trace in CAS, package effects, the fixed effect handlers (PRs 508,
  510, 511 and 514), a passing test capsule for every CAS script (PR 520), History naming a changed secret without
  its values (PR 521) and a runtime test that a stored secret, and what a script decides from it, stays hidden in
  the trace (branch `feat/stored-secret-trace`; the reading step's outcome label hides it).
- Next is goal 14 (REQ-0043): a capsule knows its own box and where its connected capsules are.
- Then goals 15 to 17, then 20 to 27.

## Working outside Claude Code

These notes come from the Claude Code setup. Checked in T3 Code on 2026-11-09: a Claude session there runs on
Claude Code, so the project skills load and the SessionStart and Stop hooks run as they did. The skills and hooks
come from the checkout the session opens in, so keep `<projects>/Capsuleer` on current main.

- `AGENTS.md` holds the rules. `CLAUDE.md` adds Claude Code notes on top of it.
- The skills are plain files, `.claude/skills/<name>/SKILL.md`: capsuleer-build (how a change goes from goal to
  merged), capsuleer-review, capsuleer-records, housekeeping, wwud, unslop and humanizer. If T3 Code's agent
  doesn't load them, read the file a task needs.
- Claude Code runs four hooks from `.claude/settings.json`. If T3 Code doesn't, run them by hand:
  - at the start, `python scripts/session_brief.py` prints the records brief;
  - before stopping, `temp/traceability-venv/Scripts/python.exe -B scripts/records_drift.py` reports a merge,
    finished task or work branch that the committed records don't name, and `scripts/stale_tasks.py` reports
    finished background tasks still shown; `scripts/keep_moving.py` refuses a stop while goals remain and nothing
    runs in the background.
- The reviewer is one Claude sub-agent from the roadshow-progress plugin (`review-high`), covering the code and,
  for a visible change, the UI. Decision `solo_build_internal_review`: one builder does the work and sub-agents
  review and check it, at most 3 running at once in total (owner, 2026-11-10), never Codex or GPT. If T3 Code changes who reviews, that is owner's call; record it as a decision.
- Gates before a merge: `temp/traceability-venv/Scripts/python.exe -B scripts/ci.py --event pr --base origin/main`
  and `scripts/validate_traceability.py --base origin/main`. GitHub's check is information only.
- Python is the venv at `<projects>/Capsuleer/temp/traceability-venv`. A new worktree's app needs `npm ci` in
  `app/` (patterns.yaml `worktree_app_tests_need_their_own_install`), and app tests need the runtime built:
  `cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline`.

## Leave alone

- the product owner's store at `<projects>/Capsuleer-merge/temp/cas`. Live checks use a copy.
- Supply local credentials through ignored environment configuration. Never commit them.

## Other worktrees

These existed when this was written. Nobody has checked whether they're still needed:
`Capsuleer-merge` (main, holds the product owner's store), `Capsuleer-check`, `Capsuleer-probe2` (spike/hide-confirm),
`Capsuleer-shots`, `Capsuleer-tools` (tools/image-lines), `temp/wt2003` (records/2026-11-02-night) and the old
experiment worktrees under `temp/dsfix/`.
