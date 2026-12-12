# Compaction research and transcript lessons

Author: GPT-6.1 Sol, on behalf of Owner/Author.

Status: research findings and design recommendations, 2026-12-11. No harness implementation or reference-project changes. The native transcript proposal is in [transcript-contract.md](transcript-contract.md); measured checks and source fingerprints are in [compaction-research-results.json](compaction-research-results.json).

## Evidence examined

Original Python reference revision: `2a4060dae81bd863b602cf58878252c5ae0edb6f`. Rebuilt Sieve_Core reference revision: monorepo `76289d41acbde6848609469306af8240a21728ef`. Original-reference citations below use repository-relative paths at that revision; raw local experiment outputs are separately identified by content hash. No conversation text, personal configuration or credentials were copied.

| Reference | Technical source |
|---|---|
| P1 | Original `stages/stage-01.md`; `tests/test_integrity.py`; `mechanical_pass.py`; `SCHEMA.md` |
| P2 | Original `stages/stage-06.md`; `summary_check.py:carries, changes, reversals, correction`; `tests/test_summary_check.py` |
| P3 | Original `stages/gap-g2.md`; `tests/test_compaction_recovery.py`; `experiment/compaction_live.py` |
| P4 | Original `experiment/summary_trial.py:settings_for, garble, trial`; saved final four-arm results, fingerprinted in the results record |
| P5 | Original `experiment/compaction_fitness.py:SETS, session, score`; its scoring tests and saved results |
| P6 | Original `stages/core-recheck.md`; `codex_reader.py:read`; `BUCKET_DEFINITIONS.md` |
| C1 | Sieve_Core `packages/core/src/repair.ts:compare, beforeCompaction, afterCompaction, onStart, lastSummary`; `packages/core/test/repair.test.ts` |
| C2 | Sieve_Core `packages/core/src/author.ts:readEntry, ownerSpoke`; `packages/core/src/reading.ts:readSegments`; `packages/core/src/transcript.ts`; associated reading/transcript tests |
| C3 | Sieve_Core `packages/core/src/repeats.ts`; `packages/core/src/staged.ts`; `docs/reference-faults.md`, groups 1, 3 and 5 |

## What the experiments establish

- **Repair can change subsequent behavior.** The saved four-arm summary trial records an original target, an intentionally corrupted summary, the same system with repair disabled, and a deliberate target-change control. The enabled-repair arm wrote the original target; the change control followed the changed target without a correction. P4 is a stronger isolating comparison than comparing the entire old system with no system. Its scoring checks file existence; it does not measure file contents, natural error frequency, broad task quality or the new harness. Generation-time source/config identity is incomplete in the saved rows.
- **G2 reached the agent at a real host boundary.** Its injected-corruption session recovered a filename and a database choice; the faithful-summary arm was quiet, and a later explicit change stood. One session per arm. The correction in that live trial came from resume checking; the immediate post-compaction and tool-blocking paths were replay evidence. Do not transfer the old veto behavior into the new design. P3.
- **Exact wording and meaning are different outcomes.** Stage 6's first reversal detector flagged 34 cases, all false; narrowed patterns eventually flagged none in the inspected summaries, which contained no labelled reversals. A small checked loss sample included missing reasons/alternatives as well as lost choices. Exact-token presence or absence is a bounded check, not a semantic-fidelity verdict. P2.
- **The broader fitness probes test recall.** P5 has supplied facts, discovered facts, choices/reasons and repeated manual compactions. Answers were scored by regex, often on forked probes. High saved scores do not isolate repair benefit, demonstrate natural automatic-compaction behavior, or prove execution quality. They are useful regression ideas, with different answers and tasks held out for future evaluation.
- **The old repair also made excessive claims.** `summary_check.py:correction` describes unflagged decisions as agreeing with the record, although its checks cover selected patterns and exact terms. New reports must distinguish checked, unsupported and unknown instead of treating absence of a warning as proof. P2, P6.

## Failure modes to remove at the source

1. **Order and causality:** recorded timestamps moved backwards. Use journal sequence for stream order, causal references across streams, and timestamps only as observations. P1, C2.
2. **Origin ambiguity:** human input, queued input, peer messages, tool output and compaction summaries appeared in overlapping provider roles. Record the actual input origin and lifecycle explicitly. Text pasted by a human still needs separate provenance; a human transport does not prove the meaning of every passage. P1, P6, C2.
3. **Wrong compaction identity:** host callback ordering could deliver the previous compaction's correction; main/child agents could overwrite one record. Use a compaction transaction ID, source cutoff, stream identity and explicit commit rather than clocks, callback names or a shared state filename. C1, C3.
4. **Repeated comparison:** the callback summary and its decorated transcript copy hashed differently, causing repeated model comparisons with recorded delays. Keep one canonical summary identity and separate presentation. Cache assessments against exact summary/source/checker revisions. C1.
5. **Unread current input:** relying only on asynchronously filled buckets omitted decisions from the current turn. Summarization must consume the selected original journal events even when bucket readers lag. A reader watermark describes coverage; it must not become a permission gate. C1.
6. **Lost relationships across reads:** `readSegments` constructs its tool lookup within each unread slice. Native consumers must resolve calls made before their checkpoint, not infer a tool's identity from output text. This is a source-inspection risk, not a newly reproduced TypeScript failure. C2.
7. **Serialization and wrapper guesses:** `lastSummary` filters for a particular compact JSON substring before parsing; the original Codex reader also recovers edits from orchestration source. Native event types and structured tool outcomes avoid both dependencies. Legacy adapters need explicit conformance tests. P6, C1.
8. **Assumed delivery:** old code treats an item-ID mention as retained because a brief is expected to return; staged hook output can instead become a file pointer. Record actual request composition and resolved content. Stored, selected, dispatched, answered and acted-on are distinct observations. C1, C3.
9. **Reclassification and repeats:** classification-dependent pile IDs caused old input to appear new. Use immutable event identities and versioned projections. Identical messages and repeated executions remain distinct occurrences, even when their content storage is shared. P1.

## What to carry forward

Capture stable origin, ordering, correlation, exact content coverage and compaction identity now: those facts cannot be recovered reliably later. Keep the native format independent of bucket names and provider transcript conventions. Rebuild useful Sieve capabilities as native modules consuming the normalized reader contract. Existing Sieve projects are references; no Sieve_Core compatibility bridge is planned.

Keep summary validation, conservative source-backed restoration and cached assessments replaceable. Do not carry across automatic approval interpretation, tool vetoes, compulsory model judges, indiscriminate historical dumping or fixed exact-term rules for every old rejected alternative.

Before a new repair claim, test unseen losses, reversals, unchanged summaries, explicit later changes and uncertain source classification. Observe the actual provider request and resulting task behavior; retain latency, context volume, extra calls and interaction friction. A repair proposal is not an execution or commit gate.

## Checks performed this turn

43 existing offline tests passed: summary checks (14), source integrity/idempotence (8), mechanical parsing (14), compaction ordering (2) and fitness scoring (5). Fixtures used temporary project-local storage; model calls and live hook installation were not performed. These validate the historical Python implementations and their scoring fixtures, not a new native reader.

TypeScript repair/transcript/reader tests were inspected but not rerun; the runner is not installed in this checkout and no dependencies were installed. Historical live experiments were inspected, not rerun. No new runtime schema, parser, hook, adapter or summarizer has been implemented.
