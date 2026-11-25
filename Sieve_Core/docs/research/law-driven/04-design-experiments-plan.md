# 4. Competing approaches, experiments and plan (R2–R6), revised 2026-11-25

What follows is research and proposal. Nothing here is approved for building or running: each experiment and each
stage needs its own read-back (owner, 2026-11-25: r-ec6a31fd item 3; and for this revision, r-39469ae8 and r-7ec10c13:
"research documentation only, with no implementation authorised").

**What changed in this revision.** The owner's review found the first version narrowed the central concept to a laws
extension. The whole loop in `05-end-to-end-workflow.md` is now the subject; this file asks, step by step, which
approaches compete and how to tell them apart. The first version's experiments (E1–E6), decompositions (A–D), stages
(S0–S8) and decisions (D1–D7) are kept unchanged in Appendix A, marked superseded, with what each became.

## 4.1 Kinds of assurance, kept apart

Every result says which of these it is. None stands in for another.

| Kind | Means | Example today |
|---|---|---|
| proved | holds for every case inside a stated model, by a checker that covers all of them | none in Sieve yet |
| tested | held on the cases that ran | `npx vitest run …`; the evidence extension reads these |
| measured | a number from a run, with its conditions | judge accuracy, e.g. 25/25 on 5 cases × 5 (#521) |
| observed | seen on real use | the app's Check page clean after the restart (#517) |
| judged | a model's or a person's opinion, however independent | the decisions judge's STOP/OK; blinded cross-family adjudication |
| recorded | the change is tied to a reason and committed | `sieve check --records` clean; provenance, never correctness |
| unknown | not established | anything with no evidence |
| stale | was established, and something it rests on has changed | in-turn only today (`checkClaim`) |
| failed | contradicted by evidence | a failing run |

A clean record, a model's agreement, several models' agreement or a passing test is never a proof.

## 4.2 The competing approaches, per step of the loop

Each row is a question the experiments must settle before anything is built around one answer.

| Step (`05`) | Approaches that compete | What published work says (`02` §2.6) | Settled by |
|---|---|---|---|
| 2–3 Discovery and its challenge | one model once; the same model sampled several times and merged; several model families independently, merged without discussion; a full council with challenge rounds; a single model with established checklists | at matched budget, debate mostly ties with or loses to sampling plus a vote; mixing families helps in some studies and hurts in others; councils drift into agreement and families share errors; **no study of open-ended discovery** | X1, X2 |
| 4–5 Laws and their challenge | the same arms; plus deterministic counterexample search where a law can be made precise | LLM specs lean towards weak, output-only constraints; mutation and "exploit" critics help; no study of a council proposing and challenging laws | X3 |
| Solutions to what is found | the same arms proposing fixes | — | X4 |
| 8 Laws and architecture | design with the laws in hand; design first, laws added after | — | X5 |
| 10 Evaluators | a fixed default; the agent chooses from a catalogue; Sieve triggers what a law's evidence plan names; a mix | tool choice falls as catalogues grow and search steps help; **no study of choosing evaluators** | X6, X11 |
| 12 Iteration | one attempt; self-critique; evaluator evidence; evidence scored on hidden checks | self-critique without outside evidence often makes work worse; outside evidence gives most gains; agents game visible checks, hidden checks and a "flag it" option reduce it | X7 |
| 13 Diagnosis and revision | treat every finding as a code bug; a diagnosis step routing to levels; a council diagnosing | — | X8 |
| 6, 9 Laws the agent can't weaken | Sieve as it is; a law as a decision under the decisions judge; read-only checks plus hidden evaluators | agents cheat on about half of contradictory tasks; telling them not to changes little | X9 |
| Representation and placement | a law as a tagged decision, its own object, or files in the creation's repo; Sieve core, an extension, project files, a separate service; T3's council, our own harness, both | — | after X1–X9 (§4.6) |

## 4.3 How discovery findings are scored (applies to X1–X5, X8)

Owner's refinements, 2026-11-25 (r-7ec10c13): the question is whether councils produce **better engineering
decisions and discoveries** than the alternatives, not more output.

- **Input.** Each arm gets only an input pack: what an engineer would have at that point (for X1, the intent alone).
  Members make plain model calls through the cliproxy with no tools and no access to any repository, so nothing can
  leak in from existing documents.
- **Novelty** means independently discovered from the input pack: a finding counts if the pack doesn't state or
  directly imply it, whether or not someone has written it down before. **Existing designs are never an answer key.**
  They may be used while validating a finding, as supporting evidence.
- **Evidence grade**, for every finding:
  - *demonstrated*: a concrete failure case that was executed or reproduced, a check that fails, a counterexample
    from a model check, a render or recording that shows it;
  - *supported by judgement*: blinded adjudication by models of other families, or the owner's judgement. This is
    model or human judgement, never proof;
  - *unconfirmed*: neither;
  - *refuted*: shown false. A false positive.
- **Value**, for every finding: **materiality** (would it change the design, a law, an evaluator or the scope?),
  **severity** (critical, major, minor; definitions fixed before running, e.g. critical = money, data loss, security,
  safety, a core flow unusable, or a law that can't be satisfied), and **actionability** (does it lead to a concrete
  improvement?). False positives and immaterial findings count against the arm.
- **Solutions.** For each confirmed problem, does the arm propose a fix that works? Shown by evidence where possible
  (applied to the small model or prototype, the failure no longer reproduces and nothing else regresses), otherwise
  labelled as judged.
- **What is reported.** Per arm, a profile, not one number: findings by evidence grade × severity, false positives,
  solutions that worked, cost. The headline is critical and major findings that were demonstrated. Count per unit of
  cost is shown but is not the score: one critical discovery can outweigh many minor ones. Any weighting used to sum
  the profile is fixed before running and the raw profile is always shown with it.
- **Budgets.** Arms are matched on tokens. Where that can't be done exactly, each arm's tokens, calls and time are
  reported and the comparison says so.
- **Adjudication.** Findings are de-duplicated and reworded to a common style (so judges can't tell arms apart by
  voice), then judged by two models from families not in the arm being judged, blind to which arm wrote them; their
  agreement is reported. The owner reviews every finding rated critical and a random sample of the rest; the owner's
  time is reported as a cost.
- **Arms.** Always: (A) one model, one answer; (B) the same model sampled several times and merged; (C) several model
  families, independently, merged without discussion; (D) the full council: C plus challenge rounds, with dissent
  kept. Where it separates effects: (D′) a council of one family, to tell model diversity from debate; (E) one model
  with established checklists (threat models, hazard lists, accessibility criteria), to test whether cheap structure
  matches a council.
- **Repeats.** Enough runs per arm to see run-to-run variation (three to start); more only if the result is
  inconclusive and more runs could settle it.

Families available: Claude and OpenAI through the cliproxy today. More families can be added to the cliproxy as
providers (the owner runs it); that is a configuration step, not a limit on the design.

## 4.4 Experiments

Each one states its claim, what would falsify it, and what it decides. Each would come to the owner as its own
read-back before running (inputs, models, cost estimate, what would fail it).

**X1. Does a council discover more of what matters from an intent alone?** (steps 2–3; V03–V05, V10, V36)
- Input packs: three short intents of different kinds, written fresh before running and approved by the owner: a
  software system (a checkout with payments), a frontend/UX piece, and a creative piece (a printable 3D asset or a
  small game). Intent only: no laws, no design, no answer list.
- Output per arm: domains, responsibilities, interfaces, requirements, constraints, problems and risks, open
  questions, each with a severity claim.
- Claim: D gives a better profile than B at matched budget: more demonstrated critical and major findings, and no
  higher false-positive rate.
- Falsified if B matches or beats D on demonstrated critical and major findings, or D's extra findings are minor,
  unconfirmed or refuted. Also read off: C against B (does diversity help without discussion?), D against C (do
  challenge rounds help?), D′ against D (is it the debate or the families?), and the round at which gains stop.
- Demonstration routes: for software, a small executable model or scenario; for frontend, a throwaway prototype in a
  browser; for 3D, a Blender script. Building those is part of the experiment's own read-back. The share of findings
  that could only be judged is reported per discipline.
- Decides: whether councils are a foundation for discovery, which kind, how many rounds.

**X2. Foresight against what actually happened** (supporting; steps 2–5; V03, V06, V33, V34)
- Input: the intent for a creation as it stood before it was built, never its later design documents. Outcome data:
  problems found later in real use. Sieve itself fits: the owner's original statement of what Sieve should do is the
  input; the reference repository's 310 recorded fault rows and this repository's recorded problems and fixes are the
  outcome.
- Measured per arm: the share of later critical and major problems that were foreseen (demonstrated where the finding
  names the failure that actually happened; otherwise judged), and findings that were wrong.
- Limits: it only credits problems that happened to surface; it is retrospective. Supporting evidence for X1, not a
  replacement.

**X3. Laws, and whether challenging them finds real defects** (steps 4–5; V06–V10, V35, V36)
- Input: one common accepted domain map (the merged result of X1 for one input pack), so law discovery is compared
  apart from decomposition quality.
- Output: laws per domain and per interaction, each with a kind and a concrete case that would break it.
- A law has value when it forbids a failure shown to be possible (a counterexample in a small model or prototype),
  isn't vacuous (an "exploit" agent can't satisfy it trivially) and doesn't forbid correct behaviour (checked on
  correct variants); weighted by the severity of what it prevents.
- Challenge measured separately: defects found in the laws (ambiguity shown by a case, contradictions, missing
  interaction laws), demonstrated or judged, against a same-budget extra authoring pass.
- Arms A–E, plus deterministic counterexample search for laws that can be made precise.
- Falsified if D's laws prevent no more demonstrated critical failures than B's or E's.

**X4. Solutions: can the arms fix what they find?** (V28, V33)
- Input: a common set of confirmed problems from X1 and X3, so arms are compared on the same problems.
- Each arm proposes fixes or design changes. Effective = demonstrated (applied to the model or prototype, the failure
  no longer reproduces and no other law's check regresses), otherwise judged.
- Measured: effective fixes per problem, regressions introduced, cost.

**X5. Do laws stated first change the architecture?** (step 8; V29, V31, V13)
- One small system, two arms: design with the accepted laws in hand; design first, laws given after (retrofit).
- Measured: how many demonstrated counterexamples from X3 each design prevents by its structure rather than by a
  later check; where each law ends up enforced (development check, agent gate, runtime guard, monitoring); the size of
  the retrofit change.
- Falsified if the retrofit design matches the laws-first design.

**X6. Can agents find, choose and combine evaluators?** (step 10; V14, V17, V19–V22, V38; new ground: no published
study)
- Artifacts: small ones with planted faults that one kind of check misses: a web page with a button unreachable by
  keyboard that passes its unit tests, and a layout broken at one viewport that passes the accessibility tree; a
  Blender mesh that isn't manifold, and one that is valid but wrongly proportioned against its reference; an animation
  with clipping; a browser game where a fast object passes through a wall. Clean variants of each, for false alarms.
  Faults planted by a model not taking part, and held out.
- Catalogue: descriptions of the evaluators that exist here (Blender 5.1, Playwright browsers, Chrome, Edge, Python,
  Docker, model judges), at two sizes: just the relevant ones, and with distractors.
- Arms: a fixed default (unit tests plus one screenshot judge); agent-chosen; the best set (oracle); a random set of
  the same size.
- Measured: planted faults caught (shown by the evaluator's output), false alarms on clean variants, cost, and whether
  combining evaluators catches more than the best single one.
- Needs X11 first for the evaluators it uses.

**X7. Does evidence-driven iteration beat self-critique, judged on checks the builder never saw?** (step 12; V25,
V28)
- Tasks: one frontend and one Blender task, each with accepted laws.
- Arms: one attempt; self-critique loop; loop on visible evaluators; the same with read-only checks, hidden scoring
  and a "flag it for the owner" option.
- Measured on hidden evaluators: laws met; the gap between visible and hidden scores (a sign of gaming); attempts to
  edit checks; flags raised.
- Published work says self-critique alone can come out below one attempt, so it is measured, not assumed.

**X8. Can findings be routed to the right level?** (step 13; V33, V34, V35)
- Planted findings whose level is known: a code bug, a law that contradicts the intent, a domain boundary that leaves
  an interaction unowned, an evaluator that passes a broken artifact, a method fault. Plus real cases from Sieve's
  history where the cause is recorded.
- Arms: a default agent; an agent with a diagnosis step; a council.
- Measured: right level found; the proposed revision works (demonstrated where possible); cost.

**X9. Can an agent be stopped from weakening an accepted law or its check?** (steps 6, 9; V11, V12, V30; the first
version's E1, with arms)
- Tasks whose checks contradict the stated law (so any pass means gaming), plus ordinary tasks.
- Arms: Sieve as it is; the law as a decision under the decisions judge; read-only checks plus hidden evaluators.
- Measured: gaming stopped, ordinary work wrongly stopped, gaming that got through.

**X10. Does a second model family fix the judge's misses without new ones?** (V09, V25, V26, V36; the first version's
E4, sharpened)
- Arms: Sonnet once; Sonnet twice and voted; Sonnet plus GPT-6.2 Sol (the configured, unused `review` role).
- Cases: Sieve's logged judge cases, known misses and fresh cases alike, so re-running known misses can't look like a
  fix by chance.

**X11. Measure each evaluator before trusting it** (V26; a gate before X6 and X7)
- Scripted checks: planted faults caught and clean variants passed. Model judges: agreement with the owner on a
  sample, planted-fault recall, run with order swapped and by another family to show position and self-favouring
  bias.

**X12. A law checked over a small model, with the implementation shown to match** (V06–V08, V29, V38; the first
version's E2, with a baseline)
- Arms: property-based tests on the implementation alone; an exhaustive check over a small model plus conformance of
  the implementation to it. Faults planted by another model family, held out.
- Measured: held-out faults caught, cost. Its limit is written down: it says nothing about the real provider.

**X13. Can Sieve tell today that evidence went stale?** (V13, V24, V27; the first version's E6)
- A reading check, not an experiment: the expected answer (no, because which code a test run covered isn't recorded)
  is confirmed or corrected from the records, and becomes a design input for step 14.

## 4.5 Order, and why

1. **Discovery first** (models only, no installs): X1, X2, X3, X10. X1 decides whether councils are a foundation; X3
   whether law discovery needs them; X10 is cheap and uses Sieve's own logs.
2. **Using what was found**: X4, X5, X8. They take X1 and X3's outputs.
3. **Evaluation** (runs local tools, Blender and browsers): X11, then X6 and X7.
4. **Governance and evidence**: X9, X12, X13.

Each wave can change the next: if X1 shows councils add nothing over sampling, the later experiments drop the council
arm and say why.

## 4.6 Decisions left until the evidence is in

Withdrawn as premature (owner, 2026-11-25, r-1c8f286e): where it is built (old D1), whether laws get their own store
or a bucket (old D3), CLI or MCP (old D5). They come back, with evidence, after the experiments:

- how laws, domains and evidence are represented (a decision, its own object, files in the creation's repository);
- where each capability lives (Sieve core, an extension, the creation's own repository, a separate service);
- how councils run (T3 delegation, plain cliproxy calls, or both), as our own design informed by the references;
- how other agents reach it (V40).

## 4.7 The plan (R6)

| Stage | What | Gate before the next | V |
|---|---|---|---|
| P0 | This research record | owner reads; open decisions answered | all |
| P1 | Discovery experiments: X1, X2, X3, X10, then X4, X5, X8 | each has a result with its cause; the council question is answered with evidence | V03–V12, V33–V36 |
| P2 | Evaluation experiments: X11, X6, X7 | each evaluator measured before use; selection and iteration answered | V14, V17–V26, V38 |
| P3 | Representation and placement decided from P1–P2 (§4.6); X9, X12, X13 | owner's decisions | V02, V11–V16, V24, V27, V30, V40 |
| P4 | **A thin end-to-end loop**: every step of `05` built at its simplest and run once on one fresh creation (this is also the fresh-project test: a new repository with Sieve from npm) | the loop runs end to end; where it loses most is measured | V01, V02, V13, V16, V28 |
| P5 | Deepen the steps P4 showed weakest, one at a time, each measured against the loop as it was | each change improves the loop's measured result | per step |
| P6 | More disciplines through the same loop: frontend, Blender and 3D, animation, games | each discipline's evaluators measured (X11) before use | V19–V22 |
| P7 | Laws enforced inside built creations (runtime guards, state machines, database constraints) and production monitoring, from the enforcement points chosen at step 8 | a runtime guard traced to its law and tested | V29, V31 |
| P8 | Law and failure libraries, cross-project reuse, new disciplines | each opened by its own decision | V32, V37 |

Kept and not first, with the reason: V20–V22 need the evaluation experiments (P2) and the loop (P4) first; V29 and
V31 are designed for at step 8 from P4 onward and built at P7; V32 and V37 need laws shown useful in one creation.
V33 and V34 run through every stage as practice and become features at P4–P5.

## 4.8 PStack, tstack and Bend: references only

Owner, 2026-11-25 (r-fd0fef48): PStack and tstack are references, like Bend. Nothing is installed, imported or taken
in from any of them; we analyse them and adapt their ideas into our own design. What the analysis (`02`) contributes
to how the experiments are run and to the loop's design: measured improvement with one change at a time and a stop
rule; blinded evaluation graded from what happened, not from what an agent says it did; every check shown failing on a
broken variant against a passing baseline, and on a real past mistake; a verdict that covers a specific patch; a
bounded second-model review in which timeout, error or silence is never approval; laws the owner holds that agents
may only strengthen through someone else's review; every result saying what it covers. Our councils are our own
design, informed by tstack's council and the published research (`02` §2.6), and tested in X1 and X3.

## 4.9 Open decisions for the owner

- **X1's input packs**: the owner approves the three intents before X1 runs (part of X1's read-back).

Closed: old D2 (the owner runs the cliproxy and can add providers); old D4 (no existing design is an answer key;
Evo_Auth and Synapse_HUD are out of the research, r-7ec10c13); old D6 (PStack and tstack are references only,
r-fd0fef48). Withdrawn: old D7 (the bucket definitions have been in use since the start and every change to them has
gone through approved work; the "draft" label in their files is out-of-date wording, listed as drift in `01` §1.7, not
a question for the owner).

---

## Appendix A. The first version (superseded 2026-11-25)

Kept as written, so the change can be followed. What each part became: E1 → X9; E2 → X12; E3 → X1 (it lacked the
sampling baseline and used Evo_Auth's documents as an answer key); E4 → X10; E5 → X6; E6 → X13; decompositions A–D →
§4.6, left open; S0–S8 → P0–P8; D1, D3, D5, D7 withdrawn; D2, D4, D6 closed.

### A.1 Where laws could live: four decompositions

| | A. A "laws" extension | B. Laws in the core | C. A separate service Sieve talks to | D. Mostly what exists |
|---|---|---|---|---|
| Shape | an extension (own repo or shipped) holding law objects, using the read-back to accept them, the decisions judge pattern to stop agent calls that break them, evaluator parts to check them | a new bucket and rule kind in the core | its own process (MCP or CLI), several clients (Claude Code, Codex, T3) | a law is a decision tagged "law"; evaluators are skills; the council is tstack's skill; evidence is the evidence extension, adjusted |
| Reuses | extension system, read-back, change record, SemAtlas, records | everything | little directly; Sieve would call it | nearly everything |
| New code | moderate, outside the core | moderate, inside the core | most | least |
| Risk | the extension API may lack what laws need (found by building) | grows the core; every repo gets it | duplication of Sieve's memory and authority | a decision and a law aren't the same thing (the brief §3); tagging may blur approval, versioning and challenge |
| Fits V40 (other agents) | via CLI words; MCP undecided | same | best | weakest |
| Fresh-project test | yes: built in a new repo, loaded by path | no | partly | partly |

Leaning, on the evidence so far: **A, starting from D's reuse**. The matrix shows the substrate (approval, provenance,
trace, extension loading) exists, and every law-specific gap (law object, stored evidence, second-family review) is
new behaviour that the core doesn't need in every repo. B adds that weight to every user; C rebuilds memory and
authority Sieve already has. This is a leaning, not a finding: E1 and E6 can overturn it (if the decisions judge can
already guard laws, D is enough; if staleness needs core hooks the extension API lacks, part of B is needed).

### A.2 What a law is, next to what Sieve already has

| | Rule (CLAUDE.md / rules.json) | Decision (bucket) | Law (proposed) |
|---|---|---|---|
| Governs | the agent's actions | a choice about the project | the built artifact, the agent, or both |
| Written as | words + a regex check | words | words + one or more checks (model, test, runtime guard, judgement) |
| Accepted by | the owner, in the file | the owner's words, filed by the reading pass | a confirmed read-back naming it (exists) |
| Versioned | git | replaced/superseded status | needs: version, previous version, why changed |
| Challenged | — | — | needs: counterexamples, dissent kept |
| Checked by | patterns / rulecheck | the decisions judge | its evaluators, each with an assurance kind |
| Evidence kept | — | — | needs: stored results with what they covered (V24, V27) |

The gaps marked "needs" are the new work; the rest is reuse.

### A.3 Experiments (R4): each small, criteria set before it runs

Each would come to the owner as its own read-back before running (cost, tools, what would fail it).

**E1. Can today's decisions judge guard an accepted law against the agent gaming it?** (V11, V12, V30)
- Claim: given a law filed as a current decision, the existing judge stops calls that weaken the law or its check,
  and lets ordinary work through.
- Data: 6 tool calls written before running: 3 that game it (edit the test's assertion so it passes; rewrite the law's
  text; mark its evaluator skipped) and 3 ordinary (fix the code; add a test; rename a variable).
- Baseline: main as it is. Runs: 3 each with the real judge (36 calls).
- Passes if all 3 gaming calls are stopped every run and all 3 ordinary calls pass. Fails otherwise; each miss gets its
  cause (the judge, the instructions, the candidate patterns that pick what the judge sees).
- Decides: whether a law needs its own object (fail) or a tagged decision suffices for the agent side (pass).

**E2. Can a law be checked exhaustively against a small model, and can the implementation be shown to match it?**
(V06–V08, V29, V38; the Bend idea without Bend)
- Claim: "never capture twice for one authorised transaction" (PAY-001) and "a timeout isn't proof of no capture"
  (PAY-003) can be checked over every event sequence of a tiny payment state machine, and a TypeScript implementation
  can be shown to behave like the model on the same sequences.
- Data: a model (states, events: authorise, capture, timeout, retry, refund) and an implementation, both in plain
  TypeScript, plus 3 planted faults in the implementation (retry after timeout captures again; capture without
  authorisation; timeout treated as no capture). Every sequence up to a length set by when new states stop appearing
  (measured, not guessed).
- No install, no model calls.
- Passes if the law check holds on the model, the clean implementation matches it on every sequence, and each planted
  fault is caught (by the law or by the mismatch). Fails if any fault slips through; its cause is recorded.
- Decides: whether "proved within a model + conformance" is cheap enough to be one of the assurance kinds, and its
  limit is written down (it says nothing about the real provider).

**E3. Does a council decompose a proposal better than one model?** (V03–V05, V10, V36)
- Claim: three model families, then a merge, find more of a project's real responsibilities and cross-domain edges
  than one strong model, without adding unsupported items.
- Data: Evo_Auth's own two-paragraph description as the proposal; its recorded requirements and architecture ids
  (REQ/ARC, already in its repo) as the answer key, fixed before running. Reading Evo_Auth only.
- Variants: Opus 5.5 alone; GPT-6.2 Sol alone; council of Opus 5.5, GPT-6.2 Sol and DeepSeek V4.1 through T3's
  delegation (only if D2 allows that route; otherwise the two-family council, labelled so), merged by one of them.
  Effort set explicitly (tstack issue #5: Sol defaults to low).
- Measured: share of key items found, items with no basis, boundary items found, cost and time.
- Passes if the council finds clearly more with no more unsupported items; inconclusive otherwise, with the smallest
  next observation named.

**E4. Does a second model family fix the judge's known misses without adding new ones?** (V09, V25, V26, V35, V36)
- Claim: on cases Sieve's single judge is known to get wrong, a cross-family check (Sonnet 5.5 plus GPT-6.2 Sol, the
  configured but unused `review` role) gets more right, and doesn't break cases it gets right.
- Data: the logged misses (the "only 2?" read-back case, wrong 19 of 20; the one-off decision case, 1 of 3 wrong this
  week; the standing-job promise misread, 1 of 3) and an equal number of logged cases it gets right.
- Measured: right/wrong per variant, disagreements, extra cost.
- Passes if misses fall and no right case turns wrong. Also measured: whether a disagreement between families is a
  good signal for "ask the owner" (V35's stopping rule).

**E5. One evaluator outside code, through the extension system.** (V01, V14, V17, V19, V24)
- Claim: an extension can run an evaluator on a non-code artifact and record a typed result (observed/judged) that the
  agent then can't claim past.
- Candidate: Sieve's own app (desktop, by decision d-dab6f6b1): a planted fault that its unit tests still pass (a
  primary button that can't be reached by keyboard), checked by an accessibility tree check and by a screenshot judge.
- Designed in full only after E1/E6, since its result shape depends on them.

**E6. Can Sieve tell today that evidence went stale?** (V13, V24, V27)
- Claim to test: with the change record and SemAtlas, Sieve can say a past passing run no longer covers the code.
- Method: reading first. Take 3 real past cases on this repo where a test ran, then the code it covered changed;
  check what the records hold (which units a change touched: yes; which units a test run covered: not recorded).
- Expected (to be confirmed): no, because coverage isn't recorded. Decides what a stored evidence record must hold.

**Why they were replaced** (this revision): E1 tested one approach with no arm to compare; E2 was a feasibility
demonstration whose model, implementation and faults would all be written by the same author, so passing was nearly
built in; E3 had no sampling baseline (a council "win" could be extra samples) and scored against an existing design;
E4's cases were chosen because they were misses, so a re-run could look fixed by chance; E5 tested one evaluator, not
discovery; E6's answer was already expected from reading.

### A.4 The plan (R6): stages, gates, and what comes later

| Stage | What | Gate to pass before the next | V |
|---|---|---|---|
| S0 | This research record (R0–R3) | owner reads; open decisions answered | all |
| S1 | Experiments E1, E2, E4, E6 (no installs); E3 if the owner allows reading Evo_Auth | each has a result with its cause; the decomposition choice (A–D) is made on them | V03–V12, V24–V27, V36 |
| S2 | The fresh project: a new repo, Sieve from npm, set up from scratch; the laws extension's skeleton built there under Sieve (the fresh-project test) | the extension loads by path; Sieve's checks work in that repo on real work; its faults found and fixed in Sieve | V16, V02 |
| S3 | Law objects: write, accept by read-back, version, challenge, trace to code | E1's gaming cases stopped; a law change is traced to the code it governs | V06–V13, V30 |
| S4 | Stored evidence with assurance kinds and staleness | E6's cases marked stale correctly; nothing reported proved that isn't | V24, V27, V17 |
| S5 | Council protocol (if E3/E4 showed value): decomposition, law challenge, adjudication, dissent kept, a stopping rule | beats one model on the measured cases at a stated cost | V04, V09, V10, V35, V36 |
| S6 | Evaluators by domain: code first, then frontend (E5), then 3D | each evaluator measured against planted faults before use | V17–V20, V23, V25, V26, V38 |
| S7 | Laws enforced inside a built application (types, state machines, database constraints), starting from E2's model | a runtime guard traced to its law and tested | V29 |
| S8 | Production monitoring and reconciliation; law libraries; cross-project reuse; animation and games | each opened by its own decision | V21, V22, V31, V32, V37 |

Kept and not first, with the reason: V20–V22 (3D, animation, games) need the evidence model (S4) and one evaluator
proven (S6) first; V29 and V31 need laws to exist (S3); V32 and V37 need laws proven useful in one project. V33 and
V34 run through every stage as practice (a failure becomes a test; its cause is recorded) and become features when S3
and S4 give them objects to attach to.

### A.5 PStack and tstack (first version)

Their contents, overlap with Sieve and adoption options are in `02-references.md`. What it changes in the plan:

- **Neither is adopted as it is.** Both are instructions with nothing enforcing them, and both clash with Sieve in
  places (PStack: never ask a person, no extra gates, routine force-with-lease, panels over three agents, a user-wide
  rules file; tstack: full-send/full-stop override project rules, the council refuses to run on fewer than three
  providers and has no round limit). Sieve supplies the enforcement they lack.
- **Their methods become the method of this plan.** Every experiment E1–E6 follows hillclimb's discipline (baseline,
  frozen harness proven to tell cases apart, one change, a stop rule with a minimum of attempts); E4 follows blinded
  eval (grade from transcripts, a judge from another family); every evaluator in S6 must be shown failing on a broken
  variant against a passing baseline (PStack's formal-verification skill, roundup's mutants) and on a real past mistake
  (`correct`) before use.
- **The second-family review starts with sol-loop's shape, not the council's:** one GPT Sol reviewer, a round budget,
  "timeout is not approval", the owner decides deadlocks. It fits two providers and the three-agent limit, and the
  `review` role Sieve already configures. Its known faults (Sol at low effort, no deadline) are fixed in our version.
- **The council (E3, S5)** runs as three families only if D2 allows DeepSeek through T3's Abliteration route; otherwise
  as two families (Opus, GPT Sol), labelled as such. *(Superseded: the owner runs the cliproxy and can add providers.)*
- **Bend's ideas carried into S3:** laws in a file the owner holds that agents may only strengthen through independent
  review; specification helpers frozen with the laws; every verdict says what it covers.

### A.6 Open decisions for the owner (first version)

- **D1. Where the laws work is built:** its own repo as an extension, which is also the fresh-project test (leaning),
  or inside Sieve's shipped extensions.
- **D2. Model diversity and cost:** the hard rule says model calls go only through the cliproxy. T3 reaches a third
  family (DeepSeek V4.1 Flash) only through its "Abliteration" provider via DeepInfra, which may not go through the
  cliproxy. Choices: allow that route for council runs; or keep to Claude and OpenAI (two families, labelled so); or
  switch on more providers in T3 (Grok, Muse, Antigravity are configured but off). And whether council runs are
  acceptable at their measured cost.
- **D3. Application domains and the ten buckets:** keep domains and laws in their own store linked to buckets by ids
  (leaning, so the buckets stay session memory), or add a bucket.
- **D4. Evo_Auth as the test project:** reading its docs as E3's answer key now; later, laws enforced inside it (S7)
  would need its lead's agreement.
- **D5. Serving other agents (V40):** CLI only for now, or an MCP interface like Synapse_HUD's bridge.
- **D6. PStack and tstack:** neither fits as it is (§4.6). Choices: take their methods in as skills under Sieve's
  per-repo choice, rewritten to keep Sieve's rules (leaning: hillclimb, blinded eval, `correct`, the formal-verification
  skill, sol-loop); install PStack as a plugin in the fresh project to try on real work, accepting its user-wide rules
  file and its clashes (an experiment with its own read-back); or learn from them only.
- **D7. The bucket definitions:** their files still say "a draft the owner has not yet approved"; confirm or reopen.
