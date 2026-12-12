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
| Local-worker architecture/readiness wording could make the initial v2 pilot look like current operation. | Operating guidance and ARC-0009 distinguish the historical pilot from current v3, file-tool permissions and automatic-compaction activation. Initial inspection found it false; the subsequent operational correction below enabled it. |
| Settings ownership was hard to find and schema/example/profile values could be conflated. | The runtime-settings guide links authoritative v1/v2/v3 definitions and examples, states where actual private values live, and explains restart/application boundaries. The example and current worker now both enable auto-compaction; old smoke results retain their actual false state. |
| PRD guide preserved a superseded MVP commit/push exclusion; old checkpoint/research pages could be read as current pauses or missing features. | The guide now points to BRN-0073/0074 and the active workflow. Explicit historical notices qualify checkpoint-review, feature-audit and tool-transcript-foundation without rewriting their original results. |
| Dependency review revisions were consistent even while record descriptions and surrounding prose were stale. | Current parent/requirement descriptions and affected reviews were reconciled through the shared editor. Historical verification is not retroactively presented as a fresh v3 or product test. |

The cause was incomplete propagation after the implemented slice: acceptance/project-state received updates, but adjacent entry guides, active designs and parent plans did not all receive the same completion/version changes. Existing instructions already require these updates; a new enforcement hook or duplicate progress log would not establish correctness. The recorded pitfall calls for checking these consumers together at handoff.

## Scope and retained boundaries

Reviewed the README/PRD entry guide, active metrics/timing/scorecard/settings/delegation/progress guides, project state, relevant canonical records and dated research/acceptance boundaries. Compared claims with stats CLI/code, configuration validation/schema references, the private worker activation setting, Git state and merged PR metadata. No sibling/root file, runtime source or published schema changed. Initial reconciliation was documentation-only; the subsequent private activation correction is recorded separately below.

The initial local read-only helper captured ten source reads but was stopped after lead checks resolved the findings. It produced no final audit verdict and made no file changes. Its private journal is retained; no completed independent-agent review or measured delegation benefit is claimed.

Dated acceptance/research results and archives remain evidence for their original snapshots. Current guides link to them without treating old limits, counts, proposed commands or preparation holds as present policy. Missing monotonic timing, request terminal events, general task lineage, evaluation assertions and automatic diagnosis remain explicit rather than being documented into existence.

## Verification

Before edits, 214 local file links had no missing targets and no canonical dependency review was stale. This demonstrated that structural validity did not detect the prose drift. After corrections, 245 local file links across 34 Markdown files resolve; canonical records and revision/history validation pass for 163 planning items, with no stale dependency reviews. All three runtime examples validate through the actual configuration loader, and the live graph still reports seventeen implemented groups and two optional groups not started. CLI help and schema field/reference inspection confirm the configuration/scorecard navigation. These checks do not establish newly executed runtime or model behavior. No full product suite or new live-model benchmark was run for the documentation-only corrections.

## Operational correction after the audit finding

Owner questioned why automatic compaction was disabled. Inspection traced it to an inherited experimental value preserved during migration, not a technical requirement or Owner-imposed restriction. The private worker now has `auto_compact: true`. Its real loader and two enabled/disabled runtime controls passed as documented in provider-managed-budgets.md. This is an existing-feature activation, not new summarization code, an output cap or proactive token counting. Current docs, canonical operational descriptions and graph detail were reconciled in the same turn; historical live evidence was not relabelled as exercising compaction.

The follow-up also clarified a functional readiness gap: provider-managed v3 compacts only after service rejection. That is a recovery fallback, not a complete proactive compaction strategy. Enabling the flag does not solve it. Restoring a validated before-request trigger is prioritized ahead of further timing/detector implementation, with original-history preservation and rejection recovery retained. This audit does not claim that missing runtime behavior is fixed by documentation.

After the activation/priority updates, 246 local links resolve, canonical dependency reviews remain current, and three affected progress configuration/projection/HTTP checks pass. The real endpoint reflects the updated activation/gap detail without changing implementation counts. Two separate runtime fixture controls cover the toggle as described above; no live context-overflow or full model benchmark was added by this operational follow-up.
