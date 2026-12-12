# Scorecard acceptance

Author: gpt-6.1-sol, on behalf of Owner/Author.

IMP-0022/TST-0009 deliver the standalone read-only CLI. This record separates synthetic consumer verification from reporting retained live history. No timer, automatic detector or baseline comparison is included.

## Verified preparation

IMP-0023 prepares the owned metrics-report v1 contract and minimal synthetic example. Two focused contract tests passed: the example validates; wrong units, negative counts, unknown usage represented as zero and raw payload fields are rejected. Existing runtime contracts are referenced and unchanged.

## Consumer verification

Run `python3 -B -m sieve_harness.stats --session-dir PRIVATE_SESSION --format text` or `--format json`. The command opens no runtime or configuration, makes no provider calls and produces one report validated against the owned metrics-report v1 contract. Both formats carry the full report, with structural strings escaped for safe terminal output.

Synthetic checks exercise actual subprocess text/JSON commands, zero/missing/invalid usage and component accounting, separate turn/summary/assessment requests, dispatch digests, unresolved operations, repeated provider aliases, attempt identity conflicts, orphan observations, restart uncertainty, explicit compaction cancellation, raw-content sentinels and safe invalid-argument/corrupt-record errors. By-tool counts reconcile with totals. A new turn never implicitly completes an older one.

An independent-process import/audit probe rejects runtime/journal/provider/tool/hook imports, subprocess/network creation and write opens while the real CLI succeeds. A held writer lock does not block it. Source names/bytes/modes remain unchanged. Partial and concurrently growing sources declare per-file cutoffs and digests without repair or additional segments. Empty input storage, numeric segment ordering, duplicate/conflicting events, backwards clocks, sequence gaps, explicit recovery digests, source replacement/truncation/mutation, symlinks, FIFOs, identity changes and unsupported contracts have focused checks. Per-file cutoffs are not an atomic cross-file snapshot, and changes after final verification remain possible.

## Retained live-history reporting

Nine private worker/smoke sessions contain nine journal segments totaling 4100600 bytes and 440 unique events. The real JSON CLI succeeded for every session. An independent raw-record cross-check matched 41 requests, 40 responses, 69 tool results, every outcome/coverage count, canonical request byte totals/peaks and usage totals/availability denominators. Aggregate reported input/output usage was 609556/35562 tokens; cached/reasoning components are not added again. One request with no recorded response remains unresolved. Whole-tree content/mode/size fingerprints, including retained artifacts and lock files, were identical before and after reporting.

Observed command wall times were 0.5007–0.6516 seconds per session, including interpreter startup, schema loading, validation, projection and JSON rendering. This is a small retained-history measurement, not a latency budget, memory benchmark or demonstrated diagnostic/productivity benefit. Private originals remain authoritative and are retained until manual deletion; reports contain no prompt/tool/configuration/error payload text. Source identities in an explicitly requested local scorecard remain structural references, not automatically published content.

## Delegation and corrective review

The configured local model through Sieve_Harness contributed the initial reader. The lead reviewed and rewrote it and authored projection, CLI and independent checks. The initial worker exhausted its configured byte budget after broad schema reads and two failed path guesses. A narrower retry reported exactly 8192 completion tokens without usable output. A later continuation produced the reader; original sessions and the pre-review source are retained privately. A missing finish reason in those older journals means output truncation there remains an inference.

Lead regressions reproduced three reader defects before correction: accepting a projected response with an unrelated valid schema, accepting a later partial segment without recovery and failing to detect identical-byte file replacement. All three pass after correction. Separate [budget correction evidence](provider-managed-budgets.md) records the unsupported byte/token and output-policy correction, exact live smoke observations and the current automatic-compaction setting. v1/v2/v3 response/request payloads are supported without rewriting published schemas. Historical failed work remains included in the report.

The source baseline was monorepo revision `e13ef9ff35c1cd4d4783642ecbe86825022c10a1`. The integrating Git revision identifies the final implementation; no independent-agent review is claimed. Reproduce focused checks with `PYTHONPATH=tests:. python3 -B -m unittest tests.test_stats tests.test_stats_reader tests.test_stats_projection tests.test_budget -q`: 23 scorecard and 10 budget checks pass. Eighteen named affected legacy checks and twelve progress checks also pass. Canonical record/revision validators pass, and the restored live progress endpoint matches the current canonical digest with seventeen implemented groups and two optional groups not started. No fresh browser-layout inspection is claimed. Monotonic durations, task acceptance, intervention effort, general task lineage and cleanup remain explicitly unavailable from current event data.

Implementation commit `11af60b37` contains the reviewed source and evidence. The exact staged diff and outgoing project-only range were inspected; the existing publication checker loaded ten active patterns and passed. SSH push succeeded. Initial structured T3 PR creation returned `Authentication required`; after Owner changed access, the authenticated GitHub CLI successfully created [PR 11](https://github.com/weyaisoft/weyaisoft-workspace/pull/11), which owns integration state. A non-GitHub T3 environment read returned the same authentication response, so the T3 tool rejection does not establish missing GitHub access. T3 status-link attachment also failed. Disposable source copies and progress-loader bytecode were removed; private original journals/artifacts and the operational project/progress worktree remain deliberately retained until safe relocation.

Integration outcome: PR 11 merged at `6e24619ba145b5d8fcc2ad7f70c6fe34770f9e44`; its local/remote topic branches and PR scratch were removed, and shared main was fast-forwarded. The preceding authentication observations describe that publication attempt, not a current blocker. The documentation audit subsequently read the merged PR through the connected GitHub app. The operational project worktree and private original evidence remain deliberately retained for their documented uses.
