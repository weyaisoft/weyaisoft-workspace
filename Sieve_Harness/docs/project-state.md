# Project state

Author: gpt-6.1-sol, on behalf of Owner/Author.

## Current result

The first terminal MVP (source version 0.1.0) is implemented and verified within the explicit scope approved in BRN-0072 revision 1 and REQ-0017 revision 1. Ordinary implementation choices were delegated. Owner subsequently authorized its first commit, branch push and PR under BRN-0074. The first checkpoint is committed and pushed as `72639b5977615bbb998e090d9e8267a175ed4d98` on `sieve-harness/mvp`, with [PR 3](https://github.com/weyaisoft/weyaisoft-workspace/pull/3) open against `main`. The branch began at fetched `origin/main`, and the divergent bootstrap branch is preserved. No global installation, shared authentication/remote configuration change or sibling implementation edit is included.

The runtime owns a direct configurable local model/tool loop, workspace read/write/command tools, private versioned JSONL history, source references/spans/checkpoints, restart without automatic replay of uncertain tool effects, automatic local-model compaction, cancellation and optional internal/external hooks. The authoritative contract is [runtime.schema.json](../templates/schemas/runtime.schema.json); the earlier summarizer draft remains unchanged and supplies shared configuration/reference definitions.

[Usage and runtime limits](mvp.md) include startup/resume commands and private configuration. The retained synthetic workspace is runnable with the latest private configuration created by the live acceptance runner. Normal runtime use does not require another harness or the planning editor.

## Verification and evidence

- Forty-one automated checks passed: 21 runtime, 8 hook and 12 progress projection/HTTP checks. The separate summarizer schema corpus passed 10 valid and 16 invalid cases.
- Four retained local-model acceptance cases passed: CLI startup, independently checked seeded coding repair with both observer modes, restart recall, and triggered compaction preserving a later explicit correction.
- Request dispatch hashes matched canonical serialized bodies. The exact next request delivered the committed compaction context; resulting behavior was independently checked.
- Scripted-model checks with real local I/O covered unknown tool non-replay, provider/command cancellation, child cleanup, timeout, failed/cancelled summary preservation, exhaustion, private credentials, partial-tail recovery and synchronization failure.
- A reproduced configuration defect accepted unresolved summary provider/model references. The loader now resolves both references and rejects conflicting active-model configuration; regression and selection-consumer checks pass.
- Follow-up PR self-review reproduced a UTF-8 file truncation failure. The new actual-consumer regression failed before the fix; incremental decoding now preserves complete characters, and five scoped runtime/tool/privacy checks passed. The original 41-check suite remains historical acceptance evidence rather than a claimed rerun.
- The approved [fresh CSV-project trial](disposable-project-trial.md) passed six independent CLI cases with unchanged protected files, eight model calls and 9.301 seconds. Two unavailable-command attempts and one seeded-test failure preceded recovery; all remain recorded. TST-0004 is verified, and private evidence stays retained.
- Current shared record/planning validation passed for 110 items with current dependency reviews. Projection/HTTP tests passed after fixture repair; production evidence requirements were preserved.

[Acceptance details](mvp-acceptance.md) distinguish fixture/schema results, live behavior, timings, context volume and limitations. [The sanitized live report](mvp-live-results.json) records the exact served model identifier and observations. Private journals/configurations/workspaces are retained outside Git until manual deletion. No provider credentials or machine configuration are included in that report.

## Planning and live monitor

The four canonical documents retain draft status for broader planning, not as a block on the separately approved MVP. IMP-0004–0008 record completed bounded contracts, runtime, continuity, hooks and acceptance. IMP-0001, TST-0001 and TST-0002 retain the broader uncompleted conformance/fidelity matrix and point to the executed subset. A successful bounded MVP does not approve unrelated candidates or establish general reliability.

The [live monitor](progress/README.md) derives states from canonical work records and existing evidence. All twelve current MVP graph groups are implemented. The running loopback endpoint matched the canonical projection during closeout. This is an unreleased development build; no release history or future GUI completion is claimed. Browser polling/layout observations remain historical; current projection and HTTP checks do not claim a fresh visual inspection.

Canonical record editing uses the approved shared editor with `--root .`, as documented in [PRD/README.md](../PRD/README.md). Shared tools and historical archives were not edited. [Migration provenance](planning-migration.json), [adoption checks](planning-migration-checks.json) and [repository review](repository-review.json) retain earlier tracking evidence; those original checks did not establish complete shared-rule adoption. [Attribution](../ATTRIBUTION.md) covers schema-constrained records.

The completed [monorepo rule comparison](monorepo-rules.md) now maps the shared README and relevant sibling instructions/skills into active AGENTS.md rules, with explicit project exceptions. BRN-0073/REQ-0006 and TST-0005 record the correction and scoped checks. The full branch/commit/push/PR/merge-commit workflow is active; differing sibling planning/reviewer policies do not remove it. Source/coverage checks and validators passed without changing shared instructions, hooks, tracked content or the index. These checks establish documented adoption, not future adherence. Existing hooks are configured, but this worktree lacks the private public-content pattern file and its scanner would skip; shared/private setup was not changed.

## Limits and next step

Context accounting is an estimated serialized-byte budget, not a model tokenizer or proof of full capacity. Responses are buffered. Commands and enabled hooks run as trusted code with host permissions; workspace file path checks are not an OS sandbox. Configured-credential redaction does not detect every arbitrary secret. Managed deletion/export, background tools, independent agent streams, richer artifact ownership, power-loss durability, long-session scaling and wider unseen-summary/comparative benefit remain unverified or unimplemented.

Earlier [source research](compaction-research.md), [bounded reference results](compaction-research-results.json), [feature audit](feature-audit.md) and [provider probe](strata-verification.json) remain historical evidence; they are not rerun results or current server-build attestations. The broader transcript, storage, hook and summarizer design documents now explicitly distinguish their implemented MVP subset from future proposals.

The authorized MVP acceptance work, shared-rule correction, initial checkpoint/PR publication and approved disposable-project trial are complete. PR 3 has received a targeted self-review, a compatible UTF-8 file-tool fix and retained fresh-project evidence. The correction/evidence is commit `c251f1bf4` on the same authorized PR branch; this final state record accompanies its publication. [The checkpoint record](checkpoint-review.md) retains publication provenance and actual-model attribution. Existing SSH access supplies pushing without new credentials or a remote change. No independent review is claimed. The remaining publication decision is merge authorization: the current approval expressly excludes merge, release and cleanup. Do not invent more product scope while that decision is pending.
