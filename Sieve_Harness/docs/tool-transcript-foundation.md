# Tools, transcripts and bucket alignment — draft

Author: gpt-6.1-sol, on behalf of Owner/Author.

Historical design discussion before BRN-0081. The original boundary and proposed responsibilities below describe that snapshot, not the current tool set. [Integrated runtime](integrated-runtime.md) and [acceptance](integrated-acceptance.md) document the implemented seven-tool/context increment; [project state](project-state.md) covers later v3 and scorecard work. Optional bucket/retrieval and broader multi-agent designs remain separate.

Status: discussion and design research for BRN-0076 and BRN-0077. This document maps proposed responsibilities and verification; it is not an approved API, a competing schema or a runtime implementation claim. The existing MVP remains unchanged.

The physical-storage suggestions below were agent-authored recommendations. Owner requested separate agent/tool transcripts and tool-owned history; this document is not an Owner decision to implement only logical views over one journal.

## Boundary at the historical discussion snapshot

The MVP exposes `read_file`, `write_file` and `run_command` through [tools.py](../sieve_harness/tools.py). Their arguments, configuration and journal payloads come from [runtime schema v1](../templates/schemas/runtime.schema.json). Registration and dispatch are hardcoded. Reads and results are bounded; writes replace whole files; commands run with host permissions. Separate search/edit tools, resumable command handles, tool-owned histories and diff capture are absent.

The [disposable-project trial](disposable-project-trial.md) recorded two unavailable `python` commands before recovery through `python3`. This is a concrete tool/environment usability problem, not proof that a new tool design improves general performance. Earlier UTF-8 truncation evidence also shows why actual byte-boundary behavior matters.

## Representative reference patterns

Primary documentation/source inspected on 2026-12-12. These are mutable upstream pages/branches, not pinned release attestations. No reference runtime was installed or benchmarked here.

| Reference | Observed pattern | Design implication to evaluate |
|---|---|---|
| [Claude Code tool reference](https://code.claude.com/docs/en/tools-reference) | Separate file reading, editing, discovery/search and command tools; additional tools can be supplied through MCP. | Give common operations clear semantics; keep extension discovery separate from the minimal runtime. |
| [Pi tool factories](https://raw.githubusercontent.com/badlogic/pi-mono/main/packages/coding-agent/src/core/tools/index.ts) | Default coding tools are read, bash, edit and write; read-only factories select read, grep, find and ls. | A small selected surface can coexist with a wider capability registry. Tool count alone does not establish quality. |
| [Codex command handler](https://raw.githubusercontent.com/openai/codex/main/codex-rs/core/src/tools/handlers/unified_exec/exec_command.rs) | Interactive execution can return a session handle; a separate one-shot form terminates on timeout/cancellation without resumability. | Distinguish execution lifetime and output retrieval from the initial call. Keep a simple foreground path. |
| [Aider edit formats](https://aider.chat/docs/more/edit-formats.html) | Whole-file, search/replace and diff representations are supported; the documentation describes model-dependent format suitability. | Keep editing implementations replaceable. Compare formats on the configured model before selecting defaults or claiming fewer failures. |

These references inform capability design, not adoption of their approval systems, model defaults, framework dependencies or complete tool rosters.

## One source system, different views

The proposed transcript hierarchy describes who invoked what. Bucket records describe meaning across those executions. Context composition decides which material a particular agent actually receives. These responsibilities share source identity but do not become one overloaded record.

| Layer | Ownership and relationship |
|---|---|
| Original events | The journal owner appends attributed conversation, invocation, execution and recovery facts. Original input and observed output retain identity, sequence and explicit capture coverage. |
| Agent transcript | Conversation and task execution view linking tool calls and child agents to detailed source records. A reference is not delivery of the referenced contents to a model. |
| Tool transcript | Detailed evidence for a call and its attempts: inputs, output, timing, cancellation, observed changes and artifacts. A persistent process/tool instance can span calls. |
| Bucket projection | Optional namespaced consumer interpreting sources across agent/tool streams, with producer/schema revision, scope, coverage, uncertainty and supersession. It does not rewrite the source. |
| Agent context | Budgeted selection of applicable instructions, source-linked records, summaries and recent complete exchanges; record the exact serialized provider request separately. |

Recommend a per-invocation evidence unit linked to a persistent instance when one exists. A tool definition, configured binding, live instance, logical call and execution attempt have different lifetimes and identities. Multiple agents can use one instance; its history then has cross-links rather than a fabricated single parent. Logical containment need not imply one physical file per call. Preserve one append owner per physical journal; tool modules emit through the public contract rather than writing journal internals.

Historical buckets remain optional: rules, goals/requirements, questions, decisions, commitments/tasks, actions, results/evidence, knowledge/facts, problems/corrections and current state. An event may support several bucket items; an item may cite several streams. Extracted decisions remain attributed interpretations. An explicit Owner-authored structured decision can itself be an original source; the storage category does not determine authority.

For example, a requested change links to a tool attempt and its captured diff, then to a test invocation and runner-specific findings. The action bucket references execution; the evidence bucket references actual test observations and the tested workspace revision when known. A later correction retains its own source and supersedes the applicable interpretation. Neither a successful write nor an agent's completion message proves the tests passed.

## Proposed tool capabilities

Names below describe capabilities, not finalized API spellings. Implementations remain replaceable modules.

| Capability | Agent-facing behavior to evaluate | Evidence and recovery requirements |
|---|---|---|
| Discover and search | File listing/globs and text search with useful locations, explicit scope, bounded pages and continuation. Avoid requiring knowledge of installed shell utilities for routine exploration. | Record search scope, result coverage and source revisions when available. Empty results differ from execution errors. |
| Read | Ranged reads with stable locations, encoding handling, truncation markers and a usable continuation path. | Distinguish captured content, model-visible selection and unavailable bytes. Do not silently omit the middle of a file. |
| Edit and write | Precise edits with unambiguous matching and stale-base detection; retain whole-file creation/replacement where appropriate. Return concise changed ranges. | Record intended versus observed changes and available before/after identities. Report ambiguity/conflicts without silent fuzzy application; multi-file partial effects remain explicit. |
| Execute and control | Foreground commands plus optional start/poll/cancel for longer work. Configured workspace execution profiles expose available runners, cwd and environment semantics. | Separate running, terminal failure, timeout, cancellation and unknown effects. Preserve output offsets/coverage and handles across calls; a recovered handle does not prove the process survived restart. |
| Inspect evidence | Retrieve output pages, diffs, artifacts and transcript details by source reference. Optional runner adapters derive test findings. | Tool success, exit status and parsed test verdict are distinct. Missing/redacted artifacts and uncertain workspace attribution remain visible. |
| Coordinate and extend | Foundations for agent delegation, questions, task state, web/browser, language services and external/MCP tools. Enable modules according to configured capability needs. | Preserve actor/stream/call identity and public version boundaries. Disabled modules do not import dependencies, start processes or appear as available tools. |

A shell remains useful for unmodeled operations. Purpose-built tools should remove common failure paths without making ordinary tasks require extra ceremony. Environment profiles should avoid executable guessing without hardcoding a language roster into the core. Consistent argument names, examples, error categories and result conventions reduce interface ambiguity; their practical benefit still requires evaluation.

Return compact actionable observations by default, with references for drilldown. Retain permitted detailed captured evidence separately from prompt limits; do not promise unlimited capture. Configured-credential exclusion, private retention and resource limits still apply. Retry guidance must distinguish safe reads/validation failures from uncertain side effects; never automatically rerun an unknown write or command outcome. Mutation preconditions protect data integrity without introducing approval gates.

## Schema ownership and future alignment

Reuse the existing source/event/coverage/actor/producer/span/checkpoint definitions rather than inventing parallel IDs in every tool or bucket. Published v1 stays immutable. New contract versions or separately owned namespaced schemas need explicit compatibility and migration rules; do not reinterpret retained v1 events as newly authored evidence.

| Contract responsibility | Proposed owned information and consumers |
|---|---|
| Tool registration/binding | Definition/version, authoritative argument/result schema references, implementation binding, validated configuration, declared effects and optional process lifetime. Provider adapters render the same definition into supported tool-call formats; unsupported capabilities produce useful errors. |
| Invocation/execution | Agent/run/turn and source correlation, call/attempt/instance identity, intent/start/progress/terminal states, timing, cancellation and outcome uncertainty. Journal, agent transcript and tool views share these facts. |
| Content/artifact/change | Typed captured content, digest of retained bytes, availability, redaction/truncation coverage, workspace/file revisions and observed change scope. Tool-specific payloads extend the common envelope. A workspace diff alone cannot establish which concurrent actor caused it. |
| Derived bucket record | Namespaced schema/producer/config revision, original source links, extraction coverage/checkpoint, evidence basis, scope, lifecycle and explicit supersession. Checkpoints can lag without blocking the agent loop. |
| Context selection | Selected record revisions/source ranges, exclusions and budget accounting, compaction boundaries and exact request composition. Resumption preserves source identity and never replays effects just to rebuild a view. |

Minimal templates should reference these authoritative contracts; they must not copy another definition of validity. A capability registry resolves implementations; schemas validate supported configuration and data rather than supplying executable behavior by themselves. Preserve observer versus result-provider separation in the existing [hook contract](hook-contract.md).

Compaction and restart consume the same references and complete call groups. Search indexes and bucket caches remain rebuildable projections. Passive test/evidence readers distinguish observations from inferred success. Future GUI drilldown resolves the same agent/call/artifact references rather than maintaining a separate progress history. Subagents and persistent sessions add streams and cross-links without forcing buckets or tool implementations into the core. Storage layout, synchronization and retention ownership remain explicit design choices under the [storage draft](storage-recovery-contract.md).

The [SemAtlas follow-up](sematlas-research.md) maps code identity, meaning search and compaction repair onto these boundaries. Code entity/location references differ from transcript occurrences. Typed relations can link decisions, tool evidence and affected code; retrieval supplies attributed candidates, while repair uses frozen original-source coverage and current supersession. A shared context composer prevents duplicate suggestions and records actual delivery. These are draft extension responsibilities, not implemented tools or an approved compatibility adapter.

## Historical proposed verification and next planning step

Compare the current three-tool baseline with a small candidate set on isolated projects using the same configured model/settings. Include unseen repairs, large and Unicode files, missing executables, ambiguous/stale edits, concurrent changes, long commands, cancellation and restart after uncertain effects. Independently verify task outcomes and record failed calls, corrective retries, lost work, context bytes/tokens where measured, latency and Owner interruptions. Validate evidence readers against known passing and failing outputs. No numerical improvement threshold or general benefit is established by this source review.

For every configurable capability, test changed valid data through the actual consumer and reject invalid data clearly. Verify disabled dependency/process isolation, preserved source links across tools/buckets/compaction and the exact subsequent provider request. Schema fixtures alone do not demonstrate working tools or useful memory.

Next: turn this map into a bounded proposed contract revision and acceptance cases, beginning with invocation/attempt/artifact identity plus search/read/edit ergonomics. Resolve persistent-instance ownership, concurrent diff attribution and capture/storage policy before approving affected runtime work. Keep graph states at draft/not started for these proposals; the twelve completed MVP groups remain historical implemented scope.
