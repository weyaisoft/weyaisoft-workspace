# Timers and automatic diagnostic detection

Author: gpt-6.1-sol, on behalf of Owner/Author.

Status: Owner accepts this direction under BRN-0089/REQ-0022/ARC-0011. The [read-only scorecard](observability-first-slice.md) is implemented and merged; IMP-0021/TST-0008 retain the following timing and diagnostic stages. The bounded subset delivered under IMP-0030/0031 adds monotonic observations, report v2, end-of-turn advisory patterns and explicit selected-baseline correctness comparisons; see [commands](supervised-development.md) and [evidence](supervised-development-acceptance.md). IMP-0021/TST-0008 remain broader parent plans: live notices, calibrated performance-regression confidence and automatic baseline promotion remain unimplemented. No automatic remediation or workflow enforcement is included.

## Built-in timing

Use one small timing capability at owned lifecycle boundaries. Persist UTC timestamps for external correlation and monotonic elapsed durations for measurements within a process/clock domain. Define which work each interval includes before comparing it. A configured timeout is a separate execution policy; a measured duration must not silently become a new timeout.

| Boundary | Useful separation |
|---|---|
| Task/turn | Active execution, explicitly observed queue/pause/wait and end-to-end elapsed time; keep unmeasured human effort unknown. |
| Provider request | Client-observed request duration and dispatch/receive boundaries; server queue, prefill and decode remain unattributed unless actually supplied or instrumented. |
| Tool attempt | Validation/setup and execution where measured, terminal outcome, cancellation and unknown effects. Invalid invocations still contribute observed overhead. |
| Context/continuity | Context assembly, journal persistence, summarization, assessment/repair and compaction commit. Preserve request purpose. |
| Extensions and analysis | Hook/module contributions and observer/detector runtime, so observability overhead is visible. |

Store inclusive durations and parent/child relationships where known. Derive exclusive time from covered interval unions, not by subtracting overlapping child totals. Parallel task durations can legitimately exceed end-to-end elapsed time when summed. Identify the critical path only when causal/interval evidence supports it. Do not compare absolute monotonic values across restarts or hosts.

On failure/cancellation, record the elapsed observation and actual outcome. A process killed before a terminal observation leaves an incomplete interval; a recovery event is not its original completion time. Never add offline downtime to tool execution or fabricate a final duration. Report observed accumulated work and wall-clock lifecycle separately. Old timestamp-only journals remain labelled approximate.

Adopt minimal built-in timing alongside normal journal observations, with expensive sampling disabled. Detailed observation contracts are a following slice. Timers and optional consumers reuse versioned owning contracts; no separate profiler framework or tick-by-tick event flood is needed.

## Automatic bottleneck findings

A deterministic observer can rank observed contributions and recognize specific friction patterns. Initially report after a turn/task or verification run, using a committed evidence cutoff. Optional live notices for long-running work are a separate choice; an ongoing interval with no new event is not proof of a hung process.

Useful first patterns include repeated partial searches without observed progress, repeated stale/invalid edits, unusually frequent compaction, concentrated hook/persistence overhead, and provider waiting that dominates elapsed time. Repeated reads or polls may be legitimate. Missing progress evidence is not proof of no progress, and exhausted configured budgets are a diagnostic category rather than an automatic performance defect.

For each finding, show what was observed, contributing event/metric references, scope, policy revision and a suggested next investigation. Label phase concentration as an observation and a suspected bottleneck as an inference. Provider-dominated time alone cannot distinguish model computation, server queueing, networking or expected workload. No claim of root cause follows from a timer alone.

Do not invoke a model per tool call to grade performance. Keep expensive optional analysis isolated. Detection must not recursively observe its own output, change execution settings, retry uncertain actions, cancel work, select another model or create tool/completion/commit/merge gates.

## Regression comparison

Keep separate correctness and resource/performance regressions. A protected independent check that passed on the selected baseline and fails on the candidate demonstrates a behavior regression under those tested conditions, after accounting for intended expectation changes. A single slow model response usually establishes only an observation, not a stable performance regression or harness fault. Model-based judgments remain labelled fallible evaluation.

A comparison identifies baseline and candidate artifacts, metric/check definitions, input/corpus revisions, task class, relevant model/serving configuration, context/output sizes, cache state and environmental observations. Explicitly declare the factors intentionally varied. Candidate harness revision may be the experimental change; requiring every revision/hash to match would prevent the comparison itself. Different workspace/state paths also need not make equivalent configurations incomparable. Define a small validated semantic comparison profile while retaining original configuration references.

Keep cold/warm cache, shared-server contention and changed workload visible. Compare like-for-like groups or report insufficient comparability. Missing usage, cancelled/incomplete intervals and approximate versus monotonic durations need their own treatment. Do not silently exclude slow, failed or budget-exhausted attempts.

Correctness invariants and labelled positive/negative controls can support deterministic first checks. Performance policies can later use baseline distributions, absolute practical impact, relative change and uncertainty. Thresholds, evidence sufficiency and any persistence/hysteresis must come from measured variability and explicit policy; do not invent a universal percentage, sample count or score. A zero baseline requires absolute-difference treatment rather than an invalid ratio. Report insufficient evidence rather than forced pass/fail.

Baselines must be explicitly selected and versioned. Keep evidence cutoff, checks, configuration semantics and metric definitions immutable for a comparison. Do not silently promote the latest passing run or slide the baseline forward until a regression disappears. A new approved expectation can supersede a baseline while retaining the older result and rationale.

Repository regression checks can use the same evidence principles for protected tests, repeated repair work and cleanup conditions. Do not infer eligible garbage from file age or an unused-looking branch: ownership and purpose/end conditions remain necessary. These are advisory observations, not new automatic cleanup or Git gates.

## Findings, storage and presentation

Use small owned contracts for timer observations, comparison policy/baseline references and derived findings. Reuse existing source/event/configuration identities and keep raw facts in the authoritative journal. A finding references its evidence cutoff and detector/definition revisions, observed values and units, comparison eligibility, status and limitations. Suggested states distinguish observed pattern, suspected issue, regression warning, independently confirmed check failure and insufficient evidence. Exact schema fields remain draft.

Keep instrumentation, read-only projection, pattern detection, baseline comparison and presentation separate. The current Journal constructor is a writer/recovery path; observers must not instantiate it. Read complete records without mutation, preserve conflicting/partial-source diagnostics and avoid blocking an active writer. Optional detectors must remain off without loading dependencies or doing analysis; disabling them does not disable authoritative runtime history.

Recommend concise CLI/task-report findings first. Deduplicate continuing conditions, retain recurring episodes and report resolution only when new evidence establishes it. Baseline invalidation or missing samples is not recovery. Display links to evidence and the proposed investigation rather than flooding the agent context. A future GUI can consume the same findings; no new dashboard is required now.

## Acceptance direction and selected sequence

1. Agree duration boundaries, metric definitions and source/contract ownership. Establish a read-only report that leaves a closed journal byte-identical and tolerates an actively appended partial tail without recovery or writer locking.
2. Verify new timers through actual request/tool/turn consumers, including failures, cancellation, process death, restart, nested and overlapping intervals. Use deterministic clock fixtures for semantics and narrow real-boundary sanity checks; do not impose flaky arbitrary timing caps.
3. Prove first pattern detectors on known friction and unchanged/legitimate-repeat controls. Check repeated provider IDs, summary request purpose, missing usage, noise, disabled isolation, deduplication and observer overhead. Compaction costs remain part of total turn cost while also being separately attributed.
4. Verify baseline comparisons with intentionally varied factors, incompatible/missing data, cold/warm cache and a protected correctness check that passes on the baseline and fails on the candidate. Keep source/label/experiment errors separate from actual regressions.
5. Evaluate usefulness on new project work: findings must help locate and resolve a real problem with acceptable analysis/notification cost. Passing fixtures prove detector mechanics, not broad diagnostic benefit.

The accepted initial detection behavior is end-of-turn/after-check advisory reporting. The read-only scorecard prerequisite is complete. The proactive-compaction correction is delivered separately under IMP-0025 with bounded evidence; it adds no timers or detectors. The supervised-development increment now supplies request terminal observations, monotonic durations, deterministic findings and selected-baseline comparison. Live in-flight warnings, calibrated policy values and baseline promotion details remain later-stage choices. The v4 counting path does not implement a timer or detector.
