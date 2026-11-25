# Law-driven, self-evaluating engineering: the agent's proposal (revised 2026-11-25)

The proposal from the research record (`law-driven/01`–`05`), beside the brief so the two can be compared. Revised
after the owner's review; the first version is kept whole in the appendix, marked superseded, with why. Research
documentation only: nothing here is approved for building or running.

## The central concept

A **general-purpose, autonomous, laws-driven, self-evaluating engineering system**, with Sieve providing the
persistent foundations. The goal is the complete process, not any one part of it:

1. A person describes what they want made: an application, a UI, a 3D asset, an animation, a game, an agent workflow.
2. Independent agents discover, from that intent alone, its domains, responsibilities, interfaces, requirements,
   constraints and likely problems.
3. They challenge each other's findings; omissions, overlaps and boundaries are argued, dissent kept.
4. Laws are proposed for each domain and each interaction (never, always, eventually, functional, qualitative,
   optimise), then challenged with concrete cases.
5. The owner accepts, rejects or revises the laws. The agent that must satisfy a law can propose a change but never
   make one.
6. For each law: what evidence would show it holds, at which kind of assurance, by what kind of check.
7. What the laws require of the architecture and runtime, and where each will be enforced, is decided now, even where
   the enforcement is built much later.
8. Agents build against the laws, find and combine the evaluators that can produce the evidence, assess, iterate, and
   count an improvement only on checks they didn't tune against.
9. Every finding is diagnosed to its level (code, law, domain boundary, evaluator, method), and can revise the laws,
   the domains and the evaluation methods, not only the code.
10. Evidence goes stale when what it rests on changes; lessons become candidate laws, checks and libraries.

Law storage, formal verification, councils, evaluators and runtime enforcement are supporting capabilities. The whole
loop, step by step, with what exists and what's missing, is in `law-driven/05-end-to-end-workflow.md`, with the same
loop walked through for a checkout, a frontend, a Blender asset, an animation, a game and Sieve itself.

## What we have

Sieve already provides the persistent foundations every step uses: the owner's authority through the read-back, who
said what, memory across sessions, provenance from approvals to changes to code, records rules, rules and guards
before tools, the evidence extension, skills with the owner's choice per repo, extensions loaded by path, the app and
the command line (`law-driven/01`). On this PC: Blender 5.1, Playwright browsers, Chrome and Edge, Node, Python and
Docker. Model families through the cliproxy: Claude and OpenAI today; more are a configuration step, since the owner
runs the cliproxy.

What nothing does yet: discovery and challenge by independent agents, laws about the creation itself, evidence plans
and the check-of-the-check, architecture shaped by laws, choosing evaluators, stored typed evidence, routing findings
to the level at fault.

## What published work says (`law-driven/02` §2.6)

- **Councils:** at matched budget, debate mostly ties with or loses to sampling one model several times; mixing model
  families helps in some studies and hurts in others; councils drift into agreement and families share errors. But
  nearly all of it is short-answer questions and maths: **no study tests councils on open-ended discovery**, on laws,
  or on creative work. Whether councils help here is open, and has to be measured.
- **Iteration:** self-critique without outside evidence often makes work worse; outside evidence gives most of the
  gains.
- **Gaming:** agents game checks they can see (about half the time when checks contradict the spec); hidden checks and
  a "flag it" option reduce it.
- **Choosing evaluators:** no published study. New ground.

## How the experiments tell approaches apart (`law-driven/04`)

The question is whether councils produce **better engineering decisions and discoveries** than the alternatives, not
more output.

- **Arms**, at matched budget or with cost differences reported: one model; the same model sampled several times; several
  model families without discussion; the full council with challenge rounds; where useful, a one-family council and a
  single model with established checklists.
- **Input**: only what an engineer would have at that point (for discovery, the intent alone), with no access to any
  repository.
- **Novelty**: independently discovered from that input. **Existing designs are never an answer key**; they may
  support validation.
- **Evidence grade** for each finding: demonstrated (a failure executed or reproduced, a failing check, a
  counterexample); supported by judgement (blinded adjudication by other model families, or the owner; never called
  proof); unconfirmed; refuted.
- **Value**, not count: materiality, severity, actionability; false positives count against. One critical discovery
  can outweigh many minor ones.
- **Solutions**: whether each arm can fix what it found, shown by evidence where possible.

Thirteen experiments (X1–X13), in waves: discovery first (X1 discovery from intent; X2 foresight against what actually
happened, using Sieve's own history; X3 laws and their challenge; X10 a second family on Sieve's judge), then using
what was found (X4 solutions; X5 laws-first against retrofitted architecture; X8 routing findings to levels), then
evaluation (X11 measuring evaluators first; X6 choosing and combining evaluators across frontend, Blender, animation
and a browser game; X7 evidence-driven iteration against self-critique, scored on hidden checks), then governance and
evidence (X9 stopping agents weakening laws; X12 a law over a small model with conformance; X13 staleness). Each runs
only after its own read-back.

## The plan (`law-driven/04` §4.7)

| Stage | What |
|---|---|
| P0 | This research record |
| P1 | Discovery experiments; the council question answered with evidence |
| P2 | Evaluation experiments; every evaluator measured before use |
| P3 | Representation and placement decided from the evidence (how laws, domains and evidence are held; what lives in Sieve, an extension, the creation's repository or a service; how councils run; how other agents reach it) |
| P4 | A thin end-to-end loop: every step at its simplest, run once on one fresh creation (also the fresh-project test) |
| P5 | Deepen the weakest steps, each measured against the loop as it was |
| P6 | More disciplines through the same loop: frontend, Blender and 3D, animation, games |
| P7 | Laws enforced inside built creations, and production monitoring, from the enforcement points chosen early |
| P8 | Law and failure libraries, cross-project reuse, new disciplines |

All of V01–V40 is kept; `law-driven/03-scope-register.md` maps each one to its step and first evidence.

## Decisions

Open: the three intents for X1 (approved with X1's own read-back).

Withdrawn as premature until the evidence is in: where it is built, how laws are stored, CLI or MCP. Closed: providers
(the owner can add them to the cliproxy); Evo_Auth's documents as an answer key (no existing design is an answer key);
PStack and tstack (references only, like Bend: analysed and adapted, nothing taken in). Withdrawn: whether the bucket
definitions are drafts (out-of-date wording in their files, not a question for the owner).

---

## Appendix. The first proposal (superseded 2026-11-25)

**Why superseded:** it narrowed the central concept to a laws extension for Sieve; treated the council as a late,
optional stage; tested one evaluator rather than how evaluators are found and combined; left laws' effect on
architecture to the end; its experiments mostly lacked competing arms (the council test had no sampling baseline and
scored against an existing design); and it assumed a separate repository and a law object before evidence supported
either. Kept as written:

> ### What the agent found
>
> - **Sieve already has most of the foundation:** approvals with ids (the read-back), who said what, the change record
>   and SemAtlas links from decisions to code, the records rules, guards, the known-faults gate, extensions and skills.
>   0.2.1 installs from npm.
> - **Three gaps:**
>   1. No law object: nothing to own, version, challenge and trace a law as distinct from a decision.
>   2. No stored evidence: results aren't kept with what they covered, so nothing can go stale later.
>   3. No second opinion from another model family: the `review` role (GPT-6.2 Sol) is configured in `systems.json`
>      and no code calls it.
> - **The precedents, not the thing:** the decisions judge, rule checks and evidence extension govern the agent's own
>   calls and claims in this repository. None can state or check a property of the application the agent builds.
> - **PStack and tstack:** neither fits as it is. Both are written instructions with nothing enforcing them, and both
>   clash with Sieve in places (PStack: never ask a person, routine force-with-lease, panels over three agents, a
>   user-wide rules file; tstack: full-send overrides project rules, the council has no round limit). Their methods are
>   strong, and the proposal takes them in as Sieve skills with Sieve enforcing them: hillclimb (one change, one
>   measurement), blinded evaluation, "every check must fail on a broken copy of the code", verdict per patch, and
>   sol-loop's bounded second-model review.
> - **Bend's ideas worth keeping** (reference only): the owner holds the laws and agents may only strengthen them; every
>   check is shown failing on a broken copy against a passing baseline; every proof says what it covers (a model, not
>   the code).
>
> ### The council and providers: corrected
>
> **As proposed:** the agent said tstack's council can't run here because it needs three providers, and T3 reaches a
> third family (DeepSeek) only through its Abliteration provider, which may not go through the cliproxy; so it asked
> the owner whether that route was allowed (D2), and otherwise planned for two families.
>
> **Wrong.** The owner runs the cliproxy and can add providers to it. A third family (DeepSeek, Google or others) is a
> cliproxy configuration step inside the existing rule, not a blocker or a question about the rule. The agent should
> have checked what the cliproxy can be configured to reach before framing this as a limit.
>
> ### The proposed shape
>
> Leaning: a **laws extension in its own repo**, loaded by Sieve by path, built from Sieve's existing pieces (read-back to
> accept laws, the decisions-judge pattern to stop agent calls that break them, the change record to trace laws to code,
> evaluator parts to check them). Building it in a new repo with Sieve installed from npm doubles as the fresh-project
> test.
>
> A law, next to what Sieve has:
>
> | | Rule | Decision | Law (proposed) |
> |---|---|---|---|
> | Governs | the agent's actions | a choice about the project | the built artifact, the agent, or both |
> | Written as | words + a regex check | words | words + one or more checks (model, test, runtime guard, judgement) |
> | Accepted by | the owner, in the file | the owner's words | a confirmed read-back naming it |
> | Versioned | git | replaced status | version, previous version, why changed |
> | Challenged | — | — | counterexamples, dissent kept |
> | Evidence kept | — | — | stored results with what they covered, going stale when that changes |
>
> Every result says which kind of assurance it is, never standing in for another: proved, tested, measured, observed,
> judged, recorded, unknown, stale, failed.
>
> ### Proposed experiments (each with pass/fail set before it runs, each its own read-back)
>
> - **E1.** Can today's decisions judge stop an agent gaming an accepted law (editing the test, the law's text, or
>   skipping its check) while letting ordinary work through?
> - **E2.** Exhaustive check of two payment laws over a small state machine, plus a TypeScript implementation shown to
>   match it, with three planted faults that must be caught.
> - **E3.** Does a council of model families decompose a proposal better than one model? Evo_Auth's description as the
>   input, its REQ/ARC ids as the answer key.
> - **E4.** Does a second model family fix the judge's known misses without breaking cases it gets right?
> - **E5.** One evaluator outside code: an accessibility fault in Sieve's app that its unit tests still pass.
> - **E6.** Can Sieve tell today that a past passing run no longer covers the code? (Expected: no, as test coverage
>   isn't recorded.)
>
> ### Proposed stages
>
> | Stage | What |
> |---|---|
> | S0 | This research record; the owner's decisions |
> | S1 | E1, E2, E4, E6; E3 if Evo_Auth may be read |
> | S2 | The fresh project: new repo, Sieve from npm, the laws extension's skeleton |
> | S3 | Law objects: write, accept, version, challenge, trace to code |
> | S4 | Stored evidence with assurance kinds and staleness |
> | S5 | Council protocol, if E3/E4 showed value |
> | S6 | Evaluators by domain: code, then frontend, then 3D |
> | S7 | Laws enforced inside a built application |
> | S8 | Monitoring, law libraries, cross-project reuse, animation and games |
>
> All of V01–V40 is kept; `law-driven/03-scope-register.md` gives each one's status.
>
> ### Decisions the agent asked the owner for
>
> 1. Where to build it: its own repo (the fresh-project test) or inside Sieve.
> 2. ~~Whether DeepSeek through T3's Abliteration provider is allowed, given the cliproxy-only rule.~~ Withdrawn: the
>    owner can add providers to the cliproxy.
> 3. Laws in their own store or a Sieve bucket.
> 4. Evo_Auth's docs as the answer key for E3.
> 5. CLI or an MCP interface for other agents.
> 6. How to take in PStack and tstack (leaning: their methods as skills).
> 7. Whether the ten bucket definitions are still drafts (their files say so).
