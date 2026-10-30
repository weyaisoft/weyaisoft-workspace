<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0027 IMP-0013 TST-0010 TST-0011 -->
# CAS pipeline and screen check audit

Date: 2026-10-29. Main commit: 55bd266a8a1c6008d7ab591732d4d2a2967ff43e.

Re-audited 2026-10-30 against `8b0c512` (origin/main at `eea38d4`): the rows marked Missing or Unverified below and the initial-screen row are updated in place with dated evidence; every held row's evidence is refreshed to the current commit.

Python commands use D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe.
The scripts suite is `python -B -m unittest discover -s scripts/tests -f`: `Ran 147 tests`, `OK`.
App commands run in app/. The app suite is `npm test -- --bail 1`: `152 passed | 1 skipped`.
The screen command is `node screen-check.mjs --faults cas-image.json`.

Re-audit commands, run 2026-10-30 at `8b0c512` from the repository root unless noted:

- The scripts suite discovers 214 tests but could not fully run on this Windows seat: `scripts/tests/test_ci_paths.py:282` shells out to bash and WSL returned `Bash/Service/CreateInstance/E_ACCESSDENIED`. `test_cas_pipeline.py` passed 5 tests and `test_failure_log.py` passed 23 tests here; `test_git_hooks.py`'s second test re-runs the whole suite and hit the same refusal.
- `python -B scripts/cas_pipeline.py` printed `capc accepted 23 CAS documents`.
- `python -B scripts/failure_log.py` printed `0 entries, 0 closed, each closed one naming an existing test`; `--release` printed `failure_log: release passed: 0 entries`.
- `npm test -- --bail 1` in `app/` passed 13 test files: 209 tests, 3 skipped.
- `node screen-check.mjs --faults cas-image.json demo-image.json` in `app/` exited 0: both images passed at 1440 and 375 px with every page and the keyboard-only pass, injected faults were caught, and the responsiveness gate printed 376 frames.

## IMP-0013

| Clause | File and command result | Verdict |
| --- | --- | --- |
| capc over CAS in Git hooks, stopping at refusal | scripts/git_hooks.py, scripts/tests/test_git_hooks.py and scripts/cas_pipeline.py: `python -B scripts/cas_pipeline.py` printed `capc accepted 23 CAS documents` (2026-10-30); the module's hook regressions pass, its full-suite worktree test is blocked by the WSL refusal noted above. | Holds for tested local path |
| capc over CAS in CI, stopping at refusal | .github/workflows/traceability.yml:91-93 runs `python -B scripts/cas_pipeline.py` when compiled paths change, and `scripts/cas_pipeline.py:40-45` stops with capc's refusal. Locally it printed `capc accepted 23 CAS documents` (2026-10-30); the ticket reports GitHub run 41114868633 (PR 209's Traceability check) succeeded. | Holds for the workflow definition, the local run and the lead-reported CI result |
| Failure log and schema | packages/cas/failures.yaml, templates/schemas/failure-log.schema.json and scripts/failure_log.py: `python -B scripts/failure_log.py` printed `0 entries, 0 closed, each closed one naming an existing test` (2026-10-30). | Holds |
| Closed schema gap or compiler fault names an existing test | scripts/tests/test_failure_log.py passed 23 tests here (2026-10-30), including missing-test refusal. | Holds |
| Hidden headless browser at 1440 and 375 px | `app/screen-check.mjs:51` launches headless Chromium; the screen command printed `cas-image.json: 1440px passed` and `cas-image.json: 375px passed`, and every CAS page at both widths (2026-10-30). | Holds |
| Keyboard-only pass | `app/screen-check.mjs:208-284` walks focus forward and backward, refusing unreachable controls, missing indicators and traps; the screen command caught unreachable Settings controls, dock tabs, missing focus indicators and focus traps at 1440 and 375 px (2026-10-30). | Holds |
| Responsiveness gate | app/screen-check.mjs: the screen command printed `responsiveness: 376 frames` and exited successfully (2026-10-30). | Holds for this run |

## TST-0010

| Clause | File and command result | Verdict |
| --- | --- | --- |
| Pipeline stops at first refusal | scripts/tests/test_cas_pipeline.py passed 5 tests here (2026-10-30); `scripts/cas_pipeline.py:40-45` stops at the first refusing compiler phase. `scripts/tests/test_git_hooks.py`'s full-suite worktree test is blocked by the WSL refusal noted above. | Holds for tested refusal path |
| Closed schema gap or compiler fault naming no existing test is refused | scripts/tests/test_failure_log.py passed 23 tests here (2026-10-30). | Holds |
| At release every failure has its class, fix and passing test | `scripts/failure_log.py:295-347` refuses open entries and runs each closed entry's named test; `--release` printed `failure_log: release passed: 0 entries` (2026-10-30). The empty log does not establish a nonempty entry. | Holds for the check; current log is empty |

## TST-0011

| Clause | File and command result | Verdict |
| --- | --- | --- |
| Every CAS screen at 1440 and 375 px | `app/screen-check.mjs:285-311` iterates the app's pages and runs the keyboard pass on each; the screen command printed passes for `cas.pages.home`, `cas.pages.settings` and `cas.pages.support` at 1440 and 375 px (2026-10-30). | Holds |
| Renderer missing from catalogue fails build | app/src/registry.test.ts: the app suite passed 209 tests (3 skipped) on 2026-10-30, including all three registry tests. | Holds |
| Catalogue renderer with no component fails build | app/src/registry.test.ts: the app suite passed 209 tests (3 skipped) on 2026-10-30, including the missing-component build test. | Holds |
| Element injected outside image is caught | app/screen-check.mjs: the screen command printed `1440px: caught outside injection` and `375px: caught outside injection` (2026-10-30). | Holds |

PRD/implementation.yaml records IMP-0013 as implemented (`PRD/implementation.yaml:680`) and TST-0010 and TST-0011 as verified (`PRD/implementation.yaml:1408` and `:1468`); this re-audit doesn't change them. The clauses that were missing or unverified on 2026-10-29 now hold (rows above, 2026-10-30 evidence); the CI result is lead-reported because this seat cannot reach GitHub.

## Recheck, 2026-10-29

Main commit checked: `4a12dc1d5a10e0367b96031eae0d3055654e930f`. Python commands use
`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe`; the screen command runs in `app/`.

| Previously missing or unverified clause | Command and observed result | Verdict |
| --- | --- | --- |
| Keyboard-only pass | `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0; the CAS run caught unreachable Settings controls, dock tabs, missing focus indicators and focus traps at 1440 and 375 px. | Holds |
| Every CAS screen at both widths | The same screen command printed passes for `cas.pages.home`, `cas.pages.settings` and `cas.pages.support` at 1440 and 375 px. | Holds |
| Release enforcement of class, fix and passing test | `python -B scripts/failure_log.py --release` printed `failure_log: release passed: 0 entries`. The empty log is not evidence of a nonempty entry; `python -B -m unittest discover -s scripts/tests -f` printed `Ran 164 tests`, `OK`, including the release regressions. | Holds for the check; current log is empty |
| capc over CAS in CI | The ticket reports [GitHub run 40841265703](https://github.com/weyaisoft/Capsuleer/actions/runs/40841265703) printed `cas_pipeline: capc accepted 23 CAS documents`; network access was unavailable to independently inspect it. Locally, `python -B scripts/cas_pipeline.py` printed the same result. | Holds for local run; CI result reported by lead |

## Still open

None.
