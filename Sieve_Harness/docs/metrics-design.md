# Repository and harness metrics proposal

Author: gpt-6.1-sol, on behalf of Owner/Author.

Status: Owner accepts the metric families and staged direction under BRN-0088/REQ-0021 and timer/detection direction under BRN-0089/REQ-0022. ARC-0010/0011 own those modular boundaries. The [standalone scorecard](observability-first-slice.md) under IMP-0022/TST-0009 is implemented and merged in PR 11; [acceptance](scorecard-acceptance.md) records its checks. The supervised-development increment subsequently delivered a bounded subset of monotonic timing, explicit request outcomes, native task/evaluation linkage and advisory findings; broader coverage remains staged. No collector, dashboard, exporter or enforcement is included. The objective remains independently verified useful work with understood time, resource use and intervention.

The delivered subset now includes report v2, request outcomes, monotonic observations, native task/evaluation linkage, count parity and optional advisory findings/comparisons under IMP-0030/0031. Wider repository-health/cleanup metrics, live notices, independent multi-agent lineage and calibrated performance-regression confidence remain staged. See [current acceptance](supervised-development-acceptance.md); the design below describes the full direction rather than claiming every family is implemented.

## Separate the measurement owners

Repository engineering measures how changes are researched, verified, reviewed, integrated and cleaned up. Git, PR/check records, canonical decisions and evaluation evidence remain its sources. Harness operations measure requests, tools, context, recovery and retained storage. Independent evaluation determines whether the produced work met acceptance and whether a harness change helped. A successful process exit, model answer or passing schema is not task acceptance.

The harness can record a verification assertion with its source and evaluator identity; it must not promote its own completion claim into original evidence. The same task can span multiple attempts/sessions, and one session can contain multiple tasks. Keep logical task outcomes separate from attempt outcomes and session closure.

## Agreed repository metric families

| Decision | Useful evidence and statistics |
|---|---|
| Are completed changes useful and stable? | Independently accepted work, first-pass acceptance, rework/reopened changes, observed regressions and recovery time. Tie acceptance to criteria and the artifact revision. |
| Where does delivery stall? | Work start, first reviewable result, verification/review wait, merge time and explicitly observed Owner/lead interventions. Do not infer active effort from wall-clock gaps. |
| Is delegation worthwhile? | Task class, initial brief, worker attempts, verified acceptance, lead review/repair effort, provider use and time to accepted result. Include failed runs and compare like-for-like tasks. |
| Is verification trustworthy? | Checks actually run, baseline/head, failures-before and passes-after, relevant live versus fixture evidence, flaky outcomes under unchanged inputs, escaped defects and unresolved acceptance criteria. Test count and coverage alone do not establish quality. |
| Are decisions evidence-backed? | Decision/source revisions, hypotheses versus measured results, contrary outcomes and unresolved uncertainty. Trace claims to evidence rather than assign a self-reported quality score. |
| Is cleanup timely? | Owned resource purpose, end condition, eligible resources removed, cleanup delay and documented active/retention exceptions. Check owned branches/worktrees/processes/scratch at lifecycle boundaries; do not sweep unrelated work or retained evidence. |

Use merge delivery measures for this source-run repository. Do not label merges as production deployments or copy deployment targets into a project without that lifecycle. No commit count, lines changed, agent activity or model confidence is a productivity target.

## Agreed harness metric families

| Area | Facts to retain or derive |
|---|---|
| Outcomes and failures | Started and terminal operations, explicit failure domain/reason, cancellation, timeout, budget exhaustion, interrupted/pending/unknown outcomes, verified acceptance assertions and their evidence. |
| Timing | UTC observation timestamps plus monotonic elapsed duration with explicit start/end boundaries for request, tool, turn, compaction and hooks. Separate model waiting, tool execution and harness overhead where instrumented. |
| Provider use | Raw reported usage, normalized input/output/cache/reasoning counts with availability and provider interpretation, configured/requested versus reported model identity, response outcome and serving/configuration revision where available. |
| Tools and friction | Tool/manifest/skill revisions, call and attempt identity, argument rejection, exit status, coverage/truncation, continuation, stale edit rejection, missing dependencies, repeated calls and their declared retry relationship. Repeated arguments alone do not prove a retry or wasted work. |
| Context and continuity | Exact serialized request bytes, separately identified token counts/estimates, context contribution by source class, configured reserves, compaction attempts/commits/failures, summary cost, retained source range, cache results and restart/unknown-action handling. |
| Compaction and guidance benefit | Independently labelled correction preservation, missing/incorrect claims, assessment false positives/negatives on adjudicated cases, and task outcomes against matched controls. Loaded guidance, a smaller summary or an assessor flag is not proof of benefit. |
| Delegation | Logical task/attempt, parent/child association, journal references, owned paths/workspace revision, model/configuration, worker result, lead acceptance/repair and scope observations. The external orchestrator must provide lineage it owns. |
| Storage and resources | Referenced versus unique retained artifact bytes, journal growth, missing artifacts and projection overhead. Optional local resource sampling can add CPU/RAM/GPU/VRAM/power observations with attribution and sampling limits. Shared-server resource use is not automatically per-task use. |

Keep time-to-first-token and decode throughput unavailable until measured at the appropriate client/server boundary. Current responses are buffered; completion tokens divided by total request time is only end-to-end throughput, including prefill/waiting, not decode speed. Currency cost needs an applicable price/receipt source and revision; local energy needs measurement or an explicitly labelled estimate. Tokens alone establish neither money saved nor Codex subscription savings.

## What the current implementation supports

The original inventory used revision `4642efa405e6c54120e25fb729ecc03cdea489d2`. The current boundary below includes the scorecard and provider-managed budgets merged at `6e24619ba145b5d8fcc2ad7f70c6fe34770f9e44`; the inventory itself was source review, not a product test. Acceptance reports own executed verification.

- `runtime.py` persists request/dispatch/response identity, raw usage, turn outcomes and tool attempt/result events. Incomplete journals can lack terminal events: mark unresolved operations unknown. `transcripts.py` already provides derived tool-call/attempt views.
- `journal.py` records UTC `recorded_at` before writing and fsync, plus sequence/provenance/source references. Event gaps are wall-clock approximations affected by persistence/scheduling/clock changes; they are not monotonic execution durations. Sequence determines journal order.
- `provider.py` retains reported usage; the implemented metrics-report v1 contract and `stats_projection.py` normalize supported counts with missing/invalid denominators without changing raw history. V3 also records response finish reason. Request-level failure/cancellation still lacks its own terminal event.
- Request composition and `compaction.py` retain source selection, exact request digests and compaction boundaries. Legacy v1/v2 use the serialized-byte estimator; v3 delegates capacity handling to service rejection; v4 adds validated preflight counting and bounded proactive behavior. The preliminary milestone audit identifies active single-task grouping and scorecard count-parity visibility as remaining gaps. The scorecard reports exact recorded request bytes, not an inferred model-token budget. [Budget semantics](provider-managed-budgets.md) distinguish the modes and actual compaction activation.
- `toolset.py` carries artifact identity, captured bytes, coverage, file/diff evidence and manifest revision into tool-result evidence. These support referenced artifact measures; unique on-disk storage still needs deduplication/inventory. No duplicate artifact event stream is justified merely for a counter.
- Explicit independently verified task outcomes, general parent/child task linkage, monotonic latency and host-resource attribution are not current runtime features. Provider usage after failed calls can be unknown even when computation occurred.

## Storage and schema boundary

Retain raw facts once in their owning journal or existing repository system. A schema-driven metrics view should reference those sources, not duplicate transcripts or become a second authority. Aggregates/indexes are versioned, rebuildable derived data; retained published experiment snapshots identify their source cutoff and definition revision.

The current Journal constructor takes a writer lock, opens append storage and can perform torn-tail recovery. A metrics reader must use a truly read-only path instead: observe complete source records at a declared cutoff, tolerate an active partial tail as incomplete evidence, and never repair, append or acquire the exclusive writer lock. Closed-journal read tests must prove source bytes and files remain unchanged.

Each metric definition needs its purpose, unit, population/denominator, start/end boundaries, aggregation and missing-data rules. An observation needs its source references, relevant revisions and basis: observed, provider-reported, estimated, evaluator-declared or unknown. Preserve raw provider fields while normalizing through a versioned mapping. Do not add cached input to input, or reasoning to output, unless that provider's semantics establish disjoint quantities.

Reuse existing event/source/configuration/tool contracts. Published contract revisions remain immutable; new observations use owned schema extensions. Keep evaluation assertions separate from execution observations. Proposed lineage identifies logical task, attempt and parent/child journal associations without pretending the current single-stream runtime implements an agent scheduler.

Keep private originals local until manual deletion, with credentials and machine identifiers excluded. Metrics do not require collecting reasoning text or copying prompt/file contents. Export only intentionally selected sanitized aggregates; no external upload is implied. Optional profiling/export must remain isolated and disabled without loading dependencies or doing work. Avoid task IDs, paths or prompt text as aggregate-label dimensions; retain them as private source links instead.

## Statistical interpretation and first increment

Always show attempted, verified, failed, cancelled, unresolved and excluded counts with the reporting cohort/window. A task that succeeds on retry contributes one eventual accepted task and multiple attempts; first-pass acceptance is separate. Resource use per accepted result includes its unsuccessful attempts. Unknown usage is not zero, and mixed usage coverage must be visible alongside totals.

Start with individual runs and sample counts. Use distributions/quantiles only with their sample size and method; do not turn tiny samples into stable tail-latency claims. Compare the same task classes and conditions, record exclusions, and preserve failed/budget-exhausted cases. Human/lead effort is explicitly captured or marked unmeasured. Do not install thresholds, rankings or workflow gates from this discussion.

The agreed scorecard families pair verified outcome with elapsed time, provider usage, tool failure/partial-coverage counts, intervention/rework and cleanup state. The implemented first slice reports existing journal evidence and explicitly lists unavailable timing/verification/intervention/lineage/cleanup measurements. The v4 proactive correction is implemented with bounded evidence. The proposed supervised-development milestone adds active single-task continuity, request terminal observations, monotonic timing and advisory findings under a separately reviewed scope. Resource profiling, detailed context attribution and exporters follow where they answer a demonstrated question.

Owner accepts folding built-in timers and advisory bottleneck/regression detection into the plan. [The separate design](timing-detection-design.md), BRN-0089/REQ-0022/ARC-0011/IMP-0021/TST-0008, retains the evidence, comparison and isolation requirements. Detailed thresholds and live-notification behavior remain later-stage choices; no automatic remediation or workflow gate is included.

## External reference check

Checked on 2026-12-12: [DORA's delivery metrics](https://dora.dev/guides/dora-metrics/) pair throughput with instability and stress application context; this proposal does not treat repository merges as their production deployment measure. [OpenTelemetry's current GenAI metric definitions](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/model/gen-ai/metrics.yaml) distinguish inference, tool and agent duration boundaries and remain marked development. They are useful mapping references for a later optional exporter, not a dependency or automatically adopted schema. The former OTel documentation location now directs readers to that repository.
