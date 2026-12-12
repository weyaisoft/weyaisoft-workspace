# Project state

Author: gpt-6.1-sol, on behalf of Owner/Author.

## Current result

[PR 11](https://github.com/weyaisoft/weyaisoft-workspace/pull/11) is merged at `6e24619ba145b5d8fcc2ad7f70c6fe34770f9e44`. Its scorecard and provider-managed budget correction are implemented. The merged scorecard topic branches and disposable PR files were removed, and shared main was fast-forwarded. The operational project worktree remains needed by the active thread and requested progress monitor; remove it only after those uses are released or safely relocated.

[PR 12](https://github.com/weyaisoft/weyaisoft-workspace/pull/12) merged the documentation audit and worker activation correction at `82f8cf7adb6f6bf51a2e0adb70641dd094613a7d`. The subsequent proactive increment under IMP-0025/0026 and TST-0011 supplies the bounded behavior described below; original acceptance reports retain their actual earlier settings.

The source-run harness owns its local model/tool loop, private versioned journal, restart continuity, compaction and optional internal/external hooks. Integrated context adds trusted scoped sources, explicit source-backed records, tool/attempt history, retained artifacts, optional summary assessment/repair and seven tools with manifests and skills. The standalone scorecard reads existing journals without opening a runtime or changing source files. No cloud fallback, Sieve_Core adapter, new enforcement or GUI implementation is included.

## Runtime configuration and continuity

[Runtime settings](runtime-settings.md) owns version selection and links the authoritative schemas and examples. V1/v2 remain compatible and use legacy serialized-byte accounting. V3 adds provider-managed capacity and nullable output/request/transport policies. V4 adds a validated replaceable counter and proactive compaction; earlier published contracts remain unchanged. Provider/model selection remains required and tool/file capture settings remain separate. See [proactive behavior and evidence](proactive-compaction.md).

The private local-worker profile now uses v4, automatic compaction and high reasoning, with service-derived capacity, observed-demand headroom and null model output/request/transport policies. Before dispatch the counter measures composed input; older complete exchanges can be packed into fitting summary requests before one atomic replacement. Recent exchanges and later corrections remain verbatim. Failure/cancellation preserves prior context; service rejection remains a fallback. A count/usage mismatch invalidates cached counting and survives restart. The validated adapter currently supports the tested Strata build, with bounded live correction/restart and JSON-mode evidence; full-window reliability and general semantic protection remain unproven.

## Verification and evidence

- At PR 11 verification, 23 scorecard, 10 budget, 18 affected legacy and 12 progress checks passed. [Scorecard acceptance](scorecard-acceptance.md) records independent reconciliation of nine retained worker/smoke sessions without source changes and the limits of those observations.
- Earlier [MVP acceptance](mvp-acceptance.md) and [integrated acceptance](integrated-acceptance.md) retain their own automated and bounded live-model results. The integrated 70-test result is historical evidence for that increment, not a fresh whole-suite run after every later change.
- The proactive correction passed 49 distinct scoped checks and bounded actual-provider compaction/correction/restart, JSON-mode and counting comparisons. A local read-only helper found a cached-count bypass; lead reproduction and repair passed. [Acceptance and limits](proactive-compaction.md) separate these observations from fixtures and general benefit.
- The [documentation audit](documentation-audit.md) reconciles entry guides, active design status and canonical parent plans against the merged implementation. Its checks are documentation/record/consumer checks, not a new model benchmark or renewed claim of general reliability.

Original private journals/configurations/artifacts remain outside Git until manual deletion. Fixture/schema checks, retained-history reporting, live behavior and measured benefit remain distinct. Provider responses are buffered; command tools/hooks are trusted host code, not an OS sandbox. Arbitrary secret detection, concurrency races and broad long-session reliability retain the limits described in acceptance.

## Use and progress

```sh
python3 -B -m sieve_harness --config PRIVATE_CONFIG
python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --format text
```

Use [proactive setup](proactive-compaction.md) for v4, [integrated setup](integrated-runtime.md) for v2 capabilities, [provider-managed budgets](provider-managed-budgets.md) for v3, and the [MVP guide](mvp.md) for the original v1 demonstration. Configuration reload requires restart. The [live graph](progress/README.md) derives status from canonical evidence: eighteen bounded groups implemented, with optional code identity and bucket/retrieval not started. No fresh browser-layout inspection is claimed.

## Remaining work

The next milestone is approved in [supervised local development](supervised-development-milestone.md), BRN-0094/REQ-0026/ARC-0015. Its six accepted work packages cover rule/PRD/contract audit, shared schemas/templates, active-task compaction, operation outcomes/timing/reporting, monitored handoffs/diagnostics and end-to-end qualification. The preliminary audit found a single-prompt worker can have no eligible old user turn despite completed tool cycles; count mismatches are also absent from the scorecard view. These are proposed corrective work, not newly implemented behavior. Owner approved PR 15 head a3b4edd62; implementation now proceeds through the six stages. Existing bounded acceptance is unchanged.

The collaboration continuation rule in BRN-0066/REQ-0012 is explicitly restored in AGENTS.md. Root unification at `fede41cda` removed its user-facing wording while the canonical records still described it as active. Instruction presence does not prove future adherence; work handoffs must include the next concrete action, including after a merge. The conditional host-reminder proposal BRN-0067 remains separate from this instruction restoration.

IMP-0022/TST-0009 (scorecard), IMP-0024/TST-0010 (v3 correction) and IMP-0025/TST-0011 (counted proactive compaction) are verified. Request terminal observations and monotonic phase durations are the next planned code slice, then advisory bottleneck patterns and selected-baseline comparisons. Counter calls do not implement those timers or detectors.

Task acceptance, intervention effort, general task lineage and cleanup are not measurements the scorecard can infer from current events. Persistent process handles, optional identity/retrieval engines, automatic extraction and broad multi-agent runtime streams remain unimplemented or unverified. Historical [research](tool-transcript-foundation.md) and [SemAtlas findings](sematlas-research.md) are references, not current implementation claims.

Shared workflow adoption is documented in [rule adoption](monorepo-rules.md); the [root migration](root-unification-acceptance.md) retains its own evidence. PR 11 publication used authenticated GitHub CLI and SSH after T3 calls failed; that rejection was specific to that observed connection, not a standing repository blocker. The current audit successfully read PR 11 through the connected GitHub app. Recheck a working route after access changes; never request duplicate credentials based only on a connector failure.
