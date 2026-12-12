# SemAtlas, retrieval and compaction repair

Author: gpt-6.1-sol, on behalf of Owner/Author.

Status: source research and draft integration recommendations, 2026-12-12; BRN-0078. No reference-project files, runtime features or schemas were changed. Runtime adoption and the API remain unapproved.

## Inspected implementation

The local Sieve_Core source is the monorepo snapshot at `714f9b4fa56cc0847bca981a70150224beb3ae3b`, with Sieve_Core Git tree `3181b7f740f0a831bb8d9971ec03268a52929594`. This follow-up inspects the TypeScript rebuild and its meaning extension directly. Original Python experiments are historical references already covered by [the feature audit](feature-audit.md) and [compaction research](compaction-research.md); they were not rerun here.

| Component | Actual implementation and boundary |
|---|---|
| Code identity | [atlas/index.ts](../../Sieve_Core/packages/core/src/atlas/index.ts) exposes the public interface. [identity.ts](../../Sieve_Core/packages/core/src/atlas/identity.ts) follows units using name/place, body/signature and explicit heuristic rules; outcomes are located, ambiguous or lost with reasons. Identity does not establish semantic equivalence. |
| Parsing and map | [units.ts](../../Sieve_Core/packages/core/src/atlas/units.ts) uses the TypeScript compiler for TypeScript/JavaScript and a custom structural Python parser; other languages have file-level identity. Python parsing is best effort and does not validate syntax. [map.ts](../../Sieve_Core/packages/core/src/atlas/map.ts) tracks steps, file/unit IDs and line origins, including separate checkout maps and shared links. |
| Change and item links | [parts/changes.ts](../../Sieve_Core/packages/core/src/parts/changes.ts) supplies before/after trees, diffs and change identities to the map. Atlas stores item/change IDs and line coverage. [parts/atlas.ts](../../Sieve_Core/packages/core/src/parts/atlas.ts) joins those with item text/status to produce before-edit context and location/history answers. Authority, reason and current item status are owned outside identity. |
| Meaning descriptions | [describe.ts](../../Sieve_Core/packages/core/src/extensions/meaning/describe.ts) uses a configured batch-model role to describe units, one call per file needing descriptions. Stores contain code IDs, source-file blob, description fields, time and optional model ID. Background start/stop handlers and extension configuration control generation. |
| Meaning retrieval | [search.ts](../../Sieve_Core/packages/core/src/extensions/meaning/search.ts) builds BM25/BM25F documents from code, generated descriptions, configuration, bucket items, recorded changes and commits. Scores, matched terms and source pointers are returned with `guess: true`; an empty result does not establish absence. [meaning/index.ts](../../Sieve_Core/packages/core/src/extensions/meaning/index.ts) exposes search and possible-related-item answers, a CLI and before-edit suggestions where exact links are absent. |
| Compaction repair | [repair.ts](../../Sieve_Core/packages/core/src/repair.ts) compares live bucket items, replaced decisions and unread Owner input with a summary using a model judge plus exact-value/pattern checks. It records dropped, changed, reversed or resurrected items and delivers corrections at resume/prompt/tool boundaries. It also contains tool-blocking behavior excluded from Sieve_Harness's approved continuity direction. |

The identity package has no direct runtime import of the buckets, change-record parts or brief. Its integration layer and meaning extension do import those components. A folder marked extension therefore does not make that implementation independently portable.

## Evidence and limitations

A fresh read-only import-boundary scan of 86 core TypeScript source files found no private Atlas implementation imports from outside Atlas and no Atlas imports of parts, reading or brief. The labelled identity corpus contains 25 cases. This verifies source structure and corpus size, not correctness of their results.

The [design record](../../Sieve_Core/docs/design/core-config.md) reports 25/25 identity cases and historical scale trials. The [implementation record](../../Sieve_Core/docs/open-commitments.md) reports an initial 98 description calls over 21 minutes and 7/24 correct first results, followed by several ranking changes and separate question sets. Those snapshots must not be mixed into one current accuracy figure. Later work explicitly left decision/past-change retrieval unresolved; a history-field experiment stayed unmerged after worsening the second set. Ranking, candidate-list selection and actual agent task improvement are different outcomes. Historical timing also exposed expensive link/worktree reads before caching fixes.

No model calls, benchmark reruns or reference hooks were run in this follow-up. The reference Vitest/TypeScript tools are absent in this checkout. A bounded identity probe through Node's native type-stripping option failed before executing cases with `ERR_NO_TYPESCRIPT`: the available Node build lacks TypeScript support. No dependency was installed and no probe case is claimed as passed.

Source-inspected reuse risks, without a newly reproduced runtime failure:

- Description refresh checks file blobs in `needs`, but query-time `unitDocs` and before-edit suggestions select stored descriptions by ID without checking that blob. New code can be ranked using an older description while refresh is pending. Return description freshness and source revision explicitly.
- Description invalidation uses file content, not a complete producer/prompt/config revision. A changed description policy does not itself invalidate the old entry. Consumer caches need versioned dependency identities.
- Atlas validates and migrates maps, links and corrections through [schema.ts](../../Sieve_Core/packages/core/src/atlas/schema.ts). The meaning store instead uses a permissive `loadStore`; generic [state.load](../../Sieve_Core/packages/core/src/state.ts) catches read/parse failures and returns defaults. The meaning schema label alone does not provide Atlas's read validation or migration guarantees.
- `currentUnits` can match changed files to IDs by name through [query.ts](../../Sieve_Core/packages/core/src/atlas/query.ts), while the returned search result lacks that matching uncertainty. A source revision and resolver status should accompany location answers.
- Before-edit deduplication is stored by session/unit or link keys. Our context can be replaced through compaction, so successful previous delivery and the active context lifetime must be tracked separately.
- `repair.compare` treats a live item ID mentioned in a summary as retained because the brief is expected to return. Native request composition must verify the actual material delivered; a bare ID is insufficient. Semantic guesses must not become original decisions or exact code links.

## How the proposed harness modules fit together

Recommend shared source and relationship contracts, with independently replaceable identity, retrieval and repair consumers. None should require the other two to run the basic agent/tool loop.

| Module/view | Proposed role in the joined design |
|---|---|
| Journal and hierarchical transcripts | Capture original input, tool call/attempt, observed output and change/artifact coverage. Agent history links to tool evidence. These occurrences remain distinct from code entity IDs. |
| Code identity | Resolve a versioned code reference to its current location or explicit ambiguity/loss, scoped to repository/workspace/checkout revisions. Link observed changes to affected code entities without claiming that adjacent activity proves authorship. |
| Bucket consumers | Derive scoped decisions, tasks, evidence and corrections from original sources. Item lifecycle/supersession remains outside the code map. One decision can reference several code units and several tool attempts. |
| Retrieval | Search code, bucket records and permitted transcript/artifact evidence through common result references. Preserve why a result matched, source version, freshness, coverage and guess status. Search relevance supplies candidates; it does not grant authority or establish exhaustive coverage. |
| Compaction/repair | Evaluate a named summary against a frozen source cutoff and applicable current records, then propose source-backed restoration. Query identity/retrieval when useful to resolve code references or retrieve details, while independently covering relevant original input and later corrections. |
| Context composition | Deduplicate overlapping suggestions and repairs by source/record revision within the active context, preserve provenance and record exact provider-request delivery. Optional consumers may lag or fail without vetoing tools. |

For example: an edit attempt records a captured diff and workspace revision; identity maps its affected units; an attributed decision record links its original source to that change; search can locate either the code or its rationale. After compaction, repair can restore the applicable decision and resolve the code's new location. A later explicit correction wins even if an older item ranks higher or still has surviving code lines. Retrieval recall alone cannot prove a summary preserved every important instruction.

The shared schema responsibilities are source references/spans, workspace and code-entity references, typed relationships with evidence basis, producer/config revisions, artifact availability/coverage, query results and assessment/delivery records. Reuse existing v1 definitions where applicable; add owned versioned contracts without changing published v1. Atlas identity corrections, bucket supersession and compaction repairs can share provenance primitives while retaining distinct typed meanings and consumers.

## Tool and friction implications

Offer a small set of capabilities: search with selectable result kinds, resolve a code/source reference, inspect related decisions/change history and retrieve the underlying evidence. Existing reads/edits should accept normal file locations; returned code references can assist later calls without forcing a separate identity lookup before each operation. Verify current content before a mutation; identity continuity is not a stale-write check.

A shared context composer should combine relevant exact links, optional search suggestions and repairs without three independent injections of the same item. Background descriptions/index refresh must have visible freshness, configured local-model use and resource budgets; search should remain usable with descriptions disabled or unfinished. Keep permissions, personal runtime state and configured credentials private. No old enforcement machinery or Sieve_Core compatibility adapter is proposed.

## Next proposed work and proof

Extend the [tool/transcript foundation map](tool-transcript-foundation.md) with code-entity and typed-relation contracts, then specify a bounded experiment before implementing modules. Test moves, copies/splits, same-name replacements, stale descriptions, changed producer configuration, simultaneous worktrees, missing artifacts and later corrections during compaction. Exercise valid/invalid configuration through consumers and disabled-module isolation.

Compare identity resolution, retrieval candidates, repair judgments, actual request delivery and resulting coding behavior separately. Include unchanged summaries and deliberate newer instructions; measure false repairs, missed context, repeated context, failed tool calls, latency, context volume and model-call cost. Hold out tasks/questions rather than tuning until the original cases pass. Historical identity accuracy or retrieval results do not establish reduced agent friction or general compaction-repair benefit in this harness.
