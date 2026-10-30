<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0027 IMP-0013 TST-0010 TST-0011 -->
# CAS pipeline and screen check audit

Date: 2026-10-30. Main commit: 7f190f8812f14289223abac234d79b6f09536bd8.

Python commands use D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe.
The scripts suite is `python -B -m unittest discover -s scripts/tests -f`: `Ran 147 tests`, `OK`.
App commands run in app/. The app suite is `npm test -- --bail 1`: `152 passed | 1 skipped`.
The screen command is `node screen-check.mjs --faults cas-image.json`.

## IMP-0013

| Clause | File and command result | Verdict |
| --- | --- | --- |
| capc over CAS in Git hooks, stopping at refusal | scripts/git_hooks.py, scripts/tests/test_git_hooks.py and scripts/cas_pipeline.py: scripts suite `Ran 147 tests`, `OK`; `python -B scripts/cas_pipeline.py` printed `capc accepted 23 CAS documents`. | Holds for tested local path |
| capc over CAS in CI, stopping at refusal | .github/workflows/traceability.yml invokes the pipeline for compiled changes. `python -B scripts/cas_pipeline.py` printed `capc accepted 23 CAS documents`; CI execution was not observed. | Unverified |
| Failure log and schema | packages/cas/failures.yaml, templates/schemas/failure-log.schema.json and scripts/failure_log.py: `python -B scripts/failure_log.py` printed `0 entries, 0 closed, each closed one naming an existing test`. | Holds |
| Closed schema gap or compiler fault names an existing test | scripts/tests/test_failure_log.py: scripts suite `Ran 147 tests`, `OK`, including missing-test refusal. | Holds |
| Hidden headless browser at 1440 and 375 px | app/screen-check.mjs uses headless Chrome; screen command printed `cas-image.json: 1440px passed` and `cas-image.json: 375px passed`. | Holds for initial screen |
| Keyboard-only pass | app/screen-check.mjs has no keyboard-only pass. App suite printed 152 passed and 1 skipped; individual keyboard tests do not establish that pass. | Missing |
| Responsiveness gate | app/screen-check.mjs: screen command printed `responsiveness: 376 frames` and exited successfully. | Holds for this run |

## TST-0010

| Clause | File and command result | Verdict |
| --- | --- | --- |
| Pipeline stops at first refusal | scripts/tests/test_cas_pipeline.py and scripts/tests/test_git_hooks.py: scripts suite `Ran 147 tests`, `OK`. The pipeline stops at the first refusing compiler phase. | Holds for tested refusal path |
| Closed schema gap or compiler fault naming no existing test is refused | scripts/tests/test_failure_log.py: scripts suite `Ran 147 tests`, `OK`. | Holds |
| At release every failure has its class, fix and passing test | scripts/failure_log.py and its schema do not enforce a fix or run named tests at release. `python -B scripts/failure_log.py` printed `0 entries, 0 closed`; the empty log does not establish release enforcement. | Missing |

## TST-0011

| Clause | File and command result | Verdict |
| --- | --- | --- |
| Every CAS screen at 1440 and 375 px | app/screen-check.mjs selects the first page. Screen command passed both widths for initial Home; Settings and Help are not checked in this run. | Missing |
| Renderer missing from catalogue fails build | app/src/registry.test.ts: app suite printed 152 passed and 1 skipped, including all three registry tests. | Holds |
| Catalogue renderer with no component fails build | app/src/registry.test.ts: app suite printed 152 passed and 1 skipped, including the missing-component build test. | Holds |
| Element injected outside image is caught | app/screen-check.mjs: screen command printed `1440px: caught outside injection` and `375px: caught outside injection`. | Holds |

All three items remain accepted because their missing or unverified clauses do not support a status change.

## Recheck, 2026-10-29

Main commit checked: `4a12dc1d5a10e0367b96031eae0d3055654e930f`. Python commands use
`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe`; the screen command runs in `app/`.

| Previously missing or unverified clause | Command and observed result | Verdict |
| --- | --- | --- |
| Keyboard-only pass | `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0; the CAS run caught unreachable Settings controls, dock tabs, missing focus indicators and focus traps at 1440 and 375 px. | Holds |
| Every CAS screen at both widths | The same screen command printed passes for `cas.pages.home`, `cas.pages.settings` and `cas.pages.support` at 1440 and 375 px. | Holds |
| Release enforcement of class, fix and passing test | `python -B scripts/failure_log.py --release` printed `failure_log: release passed: 0 entries`. The empty log is not evidence of a nonempty entry; `python -B -m unittest discover -s scripts/tests -f` printed `Ran 164 tests`, `OK`, including the release regressions. | Holds for the check; current log is empty |
| capc over CAS in CI | The ticket reports [GitHub run 40841265703](https://github.com/weyaisoft/Capsuleer/actions/runs/40841265703) printed `cas_pipeline: capc accepted 23 CAS documents`; network access was unavailable to independently inspect it. Locally, `python -B scripts/cas_pipeline.py` printed the same result. | Holds for local run; CI result reported by lead |

## Recheck, 2026-10-30

Main commit checked: `7f190f8812f14289223abac234d79b6f09536bd8`. Python commands use
`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe`; the screen command runs in `app/`.

| Previously missing or unverified clause | Command and observed result | Verdict |
| --- | --- | --- |
| Keyboard-only pass | `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0. The CAS run caught unreachable Settings controls, dock tabs, missing focus indicators and focus traps at 1440 and 375 px; `app/screen-check.mjs:208-284` walks focus forward and backward and refuses unreachable controls, missing indicators and traps. | Holds |
| Every CAS screen at both widths | The same command printed passes for `cas.pages.home`, `cas.pages.settings` and `cas.pages.support` at 1440 and 375 px; `app/screen-check.mjs:285-311` iterates the app's pages and runs the keyboard pass on each. | Holds |
| Release enforcement of class, fix and passing test | `python -B scripts/failure_log.py --release` printed `failure_log: release passed: 0 entries`; `scripts/failure_log.py:295-347` refuses open entries and runs each closed entry's named test. | Holds for the check; current log is empty |
| capc over CAS in CI | `python -B scripts/cas_pipeline.py` printed `capc accepted 23 CAS documents`; `.github/workflows/traceability.yml:91-93` invokes it for compiled changes and `scripts/cas_pipeline.py:40-45` stops with capc's refusal. | Holds for the workflow definition and local run; CI execution not independently observed |

## Still open

None.
