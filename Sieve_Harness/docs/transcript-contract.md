# Native transcript contract — draft

Author: GPT-6.1 Sol, on behalf of Owner/Author.

Status: broader design proposal with an implemented MVP subset. The authoritative v1 runtime schema and actual writer/reader boundaries are documented in [the MVP guide](mvp.md), with [bounded acceptance evidence](mvp-acceptance.md). BRN-0072 approves that subset, not every field or future behavior below. Research basis: [compaction-research.md](compaction-research.md). No private transcript examples are included.

The active schema/template engineering policy requires one authoritative machine-readable definition for each owned contract, reuse of applicable existing contracts/templates, and actual-consumer checks. The approved MVP now consumes the runtime schema. This broader draft does not independently authorize additional APIs or a generator.

## Purpose

Own one authoritative append-only event journal. Human-readable transcripts, provider requests, buckets and search indexes are versioned projections of it. Native format ownership removes avoidable host-shape ambiguity; it does not make semantic extraction or summarization infallible.

The ten historical memory buckets and twelve current agent-needs areas are different concepts. Neither becomes a fixed set of journal fields. Modules consume shared source identity and publish their own namespaced projections.

## Common event envelope

Proposed native required fields below. Names are provisional until contract approval; identity and meaning must then be stable across consumers.

| Field | Meaning and invariant |
|---|---|
| `schema_version` | Major journal-envelope version; migration produces a new representation without rewriting original evidence. |
| `event_type`, `event_version` | Explicit event kind and payload-contract version. Reserved runtime namespace; addon namespaces remain separate. Never classify a native event by prose or serialized substring. |
| `event_id` | Stable unique occurrence identity, independent of text, classification and timestamp. A duplicate ID with different content is a conflict, not a repeat to merge. |
| `journal_id`, `session_id`, `stream_id` | Journal identity, continuing session identity and independently ordered conversation/agent stream. Resumption keeps them; fork/reset events describe what changes. |
| `seq` | Strictly increasing order within the stream, assigned by its serialized writer. No claim of global causal order across agents or imported journals. |
| `recorded_at` | Observation time. Source/emission time may also be retained; neither controls replay order. |
| `producer` | Emitting component kind, opaque identity and version: runtime, adapter, tool or addon. This is distinct from the speaker. |
| `actor` | Actual attributed origin kind and opaque identity: Owner, agent, tool, harness, peer/external source or unknown. The trusted input adapter supplies native origin metadata; text cannot grant itself authority. |
| `provenance` | Native, imported or derived; source references and how attribution was established. Unknown/inferred origin remains explicit. A provider role of user is not evidence of human authorship. |
| `causes` | Zero or more preceding causal references. Cross-stream references include journal/stream identity; stream sequence alone is insufficient. |
| `payload` | Versioned event-specific body. Unknown addon content is retained with explicit coverage diagnostics rather than silently reclassified as conversation. |

Contextual IDs are required on the event families that use them, not populated with guessed values on every line: `run_id`, `turn_id`, `message_id`, `part_id`, `tool_call_id`, `attempt_id`, `job_id`, `request_id`, `context_epoch_id`, `compaction_id` and `workspace_ref`. A run is an execution invocation; a turn names its explicit trigger and lifecycle. A context epoch changes when the retained context is replaced/reset. Exact conditions need conformance cases before freezing names.

## Content and source references

Content is ordered typed parts with stable part IDs. Text is exact captured UTF-8; images/audio/files and large outputs use artifact references with media type, byte length, digest, availability and complete/redacted/truncated status. Reference hashes detect corruption, not author authenticity. Sharing a content blob never merges two occurrences.

Provider-exposed auxiliary/reasoning content, if retained, has a separate typed part/channel; it is not the final answer or original Owner evidence. No reader contract depends on access to hidden internal reasoning.

A source span names journal/stream/event, part, captured-content digest and half-open UTF-8 byte range. A whole-event reference is allowed when no span is available. Redaction or normalization records a transformation and changes the referenced content version; it cannot continue to claim byte-for-byte fidelity to unavailable original text. Missing/expired artifacts and shortened output remain explicit gaps.

Human-entered text, quoted/pasted/imported blocks, attachments, peer messages and generated notices should be separate parts where the input surface actually knows the boundary. When it does not, capture origin as known and passage attribution as unknown; no schema can reliably detect every paste or determine intent. Derived interpretations may annotate spans later with their own producer/version and evidence; they do not rewrite captured input.

## Event families and required information

| Family | Information to capture |
|---|---|
| Session/stream/run lifecycle | Start, resume, explicit turn trigger, end, stop/cancel request and outcome. A fork records the parent stream and inherited prefix/context reference. Do not mix another agent's lines into the main stream. |
| Message and stream lifecycle | Acceptance/queue entry, delivery/dequeue, chunk/checkpoint and terminal committed/interrupted state. Stable message and part IDs, chunk order and the original input event prevent a queued message from becoming a second human utterance. Model role/channel is separate metadata. |
| Tool lifecycle | Requested intent, started execution, output/progress, terminal result and unknown outcome. Logical call ID and execution attempt ID are distinct; background jobs retain their job ID. Keep original structured arguments/tool-definition revision and workspace/environment references. |
| Tool result | Matched call/attempt, complete or partial output/artifacts, status, exit code/signal where applicable and completion coverage. A transport success or exit zero does not mean tests passed. Runner-specific evidence is a separate attributed projection. |
| Instruction/config snapshots | Actual loaded instruction content/reference, digest, scope, effective boundary and precedence origin; tool-schema/provider capability/config revisions, excluding credentials. Record changes explicitly. A pasted document does not thereby become an applicable instruction. |
| Provider request/response | Request ID, chosen runtime model/provider metadata, adapter/config revision, token estimate method and observed usage. Request composition references exact ordered instructions, summary, tail and resolved injected content, plus relevant transformations. Keep dispatch attempts, response receipt and uncertainty distinct. |
| Compaction lifecycle | Requested/prepared/committed/aborted outcome, transaction ID, stream/context epoch, immutable source cutoff, prior/new summary references, retained boundary and budget measurements. Optional module failures are observations, not veto events. |
| Derived records and assessments | Namespaced consumer output with source spans, projection/extractor version, coverage checkpoint, evidence basis, uncertainty, scope and lifecycle relations. These events cannot turn an agent claim or summary into an original Owner decision. |

The runtime emits the facts its existing capabilities produce. The format reserving a family does not require shipping every feature, multimodal tool, reader or background-agent workflow in v1. Optional feature removal does not stop the base journal or agent loop.

## Parser, writer and recovery invariants

- UTF-8 JSON objects, one newline-terminated event per physical line; escaped embedded newlines. Reject duplicate keys, invalid IDs and unsupported major semantics. Readers buffer a partial final line and never advance past it. Malformed interior records and missing referenced content are visible integrity failures, not successful skips.
- Serialize each physical journal's writes through one owner, assigning each stream's sequence without concurrent line interleaving. Define acknowledged-append durability and writer ownership explicitly. An external tool intent is recorded before execution; a crash between action and result is an uncertain side effect, never permission to repeat it automatically.
- Reconcile source events as processed, explicitly set aside, unsupported or malformed; partial tail is separate. Count logical message/chunk units separately. A bucket item may cite several events and an event may support several bucket items; bucket counts must not masquerade as source-accounting totals.
- A consumer checkpoint includes journal/stream identity and last completed sequence/event, with consumer/projection version. Byte offsets are an optimization tied to a known journal, not source identity. Preserve tool-call lookup across checkpoints or resolve its referenced intent. Unknown auxiliary kinds can be retained and counted; an unknown kind required for context reconstruction cannot be treated as a verified replay.
- Retries/re-delivery are idempotent by occurrence identity. Two identical messages or commands are still distinct events. Parser upgrades rebuild a new projection intentionally, without treating old sources as newly authored input or repeating external actions.
- Approved retention policy (BRN-0070/REQ-0015): keep private transcripts locally outside Git until manual deletion, without automatic expiry, and exclude configured credentials from persisted content. Never log authentication headers or credential configuration. Storage permissions, durable acknowledgment, deletion/export mechanisms and broader arbitrary input/output secret handling remain draft in [storage-recovery-contract.md](storage-recovery-contract.md). No raw history is published by this draft.

## Compaction contract

1. Freeze a source cutoff and context/input snapshot. Include relevant original input not yet processed by bucket readers; those readers are optional and may lag. New input remains durably queued/in the recent tail, with stop signals still effective.
2. Build from current applicable instructions, source-linked summaries and complete recent tool groups. Reserve output/tool-result room using configured limits and measured/estimated token accounting. Large inputs need a bounded strategy; advertised capacity is not demonstrated capacity.

   BRN-0071/REQ-0016 approve the configured local-model default behind a replaceable summarizer. Its [draft schema and template](summarizer-contract.md) separate candidate, failure and cancellation outcomes. Failed summarization keeps the previous context; continue only if the recomputed prior request fits, otherwise report exhaustion without silently dropping history or switching to a metered provider.
3. A candidate records summary content identity separately from rendering/wrappers, original source ranges, the previous summary, generator/config identity and the proposed kept boundary. Repeated compaction retains original provenance instead of promoting a prior rewrite to original evidence.
4. Validate references, coverage, tool pairing and request size. Semantic loss/change assessment is optional, replaceable and explicitly fallible. Protect relevant exact values as source-backed material; do not require every historical rejected term in every summary. No warning does not prove all meaning survived.
5. Append a durable commit and advance the context projection atomically or reconstructibly. Keep prior history and active context on failure. Use transaction IDs and sequence cutoffs, not clocks or similarity, to identify the right compaction.
6. Cache repair assessments by compaction/summary/source snapshot and checker/config revisions. Before delivery, account for later supersession or withdrawal. Never restore an older decision over newer explicit input. Summary repair and bookkeeping cannot impose approval holds or tool vetoes.
7. Record what was selected and actually serialized into each provider request. A source ID or local artifact path alone is not delivery. Dispatch/response observations do not establish task adherence; evaluate resulting behavior separately.

## Memory-bucket coverage

| Historical bucket | Native support and boundary |
|---|---|
| Rules | Applicable instruction snapshots, scope, precedence and revisions; conversational interpretations remain distinguishable. |
| Goals/requirements | Original input spans and explicit task/config artifacts; extracted goal/lifecycle status is attributed derived data. |
| Questions | Message/turn identity and source-linked answer relations; wording alone does not establish an answered state. |
| Decisions | Actor and passage provenance, original choice/reason text and explicit later source references; supersession, rejection and delegated authority remain scoped interpretations unless explicitly recorded by a trusted surface. |
| Commitments/tasks | Source-linked work records, actual execution/artifact/evidence references and status observations; an assistant's completion claim is not completion evidence. |
| Actions | Separate logical requests, execution attempts and actual start/outcome observations. Preserve repeated executions. |
| Results/evidence | Call/attempt correlation, output coverage, runner observations, workspace/artifact revision when known and uncertainty when not known. |
| Knowledge/facts | Sources distinguish an observation, an inference, a quoted external claim and an unsupported assertion. |
| Problems/corrections | Failure/cancel/interruption events and later correction sources, with scope and resolved/withdrawn state; a lesson is not automatically a new blocking task. |
| Current state | Rebuild from source-linked projections at known checkpoints; no extra generated summary is authoritative by itself. |

The twelve agent-needs areas use the same primitives: intent and planning use task/source references; discovery and tools use execution/artifact observations; continuity/recovery use journal/context identities; testing/evaluation/evidence/diagnosis use versioned check/assessment sources; authority uses origin and stop events; resource fit uses capability and usage metadata. No fixed reader roster is required.

## Avoiding later rewrites

**Capture now:** native provenance, sequence/causal identity, complete/partial coverage, stable messages/tool attempts, instruction revisions, source references and explicit compaction identities. Missing historical origin or execution identity cannot be backfilled reliably.

**Keep extension seams now:** namespaced event contracts, normalized source views, source span lookup, per-consumer checkpoints, artifact access, context composition and append/subscription APIs. Prepare shared contracts for established relevant harness capabilities even when their runtime implementation is phased. Internal module and external script hook bindings, invocation and outcome schemas belong in this preparation; see [hook-contract.md](hook-contract.md). Consumers must declare supported versions and report unknowns. No addon writes journal internals directly.

**Phase runtime implementations:** bucket-specific extraction, semantic repair evaluators, indexes, richer artifact/change capture, external hook runners, multimodal support, cross-agent coordination and signing/replication. Phase execution independently of preparing necessary shared contracts and irreversible source capture. Full per-tool filesystem snapshots and mandatory model judges are not necessary to preserve the seam.

Rebuild useful Sieve capabilities as native Sieve_Harness modules consuming this reader contract. Existing Sieve projects supply reference behavior, research and failure cases; no Sieve_Core compatibility adapter is planned. Use a fixture corpus covering known host failures to verify native readers without inheriting Claude-specific parsing heuristics.

## Proof required before implementation claims

Draft conformance cases: backwards clocks; identical messages; mixed provenance; queued human input and background notices; split UTF-8 streams; results arriving after a reader checkpoint; repeated/retried calls; background completion; unknown event versions; missing/redacted artifacts; partial tails and interior corruption; crash before/after compaction commit; repeated resume with decorated summaries; unread input and a newer explicit correction during compaction; independent agent streams; and zero/disabled addons.

Broader evaluation should compare actual request composition and unseen behavioral cases against a disabled baseline, recording context size, calls, latency and friction. Historical reference tests do not establish native-reader correctness. The MVP has implemented both hook modes, v1 schema fields, private JSONL recovery and a local summarizer with estimated budgeting; see its guide for exact limits. The full matrix above and general comparative benefit remain unverified.
