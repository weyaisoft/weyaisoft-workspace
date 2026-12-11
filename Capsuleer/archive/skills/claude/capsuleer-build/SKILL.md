---
name: capsuleer-build
description: How Capsuleer's one builder takes a change from PRD/goals.md to merged on main - picking the next slice, checking it on main, building on a feature branch, testing by impact, running it live on a copy of owner's store, getting it reviewed, landing the pull request and recording it. Use it whenever you start, continue, test, land or report any change in this repository (a goal slice, a critical fix, a records or tooling change), even if the request is only "do the next goal", "fix X", "carry on" or "is it merged?".
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# Building a change in Capsuleer

One builder, this session, does all the work; internal sub-agents review and check it, at most 3 running at once in
total (skill `capsuleer-review`). There are
no seats, tickets or outside agents. The steps below keep each change small enough to finish, checked before it
lands, and recorded once it has.

## 1. Pick the work

- Take the next unfinished slice of `PRD/goals.md`, in its order. A slice advances one requirement in
  `PRD/prd.yaml` towards its acceptance line, and lands something owner can open and use.
- A bug is fixed now only if it blocks a goal, breaks main or loses data. Anything else gets one row on
  `PRD/triage.md`.
- Change the UI through schemas and capsule documents (`packages/cas/frame`, `capsuleer-schemas`), not product
  code: `app/src` draws compiled capsules only. `crates/capsule-compiler` (capc) is the one rule checker.
- Before building, write the slice down as an active task in `memory.yaml` (skill `capsuleer-records`): the
  acceptance line it moves, the decisions it needs (make them yourself, skill `wwud`), and checkable done lines.

## 2. Check it on main first

Most lost time comes from a gap found late: a caller nobody grepped, a test that pins the old behaviour.

- Grep every caller of what you'll change, and run the change's key command once on main.
- For anything that touches the core catalogue, the store, capc or a renderer, make the riskiest step in miniature
  on a branch and run `python -B scripts/probe_brief.py NAME --gates <only the gates it touches>`. The files it
  reports as touched or failing are the change's real scope. It takes minutes; never give it the whole-suite gates.

## 3. Build

- Work on a branch from fresh `origin/main` in its own worktree (`git fetch`, then
  `git worktree add ../Capsuleer-<slug> -b <kind>/<slug> origin/main`), never on main. `<kind>` is what the change
  is (`feat`, `fix`, `records`, `docs`, `tools`, ...); `spike`, `seat`, `experiment` and `eval` are for throwaway
  probes, which the records drift hook doesn't track.
- Commit each working step, with the Git hooks on (`core.hooksPath .githooks`) and never `--no-verify`. Write
  messages with skill `unslop`.
- Rebuild generated files from their sources, never by hand: `node packages/cas/emit.mjs` (CAS image),
  `node app/emit-demo.mjs` (demo image), capc's `manual` and `matrix` for the manual and capability matrix.
- A change to `capsuleer-schemas/catalogue/core.json` raises its `version` and records the new hash in
  `CORE_VERSIONS` (`scripts/tests/test_setting_catalogue_versions.py`); stores only adopt a newer version.
- Every process your code or commands start runs hidden (`CREATE_NO_WINDOW`, `windowsHide: true`,
  `-WindowStyle Hidden`).
- Give new files a `trace:` comment and map them (skill `capsuleer-records`).

## 4. Test by impact

Follow what changed to the tests that cover it, and run those. `python -B scripts/impacted_tests.py` does the
scripts, Rust and `vitest related` part for you (`--list` shows what it picked); `scripts/ci.py --event pr` runs it
too, after the quick gates, and remembers a pass on a clean tree for the same tree and base. It sees uncommitted
and untracked files as well as commits. It doesn't type-check the app, run browser tests, check the test rules or
screen-check the images; the list below has those, and each command for running a single test by hand:

- app: `npx vitest related --run --configLoader runner --bail 1 <changed files>` (this vitest has no `--findRelatedTests`), plus the browser tests for the
  screens you touched; build the runtime first, since app and screen tests load it:
  `cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline`
- app type check: `npx tsc -b` in `app/` whenever app or test files changed; `scripts/ci.py` doesn't type-check
  the app
- app test rules: `npx vitest run --configLoader runner test-scheduling.test.mjs` whenever an app test file is
  added or changed (real-time waits go in the timers project; browser files keep the shared timeouts); `ci.py` doesn't
  run it
- Rust: `cargo test --offline -p <crate> --test <file>`
- scripts: `python -B -m unittest discover -s scripts/tests -p test_<name>.py -f` with `temp/traceability-venv`
  (the tests import their helpers from `scripts/tests`, so name the file, not a dotted module)
- images or app changed: `node screen-check.mjs --faults cas-image.json demo-image.json` (in `app/`)
- always: `python scripts/validate_traceability.py --base origin/main`

Stop at the first failure, fix the cause, rerun that test, then widen. Show each new assertion failing without the
fix. Run a whole suite once, at the end, only when the change reaches shared ground: the core catalogue, the store
module, capc's emit, the generated images' shape, or test and CI tooling. Note what the impact check found, what
ran and why the rest didn't.

When a failure, a review or a triage row turns out to be a schema gap (a schema can't say what CAS needs) or a
compiler fault (capc accepts what it should refuse, refuses what it should accept, crashes, or reports the wrong
thing, in place or wording), add an open entry to `packages/cas/failures.yaml` the moment you know, as `PRD/README.md`
says. Close it in the pull request that fixes it, with `fix: PR <number>` and the test that proves the fix, once
`gh pr create` has given the number. A fault found and fixed inside the same pull request, a review finding
included, still gets an entry, already closed. This log is REQ-0027's record of what the platform couldn't do, and it stays true only if each
entry goes in when the fault is found. A wrong capsule, or an app, store, runtime or tooling bug or a flaky test, doesn't go in it.

## 5. Run it live

For anything owner will see or that touches the store:

- Copy his store and never touch the original: `cp -r D:/Projects/Capsuleer-merge/temp/cas <worktree>/temp/cas-<slug>`.
- `temp/traceability-venv/Scripts/python.exe -B scripts/cas.py --data-dir <copy> --app-port 5274`. The store stays
  on port 3299, where the owner login is.
- Drive it with a headless `playwright-core` script run from `app/`, at 1440 and 320 px: the feature works, no
  console errors, no sideways overflow. Take screenshots and look at them.
- Stop it with `scripts/cas.py --stop --data-dir <copy>`.

## 6. Review

Hand the finished change to the one reviewer sub-agent (skill `capsuleer-review`) and act on its findings as that
skill says. While a review runs, start on the next slice.

## 7. Land

1. `git fetch`; if main moved, merge `origin/main` into the branch, rebuild generated files from the merged
   sources, set trace hashes, rerun the affected tests and the validator.
2. Record it in the same branch, so one pull request carries the change and its records (decision
   `delivery_audit_each_goal`; skill `capsuleer-records`): a `changelog.yaml` entry with what ran, the task closed
   in `memory.yaml`, review notes as `PRD/triage.md` rows, all committed. The Stop hook `scripts/records_drift.py`
   reads committed records only, accepts a merge whose diff carries `changelog.yaml`, and refuses to end a turn
   while a merge, a finished task or a work branch is unrecorded.
3. Run the local gates: `python -B scripts/ci.py --event pr --base origin/main` (quick gates, then the impacted
   tests) and the validator. These are the whole gate, and it has passed only when its last line reads
   `ci: gate passed`: "workflow steps: N passed" comes halfway, before the impacted tests. Run it in the
   background with its output in a file and read that file for progress (each step prints `run <name>` as it
   starts) rather than waiting for the shell to end; never stop a gate that is still printing. GitHub runs only the pull-request gates, and nothing runs a
   whole suite after a merge (decision `no_github_push_run`), so there is no post-merge run to watch or chase.
   Don't add whole-suite runs on top of the gate: owner has had to switch them off more than once.
4. Push, open the pull request (`gh pr create`: problem, resulting behaviour, validation, limits; end with the
   attribution line), and merge it once the local gates pass. Don't ask first, never force-push.
5. Clean up the worktree, branch and store copy (skill `housekeeping`). The hook `scripts/merged_leftovers.py` does
   the Git part by itself after `gh pr merge` and at every Stop: it removes each clean worktree of this repository
   whose commit is in main (unlinking its node_modules junction first), deletes merged branches and stray
   `Capsuleer-*` folders, and blocks the turn on anything it can't clear. Stop the store copy before the merge, keep
   logs in the worktree's `temp/` rather than in `D:/Projects`, and run nothing from a merged worktree.

## 8. Report

One plain line to owner per merge, in UK time, and speak up at once when work stalls, fails or needs him.
Describe work by state (done, running, next, blocked on X), never by timescale.
