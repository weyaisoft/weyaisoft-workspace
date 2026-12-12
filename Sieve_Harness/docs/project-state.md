# Project state

Author: gpt-6.1-sol, on behalf of Owner/Author.

## Current result

The first terminal MVP is implemented and merged through [PR 3](https://github.com/weyaisoft/weyaisoft-workspace/pull/3). BRN-0072/REQ-0017 define its bounded scope; [MVP acceptance](mvp-acceptance.md) retains historical evidence and limits.

BRN-0081 approves the reviewed first integrated sequence: REQ-0018 revision 3, ARC-0007 revision 3, IMP-0009 revision 4, IMP-0010 revision 2 and IMP-0011 revision 3, with staged TST-0006 revision 3. Their current records include implementation evidence and dependency reviews. IMP-0009–0011 and bounded subtasks IMP-0014–0016 are verified. Optional code identity and bucket/retrieval engines IMP-0012/0013 remain draft.

The opt-in v2 runtime adds trusted scoped instructions/imports, explicit source-backed records and supersession, one context composer, logical agent/tool/attempt views, retained redacted artifacts and optional local summary assessment/repair. Seven tool modules own manifests, skills and argument/content/outcome schema references. Disabled metadata inspection does not import implementations. Search, UTF-8 continuation, precise edits, configured runners and artifact reads preserve explicit coverage and outcomes.

Configuration v1 and its published schema remain unchanged. The terminal has one active turn, direct configurable local inference and no cloud fallback. No Sieve_Core adapter, old enforcement machinery, approval gates, new remote service or GUI implementation is included.

## Current verification

- The final 70-test automated suite passed: 22 legacy runtime, 8 hooks, 12 progress, 23 integrated and 5 evaluator checks. A subsequent scoped mixed-version check restored a v1 journal/tool history through v2.
- All 12 required cases in the complete local-model matrix passed: six enhanced coding cases and six enabled-assessment cases. Both baseline coding cases also passed. The two disabled corrupted-summary controls produced incorrect decisions and remain reported as observed controls.
- All eight refined coding cases passed after fixing source citations that resembled file paths and advertising actual configured runners. Both context-enabled cases acted on the delivered project instruction by writing the independently checked receipt.
- Exact subsequent requests matched committed compaction context and dispatch digests. Corrupt/unchanged/later-correction behavior was checked independently. Failure, cancellation, invalid findings, exhaustion, unknown outcomes and repeated provider IDs preserve history and non-replay.
- A repeated provider call-ID defect was reproduced before correction: an earlier completed result hid a later unfinished action. Chronological matching and distinct v2 correlation with retained provider aliases fix it; the regression and affected restart checks passed.
- The retained v2 demo CLI exited successfully with exactly READY against the configured local service. Its workspace contains only the synthetic project; state and credentials remain outside it.

[Integrated acceptance](integrated-acceptance.md) links current aggregate reports, all failed attempts and cause fixes. [The evaluation plan](../tests/fixtures/integrated-evaluation.json) fixes tasks and independent checks; reports retain its hash and exact tested model identifier. Private journals/configurations/workspaces remain outside Git until manual deletion. No current reference-repository runtime or full model-capacity attestation is claimed.

## Use and progress

Start the retained synthetic v2 workspace:

```sh
python3 -B -m sieve_harness --config ~/.local/state/sieve-harness/integrated/latest-runtime.json
```

Follow [integrated setup](integrated-runtime.md) for another workspace and [MVP usage](mvp.md) for the baseline. Configuration is loaded on restart; configured source contents are refreshed before requests. Semantic assessment remains explicitly opt-in.

The [live graph](progress/README.md) derives states from canonical records and evidence: fifteen bounded groups are implemented; optional code identity and bucket/retrieval groups are not started. Schema preparation is separate from runtime evidence. Current projection/HTTP checks do not claim a fresh browser-layout inspection or a released GUI.

Canonical record changes use the existing shared editor with `--root .` under [PRD/README.md](../PRD/README.md). No sibling implementation, shared hook, authentication configuration, remote or global installation was changed. [Rule adoption](monorepo-rules.md) and [attribution](../ATTRIBUTION.md) remain active.

## Limits and next step

Controlled repair succeeded in the exercised cases, but general semantic protection, coding improvement, skill-use benefit and optimal budgets remain unproven. No live case opened a skill. Coding comparisons retain residual command guesses and higher context/latency costs; no new default is inferred. TST-0006 retains broader benefit evaluation and the optional modules retain their own pending checks.

Accounting estimates serialized bytes rather than model tokens; responses are buffered. Host commands/hooks are trusted code, file path checks are not an OS sandbox, arbitrary secret detection is incomplete, capture is bounded and a concurrent writer can race an edit's final rename. Persistent process handles, automatic extraction, code parsers, retrieval engines, multi-agent streams, managed deletion/export and broad long-session reliability remain unimplemented or unverified.

Earlier [compaction research](compaction-research.md), [tool/transcript foundations](tool-transcript-foundation.md) and [SemAtlas research](sematlas-research.md) are references with their own historical limits. Their implementations are not imported or treated as current measured benefit.

Work remains in the dedicated task worktree. The connected GitHub PR tools reported authentication required; this increment is not claimed merged. The adopted workflow still covers ordinary commit/push/review/merge without another permission hold when authentication is available. Preserve the operational progress worktree and private evidence; shared main stays on main and only fast-forwards. The previously divergent local history is archived under BRN-0075 and remote history was not rewritten.

Next operational step is normal reviewed publication when GitHub authentication permits it. The next recommended product step is a bounded real-project trial of the opt-in build to investigate remaining command guesses and context cost before choosing defaults.
