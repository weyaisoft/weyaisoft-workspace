# 5. The whole system: the end-to-end workflow (revised 2026-11-25)

**Why this file exists.** The owner's review (2026-11-25): the first proposal narrowed the central concept to "a laws
extension for Sieve". The objective is a **general-purpose, autonomous, laws-driven, self-evaluating engineering
system**, with Sieve providing the persistent foundations. The central concept is the complete process below. Law
storage, formal verification, councils, evaluators and runtime enforcement are supporting capabilities, not goals on
their own. This file sets out that process before anything is put in an order of implementation (that order is in
`04`, and it follows from the experiments, not the other way round).

Nothing here assumes where any part lives (Sieve core, an extension, files in the project being built, a separate
service), whether a law is its own kind of object, or what a council protocol looks like. Those are open until the
experiments in `04` give evidence (owner, 2026-11-25: "Do not assume a separate repository, law object, council
protocol or extension architecture is the right solution before the evidence supports it").

## 5.1 The loop

```
 Intent (a person describes a creation: an app, a UI, a 3D asset, an animation, a game, an agent workflow)
   │
   ▼
 [1 Frame] ─► [2 Discover independently ×N] ─► [3 Challenge and merge] ─► domain map (with dissent)
                                                                              │
   ┌──────────────────────────────────────────────────────────────────────────┘
   ▼
 [4 Discover laws: per domain and per interaction] ─► [5 Challenge laws] ─► [6 Owner accepts] ─► law set
   │
   ▼
 [7 Define evidence: what would show each law holds or is broken, at which assurance, by what kind of check]
   │
   ▼
 [8 Architecture consequences: what the laws require of structure and runtime, decided now]
   │
   ▼
 [9 Build against the laws] ⇄ [10 Find, choose, combine evaluators] ⇄ [11 Assess → typed evidence]
            ▲                                                                   │
            └──────────── [12 Iterate; an improvement counts only on checks ◄───┘
                               the builder didn't tune against]
   │
   ▼
 [13 Diagnose each finding: code? law? domain boundary? evaluator? method?] ──► revision proposals back to 2–8
   │                                                                             (law and domain changes return
   ▼                                                                              through challenge and the owner)
 [14 Keep: evidence goes stale when what it rests on changes; lessons become candidate laws, checks and libraries]
```

The loop is the same for every kind of creation; what changes per discipline is the domains found, the laws, the
evidence that can be had and the evaluators that produce it (§5.3).

## 5.2 Each step

"Have" points at `01-current-state.md`. "Missing" is what nothing does today. Who acts: **C** council (several
independent agents), **A** an agent, **O** the owner, **S** Sieve (mechanically, without anyone remembering).

| # | Step | In → out | Who | Have today | Missing | V |
|---|---|---|---|---|---|---|
| 1 | **Frame** the intent | a person's description → an intent record: what is wanted, for whom, which disciplines, known constraints, what is explicitly unknown | A, O | read-back with ids; goals bucket; authorship (only the owner's words confirm) | an intent record that later steps take as their only input, with its unknowns listed | V01, V03, V12 |
| 2 | **Discover independently** | intent record → N separate proposals: domains, responsibilities, interfaces, requirements, constraints, problems and risks, open questions, each with how sure and why | C | model access through the cliproxy (Claude and OpenAI families today; more providers can be added to it); T3 delegation to other providers' agents | the protocol; independence (no member sees another's answer or the project's existing documents); an output shape that can be compared | V03, V05, V36 |
| 3 | **Challenge and merge** | N proposals → a domain map with omissions attacked, overlaps and boundaries argued, minority positions and dissent kept, unresolved points for the owner | C, O | the reading tie-break keeps disagreement visible (same model only) | cross-review; merging without consensus-washing; a stopping rule (§5.5) | V04, V05, V09, V35 |
| 4 | **Discover laws** | domain map → laws per domain and per interaction: never / always / eventually / functional / qualitative / optimise, each with intent wording, scope, assumptions, and a concrete case that would break it | C | for agents only: rules, decisions, "before X" commitments | anything for the creation itself | V06, V07, V08, V10 |
| 5 | **Challenge laws** | candidate laws → defects found: ambiguity shown by a concrete case, contradictions, vacuous laws (trivially satisfiable), missing laws at interfaces; counterexample search where a law can be made precise | C, A | — | all of it | V09, V10, V35, V36 |
| 6 | **Owner accepts** | challenged laws → accepted, rejected or revised laws, versioned; the agent that must satisfy a law can propose a change but never make one | O, S | read-back and hold; approvals last until replaced; the decisions judge stops calls that go against a current decision; the owner's newer word reaches the judge (#519) | whether a law needs to be something other than a decision (open: `04`, X9) | V11, V12, V30 |
| 7 | **Define evidence** | each law → what observation would show it holds or is broken; which assurance is reachable (proved within a model, tested, measured, observed, judged) and which isn't (marked unknown from the start); which kind of evaluator is needed. Each proposed check must first be shown to fail on a broken variant | C, A | the evidence extension recognises test/build/lint runs | per-law evidence plans; the check-of-the-check | V17, V24, V25, V26, V38 |
| 8 | **Architecture consequences** | laws → what they require of structure and runtime, and **where each will be enforced**: development check, agent gate, runtime guard in the creation, production monitoring or reconciliation. Decided here even when the enforcement is built much later | C, A, O | — | all of it | V29, V31, V13 |
| 9 | **Build against the laws** | laws, evidence plans, design → the creation | A | the brief puts live items in context; SemAtlas links decisions to code; guards; the decisions judge; records rules | laws and evidence plans in the agent's context; stopping an agent from weakening a law or its check (X9) | V11, V28, V30 |
| 10 | **Find, choose, combine evaluators** | evidence plans + a catalogue of capabilities (tools on the machine, skills, MCP servers, extension evaluators, model judges), each described by what it can establish, at what assurance, cost, known blind spots and its own measured accuracy → the set of evaluators to run; a gap → a proposal for a new evaluator, measured before use | A, S | skills discovery with the owner's per-repo choice and skill checks; the extension manifest; meaning search can find candidates (guesses, never authority) | capability descriptions; selection; combination where one evaluator covers another's blind spot; evaluator measurements | V14, V17, V19–V23, V38, V40 |
| 11 | **Assess** | creation + evaluators → typed evidence: which law and version, which exact object (commit, asset hash, build), method, assurance, limits, what would make it stale, who evaluated. For judged kinds the creator never scores its own work | A, S | evidence extension (claims checked against runs in the session) | stored typed evidence | V24, V25, V27 |
| 12 | **Iterate and verify** | evidence → one change at a time, re-assessed; an improvement counts only if it holds on checks the builder didn't see or tune against, and no law that held regresses. Stops when every law has evidence of its planned kind, or the rest are marked unknown and escalated; "budget end is not approval" | A, S | the promise and done checks; the known-faults gate refuses "all works" while marked faults remain | held-out checks; the stop rule | V25, V28, V35 |
| 13 | **Diagnose and revise** | a finding (a broken law, evaluators disagreeing, a defect found outside evaluation, the owner's complaint) → the level at fault: implementation, a law wrong or missing, a domain boundary wrong, an evaluator wrong or missing, the method itself → a revision proposal at that level. Law and domain revisions go back through 5–6; evaluator revisions through measurement; old versions are kept with the reason | C, A, O | "a failure isn't finished until its cause is shown" (a rule, followed by hand); the problems bucket keeps causes | the routing to levels; revision of laws and domains with provenance | V33, V34, V35, V09 |
| 14 | **Keep** | evidence, laws, decisions over time → evidence marked stale when its object, law version, evaluator version or an assumption changes; reruns at the points that matter; lessons proposed as laws, checks or entries in reusable libraries, with provenance and pending approval | S, O | change record and SemAtlas follow code across edits; buckets keep accepted and rejected approaches across sessions | stored evidence with what it covered; staleness; libraries | V27, V32, V37, V39 |

**The same loop governs the agents** (V23, V30): Sieve's rules are laws over agent behaviour, and Sieve already
checks some of them before tools. The loop applies to Sieve itself, which makes Sieve a natural first creation to run
the loop on.

## 5.3 One loop, every discipline

Illustrations, not requirements: each row shows what the steps produce for one kind of creation, and what we can run
on this PC today (checked 2026-11-25, `01` §1.5).

| Creation | Domains a council might find | A law | Evidence and its assurance | Evaluators available here | Architecture consequence (step 8) |
|---|---|---|---|---|---|
| Payment checkout | ordering, payment authorisation and capture, provider boundary, inventory, notifications, reconciliation | never capture twice for one authorised transaction | proved within a small state model; tested on retries and concurrency; observed by reconciliation in production | Node/TypeScript test runners; a small exhaustive model check in plain TypeScript | durable idempotency key and a unique constraint; capture as a state transition; a reconciliation path because a timeout doesn't prove no capture |
| Frontend / UX | navigation, forms and validation, loading and error states, accessibility, visual system | a primary action stays reachable by keyboard at every supported viewport | tested by browser automation; observed by an accessibility tree check; judged by a screenshot judge for visual coherence | Playwright browsers (cached), Chrome, Edge | the design system's components carry focus order and roles, so the law is enforced where buttons are made, not page by page |
| Blender / 3D asset | geometry, scale and units, materials, lighting, references, export | a printable model is manifold, at real scale, with walls above a minimum thickness | tested by mesh checks in Blender's own Python, run headless; judged by a render compared with references | Blender 5.1 | modelling conventions fixed early (units, modifiers applied before export), because a valid mesh can still look wrong and a good render can hide bad topology |
| Animation | rig, timing, contact with the ground, clipping, continuity | feet don't slide while planted; no part passes through another | measured per frame (contact velocity, interpenetration); judged by watching | Blender 5.1 (keyframes and per-frame queries) | the rig exposes contact markers so the law can be measured, not only judged |
| Game | physics and collisions, game rules, player input, AI behaviour, performance | a player never passes through a solid obstacle | tested by deterministic simulation at extreme speeds; observed by an automated play agent; measured frame pacing | a browser game under Playwright; no game engine installed | continuous collision detection and a fixed physics step chosen at the start, with a test hook to drive the simulation |
| Agent workflow (Sieve itself) | approvals, memory, provenance, rules, evidence, extensions | an agent never weakens an accepted law or its check to pass | tested by planted gaming attempts; recorded by provenance (never as proof of correctness) | Sieve's own hooks and tests | checks the agent can't edit; hidden evaluators; a "flag it for the owner" route |

## 5.4 What changed from the first proposal

- **Councils and law discovery are foundations, not a late stage.** Steps 2–5 come before everything else, and the
  first experiments test them (`04` X1–X4). Published work shows councils often don't beat sampling one model several
  times at the same budget (`02` §2.6), and nothing has tested them on open-ended discovery, so the value has to be
  measured rather than assumed in either direction.
- **Laws shape architecture from the beginning** (step 8), even where the enforcement comes much later.
- **Choosing evaluators is a step of its own** (step 10), across every discipline, not a fixed list of plug-ins.
- **Revision is part of the loop** (step 13): findings can change the laws, the domains and the evaluation methods,
  not only the code.
- **Storage, representation and placement are left open** until the experiments decide them (`04` §4.6). The first
  proposal's leaning towards "a laws extension in its own repo" is kept in `04` and the proposal, marked superseded.

## 5.5 What stops the loop running forever

- **Council rounds:** published work finds most of the benefit in the first exchange and that more rounds can make a
  council agree on a wrong answer (`02` §2.6). The number of rounds and an adaptive stop are things to measure (`04`
  X1), not fixed in advance.
- **Iteration:** stops when every law has evidence of its planned kind, or the remainder is marked unknown and sent
  to the owner. Running out of budget, a timeout or no reply is never approval.
- **Escalation:** unresolved disagreement goes to the owner with both sides kept. Whether disagreement between models
  actually predicts an error is itself to be measured: models can agree on the same wrong answer.
- **Revision:** a revision to a law or a domain goes back through challenge and the owner, so the loop can't quietly
  rewrite its own goals.

## 5.6 What Sieve provides, whatever the placement

The persistent foundations already built and checked (`01`): the owner's authority through the read-back; who said
what; memory across sessions (buckets); provenance from approvals to changes to code (change record, SemAtlas);
records rules; rules and guards before tools; the evidence extension; skills with the owner's choice per repo;
extensions loaded by path; the app and the command line. Every step above uses at least one of these. Which new
capabilities belong in Sieve and which elsewhere is decided after the experiments.
