# Supervised development runtime

Author: gpt-6.1-sol, on behalf of Owner/Author.

The [approved milestone](supervised-development-milestone.md) and [acceptance evidence](supervised-development-acceptance.md) distinguish prepared contracts, source-run behavior and merged delivery. The owned additions are [runtime v5](../templates/schemas/runtime-v5.schema.json), [observations](../templates/schemas/observations.schema.json), [development packets](../templates/schemas/development.schema.json) and [report v2](../templates/schemas/metrics-report-v2.schema.json). Published v1–v4 and report v1 remain compatible.

## Configuration and continuity

Use the [v5 example](../templates/runtime-v5.example.json) as scaffolding for a private configuration outside the workspace. V5 replaces `context.recent_turns` with `context.recent_exchanges`: the positive value retains that many completed assistant answers or complete tool-call/result exchanges. All original user messages, pending groups and orphan tool observations remain verbatim. Existing derived summaries join eligible older material; the exact candidate must fit and reduce counted input before one durable commit. A smaller test window is an operational policy, not a smaller model capacity.

This permits compaction within one long task. Retained instructions or one indivisible exchange can still exhaust capacity; the harness reports that outcome without silently discarding them. Failed/cancelled summaries preserve prior context. Restart reconstructs committed/restored context and unknown tool outcomes without automatically repeating uncertain effects. V1–v4 keep their earlier retention meanings.

`observability.timing` enables process-local monotonic operation observations. Request terminal outcomes remain authoritative even when timing is disabled. `observability.diagnostics` enables advisory analysis after a turn; false avoids importing/running that analyzer. The example enables timing and leaves diagnostics opt-in. Actual worker settings are private. Timer observations do not create timeouts, output limits or automatic remediation.

## Native task workflow

Prepare a private task using [the task template](../templates/development-task.example.json). Set workspace, exact checkout base, owned relative paths, allowed effects and the normalized configuration digest. `config_ref` is SHA-256 of `canonical(load_config(CONFIG)[0])`; loading normalizes workspace/state paths. Optional branch identity must match the checkout. Check command bindings and original expected results belong to the lead, outside worker-owned files. The worker receives check identities, not protected check contents.

```sh
python3 -B -m sieve_harness.development run --task PRIVATE_TASK --config PRIVATE_CONFIG --output-dir PRIVATE_RESULT
python3 -B -m sieve_harness.development status --session-dir PRIVATE_SESSION
python3 -B -m sieve_harness.development evaluate --task PRIVATE_TASK --handoff PRIVATE_RESULT/handoff.json --output-dir PRIVATE_EVALUATION
```

Run workers in dedicated project worktrees and monitor their actual CLI process and journal. Worker command tools remain disabled; the separate evaluation consumer runs explicitly bound trusted host checks. Worktrees are Git isolation, not a host sandbox. Initial and final workspace observations identify changes; handoff claims alone do not establish acceptance.

Completed native handoffs bind their artifact digest to the same observed snapshot as changed paths. Evaluation checks the current artifact/base/branch and records structural binding rejections, actual check outcomes and unknown results. An unbound older handoff remains readable but cannot certify new native acceptance. Reports reject an evaluation of a different artifact when a handoff binding exists. Explicit legacy evaluations remain a compatibility path, not retroactive proof of a missing binding.

Use `run --session SESSION` only to resume an unfinished matching attempt. A graceful cancelled/closed attempt needs a new attempt identity. Preserve original evidence; do not clear a failed run or overwrite a handoff to obtain acceptance. Packet output directories remain private and outside the workspace.

## Reports and advisory comparison

```sh
python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --report-version 2 --format text
python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --report-version 2 --format json --evaluation PRIVATE_EVALUATION/evaluation.json
python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --report-version 2 --diagnostics
python3 -B -m sieve_harness.development compare --baseline PRIVATE_BASELINE --candidate PRIVATE_CANDIDATE
```

Report v1 remains the default compatibility view. V2 adds operation intervals/coverage, request terminals, count parity and explicit task/evaluation linkage. Its legacy stage counts describe requested/dispatched/responded observations; `request_outcomes` separately describes known completion/failure/cancellation and unknown terminals. Missing usage or duration is not zero. Reports never open the journal writer or repair history.

Inclusive operation durations can overlap. Interval unions stay within their clock domain; exclusive/unattributed time requires adequate child coverage. Killed operations remain incomplete, and restart/offline time is never fabricated as execution. Client waiting is not server decode or queue attribution. See acceptance for measured observation/report overhead and its limited sampling basis.

Advisories describe measured phase concentration, incomplete/failed tool work, count mismatches and continuity failures. V2 reports and the stats CLI expose the latest recorded automatic findings without loading or rerunning the analyzer. The explicit diagnostics flag can recompute findings from the selected source cutoff. The development status command returns task/source/request outcomes rather than the full report. Comparisons require selected versioned baseline/report/evaluation references and declared varied factors. Supplied report task/attempt/artifact/session and attached evaluation identity must agree with the selected evaluation; contradictions produce insufficient evidence without cost deltas. Legacy unbound reports can support explicit correctness assertions, but their usage/time cannot certify deltas for the evaluated artifact. Protected correctness failures can establish a tested regression; performance deltas alone do not establish a stable regression. Incompatible, missing or noisy evidence remains insufficient evidence. No automatic baseline promotion, retry, provider change or workflow gate is included.

Keep private journals, artifacts, task packets and independent evidence until manual deletion. Remove disposable scaffolding and owned merged branches/worktrees when their purpose ends; preserve the requested progress monitor and its operational checkout until safely relocated.
