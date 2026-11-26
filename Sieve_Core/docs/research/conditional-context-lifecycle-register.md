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

The findings' read-back (§6) puts these to the owner, revised after the first round:

- D1 How Sieve delivers what doesn't fit in one hook output (findings §4 A′): which staged mechanism.
- D2 The minimal guarantees an inclusion must meet before it is called safe (findings §4 B, G1-G8).
- D3 What pruning means per environment, and which real-shrink route is worth a first experiment (findings §2.1, §4
  C-E).
- D4 Which conditions are in first: those Sieve observes today, or new records for "verified complete", regressions
  and task starts.
- D5 Where experiments run: fixtures first, this repository's real records only after the bypass gate passes.

## 5. Unknowns and exclusions

**Unknowns** (from the findings, each to be settled by an experiment or a check, not assumed):
- Whether `updatedToolOutput` persists into later requests (Claude Code doesn't document it).
- Whether the parent's hook context reaches a sub-agent (undocumented).
- Whether hook text stays outside the cached prefix (assumed from the prefix rule).
- Whether two reading passes at once can lose a bucket update (no lock found; E2 tests it).
- The Agent SDK's controls for starting a session with chosen context (not checked).

**No exclusions** (owner, 2026-11-26, review 3 and read-back r-15ed1f36: "don't prematurely narrow pruning out of
the goal"). Real pruning of discretionary working context stays in scope. What each environment allows is recorded as
a limitation with its source, not as an exclusion:
- Claude Code hooks can't remove anything already sent (documented); other ways to get a genuinely smaller working
  context are researched in the findings (§2.1).
- Compaction-steered pruning is not treated as safe, and not discarded either.
- Conditions Sieve can't observe today (an investigation verified complete, a matching regression, a dependent task
  starting, events on the other PC) stay in scope as things that would need records first.

## 7. The owner's second-round answers (2026-11-26)

The owner confirmed the read-back on `conditional-context-lifecycle-findings.md` (r-581805a8 to r-3fb1ab9b; the
wording is the agent's):
1. Its findings are the agreed starting point: the brief can't fit one 10,000-character output; pruning in Claude Code
   can only mean Sieve not re-sending; only a steered compaction or a hand-off really shrinks the context; ~26% of
   injections repeat text already in the conversation.
2. Its designs are the options to test, none chosen: staged delivery with no compression that loses conditions or the
   owner's words; conditional inclusion only under G1-G8; a fixed repeat rule; compaction and hand-off compared.
3. Its staged plan sets the order: stage 1 (what Sieve must deliver), stage 2 (conditional inclusion, after E1),
   stage 3 (real shrink); each stage needs a pass and the owner's yes.
4. E0a run (results in the findings, §5).
5. E0b and E0c run on a copy of the real records (results in the findings, §5); the overflow fix (c-e2801ffd) still
   waits for its own approval.

## 6. The owner's first-round answers (2026-11-26)

From the owner's three reviews on #564 and the confirmed read-back that followed (r-99944be8 to r-67df33ca; the
wording below is the agent's):
- Nothing is approved for building or running yet; the brief-overflow fault (c-e2801ffd) is fixed later under its
  own approved item.
- Design A's fit had to be measured first (it didn't fit: findings §1.4), with a deterministic continuation that
  doesn't rely on the agent reading a file.
- Inclusion-only is not safe by construction: inclusion-based bypass (crowding out, flooding, hostile content, scope,
  isolation) must be analysed and tested.
- Pruning stays in the goal; its achievable meaning per environment, its likely benefit and its risks are researched,
  with the re-injected volume measured.
