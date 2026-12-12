# Project state

Author: gpt-6.1-sol, on behalf of Owner/Author.

## Current result

[PR 11](https://github.com/weyaisoft/weyaisoft-workspace/pull/11) is merged at `6e24619ba145b5d8fcc2ad7f70c6fe34770f9e44`. Its scorecard and provider-managed budget correction are implemented. The merged scorecard topic branches and disposable PR files were removed, and shared main was fast-forwarded. The operational project worktree remains needed by the active thread and requested progress monitor; remove it only after those uses are released or safely relocated.

The source-run harness owns its local model/tool loop, private versioned journal, restart continuity, compaction and optional internal/external hooks. Integrated context adds trusted scoped sources, explicit source-backed records, tool/attempt history, retained artifacts, optional summary assessment/repair and seven tools with manifests and skills. The standalone scorecard reads existing journals without opening a runtime or changing source files. No cloud fallback, Sieve_Core adapter, new enforcement or GUI implementation is included.

## Runtime configuration and continuity

[Runtime settings](runtime-settings.md) owns version selection and links the authoritative schemas and examples. V1/v2 remain compatible and use legacy serialized-byte accounting. Opt-in v3 uses provider-managed capacity, nullable generation-output/request/transport policies and retained finish reasons; it does not turn bytes into model tokens. Provider/model selection remains required. Tool/file capture settings remain separate. See [budget behavior and evidence](provider-managed-budgets.md).

The private local-worker profile uses v3 and high reasoning, with model output/request-count policies unset. **Its `auto_compact` setting is now true.** The inherited experimental false value was corrected during the audit follow-up; the actual loader and enabled/disabled runtime fixture controls passed. V3 generates the harness-owned summary after confirmed service context rejection; it does not promise proactive compaction through an exact tokenizer. Failed/cancelled summaries and rejected replacement context preserve or restore prior history. No live full-window compaction, general semantic protection or subscription savings is established.

## Verification and evidence

- At PR 11 verification, 23 scorecard, 10 budget, 18 affected legacy and 12 progress checks passed. [Scorecard acceptance](scorecard-acceptance.md) records independent reconciliation of nine retained worker/smoke sessions without source changes and the limits of those observations.
- Earlier [MVP acceptance](mvp-acceptance.md) and [integrated acceptance](integrated-acceptance.md) retain their own automated and bounded live-model results. The integrated 70-test result is historical evidence for that increment, not a fresh whole-suite run after every later change.
- The [documentation audit](documentation-audit.md) reconciles entry guides, active design status and canonical parent plans against the merged implementation. Its checks are documentation/record/consumer checks, not a new model benchmark or renewed claim of general reliability.

Original private journals/configurations/artifacts remain outside Git until manual deletion. Fixture/schema checks, retained-history reporting, live behavior and measured benefit remain distinct. Provider responses are buffered; command tools/hooks are trusted host code, not an OS sandbox. Arbitrary secret detection, concurrency races and broad long-session reliability retain the limits described in acceptance.

## Use and progress

```sh
python3 -B -m sieve_harness --config PRIVATE_CONFIG
python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --format text
```

Use [integrated setup](integrated-runtime.md) for v2 capabilities, [provider-managed budgets](provider-managed-budgets.md) for v3, and the [MVP guide](mvp.md) for the original v1 demonstration. Configuration reload requires restart. The [live graph](progress/README.md) derives status from canonical evidence: seventeen bounded groups implemented, with optional code identity and bucket/retrieval not started. No fresh browser-layout inspection is claimed.

## Remaining work

IMP-0022/TST-0009 (scorecard) and IMP-0024/TST-0010 (the bounded v3 budget correction) are verified. Worker auto-compaction activation and focused configuration/runtime controls are complete, but v3 still lacks a before-request trigger: rejection-driven recovery is only its fallback, not finished proactive continuity. Restoring validated proactive compaction is now the priority before further timing/detector work. Request terminal observations and monotonic phase durations follow that correction, then advisory bottleneck patterns and selected-baseline comparisons.

Task acceptance, intervention effort, general task lineage and cleanup are not measurements the scorecard can infer from current events. Persistent process handles, optional identity/retrieval engines, automatic extraction and broad multi-agent runtime streams remain unimplemented or unverified. Historical [research](tool-transcript-foundation.md) and [SemAtlas findings](sematlas-research.md) are references, not current implementation claims.

Shared workflow adoption is documented in [rule adoption](monorepo-rules.md); the [root migration](root-unification-acceptance.md) retains its own evidence. PR 11 publication used authenticated GitHub CLI and SSH after T3 calls failed; that rejection was specific to that observed connection, not a standing repository blocker. The current audit successfully read PR 11 through the connected GitHub app. Recheck a working route after access changes; never request duplicate credentials based only on a connector failure.
