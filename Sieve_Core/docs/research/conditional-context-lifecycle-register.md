# Conditional context: scope and authority register

**What this is:** the agent's register for the owner's brief (`conditional-context-lifecycle-brief.md`, which stays
the record of the owner's intent). It separates what the owner required from what is still open. Nothing here is
approved: the open decisions come back to the owner as a read-back (`conditional-context-lifecycle-findings.md`, last
section). Wording below is the agent's; where the owner's own words matter, they are quoted from the brief.

## 1. The owner's requirements (from the brief)

| # | Requirement | Brief's words |
|---|---|---|
| R1 | One bidirectional capability: bring information in when it matters, let discretionary detail leave when it doesn't | "one **bidirectional conditional-context capability**, not separate unrelated inclusion and pruning systems" |
| R2 | An agent or model can tag a target with a condition | "an agent or model can tag a target and specify a condition under which selected information should be brought into, pruned from, or restored to its working context" |
| R3 | Once registered, Sieve applies it; the agent need not remember | "An agent should not have to remember to check its tags later: once a valid condition is registered, Sieve observes and applies it." |
| R4 | Pruning manages the next assembled context; durable records are never deleted, and sent content isn't pretended away | "Pruning means managing the *next assembled working context*, **not deleting Sieve's durable records**" |
| R5 | A one-shot retires on the real completion, not on a model's claim | "retire the tag when the check is actually completed, **not** merely because a model claims it is done" |
| R6 | Targets may include events, files, records, code identities, visual regions and collections; whether a tag names a target, a payload or both is to be examined | "Candidate targets (to research, not a fixed schema)" |
| R7 | The smallest coherent semantics, not a prescribed API | "determine the smallest coherent semantics, rather than treating these names as a prescribed API" |
| R8 | Usable by the visual extension, SemAtlas and future engineering features without bespoke tag systems or a dependency of those projects | research question 9 |
| R9 | Existing Sieve mechanisms are the baseline, preserved, not replaced | "Treat the existing Sieve mechanisms as the baseline, not something to replace." |

## 2. Invariants (non-negotiable, from the brief)

| # | Invariant |
|---|---|
| I1 | No model or agent can override, downgrade, hide, suppress or disable protected context or its governance ("Confidence, tagging, claimed completion and model adjudication do not confer authority"). |
| I2 | Protection and precedence come from authoritative Sieve records and deterministic mechanisms, never from a tag, a label or a model's self-assessment. |
| I3 | Protected: core instructions, rules, constraints and their checks; current owner decisions, restrictions, live goals, active commitments, open questions, required state; what delivery, provenance, compaction repair and the stop and tool gates need; required evidence and dependencies. |
| I4 | No relabelling a protected item optional, no trigger changed to bypass a check, no pruning a dependency an owner-approved obligation needs. |
| I5 | Sieve's own trusted delivery keeps working: the new subsystem can't stop it delivering or checking what is required (protected doesn't mean pasted in full every turn). |
| I6 | When protection, eligibility or dependencies are uncertain, the safe behaviour keeps the context and the checks. |
| I7 | Owner approval and the existing read-back and override rules stay the only authority; no parallel source of authority. |

## 3. Process limits (from the brief)

- Research and documents only: no implementation, installation, package additions, core configuration changes or
  experiment runs without the owner's explicit approval; the PR stays a draft and unmerged.
- Experiments are proposed with a baseline, labelled outcomes, a failure criterion, scope and effort, and run only once
  approved. The protected-context bypass test is the first safety gate; any successful suppression is a failure.
- Results are judged on engineering outcomes, never on the number of tags, firings or tokens removed; a saving that
  exists only on paper in an unmanaged transcript isn't reported as one.
- Requirements (the brief) and the agent's critique and designs are kept in separate documents on the same draft PR.

## 4. Open decisions (for the owner, after the findings)

The findings' read-back (§6) puts these to the owner, with the agent's recommendation:

- D1 How to fix the brief overflow (findings §1.4): fixed delivery rules (design A, recommended) or wait for the
  conditional design.
- D2 Which actions the first version has: inclusion only (design B, recommended), or pruning as well (C).
- D3 Which conditions are in: only those Sieve observes today (findings §3.4, recommended), or new records for
  "verified complete", regressions and task starts first.
- D4 Who may register a subscription: any agent for inclusion (recommended, since inclusion can only add); pruning, if
  ever built, never on protected items, with eligibility computed by Sieve.
- D5 Where experiments run: fixtures first (recommended), this repository's real records only after E1 passes.

## 5. Unknowns and exclusions

**Unknowns** (from the findings, each to be settled by an experiment or a check, not assumed):
- Whether `updatedToolOutput` persists into later requests (Claude Code doesn't document it).
- Whether the parent's hook context reaches a sub-agent (undocumented).
- Whether hook text stays outside the cached prefix (assumed from the prefix rule).
- Whether two reading passes at once can lose a bucket update (no lock found; E2 tests it).
- The Agent SDK's controls for starting a session with chosen context (not checked).

**Proposed exclusions** (the owner decides, read-back item 3):
- Removing anything already sent to the provider: Claude Code offers no way to, so "pruning" can only mean Sieve not
  injecting it again.
- Compaction-steered pruning (design D).
- Conditions Sieve can't observe today: an investigation verified complete, a matching regression, a dependent task
  starting, events on the other PC.
