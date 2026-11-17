---
name: workflow-launch
description: Use when starting a sub-agent - the Agent or Task tool, Codex spawn_agent or T3's delegate tool - for building, reviewing, research or an experiment. Says what to check first (the owner's set-up for this repo, who builds and who reviews, which provider and models, the cap on children, this repo only) and what the brief must carry (skills to read first, scope, limits, stop conditions, a test design that does not leak the answer) and how to check its references, paths and prescribed fixes before sending it, with real incidents of each mistake. Not for writing the review itself (reviewing).
---

Parent: workflow. Shared: also draws on testing-evaluating.

# Starting a sub-agent

Before the call:

1. **Check the owner's set-up for this repo or session.** If he said the lead builds and one sub-agent reviews, that
   is the shape: no builder children, no scouts. Small, understood work is yours to do, not a child's.
2. **Provider and model.** The provider he chose for the job, reviewers included; each child's model from its role in
   `agents.json`; fewer heavy models when he says his limits are low.
3. **This repo only.** Work for another project is reported to its owner, not delegated.
4. **The brief carries** the skills to read first, the repo, branch and base, the limits (this repo, only processes
   it started, no sub-agents of its own unless stated) and stop conditions the owner could observe.
5. **A test or experiment brief** follows a written plan, covers every mode the work covers, and does not give the
   agent under test the answer.
6. **Check the brief before you send it**, and every fix instruction or ruling you send a running child. Open each
   file, mockup and record it names and confirm it is what the brief says; compare the allowed paths with the files
   the change must touch and with the task record's own path list; check a fix you prescribe (a formula, a ruling, a
   convention) against the spec and the failing case. A wrong brief costs the child a stop and the next review round.

## Correct and incorrect

**Launched against the owner's set-up** (8 bad)
- Incorrect: four builder children when the owner had said the lead builds and one sub-agent reviews; three sub-agents (review, UI check, scout) under a one-reviewer rule; a small bar change handed to
  a child; a GPT reviewer when the owner uses Claude.
- Correct: check the set-up before each launch; do small fixes yourself.

**Models and counts that ignored the owner's quota** (3 bad)
- Incorrect: four Opus agents at once, draining two max accounts; kept using Opus when limits were
  nearly gone; every new agent on one GPT model instead of a model per task.
- Correct: the model each role names, sized to his quota.

**Delegated another repo's work** (2 bad)
- Incorrect: a Fleet lead launched children to catalogue another project's repo.
- Correct: report it to that project's owner.

**Briefs without skills, scope or limits** (3 bad, 1 good)
- Incorrect: five reviewer briefs named no skill; a brief to stop leftovers let a child kill pythonw, ssh
  and conhost processes that were not its own; a build child waited on children of its own.
- Correct: the issue 177 brief named the skills to read first, the base commit, the review size and four stop
  conditions, and the child proved all four.

**Briefs and rulings that were wrong when sent** (9 bad)
- Incorrect: a prescribed freshness formula let a late token count as fresh and failed the next review (b-196), as
  did a prescribed token-timing fix (a-6); a ruling compared the provider's token instead of Convex's (b-197); allowed
  paths left out files the change needed, so children stopped (b-198, b-199), and left out a file the task record
  listed (b-200); mockup files named against the wrong screens, in two children's briefs (b-201, a-20); an
  instruction to strip ids from comments went against the project's convention (b-202); a passkey counter rule
  weaker than WebAuthn Level 3 section 7.2 (b-203).
- Correct: check every reference, path list and prescribed fix against the files, the records and the spec first.

**Test designs that proved nothing** (3 bad)
- Incorrect: a pilot that told the agent everything it needed; experiment arms run without a written
  plan; a mode left untested on the excuse of a profile setting.
- Correct: a written plan, every mode, no answer leaked.
