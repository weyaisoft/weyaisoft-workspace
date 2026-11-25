# Law-driven engineering: the agent's proposal (2026-11-25)

The agent's proposal from the research record (`law-driven/01`–`04`), put beside the brief at the owner's request so the
two can be compared. Written as proposed, with one correction marked where the owner has already said it is wrong.
Nothing here is approved.

## What the agent found

- **Sieve already has most of the foundation:** approvals with ids (the read-back), who said what, the change record
  and SemAtlas links from decisions to code, the records rules, guards, the known-faults gate, extensions and skills.
  0.2.1 installs from npm.
- **Three gaps:**
  1. No law object: nothing to own, version, challenge and trace a law as distinct from a decision.
  2. No stored evidence: results aren't kept with what they covered, so nothing can go stale later.
  3. No second opinion from another model family: the `review` role (GPT-6.2 Sol) is configured in `systems.json`
     and no code calls it.
- **The precedents, not the thing:** the decisions judge, rule checks and evidence extension govern the agent's own
  calls and claims in this repository. None can state or check a property of the application the agent builds.
- **PStack and tstack:** neither fits as it is. Both are written instructions with nothing enforcing them, and both
  clash with Sieve in places (PStack: never ask a person, routine force-with-lease, panels over three agents, a
  user-wide rules file; tstack: full-send overrides project rules, the council has no round limit). Their methods are
  strong, and the proposal takes them in as Sieve skills with Sieve enforcing them: hillclimb (one change, one
  measurement), blinded evaluation, "every check must fail on a broken copy of the code", verdict per patch, and
  sol-loop's bounded second-model review.
- **Bend's ideas worth keeping** (reference only): the owner holds the laws and agents may only strengthen them; every
  check is shown failing on a broken copy against a passing baseline; every proof says what it covers (a model, not
  the code).

## The council and providers: corrected

**As proposed:** the agent said tstack's council can't run here because it needs three providers, and T3 reaches a
third family (DeepSeek) only through its Abliteration provider, which may not go through the cliproxy; so it asked
the owner whether that route was allowed (D2), and otherwise planned for two families.

**Wrong.** The owner runs the cliproxy and can add providers to it. A third family (DeepSeek, Google or others) is a
cliproxy configuration step inside the existing rule, not a blocker or a question about the rule. The agent should
have checked what the cliproxy can be configured to reach before framing this as a limit.

## The proposed shape

Leaning: a **laws extension in its own repo**, loaded by Sieve by path, built from Sieve's existing pieces (read-back to
accept laws, the decisions-judge pattern to stop agent calls that break them, the change record to trace laws to code,
evaluator parts to check them). Building it in a new repo with Sieve installed from npm doubles as the fresh-project
test.

A law, next to what Sieve has:

| | Rule | Decision | Law (proposed) |
|---|---|---|---|
| Governs | the agent's actions | a choice about the project | the built artifact, the agent, or both |
| Written as | words + a regex check | words | words + one or more checks (model, test, runtime guard, judgement) |
| Accepted by | the owner, in the file | the owner's words | a confirmed read-back naming it |
| Versioned | git | replaced status | version, previous version, why changed |
| Challenged | — | — | counterexamples, dissent kept |
| Evidence kept | — | — | stored results with what they covered, going stale when that changes |

Every result says which kind of assurance it is, never standing in for another: proved, tested, measured, observed,
judged, recorded, unknown, stale, failed.

## Proposed experiments (each with pass/fail set before it runs, each its own read-back)

- **E1.** Can today's decisions judge stop an agent gaming an accepted law (editing the test, the law's text, or
  skipping its check) while letting ordinary work through?
- **E2.** Exhaustive check of two payment laws over a small state machine, plus a TypeScript implementation shown to
  match it, with three planted faults that must be caught.
- **E3.** Does a council of model families decompose a proposal better than one model? Evo_Auth's description as the
  input, its REQ/ARC ids as the answer key.
- **E4.** Does a second model family fix the judge's known misses without breaking cases it gets right?
- **E5.** One evaluator outside code: an accessibility fault in Sieve's app that its unit tests still pass.
- **E6.** Can Sieve tell today that a past passing run no longer covers the code? (Expected: no, as test coverage
  isn't recorded.)

## Proposed stages

| Stage | What |
|---|---|
| S0 | This research record; the owner's decisions |
| S1 | E1, E2, E4, E6; E3 if Evo_Auth may be read |
| S2 | The fresh project: new repo, Sieve from npm, the laws extension's skeleton |
| S3 | Law objects: write, accept, version, challenge, trace to code |
| S4 | Stored evidence with assurance kinds and staleness |
| S5 | Council protocol, if E3/E4 showed value |
| S6 | Evaluators by domain: code, then frontend, then 3D |
| S7 | Laws enforced inside a built application |
| S8 | Monitoring, law libraries, cross-project reuse, animation and games |

All of V01–V40 is kept; `law-driven/03-scope-register.md` gives each one's status.

## Decisions the agent asked the owner for

1. Where to build it: its own repo (the fresh-project test) or inside Sieve.
2. ~~Whether DeepSeek through T3's Abliteration provider is allowed, given the cliproxy-only rule.~~ Withdrawn: the
   owner can add providers to the cliproxy.
3. Laws in their own store or a Sieve bucket.
4. Evo_Auth's docs as the answer key for E3.
5. CLI or an MCP interface for other agents.
6. How to take in PStack and tstack (leaning: their methods as skills).
7. Whether the ten bucket definitions are still drafts (their files say so).
