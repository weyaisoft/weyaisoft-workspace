# Approved milestone implementation interfaces

Author: gpt-6.1-sol, on behalf of Owner/Author.

These engineering interfaces implement the approved REQ-0026/ARC-0015 scope. Published v1–v4 and report v1 remain unchanged. The owning schemas define data validity; this document defines behavior and delegated ownership.

## Active-task grouping

Add a pure `sieve_harness/exchanges.py` function `plan_compaction(messages, recent_exchanges)` returning `None` when no completed exchange can be removed, otherwise `{older_indices, retained_indices, source_groups}`. Index lists refer to the original input; the function neither mutates messages nor reads files, imports runtime/provider code or performs I/O.

All user messages remain verbatim in the v5 projection, preserving the original task and later corrections. Current configured instructions/sources are composed separately as before. Existing derived system summaries are eligible source material, never original authority. Keeping original user input is deliberately conservative: if it alone cannot fit, report exhaustion rather than guess which instructions are disposable. No model-output or request-count cap is added.

A complete exchange is either an assistant text answer without tool calls, or one assistant call message together with all matching tool results. User input can appear between those results and remains pinned. Keep the configured most recent complete exchanges verbatim; preserve all incomplete groups and orphan tool messages. Never move one result away from its call. Reject duplicate/ambiguous call/result identity rather than invent a pairing. Earlier derived summary material joins older source only when at least one completed exchange is actually removed. `source_groups` contains complete ordered index groups for fitting summary requests; user messages are not included in those groups. The union of older and retained indices covers input exactly, without overlap.

V5 replaces the legacy user-turn retention field with explicit `context.recent_exchanges` (positive integer). Its meaning is retained complete assistant/tool exchanges, not a product capacity or generation limit. V1–v4 retain their existing `recent_turns` behavior. The v5 minimal example uses one retained exchange as an explicit demonstration setting; real profiles choose their retention policy. A larger value must affect the actual grouping consumer. Pending work and original user instructions are retained independently of that setting.

Runtime integration uses grouped source references, includes appended input after awaits and checks the exact candidate before the synchronous commit/history replacement. Summary packing consumes complete `source_groups`, carrying derived text without intermediate active-context commits. Existing failure/cancellation/restoration behavior remains.

## Additive runtime and observation contracts

Runtime v5 reuses v4 provider/tool/hook/continuity/summarizer definitions. Its context replaces `recent_turns` with `recent_exchanges`; other v4 fields retain their definitions. Add required `observability` with booleans `timing` and `diagnostics`. The minimal example enables timing and disables diagnostics; defaults are explicit data rather than hidden environment policy. Diagnostics are advisory end-of-turn/after-check consumers, not execution policy. Disabled timing/diagnostics must not import their capability modules or perform work.

Use `urn:sieve-harness:observations:1` for:

- `operation_started`: operation_id, parent_operation_id (nullable), clock_domain, kind, purpose (nullable), started_ns and references (closed object of optional request_id, attempt_id, call_id, compaction_id, hook_id). Kind is turn, provider_request, token_count, tool_attempt, context, compaction, assessment or hook.
- `operation_finished`: operation_id, clock_domain, ended_ns, elapsed_ns, status (completed, failed, cancelled, timeout or unknown), error_code (nullable safe code). Never persist exception text in these structural observations.
- `request_finished`: request_id, purpose (turn/summary/assessment), status (completed/failed/cancelled), phase (before_dispatch/dispatched/response_received), error_code (nullable). Provider output reporting length is a failed incomplete request, not successful accepted output.

Nanoseconds are nonnegative integer observations. Duration uses a monotonic clock within one process/domain. Start/finish record overhead boundaries are documented by the timing implementation. Telemetry appends do not invoke hook observers recursively. A killed operation has no terminal and stays unknown; recovery never invents its elapsed time.

## Reusable development packets

Use `urn:sieve-harness:development:1` with minimal templates and these definitions:

- `task`: schema_version=1, task_id, attempt_id, parent_task_id (nullable), title, prompt, workspace, base_revision, owned_paths (nonempty), allowed_effects (read/write), config_ref, checks (check_id and command argv), cleanup_conditions (strings). Mutable actual values remain private. Commands are lead-owned verification bindings, not worker command permission.
- `handoff`: schema_version=1, task_id, attempt_id, session_id, base_revision, status (completed/failed/cancelled/blocked), changed_paths, summary, limitations and optional artifact_revision. Native completion binds the artifact digest to the same observed snapshot as changed_paths. Older unbound packets remain readable but cannot certify new native acceptance. This is an agent claim plus observed workspace evidence, not independent acceptance.
- `evaluation`: schema_version=1, task_id, attempt_id, evaluator, artifact_revision, assertions (check_id, outcome pass/fail/unknown, evidence_ref, evaluator_revision), accepted (boolean), interventions (strings), active_effort_seconds (number or null), and optional structural binding_rejections. Acceptance requires at least one assertion, every assertion pass and no binding rejection; unknown never becomes pass. The native consumer checks current artifact/base/branch identity. Evidence_ref identifies an externally retained verification artifact, not copied worker content.
- `baseline`: schema_version=1, baseline_id, task_class, artifact_revision, report_ref, evaluation_ref, comparison_profile (model, serving_revision nullable, input_revision, check_revision, cache_state), varied_factors (strings). Baseline selection is explicit and immutable per comparison.

Reports and packet consumers validate these definitions. A generic generator, rule expression language and internal multi-agent scheduler are unnecessary.

## Timing helper and report boundaries

`sieve_harness/timing.py` owns a small synchronous context manager around real awaited work, using an injected clock for deterministic tests, a process-local clock-domain identity and parent operation context. Its sink is the authoritative journal append boundary; it does not dispatch tools, call models or recursively notify hook observers. Returned operation state allows actual tool result status to determine the terminal outcome even when execution returns a failure rather than raising. Exceptions propagate.

A new report revision reuses existing report/source/usage definitions and adds operations/request outcomes, durations with coverage, counts/comparison trust observations and optional task/evaluation links. The v1 output mode stays readable and versioned. Parent/child interval unions determine exclusive coverage; do not subtract overlapping totals. Model waiting is client elapsed time, never automatically server decode time. Missing and conflicting observations are explicit.

Optional deterministic diagnostics consume validated report/evaluation/baseline data and return evidence-linked advisory findings or insufficient evidence. Rank measured phase contribution and describe repeated partial/invalid/stale outcomes without arbitrary count/latency thresholds or inferring wasted effort. Comparisons preserve selected baseline identity, declared varied factors, missing/noisy evidence and correctness assertions. They never retry, tune, switch providers, promote baselines or create a workflow gate.
