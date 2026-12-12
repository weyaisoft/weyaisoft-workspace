# Integrated context and tools

Author: gpt-6.1-sol, on behalf of Owner/Author.

BRN-0081 approves IMP-0009–0011 and their staged checks. The source-run MVP remains compatible with configuration v1. Configuration v2 opts into the integrated boundary; optional code identity and bucket/retrieval engines remain unimplemented. This document describes behavior and limits; current verification results belong in the linked evidence records.

This is the v2 capability guide, not the sole current configuration entry point. [Runtime settings](runtime-settings.md) links all supported versions. V3 retains these integrated capabilities and changes budget/finish-reason handling as documented in [provider-managed budgets](provider-managed-budgets.md). Its nullable policies and service-driven compaction do not use the v2 byte estimator or example reserves below.

## Start

Copy [runtime-v2.example.json](../templates/runtime-v2.example.json) into private storage outside the workspace. Set the workspace, private state directory and existing local provider settings. Credentials stay in an environment variable or owner-only file. Start or resume with the existing CLI:

```sh
python3 -B -m sieve_harness --config PRIVATE_CONFIG
python3 -B -m sieve_harness --config PRIVATE_CONFIG --session SESSION_ID
```

The [v2 schema](../templates/schemas/runtime-v2.schema.json) references immutable [v1 definitions](../templates/schemas/runtime.schema.json) for existing envelopes, source references, hooks and shared settings. New payloads identify their own schema URI inside the retained v1 envelope. Unknown configuration versions fail explicitly. Configuration changes require restart; configured instruction contents are reread before requests. Old runtime binaries do not acquire support for new payloads by reading a newer configuration.

The example reuses the earlier live acceptance's 24000-unit serialized-byte context budget and the MVP's 4096-byte file/capture budgets. Its 1024-byte inline output is a bounded quarter-page experiment, not a measured universal optimum. The 100-file search cap bounds this small-project example; change it for the workspace and inspect reported coverage. Limits are explicit validated settings rather than hidden generator defaults. Estimated budget units are not model tokens or capacity attestations.

The retained demonstration is started with `python3 -B -m sieve_harness --config ~/.local/state/sieve-harness/integrated/latest-runtime.json`. The live runner generates this private configuration with state and credentials outside its synthetic workspace. Current results, failed attempts and limits are in [integrated acceptance](integrated-acceptance.md).

## Source context

`continuity.instructions` declares trusted roots, optional `AGENTS.md` discovery and explicit sources/imports. Relative paths resolve against the workspace. Sources outside the configured roots fail; imports are explicit paths in configuration, not automatic instructions parsed from arbitrary tool text. Configured optional missing sources produce a diagnostic; missing required sources fail the request. Credentials are redacted before snapshots or requests are persisted.

Discovery starts at configured ancestor roots and follows known workspace paths. Root guidance precedes more specific guidance; explicit configured sources follow discovery. Original current Owner input takes precedence over repository guidance. Source order, scope, content revision and the exact loaded text are retained. Plain tool-read content does not grant itself instruction authority. Natural-language conditions remain instructions for the model, not compiled policy.

Path and tool applicability select source context before model requests. A newly read path becomes known after the model selects that read; relevant guidance is delivered in the next request. Guidance found during an already selected edit cannot retroactively influence that edit. The harness does not veto or rewrite it. Read before mutating to give the model a chance to apply discovered scope. Shell commands remain opaque, so their arbitrary path references cannot guarantee advance scope discovery.

`continuity.records` starts with explicit source-backed records. Each record contains an identity, exact supported text, source path and SHA-256, scope, applicability and explicit supersession. Stale source digests and unsupported text fail clearly. Current applicable records are composed independently of lossy summaries. This is not an automatic rule extractor or bucket engine. Sources keep their authority and lineage; freshness or repetition cannot make a derived claim original evidence.

Each turn request records its context epoch, selected source events, content digests and serialized body digest. The existing dispatch digest separately records what was sent. Source selection, actual delivery and correct resulting behavior are different observations.

## Tool modules and retained evidence

Each registered tool owns `manifest.json`, `SKILL.md` and an implementation entrypoint under [tool_modules](../sieve_harness/tool_modules). These small maintained manifests/skills are the reusable scaffolds for another tool. Copy a fitting pair, assign its identity/revision and schema references, and implement its execution boundary; do not copy schema definitions into prose. [ToolCatalog](../sieve_harness/catalog.py) validates metadata and renders the provider signatures from those same schema references. Manifest and skill revisions must agree.

Metadata is loaded as data. Tool implementations import only on an enabled invocation. `inspect_tool` without a name lists enabled capabilities; a name returns the full manifest and skill, including unavailable tools. Disabled metadata inspection does not import implementations or resolve their dependencies. Inspection is optional, with no compulsory skill call before ordinary tool use.

Each manifest references the common outcome envelope and its own JSON content schema; both are validated through actual execution. Provider descriptions include configured runner names without exposing private argument vectors. Loaded source citations are distinguished from real workspace paths so a citation does not invite a nonexistent file read.

| Tool | Behavior |
|---|---|
| `read_file` | Bounded UTF-8 page, raw file SHA-256 and continuation offset. Offsets address the redacted UTF-8 snapshot. Continuation requires the prior digest; stale revisions fail. |
| `write_file` | Deliberate create/whole-file replacement within the configured write budget. Retains observed before/after digests and a bounded redacted diff. |
| `edit_file` | One unique exact replacement with a required current digest. Rejects stale/ambiguous edits before replacement; stages the new file then rechecks before rename. |
| `search_files` | Path glob and optional literal content search, with bounded file count/content and explicit partial coverage. |
| `run_command` | A shell command or exactly one configured runner; observed process status and exit code, bounded captured output and private output artifact. |
| `inspect_tool` | Progressive manifest/skill discovery from the same registered metadata used by provider rendering. |
| `read_artifact` | Bounded pages of retained redacted evidence with digest validation and explicit missing/corrupt outcomes. |

Command runner bindings are argument vectors in private configuration. Shell execution still has host permissions. A failed exit is not transport failure, and completion does not prove a test passed. Timed-out/cancelled commands may have effects. The existing process-group cleanup and non-replay behavior remain.

`transcripts.tool_history(journal)` derives agent/call/attempt views from the authoritative event journal. It links ordered execution events and output/change artifacts without a physical file per call. Artifacts live inside the owner-only private session directory and remain until manual deletion. Output beyond a capture cap is unavailable, even if the captured artifact can be paged. A bounded diff is an observation, not proof that one actor caused every change. No automatic whole-repository snapshots are taken.

V2 assigns a distinct harness call identity when the provider repeats an earlier identity, retaining the original provider identity in response alias metadata. Tool intentions link their originating response and results link their attempt. Restart matches unfinished calls in message order, so an earlier completed result cannot hide a later uncertain action.

## Transcript delivery and remaining gaps

The current implementation uses logical agent/call/attempt views over one journal with referenced artifact storage. That arrangement originated in the agent-authored design; no identified Owner statement selected it as the required physical architecture. Owner requested separate agent/tool transcripts with tool-owned history, diffs, timestamps and invocation links. The implemented views do not establish fulfillment of that ownership and separation requirement.

| Discussed behavior | Actual consumer and coverage |
|---|---|
| Agent history links tool work | Runtime events correlate responses, calls and attempts; requests/results retain original event references and UTC timestamps. Reused provider call IDs receive distinct harness identities. |
| Tool-specific detailed history | `transcripts.tool_history()` reconstructs logical calls and attempts with outcome, event references and evidence. It is a Python projection requiring a journal object, not a general agent-facing history lookup tool or an independent tool journal. |
| Observed changes and detailed output | Edit/write modules retain before/after hashes and captured redacted diffs; read/command modules retain captured output artifacts. `read_artifact` retrieves retained pages by identity. Capture coverage is explicit; unavailable bytes cannot be recovered by paging. |
| Timing | V5 operation events reference call/attempt identities; report v2 exposes their monotonic intervals and coverage. The older tool-history projection does not materialize those timing fields itself. |
| Per-tool guidance | Each builtin owns a manifest, skill and implementation binding. `inspect_tool` delivers metadata/guidance on demand without importing disabled implementations. Natural skill use and general friction benefit remain unproven. |
| Persistent/shared instances | Commands record an invocation instance identity, but there are no start/poll/cancel handles, cross-call persistent command history or multi-agent shared-instance streams. |
| Buckets, identity and retrieval | These remain optional draft consumers. Existing tool evidence is not an implementation of bucket extraction, SemAtlas identity or semantic search. |

The remaining gaps are recorded rather than labelled complete by the bounded seven-tool implementation. First reconcile the separate agent/tool transcript ownership, history and lifecycle contract with the Owner requirement; then evaluate storage and access choices explicitly. Adding only a lookup must not be assumed to fulfill that requirement. The Owner-authorized follow-up first measures the existing tools on matched real project work, including whether exposing the already implemented search tool reduces discovery friction.

## Compaction assessment and repair

Current instructions, explicit records and recent complete exchanges stay outside the rewritten summary. Preparation freezes the older source cutoff. New accepted input and loaded source revisions are reconciled before commit and the next request. Summaries never update original instruction/decision sources. Existing failed/cancelled preparation keeps the previous context; the request continues only if it fits, otherwise exhaustion is explicit.

`continuity.assessment.enabled` explicitly enables the replaceable local semantic assessor. The example leaves it disabled pending evidence for a default. It runs once per candidate/source/checker/configuration revision at compaction, not before every tool call. Disabled assessment does not import its implementation or consume model calls. It uses the configured summary provider, or the active local provider, without cloud fallback.

Assessment resolves original Owner/tool/configured-source occurrences through request/summary lineage. Repeated generated claims are not independent corroboration. Findings must identify an exact original-source substring and, when applicable, an exact conflicting summary substring. Unsupported findings reject preparation. Supported conflicts remove the identified derived phrase and add source-linked earlier text; uncertain findings stay labelled. Later explicit input still supersedes those earlier sources. Cache entries are retained in the journal and invalidated by source, summary, checker or configuration changes.

The local assessor requests JSON object output and receives a fully resolved schema from the authoritative definition. A configured provider can also request `response_format: {"type": "json_object"}` for ordinary turns. Unsupported or malformed structured output remains an explicit provider/validation failure; JSON mode is not a guarantee of schema adherence and does not enable a permissive parser or automatic retry.

Exact source support does not prove a model's semantic interpretation. An assessor can miss a contradiction, falsely flag a paraphrase or choose an older source incorrectly. Unchanged controls and independent resulting behavior must be checked. Failed enabled assessment cannot silently certify a candidate; it retains prior context, continuing only if it fits. There is no mandatory approval, tool veto or completion gate.

## Verification and remaining limits

```sh
PYTHONPATH=tests python3 -B -m unittest test_integrated.IntegratedTests.test_scoped_source_delivery_changes_and_original_input test_integrated.IntegratedTests.test_reused_provider_call_id_keeps_distinct_unknown_attempt -f
python3 -B tests/live_integrated.py --report docs/integrated-live-results.json --author EXECUTING_MODEL
```

The [predeclared evaluation](../tests/fixtures/integrated-evaluation.json) compares baseline, added tools, optional guidance and integrated source context on two coding tasks with protected independent checks. Controlled summary corruption enters through a real external hook; the assessor and subsequent decisions use the real local model. Disabled and unchanged controls remain visible. The runner retains private journals/configurations and publishes only scoped aggregate evidence validated by its [owned schema](../templates/schemas/integrated-evaluation.schema.json).

The terminal has one active turn; this is not a multi-agent/background worker implementation. Precise editing does not provide atomic compare-and-swap against arbitrary external writers: a writer can race the final rename. Source discovery is limited to known paths and trusted roots, search coverage is bounded, and model instructions are not enforcement. There are no persistent process handles, language parsers, automatic bucket extraction, retrieval engines, cloud services or GUI implementation in this increment. Benefit and defaults require evidence beyond successful schemas or fixture delivery.
