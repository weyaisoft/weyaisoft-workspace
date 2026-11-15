---
name: prd-spec
description: Use when the owner pitches an app, feature, change or process, asks for a design, plan, spec, PRD, brainstorm or mockups before approval, says "planning only", or gives a request whose shape, placement or flow you must interpret before building it. Gives the read-back before anything is built, what belongs in a plan and what does not, which choices go to the owner, and how to check what was built against what was agreed, with real incidents of each mistake. Not for building, reviewing or merging the work (workflow, implementation, reviewing).
---

# From idea to agreed plan

Most owner corrections here came from building on a guess about what he meant, and from plans that grew things he
never asked for. The plan is short, read back, and holds only what he asked.

## Before building anything

1. **Read it back.** Restate what you will build in plain numbered points: what it is, where it appears, who or what
   does each step, and what "the same" or "like X" covers. Wait for a yes. When you got an earlier read wrong, say so
   and settle the open points first.
2. **Planning only means nothing is wired up.** Offer drafts, schemas and mockups for approval; build after the yes.
3. **Mock anything visual** before asking for approval, and show it on screen.
4. **A read-back with no answer is chased,** not left. An agreed item that never gets built is the failure the owner
   notices most.

## What goes in the plan

- Only what he asked for, at the size he asked. No new commands, presets, stages (no QA pass after review), extra
  testing or design work, or new dependencies (a local model when the agent can do the job) unless he asks.
- Design for the tools and process he actually uses, not ones you have seen elsewhere.
- Keep the project's stated purpose at the centre. A proposal that gives up the purpose (accept 30 fps on a project
  meant to recover frame rate) is not a proposal.
- Goals go in build order, each with a check the owner can follow (open X, do Y, see Z).

## Choices that are his

- Ask before deciding what kind of agents, which provider and which models a team uses.
- Raise a design choice with a real consequence before building it (one database per project means 40 databases).
- Ask in one plain question with your suggested default.

## After building

Compare what was built against the agreed list, item by item, and report the gap plainly. Progress "under the hood"
is not progress on the list.

## Planning records

The spec is the planning records. Each kind of fact has one place, listed in `PRD/README.md`. `scripts/spec.py
render` prints a readable spec from the records; never write one by hand.

- When the owner says planning only, record that as a `decision`.
- Capture the pitch as draft `idea` items in the owner's own words.
- Record research findings with sources and dates. Settle anything that isn't taste, direction, money or the
  owner's accounts yourself, and record it as a `decision`.
- Record each answer straight away.
- New ideas mid-stream become draft items with a one-line acknowledgement.
- A rule the owner states for everything ("schema driven") is an accepted `standing_rule`.
- For a mockup, copy `templates/mockup.html` to `PRD/mockups/REQ-NNNN.html`, set the requirement's `mockup` with
  approval `pending`, and record the owner's answer in `approval` with the date.
- Each goal's check is its `user_check`.
- **Stack is a default, not a question.** TypeScript; a web app's backend is self-hosted Convex on Postgres 17
  (never MySQL); realtime or shared-state apps may use the owner's SpacetimeDB fork. Record the choice as a
  `decision`. Another language or backend needs a one-line reason in that decision.

**Done:** the owner has accepted the goals and requirements, visual requirements have approved mockups, every
requirement has a check, and no `open_question` the build depends on is open. Run `scripts/validate_planning.py` and
`scripts/spec.py render`, and show the owner the rendered goals and build order. Before each ticket, run
`scripts/spec.py ticket IMP-NNNN` and fix the gaps it lists.

When another repository builds it, hand over the rendered spec and answer the receiving agent's questions yourself.

## Always-on rules

Lessons with no moment a hook can tell apart: they hold all the time. Counts are incidents mined from agent session history; the ids name them in that record.

**Build what the agreed design says, at its size, and check the build against it** (6 bad)
- Incorrect: 40-45% of what was added after the locked redesign was drift; changed commands and how repos
  are made unasked; a QA stage the owner never asked for; a workflow designed around tools he
  does not use; little of the brainstorm built while progress was reported.
- Correct: the agreed list, item by item, and the gap reported plainly.

**Raise the owner's choices, with their real consequences, before designing** (2 bad)
- Incorrect: proposed a team all on one model without asking about agent types or models; created a
  database per project up front without saying so.
- Correct: one plain question with a suggested default.

**Discuss when asked to discuss; mockups before approval** (1 good)
- Correct: offered a draft schema and mockups with "nothing wired up until you approve".

**The simplest mechanism; question new dependencies** (1 bad)
- Incorrect: added a local model to the design when the agent could do the job.
- Correct: no new dependency without a reason.

## Children

Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

- `prd-spec-plan` (turn end): the reply proposes a plan, approach or next steps. Read-back, recorded decisions and
  earlier tries, the smallest deciding check, cost left out.

Shared children named after another skill that also hold this skill's lessons:

- `core-question` (turn end): the reply asks the owner something. Keeping the project's purpose central.
