# Milestone audit map: supervised local development

Worker contribution: configured local development model, on behalf of Owner/Author. Lead review and additions: gpt-6.1-sol, on behalf of Owner/Author.

Status: Stage 1 working artifact for the approved milestone (BRN-0094/REQ-0026/ARC-0015; IMP-0027–0032, TST-0012–0014) in [supervised-development-milestone.md](supervised-development-milestone.md). Owner approved the reviewed proposal at PR 15 head `a3b4edd62aae35f50e80ea2675b64212fb012d65`. This map is a source inspection at the current project base after PR 15; it is not a test run, a conformance certification or an implementation.

## Lead review and snapshot boundary

The following inventory describes monorepo base `5dc51913182586b66a31f3fde0adce0b3ca3bf56`, before the milestone implementation. Its missing/partial classifications are baseline findings, not current runtime claims. The lead reviewed the owned definitions, scope, procedure links and finite backlog. A fresh isolated consumer inventory opened and closed runtime examples v1–v5 and resolved all seven tool bindings for v2–v5 without provider calls. Three preparation checks validate the added schemas/examples and structural Journal boundary. Current source-run results and remaining qualification work are maintained in [supervised development acceptance](supervised-development-acceptance.md).

The real worker contract contribution also passed a protected external check against its original unmodified worktree. An initial checker invocation failed because its source import path was missing; that evaluator setup was corrected and both outcomes retained. The worker did not run those checks or complete an independent review. Initial source inventories are not evidence that agents always follow rules or that all broader PRD promises are implemented.

## Evidence classes used below

- **Source inspection (this session):** direct reads of the listed files at the current base. Claims here describe present code/contracts, not executed behavior.
- **Historical acceptance:** recorded results in [proactive-compaction.md](proactive-compaction.md), [scorecard-acceptance.md](scorecard-acceptance.md), [provider-managed-budgets.md](provider-managed-budgets.md), [integrated-acceptance.md](integrated-acceptance.md), [mvp-acceptance.md](mvp-acceptance.md), [monorepo-rules.md](monorepo-rules.md) and [root-unification-acceptance.md](root-unification-acceptance.md). These are earlier observations, not fresh results.
- **Unverified:** anything not covered by the two classes above, including future agent adherence, full-window reliability and general benefit.

## Rules and workflow alignment (REQ-0005/0006/0011/0012/0019)

| Rule surface | Producer/owner | Consumer/check | Classification |
|---|---|---|---|
| Shared monorepo policy | root `AGENTS.md`, shared skills, `docs/agent-workflow.md`, `docs/publication.md` | project `AGENTS.md` imports root; [monorepo-rules.md](monorepo-rules.md) crosswalk | Implemented (presence). Historical TST-0005/TST-0007 checks passed; future adherence unverified. |
| Project-specific requirements | project `AGENTS.md` (scope, delegation, privacy, retention, next-action rule) | this session's brief and repo docs; restored continuation rule recorded in project state | Implemented (presence). The restored BRN-0066/REQ-0012 wording is present in project AGENTS.md. |
| Canonical planning workflow | `PRD/README.md`, shared `records.py`/validators (`docs/planning-migration.json` records exact tool revisions) | editor validates before writing; `--root .` scoping | Implemented. Record/revision validation is historical evidence, not re-run here. |
| Skill procedures | root `.agents/skills/*` | referenced by AGENTS.md tables; no enforcement hook | Implemented as guidance only. Loading is not proven by presence. |

No rule/contract defect was found in this inspection beyond the gaps below; the lead resolves any scope questions.

## Contract → template → consumer → check map

| Surface | Owned definition | Template/example | Producer | Consumer | Existing check (historical) | Classification |
|---|---|---|---|---|---|---|
| Runtime config v1 | `templates/schemas/runtime.schema.json` (`urn:sieve-harness:runtime:1`) | `templates/runtime.example.json` | `contracts.load_config` (version gate 1–4, cross-field, provider URL, credential, hook, summarizer checks) | `Runtime.open`, `Journal`, `tools.Tools` | MVP acceptance; loader checks in documentation audit | Implemented; published revision immutable. |
| Runtime config v2 | `runtime-v2.schema.json` | `runtime-v2.example.json` | same loader | `WorkspaceTools`, `SourceContext`, assessment, hooks | integrated acceptance (70-test suite, historical) | Implemented. |
| Runtime config v3 | `runtime-v3.schema.json` | `runtime-v3.example.json` | same loader | nullable provider policies, `finish_reason`, budget/restored payloads | provider-managed-budgets acceptance (10+18 checks, historical) | Implemented. |
| Runtime config v4 | `runtime-v4.schema.json` (`count_payload`, `comparison_payload`, counted `budget_payload`) | `runtime-v4.example.json` | same loader; headroom<window check | `context_budget.measure`, `runtime.request` count comparison, `compaction.model_summary` packing | proactive acceptance (49 scoped checks, historical) | Implemented. |
| Tool manifests/skills | `runtime-v2.schema.json#/$defs/manifest` | `sieve_harness/tool_modules/read_file/manifest.json` + `SKILL.md` (revision-binding string checked) | `ToolCatalog` (identity, skill revision, per-version argument schema) | `WorkspaceTools.execute` validates arguments/content/outcome; evidence in `tool_result_payload` | integrated acceptance (historical) | Implemented. Seven modules per project state; this session inspected `read_file` only. |
| Journal events | `runtime.schema.json#/$defs/event` + versioned payload schemas | — | `Journal.append` (writer lock, seq, recovery boundary, redaction) | `Runtime.open` replay; `stats_reader.read_session` | scorecard acceptance (read-only, byte-identical sources, historical) | Implemented. |
| Scorecard report | `templates/schemas/metrics-report.schema.json` (`urn:sieve-harness:metrics-report:1`) | `templates/metrics-report.example.json` | `stats_projection.build_report` (validates against contract) | `sieve_harness.stats` CLI text/JSON | scorecard acceptance (23+10 checks, nine retained sessions, historical) | Implemented for v1 scope. |
| Summarizer draft | `summarizer.schema.json` (`urn:sieve-harness:summarizer:draft:1`) | referenced by config `summarizer` | config validation | `compaction.summary_body` prompt policy; hook proposal correlation | MVP/integrated checks (historical) | Implemented as draft contract; opaque refs are lookup keys, not proof of fidelity. |
| Live progress | `live-progress.schema.json` (v2), `harness-graph.schema.json` (v1) | `docs/progress/graph.json` | record projection service | browser view | twelve projection/HTTP checks (historical) | Implemented; visual layout not re-inspected. |
| Milestone additive contracts (operation terminals, timing, report v2, task/attempt/handoff/evaluation/baseline packets) | none yet | none yet | — | — | — | **Missing** (Stage 2, IMP-0028). Published v1–v4 and report v1 stay immutable. |

## Requirement-area classification

| Area | Current source evidence | Classification |
|---|---|---|
| Loop, tools, journal, restart | `runtime.py` (turn loop, unknown-outcome recovery on resume, call-ID aliasing), `journal.py`, `toolset.py`, `catalog.py` | Implemented with historical bounded evidence; task-scoped scenarios still need Stage 6 qualification. |
| Proactive counted compaction (v4) | `runtime.prepare` measures before dispatch; `compaction.compact` packs fitting summary sources, atomic commit, failure/cancellation preserves prior context; `context_budget.measure` emits `runtime.context.counted`; `runtime.request` emits `runtime.context.count_compared` (matched/mismatch/missing) and invalidates the counter on mismatch | Implemented (IMP-0025/0026, historical 49 checks). |
| **Active-task compaction** | `compaction.compact` computes `starts` of user-role messages and returns `False` when `len(starts) <= recent_turns`; boundaries are user-turn starts only. A single-prompt worker with many completed tool cycles has no eligible older user turn, so `prepare` reaches `ContextExhausted` instead of compacting. The milestone's planning control confirmed this early return. | **Missing** (Stage 3, IMP-0029). Finite fix: group completed assistant/tool exchanges inside the active user task, keep current instructions/corrections and recent complete work, never split pending call/result groups, preserve transaction/restart semantics. |
| Request terminal outcomes | `runtime.request` emits requested/dispatched/responded only; provider failure, cancellation and interruption produce no request-level terminal event (turn-level `runtime.turn.failed/cancelled` exist). `stats_reader` explicitly does not infer failure from a missing response. | **Missing** (Stage 4, IMP-0030). |
| Monotonic phase durations | No timer observations exist; report v1 `unavailable` const lists `monotonic_durations`, `task_acceptance`, `intervention_effort`, `task_lineage`, `cleanup`. Design in [timing-detection-design.md](timing-detection-design.md). | **Missing** (Stage 4). |
| **Count-parity report visibility** | `runtime.context.count_compared` events are journaled and validated by `stats_reader._validate` (COUNTED bindings), but `stats_projection.build_report` has no branch for them; report v1 has no count/comparison fields. Count mismatches and count-call overhead are therefore absent from the scorecard. | **Missing** (Stage 4). Finite fix: a new report revision (report v1 immutable) exposing comparison statuses and count-call observations, reusing the maintained source/usage definitions and the existing reader. |
| Advisory diagnostics / baseline comparison | Design only in [timing-detection-design.md](timing-detection-design.md); no detector or comparator code. | **Missing** (Stage 5, IMP-0031); optional consumers must stay disabled without imports/calls. |
| Development delegation packets | `cli.py` supports `--config/--session/--prompt` only; no task/attempt/parent/acceptance packet, no scheduler. Procedure in [local-delegation.md](local-delegation.md); pilot evidence in [local-delegation-acceptance.md](local-delegation-acceptance.md). | **Partial**: monitored single-worker operation is demonstrated; repeatable task→attempt→journal→artifact→evaluation→decision lineage is **missing** (Stage 5). |
| Broader promises (IMP-0001, TST-0001/0002/0006, IMP-0012/0013) | Draft records; independent streams, broad extraction, identity/retrieval engines, general semantic benefit. | **Deferred/out of milestone** per the milestone scope boundary; existing seams remain. |

## Finite milestone backlog (approved scope only)

1. **Stage 1 (IMP-0027, this task):** this map; lead resolves requirements, exceptions and scope; correct any factual drift found. No unreviewed requirement is marked complete.
2. **Stage 2 (IMP-0028):** additive owned contracts and minimal templates for operation terminal/timing observations, report v2 fields, task-brief/handoff/evaluation/selected-baseline packets; define active-task grouping compatibility. Valid and invalid examples exercised through real consumers; published revisions unchanged.
3. **Stage 3 (IMP-0029):** active-task compaction grouping as a pure planner plus integration at request/history/commit boundaries; repeated compaction, restart, failed/cancelled summaries and exhaustion exercised; one-prompt multi-tool work compacts before dispatch and still acts on the current correction.
4. **Stage 4 (IMP-0030):** explicit request/operation failure/cancellation/unknown terminals; monotonic durations with clock domains and purpose identity; report revision surfacing durations, coverage, count mismatches and missing data; deterministic clock and real-boundary controls; reader stays read-only.
5. **Stage 5 (IMP-0031):** validated task/attempt/worker-result/independent-evaluation packets around the existing CLI/journal; visible status, explicit blocker/cancellation; optional deterministic pattern and selected-baseline comparison consumers, disabled by default.
6. **Stage 6 (IMP-0032):** scoped synthetic/HTTP controls, bounded live continuity scenarios and representative real tasks; protected independent checks; canonical graph/docs updated; PR/merge/cleanup.

Verification for each stage follows the scoped plan (TST-0012–0014); no full monorepo suite is requested by this map.

## Unverified items

- No tests, loaders, CLI commands or live-model behavior were executed for this map; all "implemented" classifications rest on source inspection plus historical acceptance records.
- The exact identity of the executing worker model is not asserted here; attribution follows the project convention for the actual executing model.
- Full-window reliability, general semantic preservation, subscription savings, agent adherence to rules and diagnostic benefit remain unproven, as recorded in the milestone and acceptance documents.
- The seven-tool manifest inventory and the fourteen-schema count come from project-state/milestone prose, not a fresh enumeration in this session; only `read_file` was inspected directly.
