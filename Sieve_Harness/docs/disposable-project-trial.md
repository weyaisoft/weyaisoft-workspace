# Disposable CSV-project trial

Author: gpt-6.1-sol, on behalf of Owner/Author.

Checked: 2026-12-12T01:15:13.048587+00:00. Verdict: **PASS**.
Served model identifier: `qwen4-35b-a3b-ud-iq4_xs`; weights/build were not independently verified.

The fresh project is an invoice CSV CLI with a paid-only, exact decimal total.
Its seeded implementation summed every row with floating-point arithmetic.
The supplied tests rejected the baseline, and the independent CLI checker passed
1/6 baseline cases. The agent then worked through the real
terminal entry point using its read/write/command tools. The case definitions and
reproducible fixture are in [live_project_trial.py](../tests/live_project_trial.py).

| Check | Result |
|---|---|
| Harness CLI exit | 0 |
| Supplied unit-test exit after repair | 0 |
| Independently held CLI cases after repair | 6/6 |
| Protected specification/test/sample hashes unchanged | True |
| Required tool boundaries exercised | read_file, run_command, write_file |
| Failed/cancelled turn/tool outcomes observed | 3 |
| Missing-command outcomes (exit 127) | 2 |
| Failed/cancelled turns | 0 |
| Configured credential absent from journal | True |
| Harness repair elapsed time | 9.301 seconds |
| Model calls | 8 |
| Request context bytes | [1692, 4209, 4597, 5331, 5719, 8944, 10172, 11004] |
| Runtime approval prompts | 0 |

The six independent cases cover paid filtering, decimal formatting, status
normalization, refunds/zero, empty input and unissued unpaid amounts. They were
executed outside the agent task after its reply; their expected answers were not
included in the prompt. Check artifacts were outside the workspace. This is a
trust boundary for experiment design, not an OS sandbox.

Two initial commands used `python`, which was unavailable on this host and
returned exit 127. The agent then used `python3`; its first test run exposed the
seeded defect and returned exit 1. It subsequently fixed the source and passed.
These three failed command outcomes are retained as observed recovery and
friction. There were no failed or cancelled turns. No interpreter discovery
feature or additional model prompt has been introduced to hide this result.

Each request body matched its dispatch hash. Raw journals, stdout/stderr, repaired
source and private configuration remain retained outside Git until manual deletion.
The repaired source SHA-256 is `0299435c8b51c7b8ad87ddbf6fac121d8203565929af404360ffbd9f27e638fc`.
The fixture was checked with known failing and passing implementations through
the baseline and repaired CLI. No broad reliability or comparative benefit claim
follows from this one synthetic project. Compaction was enabled with ordinary
trial settings; a triggered compaction was not required or asserted here.
