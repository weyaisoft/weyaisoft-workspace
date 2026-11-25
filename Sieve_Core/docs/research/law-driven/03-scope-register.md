# 3. Scope register: V01–V40

Every row of the brief's §2, none dropped or merged. **Status** is one of the brief's: investigate now,
foundation-dependent, future possibility, rejected with evidence, resolved by an approved decision. **What we have**
points at `01-current-state.md`. **First evidence** names the experiment in `04-design-experiments-plan.md` (E1…) that
bears on it, or the reason none does yet. **Depends on** names the rows or stages it needs first.

| ID | Idea | Status | What we have today | Depends on | First evidence |
|---|---|---|---|---|---|
| V01 | Domain-agnostic self-evaluation and iteration | investigate now | evidence extension checks code claims only | V17, V24 | E5 (one non-code evaluator) |
| V02 | Sieve as the shared quality, evidence, memory, rule and extension layer | investigate now | buckets, rules, records, extensions, skills (reuse) | — | matrix (done) |
| V03 | Independent decomposition into application domains | investigate now | none | — | E3 |
| V04 | Council compares decompositions, merges, attacks omissions | investigate now | T3 can delegate to three families; no protocol | V03, V36 | E3 |
| V05 | Record why each domain exists, assumptions, alternatives, dissent | investigate now | buckets keep decisions with reasons and authors; no domain object | V03 | E3 output format |
| V06 | Laws before implementation; prohibition-first | investigate now | decisions and "before X" commitments are the nearest | V08 | E1, E2 |
| V07 | Law kinds: never, always, eventually, functional, qualitative, optimisation | investigate now | none typed | V08 | E2 (classification) |
| V08 | Law forms: words, executable constraint, proof obligation, human expectation | investigate now | rules are regex on tool calls; decisions are words | — | E2 |
| V09 | Challenge laws by counterexample, adversaries, minority positions | investigate now | reading tie-break keeps splits unsure (same model) | V36 | E4 |
| V10 | Cross-domain laws and interactions | investigate now | none | V03, V06 | E3 (boundary cases scored) |
| V11 | Approved laws independent of implementation; no gaming by rewriting law or evidence | investigate now | read-back hold; decisions judge; records rules (agent side) | V06, V12 | E1 |
| V12 | Human authority, versioning, exceptions, conflicts, evolution of laws | investigate now | read-back ids, approvals until replaced, newer word to the judge (#519) | V06 | E1 |
| V13 | Trace intent → domain → law → design → code → evidence → runtime → changes | investigate now | change record, decision → turn → work, SemAtlas (reuse) | V06, V24 | E6 |
| V14 | Explicit and automatic evaluation, hybrid | investigate now | skills checks at commit/PR/publish/turn end; suggestions | V24 | E5 |
| V15 | Reuse the ten buckets and four moments without confusing them with app domains | investigate now | buckets and hook moments (reuse) | V03 | design decision D3 |
| V16 | Reuse the extension system | investigate now | extensions (reuse), found by path in any folder | — | fresh-project build (S2) |
| V17 | Combine proof, static checks, tests, simulation, measurement, judgement | investigate now | tests/builds/lints recognised | V24 | E5 |
| V18 | Evaluate correctness, security, decisions, architecture, performance, usability, visuals, maintainability | investigate now | decisions judge; records; rules | V17 | later stages |
| V19 | Frontend evaluation | representative domain; breadth retained | none in Sieve; T3 browser preview | V24, V17 | E5 candidate |
| V20 | 3D/Blender evaluation | representative domain; breadth retained | none | V24, V17 | later stage; not first |
| V21 | Animation evaluation | future possibility retained | none | V20 | — (foundation first) |
| V22 | Game evaluation | future possibility retained | none | V17, V24 | — (foundation first) |
| V23 | Agent-system evaluation | investigate now as a case | reference faults (310 rows), known-fault gate, evidence, records: Sieve already evaluates its own agent | V24 | E4 uses Sieve's own fault set |
| V24 | Typed claims/evidence/uncertainty; a score isn't proof | investigate now | claims reader with fixed kinds | — | E5, E6 |
| V25 | Independent/blinded evaluation, baselines, false positives/negatives, regression | investigate now | live judge checks per fix (e.g. 14/15, 25/25 this week) are this, by hand | V24 | E4 |
| V26 | Evaluate the evaluators | investigate now | each judge's instructions are measured on cases before switching on | V25 | E4 |
| V27 | Evidence versioned and invalidated on change | investigate now | in-turn staleness only (`checkClaim`) | V24, V13 | E6 |
| V28 | Self-correction before, during, after | investigate now | promise check, done check, evidence, records | V24 | in every stage |
| V29 | Runtime law enforcement in applications | foundation-dependent; retained | none (outside Sieve) | V06, V08 | E2 tells which laws can go to runtime |
| V30 | The same law mechanism constrains agents | investigate now | decisions judge, rules, guards, records (adjust) | V06 | E1 |
| V31 | Production detection, reconciliation, monitoring | foundation-dependent; retained | none | V29 | — (after V29) |
| V32 | Reusable libraries of domain laws and known failures | future possibility retained | reference-fault audit is one such library for agents | V06, V24 | — (after S3) |
| V33 | Failures become proposed laws and evaluator improvements | investigate now; evolving | every fault here becomes a test (repo practice); not automated | V06 | E4 output |
| V34 | Diagnose root cause back through evaluation → law → decomposition → requirements | investigate now; evolving | "a failure isn't finished until its cause is shown" (rule, by hand) | V13, V24 | E4 (cause recorded per miss) |
| V35 | Recursive evaluation without endless debate | investigate now | none; tie-break stops at one extra reading | V09, V36 | E4 (stopping rule measured) |
| V36 | Councils vs one strong agent vs non-LLM methods | investigate now | unused `review` role; T3 three families | — | E4 |
| V37 | Cross-project reuse; non-software artifacts | future possibility retained | Sieve installs in any repo (checked from npm) | V32 | — |
| V38 | Best method per claim | investigate now | — | V24 | E2, E5 |
| V39 | Keep accepted and rejected approaches and reasons across sessions | investigate now | decisions with status replaced/rejected, problems with causes, compaction repair (reuse) | — | reuse; no experiment needed |
| V40 | Extensions expose services to other agents | investigate now; interfaces undecided | extensions have CLI words; Synapse_HUD exposes tools through an MCP bridge | V16 | design decision D5 |
