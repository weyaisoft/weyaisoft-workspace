# Integrated harness design — proposal

Author: gpt-6.1-sol, on behalf of Owner/Author.

Status: BRN-0081 approves IMP-0009–0011 and their staged TST-0006 checks against the reviewed REQ-0018 and ARC-0007. IMP-0012–0013 remain draft optional engines. BRN-0079 records the integrated direction and BRN-0080 requires per-tool manifests and skills. Existing MVP evidence retains its bounded scope. This document explains the agreed design; machine-readable contracts remain owned by versioned schemas, not by examples in this document.

The single-journal/logical-view storage arrangement below originated in the agent-authored proposal, introduced by commits ccb76b552 and a401141c2. Owner requested separate agent and tool transcripts with tool-owned history and linked evidence. There is no identified Owner statement selecting this physical storage arrangement. Broad first-increment approval must not be presented as Owner authorship of that decision or proof that the separate-transcript requirement is fulfilled. The current implementation is evidence of a storage choice, not settlement of that requirement.

## Product objective and evidence

Help an agent complete real work with fewer avoidable tool failures, less irrelevant context and fewer Owner interventions, while preserving applicable instructions and corrections across restart and compaction. Keep the implementation small enough to inspect, replace and evaluate. Schema driven, modular, togglable and extensible apply where they create a useful boundary; they do not require a framework around every function.

The proposed differentiator is a traceable context loop: establish source and applicability, select the right material, verify actual delivery, observe resulting work, and repair continuity from original evidence. Advanced capabilities consume that same foundation instead of inventing separate memory, policy and evidence systems. Frontier-level quality is an objective to demonstrate through comparative results; market novelty or general superiority is not established by this proposal.

| Evidence available now | What it establishes | What remains unproven |
|---|---|---|
| [MVP acceptance](mvp-acceptance.md) | A working local terminal/model/tool loop, private journal, recovery, hooks and bounded compaction/request-delivery cases. | General coding reliability and semantic corruption detection. |
| [Fresh project trial](disposable-project-trial.md) | Independent final task checks passed; two unavailable-command attempts exposed environment friction. | Fewer failures with proposed tools. |
| [Historical repair research](compaction-research.md) | Selected controlled cases changed subsequent behavior and preserved deliberate newer instructions. | Natural-error frequency, broad semantic fidelity and benefit in this new implementation. |
| [SemAtlas research](sematlas-research.md) | Source boundaries, identity/retrieval mechanisms and historical evaluations are inspectable. | General task benefit from identity or meaning search; current reference tests were not rerun. |
| This design and canonical validation | Responsibilities, sequencing and acceptance are reviewable. | Working new schemas, modules, consumers or performance improvements. |

## Boundaries and dependency direction

The small kernel owns the agent loop, append owner, correlation/recovery, cancellation and budgeted request composition. It does not own bucket-specific interpretation, language parsing, semantic ranking or repository enforcement. Implement related capabilities as ordinary modules first; separate processes or packages are justified by an actual isolation, dependency or deployment need.

| Component | Owns | Must not do |
|---|---|---|
| Source journal and artifact access | Attributed occurrences, ordered streams, content coverage, call/attempt references and retained evidence access. | Treat a summary as original input or a diff as proof of which concurrent actor caused it. |
| Instruction resolver | Configured instruction sources, loaded revisions, scope, precedence and applicability. | Infer authority from a tool result's wording or silently convert every prose sentence into executable policy. |
| Context composer | One ordered selection, budget decisions, deduplication and exact provider-request manifest. | Let hooks append untracked independent context or claim a reference alone delivered its contents. |
| Tool service | Validated contracts, real operations, concise results and detailed execution evidence. | Own the agent's decisions, hide partial effects or automatically retry uncertain mutations. |
| Continuity and repair | Frozen compaction inputs, candidate validation, source-backed corrections and atomic/reconstructible context replacement. | Rewrite original history, certify unchecked semantics or restore an obsolete decision over later input. |
| Optional consumers | Bucket extraction, code identity, retrieval, test parsing, assessments and GUI projections. | Become dependencies of the basic loop, silently promote guesses or block work because their indexes lag. |

Consumers receive immutable source views and submit typed observations/proposals through public interfaces. The kernel validates and records accepted results. A result provider is selected explicitly; observers cannot become providers by returning extra text. Reuse the existing internal/external hook boundary, extending capability contracts only where required. Avoid a generic workflow engine, universal generator, graph database or distributed event system in the first increment.

## Source, meaning and authority

Keep source occurrences, code entities and derived records distinct. An agent transcript links calls and child streams; a per-call tool view links attempts and detailed evidence. A persistent process has an instance identity across calls. The agent proposed logical views over the existing journal and a referenced artifact store, and implemented that initial arrangement. Tool transcript ownership, independent history and the appropriate physical storage architecture still require reconciliation against the Owner requirement. Multiple agents sharing an instance create cross-links, not an invented single-parent history.

Buckets remain optional namespaced views of sources, not a mandatory ten-bucket core. A source can support several records; a record can cite several sources. Explicit Owner-authored structured records can be original sources. Automatically extracted records remain attributed interpretations with coverage and uncertainty. A tool observation can establish an observed exit code; an agent's explanation of that code is a different claim.

An instruction's authority comes from its trusted input/configuration boundary and scope, following applicable instruction precedence. Freshness, retrieval score, number of repetitions and surviving code lines cannot grant authority. Later explicit corrections supersede earlier interpretations within their scope. Ambiguous relationships remain candidates without requiring Owner confirmation for every routine record.

All summary-derived and extraction-derived content retains its lineage through subsequent extraction, search, repair and compaction. Repetition must not upgrade provenance. If a model repeats a corrupt summary claim, that repetition is not independent corroboration. A repair supplies the original supported content and identifies the superseded summary claim; it does not declare every other summary sentence correct.

## When context is supplied

Lifecycle names below describe semantics, not frozen event spellings. Context reaches a model through the composer at a request boundary; hook execution is not itself proof of delivery.

| Moment | Required behavior | Timing and friction boundary |
|---|---|---|
| Session start/resume | Restore pending work and unknown outcomes; resolve configured instructions; identify active context and consumer checkpoints. | No automatic uncertain-effect replay and no required Owner recap. Index refresh can lag. |
| Owner input/request | Record original input before interpretation, apply explicit newer corrections and select current task/instructions. | Use known sources directly even when buckets have not caught up. Do not trigger a model extractor for every trivial event. |
| Before each model request | Compose applicable instructions, active source-backed context, complete recent exchanges and scoped optional suggestions. Record exact serialized delivery. | Relevant mandatory instructions/current corrections precede optional search suggestions; account for the full request budget. |
| Read/search result | Include concise observations, source/content revision and relevant scoped instruction/history references resolved for the discovered files. | This is an early opportunity to inform the next edit decision without a separate mandatory lookup. |
| Before tool execution | Validate arguments and mutation preconditions, record intent and correlate execution. Observe newly discovered scope. | Guidance discovered only now cannot be claimed to have influenced the already chosen call. Queue it for the next request; do not silently rewrite arguments or introduce a policy veto. Path-specific guidance should normally arrive through discovery/read context before selection. |
| After tool/failure | Record actual result, effects/coverage and artifacts; update cheap source references; expose actionable recovery and relevant new context on the next request. | Distinguish transport success, process exit and parsed test verdict. Optional readers can process asynchronously. |
| Compaction prepare/commit | Freeze a source cutoff and active revisions, generate/check a candidate, merge applicable source-backed repair and rebuild context. | Preserve current instructions/new input outside the rewritten summary. Failed work retains the previous context; if that cannot fit, report exhaustion. |
| Stop/end | Record unfinished/finished state, flush known evidence and preserve pending consumer work. | No new completion gate or compulsory judge; background results are delivered only at a later real request. Cancellation must remain responsive. |

Instruction sources are validated configuration over supported resolver implementations: project/user instruction files, imported documents and explicit structured records. Define supported file conventions and precedence; do not assume the Claude-specific loader covers every host. Snapshot the content actually loaded, exclude credentials, distinguish a missing optional source from an invalid required source and surface stale/conflicting input. `rules.json` can hold explicit applicability/configuration for supported capabilities. Executable policy enforcement is a separately approved optional direction, not inferred from instruction inventory.

Proposed initial resolver choices: discover `AGENTS.md` from configured trusted instruction roots down to the active workspace/path, with explicitly configured user sources and imports. Support other filename conventions through resolver configuration rather than duplicating loaders. Within higher-priority runtime requirements, explicit current Owner direction supersedes repository guidance; nearer scoped files specialize broader guidance where no explicit higher-priority instruction forbids it. Preserve the ordered source chain and expose unresolved conflicts. Imported text inherits its declared source scope and cannot grant itself higher authority. Normal tool-read content does not automatically become a loaded instruction. Do not follow imports outside configured trusted roots silently.

For structured applicability, begin with configured lifecycle, path and tool-capability matches. Preserve natural-language conditions for the agent to interpret rather than claiming a complete prose-to-policy compiler. A derived rule inventory cites the source document and revision; authored applicability configuration is separate from that inventory. The first current-context surface contains explicit configured source-backed records plus current original input, with text/source, scope, revision and supersession. Automatically proposed additions remain derived candidates with their exact supporting spans; no per-record approval ceremony is required or implied. Broader autonomous extraction is a later module.

Deduplicate by source/record revision, scope and active context epoch, accounting for actual delivered content. Repeated context can be necessary after compaction or when a record changes. A session-wide 'already shown' flag is insufficient. Optional context has bounded allocation and explicit omission/coverage; pinning all history defeats compaction. If required current context alone cannot fit, report that condition rather than silently discarding it.

## Compaction protection and repair

The first slice must exercise repair end to end; it cannot leave correctness to a future semantic index. Preserve the existing failure/cancellation/no-replay behavior throughout.

1. Freeze original source ranges, current instruction/record revisions, summary lineage and the retained complete recent exchanges. Maintain later accepted input separately using sequence/cause identity.
2. Produce a summary with the configured local model through the replaceable summarizer. Summaries remain attributed derived context, never writes into original decisions or instruction sources.
3. Validate transaction identity, references, source coverage, required exact structured values, tool pairing and request budget. Structural failure rejects the candidate. Explicit source-backed task fields and corrections are composed independently so their contents do not depend on a lossy rewrite.
4. An enabled replaceable semantic assessor can report dropped/changed/reversed/resurrected meaning with source references, uncertainty and checker/config revision. Its silence is not a guarantee. Candidate repairs use exact supported sources; uncertain suggestions remain labelled. Do not infer a definitive replacement from the highest-ranking search hit.
5. Reconcile against later explicit changes before commit and again at the next request. Cache assessments by summary identity, source snapshot and checker/config revisions. Commit the accepted summary and applicable correction transaction without deleting either the original source or previous context.
6. On checker/provider failure, retain the prior committed context; continue only if it fits. If an assessor is disabled by configuration, keep structural checks, provenance and current-source composition; clearly report that semantic coverage is disabled. A confident source-backed conflict must not be concealed by selecting another configuration path.
7. Inspect the exact subsequent provider request and independently check behavior. A journaled correction, delivered correction and correct resulting action are separate evidence.

This protects against treating corruption as authoritative data and provides repair mechanisms. It cannot guarantee that a language model never believes or acts on a wrong sentence. Measure such failures and preserve source-backed recovery instead of promising perfect semantic detection.

## Schemas, modules and switches

Inspect and reuse [runtime v1](../templates/schemas/runtime.schema.json), [hook contracts](hook-contract.md), [source contracts](transcript-contract.md) and maintained templates. Published v1 remains immutable. Prepare extension seams for modern capabilities early; implement detailed fields only when their first consumer and compatibility behavior are defined.

| Contract family | Initial ownership and evolution |
|---|---|
| Sources/events/content | Reuse occurrence, actor, producer, coverage, span and checkpoint definitions; add artifact and logical-view references through owned versioned extensions. |
| Instructions/context | Source revision/scope/applicability, selection reason, active context epoch, exact rendered content and delivery manifest. Resolver code implements supported behavior; configuration chooses among it. |
| Tools | Per-tool manifest and skill references, registration/binding, authoritative arguments/results, effects, call/attempt/instance, output pages and mutation preconditions. Provider adapters and discovery render the same capability definition. |
| Records/relations | Namespaced record revision, original sources, derivation, coverage, lifecycle/supersession and typed code/change links. Code identity and semantic similarity are different relations. |
| Summaries/assessments | Candidate/source/transaction identity, supported findings, correction proposal, uncertainty, configuration and commit/delivery state. |

Configuration values must take effect through real consumers. Reject invalid combinations clearly. Templates scaffold registrations and records while referencing authoritative definitions. Derived types/validators/documentation use the same definitions when introduced. Arbitrary model rosters, hardcoded producer choices and cosmetic schema wrappers do not satisfy the design.

Keep source identity, honest outcomes, cancellation and unknown-effect non-replay as kernel guarantees. Toggle supported instruction sources, individual tools, compaction, semantic assessment, extractors, code indexing, search, background enrichment and external integrations independently where semantics permit. Compaction off retains the history and reports exhaustion at the budget. Disabling a tool blocks new calls but retains old evidence; disabling a consumer retains its checkpoints/data without loading its dependencies or claiming freshness. Restart reconstructs views without replaying operations.

Begin with static configured module bindings and one explicitly selected provider per capability. Shared schema ownership does not require dynamically loading every helper. Enabled integration dependencies are declared and replaceable; disabled ones do not import, launch, resolve missing dependencies or consume model calls. Longer-lived workers, streaming, subagents, browser/MCP tools and richer modalities have extension seams but no automatic implementation mandate in this increment.

## Tool manifests and skills

Every registered tool, including builtins, owns a versioned agent-readable manifest and a tool-specific skill. Begin with one manifest and one small skill document per tool in its module; reuse maintained templates. The shell tool owns its interface, not a new manifest for every command it can run. Simple tools can have short skills; complex tools can link focused procedures without introducing an obligatory multi-step workflow.

The manifest states identity/version, purpose, capability boundaries, supported operations, input/result schema references, declared effects, scope, dependencies, configuration references, output/continuation behavior, cancellation/lifetime semantics, known limitations and skill/document references. Keep credentials and machine-specific bindings in private runtime configuration. Side-effect declarations describe intended behavior and do not establish a sandbox or prove an observed effect.

The skill explains when to use the tool, common recipes and examples, efficient combinations, error recovery, safe versus uncertain retries and relevant limitations. It references authoritative schemas and shared conventions; it does not copy parameter definitions or create another source of defaults. Version it with the manifest and validate examples through the actual tool consumer. File format can use a small skill header plus ordinary Markdown; a general documentation engine is unnecessary.

Agent discovery exposes concise enabled-tool descriptions and schema-rendered call signatures. Agents can inspect a tool's full manifest and skill on demand. Tool descriptions, discovery responses and skill references resolve the same manifest revision; incompatible or stale bindings are explicit errors. Cache loaded guidance by revision and track actual context delivery. Do not dump every skill into every request or require a skill invocation before each use. Guidance is made available early enough to inform tool choice; recoverable errors can reference the relevant procedure.

Disabled-tool metadata may be inspected as unavailable without importing its implementation, resolving dependencies or launching it. It is not advertised as callable. External manifests/skills retain their configured trust/source boundary and cannot raise their own authority or enable themselves. Verify tool invocation, schema rendering, skill examples, changed configuration, metadata-only inspection and disabled isolation separately. Measure whether discovery and skills improve actual use rather than counting manifest reads as benefit.

## Smallest useful implementation sequence

BRN-0081 approves the first three increments and their verification. Their bounded implementation is recorded in [integrated acceptance](integrated-acceptance.md). IMP-0012 and IMP-0013 remain draft optional runtime scope.

| Work | Concrete increment | Exit evidence |
|---|---|---|
| IMP-0009 | Owned contract revision, compatibility fixtures and minimal templates, including per-tool manifests and skills; prepare later code/retrieval references without implementing their engines. | Valid/invalid records and configuration, retained v1 readability, manifest/schema consistency and explicit unsupported-version outcomes. |
| IMP-0010 | One source/context/continuity slice: scoped instruction resolver, logical agent/tool evidence views, source-backed current context, shared composer and summary repair. Use configured explicit records and direct original input first; broad automatic bucket extraction is unnecessary for this slice. | Real local-model task survives seeded summary corruption, restart and a newer correction; exact request inspection, quiet unchanged control, failure/cancellation/exhaustion and no uncertain replay. |
| IMP-0011 | Improve search, ranged read and precise edit usability, per-tool manifest/skill discovery, captured artifacts and workspace runner configuration. Retain shell and whole-file writing. Add process handles only when measured long-command cases justify them. | Independent tasks, executable skill examples, metadata-only disabled inspection, stale/ambiguous edit rejection, output continuation and accurate partial effects; comparison against current tools. |
| IMP-0012 | Optional code identity and typed decision/change links through public contracts. Start with a bounded parser/language surface, explicit unsupported coverage and correction history. | Moves, copies/splits, same-name replacements, worktrees and unknown attribution; independent task benefit separated from identity accuracy. |
| IMP-0013 | Optional selective bucket extraction and cross-source retrieval, with background model descriptions only if they add measured value. | Source lineage, stale-index reporting, disabled isolation, unseen retrieval/task comparison and full context-cost accounting. |

Each increment leaves a runnable kernel and names its limitations. Advance from correctness to benefit measurements without interpreting inconclusive results as success. Foundations for later features are explicit; expensive engines and broad interpretation are deferred. Features can remain available as optional experiments when useful behavior is demonstrated without enough evidence for a default.

## Evaluation and adoption

TST-0006 specifies one staged evaluation suite rather than separate incomparable success stories. Use the retained MVP as baseline, the same configured model/settings and isolated projects with protected independent checks. Compare each increment, then the combined configuration, with disabled-feature controls. Include multiple predeclared tasks/seeds appropriate to variability; freeze acceptance/scoring before running rather than choosing favorable cases afterwards. No universal numerical threshold is invented here.

Required cases include unchanged and corrupted summaries, exact values and semantic reversals, newer explicit instructions during compaction, unread input/lagging buckets, derived text repeated as a claim, resumed unknown actions, stale/missing artifacts, scoped instruction conflicts, late tool context, concurrent edits, Unicode/large reads, malformed hooks and disabled dependencies. Validate evaluators against known passing/failing outputs. Report delivery and resulting behavior separately.

Measure independent task correctness, false/missed repairs, violation of current instructions, failed calls, avoidable retries, repeated/irrelevant context, context volume, elapsed latency, extra model calls and Owner interventions. Preserve raw private evidence and publish only sanitized scoped results. Attribute a benefit to a feature only when the comparison isolates it; historical reference results and successful schema fixtures are separate evidence categories.

Accept an implementation increment only with its correctness cases and no regression in the existing exercised boundaries. Recommend new defaults only when predeclared held-out comparisons show useful improvements with acceptable observed context, latency and interaction costs. Mixed or inconclusive outcomes remain explicit and prompt a smaller design or an optional setting, not weaker checks. Required reliability behavior such as honest source lineage does not depend on a speed win.

## Decisions to review before runtime implementation

The approved first scope is IMP-0009 and IMP-0010, followed by measured tool improvements in IMP-0011. The following table records agent-proposed implementation choices; it does not establish Owner selection of the transcript storage architecture:

| Area | Proposed first implementation |
|---|---|
| Instructions | Configured trusted roots, scoped `AGENTS.md`, explicit imports and structured applicability. Record loaded content and precedence; tool-read text is not automatically an instruction. |
| Current context | Explicit source-backed records and original current input. Keep later corrections outside rewritten summaries; do not require an automatic bucket extractor. |
| Transcript hierarchy | The initial implementation uses logical agent/call/attempt views and referenced captured artifacts. This was agent-proposed. Reconcile separate tool-owned histories and lifecycle requirements before choosing further storage or treating this arrangement as sufficient. |
| Tool metadata | Prepare a manifest and skill for each existing builtin, referencing its current schemas. Check bindings, provider rendering and examples before adding search/edit capabilities. Agent-facing on-demand discovery follows in IMP-0011 without a mandatory pre-use skill call. |
| Repair | Verify exact structured facts independently of summarization, then exercise an explicitly enabled local semantic assessor on seeded corruption and unchanged controls. Assess once per compaction/source/configuration revision, not before every tool call. Uncertain findings remain labelled. |
| Failure and switches | A failed enabled assessment cannot silently certify a candidate. Keep the previous context and continue if it fits; otherwise report exhaustion. An explicitly disabled assessor leaves source composition and structural checks active. Compare the integrated configuration with the unchanged MVP before recommending a new default. |
| Capture budgets | Reuse current configured capture limits for the first views and mark all omitted content. Additional artifact retention needs an explicit validated budget and consumer measurements; do not imply unbounded capture or invent a universal size default. |

BRN-0081 authorizes this set and its correctness/comparison checks together. Broad extraction, code-identity or retrieval engines, enforcement, new remote services and GUI implementation remain outside that scope. Detailed code parsers, retrieval ranking and worker choices remain phased without reopening the kernel boundaries. The live graph distinguishes the verified bounded work from draft optional engines; schema preparation alone never establishes a working runtime.
