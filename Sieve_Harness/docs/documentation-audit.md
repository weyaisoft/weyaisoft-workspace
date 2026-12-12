# Documentation drift audit

Author: gpt-6.1-sol, on behalf of Owner/Author.

Checked on 2026-12-12 against merged revision `6e24619ba145b5d8fcc2ad7f70c6fe34770f9e44` and current private configuration. BRN-0092 records the finding. This is a documentation/planning reconciliation, not a runtime implementation, feature approval or new product benchmark.

## Findings and corrections

| Drift | Correction and source |
|---|---|
| Main entry points emphasized only the original MVP/v2 and omitted the delivered scorecard/v3. | README and PRD guide now route to current features, versioned settings and acceptance. CLI help, Contracts and the actual v3 configuration definition were inspected. |
| Metrics design said implementation had not started and no normalized usage contract existed. | It now identifies implemented metrics-report v1 and stats projection, separates missing future observations, and distinguishes legacy byte estimation from provider-managed capacity. |
| Timing design, first-slice guide and parent implementation records selected the already-completed scorecard as next work. | They now identify IMP-0022/TST-0009 as complete, with request terminal outcomes and monotonic durations remaining before automatic findings/comparison. |
| Project state retained pending integration/cleanup language and mixed historical test results into a long current-state recap. | It is now a shorter summary. PR 11 merge, topic/scratch cleanup and retained operational uses are explicit; historical evidence stays linked and scoped. The connected GitHub app successfully confirmed the merged PR during this audit. |
| Local-worker architecture/readiness wording could make the initial v2 pilot look like current operation. | Operating guidance and ARC-0009 now distinguish the historical pilot from current v3, file-tool permissions and disabled auto-compaction. Private profile inspection confirmed the setting; this audit does not change it. |
| Settings ownership was hard to find and schema/example/profile values could be conflated. | The new runtime-settings guide links authoritative v1/v2/v3 definitions and examples, states where actual private values live, and explains restart/application boundaries. The v3 example enables auto-compaction; the current private worker disables it. |
| PRD guide preserved a superseded MVP commit/push exclusion; old checkpoint/research pages could be read as current pauses or missing features. | The guide now points to BRN-0073/0074 and the active workflow. Explicit historical notices qualify checkpoint-review, feature-audit and tool-transcript-foundation without rewriting their original results. |
| Dependency review revisions were consistent even while record descriptions and surrounding prose were stale. | Current parent/requirement descriptions and affected reviews were reconciled through the shared editor. Historical verification is not retroactively presented as a fresh v3 or product test. |

The cause was incomplete propagation after the implemented slice: acceptance/project-state received updates, but adjacent entry guides, active designs and parent plans did not all receive the same completion/version changes. Existing instructions already require these updates; a new enforcement hook or duplicate progress log would not establish correctness. The recorded pitfall calls for checking these consumers together at handoff.

## Scope and retained boundaries

Reviewed the README/PRD entry guide, active metrics/timing/scorecard/settings/delegation/progress guides, project state, relevant canonical records and dated research/acceptance boundaries. Compared claims with stats CLI/code, configuration validation/schema references, the private worker activation setting, Git state and merged PR metadata. No sibling/root file, runtime source, published schema or private worker setting is changed.

The initial local read-only helper captured ten source reads but was stopped after lead checks resolved the findings. It produced no final audit verdict and made no file changes. Its private journal is retained; no completed independent-agent review or measured delegation benefit is claimed.

Dated acceptance/research results and archives remain evidence for their original snapshots. Current guides link to them without treating old limits, counts, proposed commands or preparation holds as present policy. Missing monotonic timing, request terminal events, general task lineage, evaluation assertions and automatic diagnosis remain explicit rather than being documented into existence.

## Verification

Before edits, 214 local file links had no missing targets and no canonical dependency review was stale. This demonstrated that structural validity did not detect the prose drift. After corrections, 245 local file links across 34 Markdown files resolve; canonical records and revision/history validation pass for 163 planning items, with no stale dependency reviews. All three runtime examples validate through the actual configuration loader, and the live graph still reports seventeen implemented groups and two optional groups not started. CLI help and schema field/reference inspection confirm the configuration/scorecard navigation. These checks do not establish newly executed runtime or model behavior. No full product suite or new live-model benchmark was run for the documentation-only corrections.
