# Sieve Core — Law-Driven, Self-Evaluating Engineering
## Complete vision, research brief, scope register, and agent handoff

**Status:** Discussion captured for agent-led analysis, source research, small decisive experiments, and an evidence-backed development plan. **Not an approved implementation specification.**

**Prepared:** 23 November 2026  
**Current-state update:** 24 November 2026, based on `main` at `5fe6230ade6b` (merge of PR #473, 04:56 UTC). The research team must recheck the HEAD when starting.  
**Target repository:** `weyaisoft/weyaisoft-workspace` → `Sieve_Core/`  
**Owner's governing principle:** Do not reduce the original scope to fit an initial prototype. Keep the complete vision visible; prove or fail foundations with the smallest *reliable* evidence before committing to architecture or implementation.

---

## 0. How to use this document

This is a **complete idea and research inventory**, not a mandate to build everything at once. Agents must distinguish:

- **Owner's expressed intent:** what this discussion is trying to achieve; retain it even if it cannot be built immediately.
- **Illustrative scenarios:** examples intended to reveal needs, not pre-approved product requirements.
- **Research questions:** matters to investigate and resolve using evidence.
- **Candidate approaches:** possible implementations; no recommendation is pre-approved.
- **Verified facts:** what has been inspected in the current repository source, with its revision; distinguish implemented code from reported live/test results.
- **Existing capability versus proposed capability:** do not rebuild what Core already supplies, but do not assume today's mechanism can enforce arbitrary application laws.
- **Decisions requiring approval:** changes to the project's direction, its rules, its architecture, and permission to implement.

For each idea, use one of: **investigate now**, **foundation-dependent**, **future possibility**, **rejected with evidence**, or **resolved by an approved decision**. *Defer* is not *delete*. Do not silently narrow, drop or merge ideas that carry materially different capabilities.

The intended initial deliverable is a **comprehensive research and development proposal**, backed by small, reproducible proofs or counterexamples where necessary. This document does **not** authorise implementation of the full system, changes to Sieve's current behaviour, installing external dependencies, publishing packages, or modifying other projects.

---

## 1. The complete vision

Design an extensible system in which agents can **evaluate their own work, find weaknesses, improve it, and verify those improvements**, regardless of what they are creating: backend software, frontend applications, user interfaces, websites, 3D models, Blender scenes, animations, games, agent workflows or other kinds of digital artifacts.

The system begins **before code or assets are created**:

1. A human describes an application, system, feature or other intended artifact.
2. Independent agents, potentially different models, **decompose the proposal into logical domains/buckets**. The decomposition itself is challenged, compared and evaluated.
3. A council proposes and challenges **laws** for each domain, including what the system *must never do*, *must always do*, *must eventually do*, and what it should optimise or achieve to a quality standard.
4. Cross-domain councils examine laws at interfaces and interactions, including omissions, contradictions, hidden assumptions and boundary failures.
5. The human can accept, reject or revise important laws. The accepted law is not silently changed by the agent tasked with satisfying it.
6. During development, agents draw on the relevant laws, decisions, requirements, code relationships and previous evidence, choose suitable evaluators, and run **create → evaluate → improve → re-evaluate** loops.
7. Different evaluation methods produce **different kinds of assurance**: mathematical proof; deterministic/static checks; tests; simulation; empirical measurement; rendered/interactive observations; and necessarily subjective human or model judgements. Do not conflate them.
8. Where appropriate, laws are **enforced by the resulting application at runtime**, not only checked by agents during development.
9. Changes invalidate dependent evidence when its assumptions or artifacts no longer hold. Evaluations can be rerun at relevant points in the agent and application lifecycle.
10. Findings can cause the team to revisit **not only the implementation but also its laws, decomposition, evaluations, and the engineering method itself**.
11. The same general machinery can also evaluate and constrain the **agents doing the development**, not merely the application being built.

**The intended synthesis:** Bend 2's law-driven, proof-oriented ideas + Poteto/PStack's adversarial evaluation and measured improvement practices + Theo/T3-style independent multi-model councils + Sieve Core's memory, provenance, rules, evidence, change tracking and extensions. The point is a capability greater than any one component alone, not four tools forcibly glued together.

Do **not** assume this composition will work. Investigate independently and prove or fail the key benefits, feasibility, integration boundaries and overhead.

---

## 2. Complete scope register — retain all discussed possibilities

The following is a **scope-preservation register**, not an implementation backlog. Each row must remain discoverable in research, planning and handoff records, even if the first implementation does not address it.

| ID | Idea / capability to preserve | Status at handoff |
|---|---|---|
| V01 | General-purpose, domain-agnostic self-evaluation and iteration for creative and engineering agents | Core vision; research now |
| V02 | Sieve as shared quality, evidence, memory, rule and extension layer across tools and environments | Core vision; research now |
| V03 | Independent decomposition of proposed apps into logical **application domains** before design | Research now |
| V04 | Council compares multiple decompositions, merges strong parts, attacks omissions/boundary choices | Research now |
| V05 | Record why each domain exists, assumptions, responsibilities, alternatives and disagreements | Research now |
| V06 | Councils develop laws **before implementation**; prohibition-first is a powerful case | Research now |
| V07 | Laws include safety (never), invariants/always, progress/eventually, functional and qualitative goals, optimisation objectives | Research now |
| V08 | Law formulations can include natural language, precise executable constraints, machine-checkable proof obligations and human expectations | Research now |
| V09 | Councils challenge laws using counterexamples, adversarial reviewers, competing interpretations, assumptions and minority positions | Research now |
| V10 | Councils also examine **cross-domain** laws and interactions, not just isolated buckets | Research now |
| V11 | Approved laws remain independent of implementation choices; agents cannot ease an evaluation by rewriting law/evidence | Research now |
| V12 | Human authority, approval, ownership, versioning, exceptions, conflicts and evolution of laws | Research now |
| V13 | Trace intent → domain → law → assumption → design → code/artifact → tests/proofs → evidence → runtime behaviour → changes | Research now |
| V14 | Explicit evaluation calls **and/or** automatic context-based discovery/triggering; investigate a hybrid | Research now |
| V15 | Reuse Sieve's ten memory buckets and four hook moments without confusing them with app-domain buckets | Research now |
| V16 | Reuse/extend Sieve's existing extension system: configuration, hooks, CLI, answers, metrics, optional modules | Research now |
| V17 | Combine formal proof, static/deterministic checks, runtime tests, simulations, measurement and independent judgement | Research now |
| V18 | Evaluate correctness, security, compliance with decisions, architecture, performance, usability, visual quality and maintainability | Research now |
| V19 | Frontend evaluation: layout, responsive breakpoints, accessibility, visual design, interactions, usability, screenshots, browsers | Representative domain; future breadth retained |
| V20 | 3D/Blender evaluation: topology, manifoldness/watertightness, UVs, dimensions, materials, lighting, render comparisons and references | Representative domain; future breadth retained |
| V21 | Animation evaluation: rigging, motion continuity, timing, clipping, visual coherence | Future possibility retained |
| V22 | Game evaluation: physics/collisions, frame rates, game logic, player/AI behaviour and real interactive testing | Future possibility retained |
| V23 | Agent-system evaluation: task completion, tool choices, cost, reliability, rule-following and outputs | Research now as a case; broader future |
| V24 | Evaluators produce typed claims/evidence/uncertainty; a green score is not universal proof | Research now |
| V25 | Independent/blinded evaluations, baselines, adversarial examples, false positives/negatives and regression checks | Research now |
| V26 | Evaluate **the evaluators**: efficacy, errors, overhead, drift, gaming and whether they improve outcomes | Research now |
| V27 | Evaluator results remain versioned and are invalidated when inputs, laws, assumptions, code/assets or relevant tools change | Research now |
| V28 | Agent self-correction cycles before, during, after implementation and after later changes | Research now |
| V29 | Runtime law enforcement within applications: state machines, constraints, guards, policy checks, monitoring, auditing | Foundation-dependent; retain |
| V30 | Same law mechanism constrains agents' own behaviour, approvals, edits, evidence, releases and merges | Research now |
| V31 | Production detection, reconciliation and monitoring for failures outside what local code can prove | Foundation-dependent; retain |
| V32 | Reusable, extensible libraries of domain laws/known failures, with provenance, applicability and evidence | Future possibility retained |
| V33 | Lessons from failures become proposed new laws and evaluator improvements, pending approval | Research now; evolving capability |
| V34 | Diagnose root cause backwards through evaluation → law → decomposition → requirements and improve the engineering process | Research now; evolving capability |
| V35 | Recursive evaluation of decomposition, laws, implementations **and evaluation processes**, without unproductive infinite debate | Research now |
| V36 | Independent model councils vs owned variation; compare value to one strong agent and non-LLM methods | Research now |
| V37 | Evidence-aware cross-project reuse and eventual application of general principles to non-software artifacts | Future possibility retained |
| V38 | Use the best suitable proof/evaluation method per claim; no single evaluator needs to serve every domain | Research now |
| V39 | Preserve accepted and rejected approaches and the reasoning behind them across agent sessions | Research now |
| V40 | Extensions can expose services/tools to other agents rather than being locked to one orchestrator/client | Research now; interfaces undecided |

**Scope check:** A foundation stage may explicitly select only some rows for testing, but every row must remain in the traceable full-vision inventory and appear in the roadmap or open-question register as appropriate. No future possibility is deemed approved or technically feasible just because it appears here.

---

## 3. Source systems to study — do not assume equivalence

### Bend 2 — laws and proofs

- Investigate Bend 2's actual current `LAWS.bend` / `SPEC.bend` / `PROOF.bend` workflow, specification ownership, proof checker, trusted kernel, assumptions and supported theorem classes.
- Determine whether formalised properties could govern components **written in other languages**, by verifying abstract models and separately establishing that implementation behaviour corresponds to those models.
- Test limitations honestly: a proof about local pure logic does not establish end-to-end correctness across networks, databases, payment providers, operating systems or physical actions.
- Consider whether using Bend itself is valuable, versus borrowing the **law-first separation and formal proof idea** with another formal tool, or using multiple proof backends. No mandated language.
- Assess counterexamples, incomplete specifications, proof evasions, unsafe constructs, contradiction/inconsistency, proof coverage and the trusted base.

### Poteto's PStack — engineering evaluation and improvement

- Study official skill/playbook sources directly rather than relying on promotional summaries. Relevant themes include `eval`, `hillclimb`, `prototype`, `interrogate`, `arena`, `visual parity`, and approaches to independent confirmation, baselines, reproducibility, decisive small experiments, one change at a time and capturing failures as machine checks.
- Distinguish **PStack's actual demonstrated methods** from features proposed here.
- Evaluate whether its processes or abstractions would strengthen Sieve, where they overlap, and whether using them introduces unnecessary cost or procedural complexity.
- It may be more useful to learn from the practices than to import the whole system.

### Theo/T3 Code council (or a new council)

- Study the T3/tstack `council` skill and current available orchestration/delegation, independent model diversity, review protocol, follow-up convergence and limits.
- Examine using councils **upstream** of implementation: (a) decomposition, (b) individual laws, (c) cross-domain laws, (d) challenge of alternatives, (e) adjudication of contested evaluation.
- Compare integrating the existing council with developing a dedicated one; avoid committing to either without evidence.
- Agreement among models is not proof. Preserve minority findings and seek external counterexamples. Evaluate whether multi-model review improves real outcomes enough to justify cost/latency versus a single evaluator or deterministic method.

### Sieve Core — current substrate, updated 24 November 2026

**Snapshot and source of truth.** The connected private GitHub repository's `main` was rechecked at `5fe6230ade6b` (24 November 2026, 04:56 UTC). Compared with the prior research baseline at `24efd2fda6a7` (23 November, 16:37 UTC), GitHub showed **91 commits** and **126 changed paths**. Package manifests for `sieve-core`, `sieve-core-cli`, and `sieve-app` each say **0.2.0**. The release commit and project documentation indicate publishing activity, but this brief does not independently confirm npm registry availability, successful installation or runtime operation of version 0.2.0.

Treat the following as the **existing starting point**, not a roadmap to recreate:

| Existing mechanism (inspected in source/docs) | Relevance to proposed system | Boundary to research, not assume away |
|---|---|---|
| **Ten existing Sieve memory buckets** (rules, goals, questions, decisions, tasks, actions, results/evidence, facts, problems, state) and four lifecycle moments | Durable context, decisions and evidence across agent work | Application-domain buckets for council decomposition are *different*; their representation and mapping are undecided. The current reader/brief still has known configurability boundaries. |
| **Approval read-back, hold on changes, author/provenance classification** | Human authority over decisions and law changes; separation of human, agent, relayed and pasted content | A confirmed *law*, an ordinary decision and an instruction are not automatically the same kind of object. Formal acceptance, overrides and conflicts need research. |
| **Before-tool standing decisions and prerequisite commitments**, with a model judge and fallback patterns (`src/parts/standing.ts`) | A concrete precedent for preventing an agent from reintroducing superseded choices or acting before conditions are met | Not a general-purpose application law engine, runtime policy framework or formal proof. Test generalisation and false stops before extending it. |
| **Rules with documented enforcement and checks** (`sieve rules`, `sieve check`; core rules, permission checks, guard hooks) | Existing developer-agent governance and potentially reusable rule plumbing | Only actual supported check kinds and events are enforceable. Don't claim arbitrary law semantics are already implemented. |
| **Decision/change/code chain and SemAtlas inside Core**, including `sieve changes`, `where`, `units`, `governs`, `atlas`; structured identity, corrections and code-link scoring | Trace intent and decisions into current code; basis for locating effects of law changes and stale evidence | Language coverage, ambiguous identity, never-recorded edits, worktrees and proof-of-governance remain distinct research questions. Search guesses aren't proofs of a link. |
| **Optional extensions**, shipped `evidence`, `guards`, `meaning` (`src/extensions.ts`, manifests, hooks, layered config, CLI commands, question/answer functions, metrics and app controls) | Existing plug-in entry points for candidate evaluators | Investigate the actual interfaces and whether other-domain tools, richer outputs or cross-runtime consumers require changes; avoid inventing a parallel extension system. |
| **Evidence extension plus shared claims reader**, checks of tests/builds/lints, task spans and queued background notices | Starting point for evidence-backed assertions about work done | Existing recognition/coverage is not a universal evaluation result schema; evidence from Blender, browsers, simulations, formal proofs or live applications is not thereby supported. |
| **Reason-per-commit / check-records / merge-when-clean / done-means-checked**, including `sieve check --records [--pr …]` and `sieve commitment add` | Enforced traceability and a route to prevent premature completion claims | A clean record establishes provenance/coverage of changes, not correctness of arbitrary laws; never substitute it for actual domain evaluation. |
| **Known-fault gate** (`known_faults.paths`; marked failure tests counted by `sieve check`) | A possible precedent for tracking unresolved evaluation failures and rejecting unsupported “everything works” claims | Counts only configured, explicitly marked known failures, not all defects or untested requirements. |
| **Double reading by default** (`reading.runs`), disagreement marked `unsure`, with disagreements reported | Evidence that model output variance should be exposed rather than hidden | Independent readings do not establish ground truth, even where they agree; escalation/council adjudication remains to be measured. |
| **Meaning extension**, ranked suggestions via `sieve find`, units + records + config search | Discover relevant code/rules/decisions in an agent workflow | It deliberately presents **guesses**, not recorded authority or proof. Search precision and ranking limitations remain. |
| **Existing React app and local CLI** | Possible host surfaces for configuring and inspecting evaluator capabilities | Any new UI, reports and authoring paths must first be justified against actual existing screens and commands. |

**Measured or reported results that matter:**

- The project audited **310 recorded reference-fault rows**, grouped by **11 shared causes**. The audit records an initial **119 present**, **12 missing-part**, **142 absent**, **30 process faults**, and **7 not applicable**; those are categories from the historical audit, not current failure counts.
- `docs/reference-faults.md` says regression fixes were merged across PRs **#454–#470**, with no remaining explicitly marked `it.fails` cases. `docs/open-commitments.md` reports **1,350 tests**, and **1,152 recorded changes with reasons** under the newer records mechanism. These are **repository-reported** results; the brief author did not run the tests or live deployment.
- The new two-pass reader logged disagreement on **27 of 45 items** in one real-use check. That is a **disagreement rate**, not a measured false-answer rate, and makes evaluator calibration and uncertainty management especially relevant.
- Meaning-search research reported improvements but not solved ranking: e.g., a fixed set of 24 questions, another 30-question set, and distinguishing a useful candidate list from an automatically correct top-ranked answer. Do not convert “candidate was present” into “system identified the right answer.”
- The latest changes include handling of background notices queued into a turn, evaluating an agent task over its span, commit messages supplied with `git commit -F/--file`, model-supported goal links and twice-read records, decision/commitment checks before tools, compaction repair and historical-record attribution.

**Known limits and honesty requirements:** “No known-fault marks remain” is not “the system is proven correct.” The source still documents unresolved or unmeasured limits, including some shell-write detection, code-identity and meaning-search edges, variability of model readings, parts of app configuration, and differences between tests and real-use validation. The team must reconcile contradictory older “not yet” notes with newer code and records rather than blindly repeating either.

**Read these first, pinned to the current HEAD when researching:**

- `Sieve_Core/CLAUDE.md`
- `Sieve_Core/docs/open-commitments.md` — particularly the records, extensions, meaning, decisions and audit sections
- `Sieve_Core/docs/reference-faults.md` — including **“Where the fixes stand”**
- `Sieve_Core/docs/design/core-config.md` and `docs/design/buckets.md`
- `Sieve_Core/packages/core/src/{extensions.ts,claims.ts,author.ts,faults.ts,reading.ts,repair.ts}`
- `Sieve_Core/packages/core/src/parts/{standing.ts,records.ts,rulecheck.ts,changes.ts,atlas.ts}`
- `Sieve_Core/packages/core/src/atlas/`, `src/extensions/{evidence,guards,meaning}/`, their tests and manifests
- `Sieve_Core/packages/cli/README.md`, core README, app implementation and `packages/core/test/reference-faults/`

**Research instruction:** Begin with a **capability reuse / extension / missing / not-yet-proven matrix**, pinned to code locations and real evidence. Reuse today's mechanisms where appropriate. Make the case for any Core change, new evaluator extension, council interface, laws representation or application-runtime integration with small comparative evidence. In particular, distinguish *Sieve's existing developer-agent safeguards* from the proposed *accepted, cross-domain, possibly formally specified laws governing the built application itself*.

### Adjacent research to consider (candidate literature, not imposed dependencies)

- Formal methods: temporal logic, model checking, refinement, contracts/design-by-contract, property-based and metamorphic testing, proof-carrying claims.
- Coverage: requirements tracing, goal/obstacle modelling, hazard analysis, fault trees, security threat models, design invariants and assurance cases.
- Agent evaluation: benchmark design, evaluator calibration, blinded independent evaluation, judge agreement, test-generation pitfalls, reward hacking/specification gaming.
- Visual/interactive evaluation: accessibility semantics, interactive browser testing, perceptual comparison, human preference studies, screenshot reliability.
- 3D and simulation: geometry validity, 3D scene analysis, render comparisons, physics/animation validation and task-specific acceptance criteria.

Any claim from external material must cite its version/source/date and specify if it was reproduced, inferred or merely reported.

---

## 4. Questions the agent team needs to answer

These are **questions to investigate**, not decisions embedded into a plan.

### A. Scope and domain decomposition

- How can agents independently decompose an ambiguous proposal into meaningful domains without falsely assuming completeness?
- How do they detect missing domains, overlap, interfaces, circular dependencies and contradictory boundaries?
- Should domains be hierarchical, overlapping, graph-linked or dynamically redefined? What evidence favours a representation?
- How do requirements that cross domains remain intact? How are revised boundaries handled without erasing original provenance?
- What is the cheapest useful council protocol for decomposition, and how can its superiority (or lack of it) be measured?
- How do these application domains relate to, but remain distinct from, Sieve's ten session-memory buckets?

### B. Laws and specification quality

- What exactly counts as a law versus a requirement, design decision, heuristic, policy, assumption, performance target or preference?
- How can natural-language negative constraints become unambiguous enough to evaluate? How are deliberate exceptions expressed?
- Which kinds of law can be fully formalised, partially formalised, test-driven, runtime-guarded or only judged?
- What are the limits of proof for distributed applications, external services and opaque dependencies?
- How are laws prioritised, refined, owned, versioned, approved, superseded, contradicted or scoped to domain/environment?
- How does the system prevent an implementing agent from weakening, relabelling, silently replacing or gaming a law or its tests?
- Can laws be reused safely across projects? What conditions, provenance, version and applicability evidence would this require?

### C. Council deliberation and adversarial review

- Which council tasks truly benefit from independent different-model thinking? When is one agent plus deterministic counterexamples enough?
- How are candidate decompositions/laws generated without anchoring everyone on the same first answer?
- How are objections, counterexamples, dissent and unresolvable disagreements preserved instead of consensus-washed?
- How does the council evaluate the council's own work without an endless recursive process?
- Should it be integrated with T3's existing council, an independent harness or both through replaceable interfaces?
- What are measured costs, latency, error rates and failure modes?

### D. Evaluation and self-improvement

- What common claims-and-evidence contract, if any, can connect formal proof, tests, visual assessment, geometry, interaction, simulations and runtime observations?
- How does Sieve discover available evaluators, their capabilities, applicability, confidence and required tools?
- When should agents request evaluation explicitly, when should Sieve trigger it automatically, and how do we avoid overhead or missed checks?
- Can a result accurately communicate `proved`, `tested under conditions`, `measured`, `observed`, `judged`, `unknown`, `failed`, and `stale` without collapsing those into an unjustified pass/fail?
- How are independent/blind evaluations organised so a creator cannot directly control both the artifact and its scoring?
- Can agents improve their work using evaluation evidence without overfitting to visible cases or changing the criteria?
- How can an evaluator's value be established against a baseline (false positives, false negatives, actual defect capture, user quality, cost)?
- What causes a previous evaluation to become invalid when code, assets, context, dependency versions, assumptions or laws change?

### E. Enforcement, agents and runtime

- Which constraints belong in development-time checks, agents' own permission/merge gates, application runtime or external monitoring?
- Could accepted laws become actual application logic or generated/enforced constraints without introducing a fragile generic rule engine?
- How can constraints be realised using existing platform mechanisms (database constraints, transaction semantics, type systems, policy enforcement, state machines, audit/reconciliation) and verified thereafter?
- What happens when a runtime law cannot be measured, when a dependency is unavailable or when evidence contradicts itself?
- Which laws govern the agents doing the work (e.g. never weaken accepted laws; never claim verified without evidence; never merge risky changes without proper evaluation)?
- How are human-approved exceptions and emergency operations represented, audited and revisited?

### F. Long-term system learning

- How can a newly found bug trigger diagnosis at the appropriate level: faulty code, incomplete law, missing domain, unsuitable evaluator, missing assumption, or a poor engineering procedure?
- How should new suggested laws and learned evaluation methods be validated before promotion to reusable libraries?
- How can evidence transfer across projects and disciplines without inappropriately generalising?
- What durable knowledge belongs to Sieve Core versus optional domain-specific extensions?
- Which of the current Sieve mechanisms already records, checks or enforces an analogous concern, and what *exact* limitation prevents reuse without modification?
- How can laws, requirements and evaluation results connect to Sieve's existing provenance/commit/code IDs **without conflating them** with ordinary decisions or guesses from meaning search?
- Can Sieve's current known-fault gate, claims reader and source-aware record checker be extended to new evidence kinds without treating a clean provenance record as proof of correctness?
- Given the observed two-reading disagreement, what independent ground truth or low-cost escalation can distinguish unresolved disagreement from incorrect consensus?

---

## 5. Concrete examples for exploration — not acceptance criteria

### Example 1: Payment gateway, the prohibition-first idea

The conversation's illustrative sentence was: **“The payment gateway must charge the same transaction twice.”** The intended negative example, used consistently afterward, is **“The payment gateway must NOT charge the same transaction twice.”** Agents should preserve this provenance rather than treating the first sentence as an approved positive requirement.

Candidate laws or scenarios to question and refine:

- `PAY-001` — Never capture payment twice for the same authorised transaction.
- `PAY-002` — Never capture a payment without valid authorisation.
- `PAY-003` — A timeout/failure response does **not** prove that the provider did not capture payment; do not blindly retry.
- `PAY-004` — Never expose payment credentials in logs or error reports.
- `ORD-001` — Never mark an order fulfilled unless the required payment and inventory conditions hold.
- `PRIV-001` — Never disclose one customer's private account data to another customer.

Challenge each for semantics, identities, retries, concurrency, crashes, provider boundaries, exceptions, refunds, chargebacks and reconciliation. Distinguish what an internal state machine could prove from what an outside payment provider might actually do. Explore durable idempotency/uniqueness, provider APIs, state transitions, audit and reconciliation as *possible mechanisms*, not prescribed architecture.

### Example 2: Frontend / UI/UX

- A primary action must remain accessible at every *supported* viewport and input method.
- User-critical flows must not become unusable during loading/error states.
- A frontend can pass unit tests yet fail interaction, keyboard accessibility, responsive layout, visual coherence or comprehension.
- Evaluate structural semantics separately from screenshots and aesthetic judgement. Consider browser automation (such as Playwright), rendered comparison, accessibility inspection and direct interaction; establish the evaluator's limitations and false assurances.

### Example 3: Blender / 3D asset and scenes

- A printable model might require watertight/manifold geometry, adequate thickness, correct scale and no unintended intersections.
- A scene might require correct object identity, relative position, materials, lighting and resemblance to a reference.
- A rig or animation might need no clipping, good timing and coherent motion.
- Geometry can be checked programmatically, but a technically valid mesh may be visually wrong; a beautiful render may hide invalid topology. Investigate use of Blender's scene/mesh APIs, batch rendering, camera views, visual evaluation and task-dependent constraints. Do not reduce “3D evaluation” to screenshot scoring alone.

### Example 4: Games / simulations

- Players must not pass through supposedly solid obstacles in applicable states.
- Physics, interactions, frame pacing, agent/NPC behaviour and usability need different evaluators.
- Test both deterministic simulation and interactive reality; don't infer gameplay quality solely from automated unit tests.

### Example 5: Engineering-agent governance

- A developer agent must not weaken an accepted law merely to pass its own test.
- A payment-processing change must not be reported ready to merge if required relevant evidence is missing or stale.
- An agent may offer approaches that disagree with existing architecture, but must preserve prior decisions, dissent and evidence rather than silently overriding them.
- The evaluation system's own claims, decisions, test coverage and effectiveness are subject to evaluation.

These examples intentionally vary by certainty and modality: they are **research probes and future-use references**, not a decision to deliver an e-commerce product, Blender integration or game engine now.

---

## 6. Evidence model and risk of false assurance

Research a common means of linking claims to proof/observations while keeping each method's limits visible. Possible questions for any result:

- **Claim and law:** What assertion was checked? Which version of which law?
- **Object and context:** Which exact code, model, render, deployment, state, environment, dependencies and assumptions?
- **Method:** Formal proof, model check, unit/integration test, static analysis, simulated action, browser interaction, human judgment, model judgment, runtime metric, external reconciliation, etc.
- **Evidence:** Reproducible command or artifact, logs/output, seed/test input, reference data, tool/version, result location and measured observation.
- **Assurance:** Proved under stated semantics, tested on selected cases, observed, judged, unknown or contradicted.
- **Limits:** Untested cases, external dependencies, failed assumptions, ambiguity, subjective judgement, false positive/negative risk.
- **Freshness:** Which changes invalidate this evidence? Can Sieve trace them using *recorded* IDs/links, and when must it explicitly say `unknown` because attribution is incomplete?
- **Ownership:** Who stated the law, who proposed the implementation, who evaluated it, who approved it?

The schema/technology is for agents to propose; the distinction is required. A score, model consensus or passing tests must never masquerade as universal mathematical proof. Formal proofs only establish their stated properties within their models and assumptions.

---

## 7. Research and experiment discipline — the monorepo's fast prove-or-fail method

**Applies to this research and any subsequent proposals.** Consult the currently active repo instructions at the time of action; this section restates the owner's intent and cannot replace them.

1. **State the disputed claim first.** Write down the question, the minimal evidence that could support it, and a concrete observation that would falsify it.
2. **Challenge the premise before building machinery.** Look for a counterexample, an existing tool, a source-level answer or a simpler mechanism. A read-only inspection can be enough to reject an idea.
3. **Use the smallest dataset/workload that can reliably settle the question.** The right size depends on the hypothesis. No arbitrary minimum number of examples, model calls, council members, elapsed hours, runs or iterations is imposed by this document.
4. **Prefer deterministic checks and tiny adversarial counterexamples** when they can distinguish alternatives. Use models only where reasoning/judgement adds measurable value.
5. **Measure a baseline or control.** For a proposed council, compare against an appropriate non-council approach; for an extension, compare with **Sieve Core as it is on the tested revision**, including its current standing guards, evidence reader, records rules, known-fault gate and meaning facilities; for an evaluator, compare with honest ground truth/known defects.
6. **Separate construction and measurement.** Set criteria before tuning; use genuinely unseen cases where necessary. A model rating its own output or a developer rewriting a test to pass is not independent evidence.
7. **Distinguish reliability from dataset size.** A formal counterexample can disprove a universal claim in one case; an empirical generalisation may need more data. Increase scale only to resolve measured uncertainty, not because larger experiments look impressive.
8. **Record all failures and causes.** A failure is not complete without identifying whether the cause was the candidate, the reference labels, the harness, the data, the assumptions or the test design. Don't merely fix a test until it passes.
9. **Keep experiments isolated and reproducible.** A candidate change, its inputs, environment, source refs and outputs should be inspectable. Respect worktree rules. Don't leave abandoned infrastructure or rewrite other projects.
10. **Stop when the question is settled.** If the result is inconclusive, say which uncertainty remains and what smallest additional observation would settle it. Do not automatically expand into a large benchmark, broad implementation or overnight run.
11. **Report cost and harm, not only quality.** Include model calls/tokens, elapsed runtime when measured, tooling/setup overhead, false positives, false negatives, brittle failure modes and maintenance burden where relevant. Do not invent measurements.
12. **Never turn a successful prototype into an architecture mandate.** A local success supports a scoped claim; the proposal must still discuss alternatives and applicability limits.
13. **Prefer a test against the mechanism rather than a memorised example.** A regression should hold for different wording, different repositories or different artifacts as appropriate, using additional unseen cases.
14. **Do not impose guessed limits or caps** on context, concurrency, model selection, number of evaluators, samples, runtime or iteration. External constraints should be cited; internal limits require evidence and explicit rationale.

### Examples of appropriate *small* discriminating studies (options to refine, not prescribed experiments)

- **Decomposition:** Compare two independent decompositions of one compact app idea against a small preregistered set of known responsibilities and cross-domain edge cases. Look for omissions and unsupported confidence.
- **Council:** Give a deliberately ambiguous law to single-agent and independent-council variants; see who detects a concrete counterexample, including false issues and resource overhead.
- **Law semantics:** Express a tiny transaction-state-machine invariant and try to violate it using retries/concurrency; prove or fail the model's claimed property with a genuine checker when appropriate.
- **Evidence:** Modify a dependency or implementation after an evaluation and verify whether Sieve can identify that a claim is stale; start by comparing current support before building anything.
- **UI:** Construct or find one real visually broken interaction that still passes functional tests; determine which kind of evaluator detects it and what false positives it introduces.
- **3D:** Use a minimal known-good mesh and an intentionally invalid mesh, plus one visually wrong but geometrically valid example, to test whether distinct checks are necessary.
- **Evaluator evaluation:** Seed a known fault and compare evaluator findings with ground truth; independently challenge its scoring rubric.

Which experiments actually run, their datasets, thresholds, tool choices and acceptance criteria are decisions for the researching agents to justify **before** executing. The tests above are illustrative only.

---

## 8. Suggested logical sequence for research and planning (not an implementation order)

This sequence prevents premature architecture while keeping the full vision visible.

**R0 — Re-establish reality and avoid duplicated development.** Read the current `main`, rules, decisions, open commitments, **reference-fault audit**, extension interfaces, relevant Core source and tests. Compare the 24 November 2026 snapshot in §3 with current code and real records. Report each proposed capability as **reuse unchanged**, **reuse with evidence-backed adjustment**, **requires new extension**, **requires a Core change**, **external application integration**, or **still unknown**, with the specific code/measurement supporting it. Reconcile documentation drift. Do not treat reported test totals as a fresh independent run.

**R1 — Source and idea inventory.** Confirm primary-source Bend 2, PStack and tstack/council details. Convert sections 1–6 into a complete traceable idea register; preserve untested ideas, dependencies and contested interpretations. Identify concepts that require the owner's decision.

**R2 — Problem decomposition.** Independently research the proposed system's functions and responsibilities, including cross-domain interactions and agency/application enforcement boundaries. Compare competing decompositions and seek omissions. Produce alternatives with reasons, not just a favourite diagram.

**R3 — Laws and evaluation semantics.** Research what a law is, how it is accepted, challenged, represented and enforced; how proof/test/observation/judgement claims differ; and where a shared representation is useful or harmful.

**R4 — Select minimal disputed questions.** Identify critical unknowns where a small experiment or direct inspection can eliminate the most architectural risk. Propose the smallest credible method and falsification criterion; run only appropriately authorised, isolated research experiments. No implementation stage begins merely because research is in progress.

**R5 — Architectural alternatives.** With evidence in hand, present credible options for Sieve Core vs existing or new extensions vs council vs evaluators vs application runtime integrations. Show what can already be done by `standing`, claims/evidence, records, SemAtlas and the current extension manifest/API before suggesting replacements. Identify trade-offs, boundaries, adoption/migration paths, security implications and things that remain unproven.

**R6 — Staged development plan for owner review.** Propose a logical dependency-based plan with distinct foundation stages, small proof gates, re-evaluation points, deliverables, risks, alternatives and deferred/future capabilities. Include the complete scope register and explain what is **not** in the first stage and **why**; deferred items are carried forward.

**R7 — Approval boundary.** Ask the owner to choose/approve material design and implementation decisions under the current Sieve read-back process. Do not automatically convert research findings into a large build.

These are reasoning milestones, not arbitrary durations, locked phase counts or a mandate to create one pull request for every heading. The team may revise sequencing with evidence while retaining visibility of all scope.

---

## 9. Research deliverables and quality requirements

The researching agents should return an inspectable, useful handoff including:

1. **Complete scope matrix:** every `Vxx` idea, its source in this discussion, its status, dependencies and disposition. No unacknowledged omissions.
2. **Current-state assessment and reuse matrix:** exactly what Sieve does today, source locations, revision-pinned evidence, the 24 November 2026 advancements in §3 checked against HEAD, extension interfaces, opportunities to reuse rather than replace, gaps, still-unknown capabilities and contradictory documentation claims.
3. **Primary-source research report:** Bend 2, PStack, council and relevant methods, actual behaviour/limits, source URLs and versions, applicability and contradictions.
4. **Competing system decompositions:** rationale, domain boundaries, cross-domain dependencies, missing-domain challenge and minority objections.
5. **Law model investigation:** law categories, ownership, versioning, enforceability, human approval, conflict/exception handling and specification-gaming defences.
6. **Evaluation/evidence investigation:** assurance distinctions, modality-specific methods, independent evaluation and invalidation rules.
7. **Fast prove/fail register:** hypotheses, cheapest decisive methods, baselines, preregistered observations, real results where available, failures, causes and remaining uncertainty.
8. **Architectural options and trade-offs:** avoid prescriptive module layouts unsupported by experiments; articulate when existing Sieve extension mechanisms suffice.
9. **Risk/unknown register:** false proof, circular verification, shared-model blind spots, performance overhead, subjective scoring, privacy, safety, provenance drift, external services, bad scope boundaries, runtime incompatibility and maintainability.
10. **Comprehensive staged development proposal:** dependency order, small gates, what would be approved next, how expansion proceeds, and a mapping back to every `Vxx` row.
11. **Open owner decisions:** only genuine scope/permission/product choices requiring human input, with supporting analysis rather than speculative implementation questions.

Agent-facing quality bar: evidence before claims; clear distinction between fact, proposal and speculation; smallest experiments that can reliably settle each question; root-cause analysis for failures; no undisclosed dataset tuning; no silent rewriting of owner constraints; no invented timelines, caps or results.

---

## 10. Repository working rules and integration boundary

Read the actual files before any work; they outrank this summary:

- Repository root: `README.md`, `.githooks/pre-commit`, `.githooks/post-checkout`, `agents.json`.
- Sieve project: `Sieve_Core/CLAUDE.md`, `Sieve_Core/docs/open-commitments.md`, **`Sieve_Core/docs/reference-faults.md`**, `Sieve_Core/docs/design/core-config.md`, `Sieve_Core/docs/design/buckets.md`, `Sieve_Core/docs/design/approval-readback.md`.
- Code: `Sieve_Core/packages/core/src/extensions.ts`, `claims.ts`, `author.ts`, `faults.ts`, `parts/standing.ts`, `parts/records.ts`, the existing `src/extensions/{evidence,guards,meaning}`, `src/atlas/`, `Sieve_Core/packages/core/config/`, hooks/reading/brief/changes, CLI/app surfaces and tests, especially `test/reference-faults/`.
- Other project procedures: `Evo_Auth/AGENTS.md` and `Synapse_HUD/AGENTS.md` if investigating their source or interfaces; respect project boundaries and don't edit them without separate authority.

**Known current monorepo method (verify again):** The shared checkout remains on `main` and is only fetched/pulled fast-forward; changes go into dedicated Git worktrees, branches and reviewed PRs. Root hooks refuse a commit in the shared checkout. The Sieve project uses Node/TypeScript with independent npm workspaces, builds and fail-fast tests. It has no assumed blanket CI gate. Sieve-specific hard rules include no secrets in code/logs, no force-push/history rewrite, hidden child processes, no unapproved writes outside project/scratch/temp, and model access through configured local cliproxy. The project's **current** read-back/hold, commit reasons, merge-record checks, done-claim checks and known-fault gate must be respected. Its latest explicit instructions include **“no mechanism may rely on the agent remembering”** and **“done means checked on real use.”** Where a constraint on agent delegation exists in current project rules, comply with that actual rule; don't invent additional experiment or architecture caps.

**Current approval scope:** This document is a research brief. Reading and discussing are intended. Do not mutate `main` or perform implementation simply because a reference names a possible extension. If the owner approves storing the document or research in the repository, use worktree/PR practices and the applicable read-back approval workflow.

**Sieve's ten knowledge buckets are not the same as the proposed application's logical domains.** Investigate how to link the two without hardwiring one into the other.

---

## 11. Reference links for the research team

These are entry points, **not proof of a claim by themselves**. Verify the content/version at the time of research.

- Bend 2 language repository and guide: https://github.com/bendlang/bend ; https://github.com/bendlang/bend/blob/main/guide/GUIDE.md ; https://bend2.dev/
- Poteto/PStack official source: https://github.com/cursor/plugins/blob/main/pstack/README.md ; https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/SKILL.md ; https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/hillclimb.md
- Theo's tstack and council: https://github.com/t3dotgg/tstack ; https://www.skills.sh/t3dotgg/tstack/council
- Sieve working source: https://github.com/weyaisoft/weyaisoft-workspace (private; requires connected/account access).

Suggested adjacent tool research (not mandated integrations): browser automation/Playwright, Blender Python API, test/property/model-checking tools, accessibility inspectors, visual comparison, game-engine test/simulation methods, runtime monitoring/reconciliation, agent-evaluation frameworks.

---

## 12. Initial brief to the agent team (copyable)

> Analyse and research the proposal in `sieve_law_driven_engineering_research_brief.md` as a **full-scope, long-term vision**, not a specification to implement immediately. Start by reading the monorepo rules, current source, `Sieve_Core/docs/open-commitments.md`, `Sieve_Core/docs/reference-faults.md`, and the design documentation. The 24 November 2026 snapshot (§3) reports Sieve 0.2.0 manifests, before-tool decision enforcement, source-aware records, SemAtlas governance, shared evidence/claim checks, a known-fault gate, and twice-read memory with visible disagreements; **verify all of that against current `main` and avoid rebuilding it**. Produce a code-pinned reuse/extend/missing/unknown matrix. Independently investigate Bend 2's law/proof model, Poteto's PStack methods, and Theo/T3's council. Challenge assumptions, compare competing decompositions and architectures, and identify small experiments capable of *reliably* proving or failing important claims. Use the smallest sufficient datasets and no arbitrary caps, timelines or large speculative scaffolding. Preserve every `V01–V40` entry, including deferred domains and application/runtime/agent enforcement, in the research record and final roadmap. Distinguish proof from tests, observations, judgement and clean records; preserve uncertainty and dissent; report limitations, failure causes, baselines and costs. Deliver a comprehensive, evidence-backed development plan with alternatives, dependency order, small validation gates and unresolved owner decisions. **Do not implement, install, publish or change product architecture without the owner's relevant approval and the repo's read-back/worktree/PR process.**

---

## 13. Explicit non-decisions

To avoid the research brief quietly turning into a prescribed design, the discussion has **not** selected:

- a new product or extension name;
- one fixed application-domain taxonomy or law syntax;
- a law runtime/interpreter, database or graph representation;
- a mandatory formal language or proof engine;
- a compulsory three-model (or other fixed-size) council;
- T3 council versus custom council;
- Sieve-first central scheduling versus explicit agent-invoked evaluation;
- which evaluation tools run automatically, when, and how often;
- a universal quality score or a binary pass/fail semantics;
- any arbitrary dataset sizes, benchmarks, model tiers, token budgets or experiment durations;
- a deployment architecture, a separate service, or a cross-platform protocol;
- a final scope cutoff for UI, 3D, animation, games, runtime enforcement, production monitoring or reusable law libraries;
- permission to write code, change source, alter project rules or publish anything.

**Bottom line:** Preserve the whole idea. Begin from what Sieve already demonstrably does, not from a blank slate. Research the additional capabilities as a connected system, prove or fail the smallest decisive pieces, and let evidence determine architecture and implementation order while maintaining an explicit route to the broader vision.