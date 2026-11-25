# Reference faults

One test per fault recorded in the reference repository (`memory-like-a-sieve`, tag `reference-2026-11-20`), run
against Sieve as it is now (the audit of 2026-11-23). A test marked `it.fails` is a fault Sieve still has: the mark
stays until the fault is really fixed, and comes off with the fix, which also adds tests on other wordings and cases.
Each test names the fault ids it covers: L (the link trials), B (the rechecks and gap notes), S (the stage records and
old tests). Every fault, its verdict, evidence and group are in `docs/reference-faults.md`.

This repo's layer names this folder in settings `known_faults.paths`, so `sieve check` counts the marks still here
(`it.fails(`, `test.fails(`, or the local alias `fails(`) and names each, and a reply saying Sieve works, or that all
its faults are fixed, is sent back while any remain (the rule `known_faults`, `docs/design/core-config.md`).

| File | Faults |
|---|---|
| `code-links-1.test.ts`, `code-links-1-attribution.test.ts` | following code to where it is now, tying edits to items, what governs a unit (L1-L59) |
| `code-links-2.test.ts` | the rest of the links: capture, gap recovery, records (L60-L100 and the B and S ids on capture and links) |
| `readers-memory.test.ts` | the readers, the brief, compaction repair, session memory, the read-back |
| `stop-rules.test.ts` | reading the transcript, rules and checks before tools, evidence, the on-stop check, guards |
