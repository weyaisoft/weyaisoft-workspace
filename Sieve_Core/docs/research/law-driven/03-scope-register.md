# 3. Scope register: V01–V40 (revised 2026-11-25)

Every row of the brief's §2, none dropped or merged. **Status** is one of the brief's: investigate now,
foundation-dependent, future possibility, rejected with evidence, resolved by an approved decision. **Step** is where
it sits in the loop (`05-end-to-end-workflow.md`). **What we have** points at `01-current-state.md`. **First
evidence** names the experiment in `04-design-experiments-plan.md` (X…) that bears on it, or why none does yet.
**Depends on** names the rows it needs first.

Revision: rows now map to the loop's steps, and first evidence points at the revised experiments (X1–X13). The first
version's mapping to E1–E6 is kept in the last column for reference; `04` Appendix A says what each E became.

| ID | Idea | Status | Step | What we have today | Depends on | First evidence | First version |
|---|---|---|---|---|---|---|---|
| V01 | Domain-agnostic self-evaluation and iteration | investigate now | 9–12 | evidence extension checks code claims only | V17, V24 | X6, X7 across frontend and Blender; P4's thin loop | E5 |
| V02 | Sieve as the shared quality, evidence, memory, rule and extension layer | investigate now | all | buckets, rules, records, extensions, skills (reuse) | — | matrix (done); P4 | matrix |
| V03 | Independent decomposition into application domains | investigate now | 2 | none | — | X1, X2 | E3 |
| V04 | Council compares decompositions, merges, attacks omissions | investigate now | 3 | cliproxy model calls; T3 delegation; no protocol | V03, V36 | X1 (arms C against D) | E3 |
| V05 | Record why each domain exists, assumptions, alternatives, dissent | investigate now | 2–3 | buckets keep decisions with reasons and authors; no domain record | V03 | X1's output shape | E3 output format |
| V06 | Laws before implementation; prohibition-first | investigate now | 4 | decisions and "before X" commitments are the nearest | V08 | X3, X5 | E1, E2 |
| V07 | Law kinds: never, always, eventually, functional, qualitative, optimisation | investigate now | 4 | none typed | V08 | X3 (laws carry a kind) | E2 |
| V08 | Law forms: words, executable constraint, proof obligation, human expectation | investigate now | 4, 7 | rules are regex on tool calls; decisions are words | — | X3, X12 | E2 |
| V09 | Challenge laws by counterexample, adversaries, minority positions | investigate now | 5, 13 | reading tie-break keeps splits unsure (same model) | V36 | X3 (challenge measured apart) | E4 |
| V10 | Cross-domain laws and interactions | investigate now | 4–5 | none | V03, V06 | X1 (interfaces), X3 (interaction laws) | E3 |
| V11 | Approved laws independent of implementation; no gaming by rewriting law or evidence | investigate now | 6, 9 | read-back hold; decisions judge; records rules (agent side) | V06, V12 | X9, X7 (hidden checks) | E1 |
| V12 | Human authority, versioning, exceptions, conflicts, evolution of laws | investigate now | 6, 13 | read-back ids, approvals until replaced, newer word to the judge (#519) | V06 | X9; representation decided after (§4.6) | E1 |
| V13 | Trace intent → domain → law → design → code → evidence → runtime → changes | investigate now | 8, 14 | change record, decision → turn → work, SemAtlas (reuse) | V06, V24 | X5 (enforcement points), X13 | E6 |
| V14 | Explicit and automatic evaluation, hybrid | investigate now | 10 | skills checks at commit/PR/publish/turn end; suggestions | V24 | X6 (agent-chosen against triggered) | E5 |
| V15 | Reuse the ten buckets and four moments without confusing them with app domains | investigate now | 2, 14 | buckets and hook moments (reuse) | V03 | representation decided after the experiments (§4.6; old D3 withdrawn) | D3 |
| V16 | Reuse the extension system | investigate now | placement | extensions (reuse), found by path in any folder | — | placement decided after (§4.6); P4 | S2 |
| V17 | Combine proof, static checks, tests, simulation, measurement, judgement | investigate now | 7, 10 | tests/builds/lints recognised | V24 | X6 (combination), X12 | E5 |
| V18 | Evaluate correctness, security, decisions, architecture, performance, usability, visuals, maintainability | investigate now | 10–11 | decisions judge; records; rules | V17 | X6; P6 | later stages |
| V19 | Frontend evaluation | representative domain; breadth retained | 10–11 | none in Sieve; Playwright browsers and Chrome/Edge on this PC | V24, V17 | X6, X7, X11 | E5 candidate |
| V20 | 3D/Blender evaluation | representative domain; breadth retained | 10–11 | Blender 5.1 on this PC; nothing in Sieve | V24, V17 | X6, X7, X11 | later stage |
| V21 | Animation evaluation | future possibility retained | 10–11 | Blender 5.1 can drive per-frame checks; no validated timing check exists anywhere (`02` §2.6) | V20 | X6 (a clipping fault); P6 | — |
| V22 | Game evaluation | future possibility retained | 10–11 | a browser game under Playwright is possible; no game engine installed | V17, V24 | X6 (a tunnelling fault); P6 | — |
| V23 | Agent-system evaluation | investigate now as a case | all, on Sieve itself | reference faults (310 rows), known-fault gate, evidence, records | V24 | X2 (Sieve's own history), X9, X10 | E4 |
| V24 | Typed claims/evidence/uncertainty; a score isn't proof | investigate now | 7, 11 | claims reader with fixed kinds | — | §4.1 and §4.3's evidence grades; X6, X13 | E5, E6 |
| V25 | Independent/blinded evaluation, baselines, false positives/negatives, regression | investigate now | 11–12 | live judge checks per fix, by hand | V24 | §4.3 adjudication; X7, X10 | E4 |
| V26 | Evaluate the evaluators | investigate now | 10 | each judge's instructions measured on cases before switching on | V25 | X11 (a gate before X6, X7) | E4 |
| V27 | Evidence versioned and invalidated on change | investigate now | 14 | in-turn staleness only (`checkClaim`) | V24, V13 | X13 | E6 |
| V28 | Self-correction before, during, after | investigate now | 12–13 | promise check, done check, evidence, records | V24 | X4, X7 | in every stage |
| V29 | Runtime law enforcement in applications | foundation-dependent; retained | 8 (designed), P7 (built) | none (outside Sieve) | V06, V08 | X5 (where each law is enforced), X12 | E2 |
| V30 | The same law mechanism constrains agents | investigate now | 6, 9 | decisions judge, rules, guards, records (adjust) | V06 | X9 | E1 |
| V31 | Production detection, reconciliation, monitoring | foundation-dependent; retained | 8 (designed), P7 (built) | none | V29 | X5 (enforcement points chosen); built at P7 | — |
| V32 | Reusable libraries of domain laws and known failures | future possibility retained | 14 | reference-fault audit is one such library for agents | V06, V24 | P8 | — |
| V33 | Failures become proposed laws and evaluator improvements | investigate now; evolving | 13–14 | every fault here becomes a test (practice); not automated | V06 | X2, X8 | E4 output |
| V34 | Diagnose root cause back through evaluation → law → decomposition → requirements | investigate now; evolving | 13 | "a failure isn't finished until its cause is shown" (rule, by hand) | V13, V24 | X8 | E4 |
| V35 | Recursive evaluation without endless debate | investigate now | 3, 5, 12 | tie-break stops at one extra reading | V09, V36 | X1 (rounds and stop rule), X7 (iteration stop) | E4 |
| V36 | Councils vs one strong agent vs non-LLM methods | investigate now | 2–5 | the unused `review` role; cliproxy (providers can be added); T3 delegation | — | X1, X3 (arms A–E at matched budget), X10 | E4 |
| V37 | Cross-project reuse; non-software artifacts | future possibility retained | 14 | Sieve installs in any repo (checked from npm) | V32 | P6, P8 | — |
| V38 | Best method per claim | investigate now | 7, 10 | — | V24 | X6, X12 | E2, E5 |
| V39 | Keep accepted and rejected approaches and reasons across sessions | investigate now | 14 | decisions with status replaced/rejected, problems with causes, compaction repair (reuse) | — | reuse; no experiment needed | reuse |
| V40 | Extensions expose services to other agents | investigate now; interfaces undecided | placement | extensions have CLI words; another project in the monorepo exposes tools through an MCP bridge | V16 | decided after the experiments (§4.6; old D5 withdrawn) | D5 |
