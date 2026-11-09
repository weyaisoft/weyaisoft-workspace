<!-- trace: BRN-0002 REQ-0002 -->
# Handover

Written 2026-11-09 at 18:13 GMT, when owner moved Capsuleer's work from Claude Code to T3 Code. Read this file
first, then `AGENTS.md` (the rules) and the records it names. memory.yaml's `handover` context entry links here.
Replace this file at the next handover; Git keeps the old ones.

## Check first

- main is at `cffcb49a` (PR 515, the fix for the red main). Main's push run for PR 514 passed. The run for PR 515
  (run 42669632069) failed in "Test the app": a vitest worker ran out of memory (2 GB heap, "JavaScript heap out of
  memory", then "Channel closed"), and no test assertion failed. Its failed job was started again at 18:27 GMT to
  tell a one-off from a real cause. Check it before anything else:
  `gh run list --workflow traceability.yml --event push --limit 3`. If it fails the same way, treat main as red:
  PR 515 made CAS keep its drawing components across images (`app/src/App.tsx`), so look there first for something
  that grows with every image, and fix it before any goal work.

## Where the work is

- The order is decision `goal_build_order`: goals 12 to 17, then 20 to 27. Goal 27 is CAS release acceptance.
  Goals 18, 19 and 12 are done. memory.yaml task `remaining_goals` tracks the whole run.
- Goal 13 (REQ-0041) is in progress. Slices a to d are merged (PRs 508, 510, 511 and 514): run traces, the trace in
  CAS, package effects and the fixed effect handlers.
- Two parts of goal 13's done line are left:
  1. **Every CAS script has a passing test capsule.** Task `goal13e_cas_script_tests`. Branch
     `feat/cas-script-tests` is pushed at `7bed4b92`, with a worktree at `D:/Projects/Capsuleer-g13e`. It has test
     capsules for the CAS package's three programs (`packages/cas/frame/tests.showcase.*.json`), a rebuilt CAS image
     and the guard `crates/capsule-runtime/tests/cas_script_tests.rs`. The compact and kept tests pass. The running
     test fails: it expects count 2 at 2.5 s and gets 0, because the recording's clock readings don't advance the
     cycle rule in `cas.pages.showcase.running.count`. Next: find out how a cycle rule gets its time in a program
     run (`crates/capsule-runtime/src/test.rs` passes the clock readings to the run's inputs at lines 145 to 149),
     then fix the test capsule, or the runtime if a cycle can't be tested at all. Then show the guard failing with a
     test capsule removed and with an expectation changed, get it reviewed, run the gate and merge it. After this
     records change merges, merge `origin/main` into the branch and keep main's `memory.yaml` text for the task.
  2. **A secret never appears in a trace or log.** Not started.
- Then goals 14 to 17, then 20 to 27.

## Working outside Claude Code

These notes come from the Claude Code setup. Checked in T3 Code on 2026-11-09: a Claude session there runs on
Claude Code, so the project skills load and the SessionStart and Stop hooks run as they did. The skills and hooks
come from the checkout the session opens in, so keep `D:/Projects/Capsuleer` on current main.

- `AGENTS.md` holds the rules. `CLAUDE.md` adds Claude Code notes on top of it.
- The skills are plain files, `.claude/skills/<name>/SKILL.md`: capsuleer-build (how a change goes from goal to
  merged), capsuleer-review, capsuleer-records, housekeeping, wwud, unslop and humanizer. If T3 Code's agent
  doesn't load them, read the file a task needs.
- Claude Code ran three hooks from `.claude/settings.json`. If T3 Code doesn't, run them by hand:
  - at the start, `python scripts/session_brief.py` prints the records brief;
  - before stopping, `temp/traceability-venv/Scripts/python.exe -B scripts/records_drift.py` reports a merge,
    finished task or work branch that the committed records don't name, and `scripts/stale_tasks.py` reports
    finished background tasks still shown.
- The internal reviewers were Claude sub-agents from the roadshow-progress plugin (`review-high`, `qa-high` and
  others). Decision `solo_build_internal_review` says one builder does the work and internal sub-agents review it,
  never Codex or GPT. If T3 Code changes who reviews, that is owner's call; record it as a decision.
- Gates before a merge: `temp/traceability-venv/Scripts/python.exe -B scripts/ci.py --event pr --base origin/main`
  and `scripts/validate_traceability.py --base origin/main`. GitHub's check is information only.
- Python is the venv at `D:/Projects/Capsuleer/temp/traceability-venv`. A new worktree's app needs `npm ci` in
  `app/` (patterns.yaml `worktree_app_tests_need_their_own_install`), and app tests need the runtime built:
  `cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline`.

## Leave alone

- owner's store at `D:/Projects/Capsuleer-merge/temp/cas`. Live checks use a copy.
- In the main checkout `D:/Projects/Capsuleer`: the edited `.env.example`, the untracked `vendor/npm/` and
  `stash@{0}`.

## Other worktrees

Besides `Capsuleer-g13e`, these existed when this was written. Nobody has checked whether they're still needed:
`Capsuleer-merge` (main, holds owner's store), `Capsuleer-check`, `Capsuleer-probe2` (spike/hide-confirm),
`Capsuleer-shots`, `Capsuleer-tools` (tools/image-lines), `temp/wt2003` (records/2026-11-02-night) and the old
experiment worktrees under `temp/dsfix/`.
