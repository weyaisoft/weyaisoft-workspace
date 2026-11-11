---
name: prd-spec
description: Turn the user's idea into an agreed spec in the planning records, from first pitch to a build order with checks the user can run. Use when the user pitches an app, feature or change, says brainstorm, spec, PRD, plan it, or "planning only", asks for mockups before approval, or a spec must be handed to another repository's agent. Not for running tickets (prd-lead) or bookkeeping alone (prd-records).
---
<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# From idea to spec

The spec is the planning records: `PRD/brainstorm`, `prd`, `architecture` and `implementation`, kept with [prd-records](../prd-records/SKILL.md). Every fact has one schema-checked place. There is no separate spec document; `scripts/spec.py render` prints one from the records whenever a readable copy is needed.

## Places

| What | Where | Kind and typed fields |
| --- | --- | --- |
| The pitch, ideas, options | `PRD/brainstorm` | `idea` |
| A question waiting for the user | `PRD/brainstorm` | `open_question` (draft until answered) |
| A settled choice | `PRD/brainstorm`, plus `decisions` when durable | `decision` |
| Research | `PRD/brainstorm` | `research_finding` with `sources` (ref and date checked) |
| A rule every task follows ("schema driven") | `PRD/brainstorm` | `standing_rule` |
| Vocabulary | `PRD/brainstorm` | `term` |
| Goals and requirements | `PRD/prd` | `goal`, `requirement`, `constraint` |
| How it looks | `PRD/mockups/REQ-NNNN.html` | `mockup` on that requirement, with `approval` |
| Components | `PRD/architecture` | `component`, `interface`, `data_model`, `constraint` |
| Build order | `PRD/implementation` | `task`, `spike`, `migration`, ordered by `depends_on` |
| Proof | `PRD/implementation` | `automated_test`, or `user_check` with `steps` |

Nothing else goes in `PRD/`. The validator refuses other kinds, missing typed fields and loose files. If something has no place, it is an item of one of these kinds; ask before inventing a new place.

## The conversation

1. **Scope lock.** When the user says planning only, nothing gets built. Record that as a decision and keep to it.
2. **Capture the pitch** as draft `idea` items in the user's own words. No intake form, no restating it back at length.
3. **Research before asking.** Answer every question you can from the code, the records, the web and other agents, and record findings with sources and dates. Size research to the question. Settle anything that isn't taste, direction, money or the user's accounts through [wwud](../wwud/SKILL.md) and record it as a `decision`.
4. **Ask little.** At most two or three numbered questions a turn, each with your default, ending on a recommendation. Short answers ("2. no, rest ok") are complete answers. Record each answer straight away.
5. **New ideas mid-stream** become draft items with a one-line acknowledgement. They don't derail the thread or start work.
6. **Standing rules.** When the user states a rule for everything ("schema driven", "configurable by anyone", "no new sign-ups"), record it as an accepted `standing_rule`. Every requirement derives from the standing rules it must honour, so every task inherits them; the validator refuses a task that doesn't.
7. **Mock anything visual** before asking for approval: copy `templates/mockup.html` to `PRD/mockups/REQ-NNNN.html`, set the requirement's `mockup` with approval `pending`, and show it on screen. The review bar gives the user Approve, Reject and a comment. Record the answer in `approval` with the date. An accepted requirement needs an approved mockup, and its check is that the build matches it.
8. **Read back** product items (ideas, goals, requirements) as plain numbered points and get a yes before accepting them. Technical read-backs go through wwud, not the user.
9. **Goals and checks.** Finish with goals in build order. Each goal has a `user_check`: steps the user can follow themselves (open X, do Y, see Z).
10. **Edge cases** go in only when a real user could plausibly hit them. Everything else waits in triage.

## Done

The spec is ready when the user has accepted the goals and requirements, visual requirements have approved mockups, every requirement has a check, every task traces to its requirements and the standing rules, and no `open_question` the build depends on is still open. Run `scripts/validate_traceability.py` and `scripts/spec.py render`, and show the user the rendered goals and build order.

Before each ticket, run `scripts/spec.py ticket IMP-NNNN`. It reads back what the task serves, the rules it follows and its checks, and exits 1 on gaps (no check, unapproved mockup, open question, stale review, unfinished dependency). Fix the gaps first.

## Handing over

When the build happens in another repository, hand over the rendered spec, with review rulings merged into the records rather than stacked as separate review files. Answer the receiving agent's questions yourself and record the answers.

## Don't

- Add process stages the user didn't choose (QA rounds, councils, extra reviewers).
- Ask the user to approve obvious steps.
- Let InterChat or bot traffic into the spec conversation.
- Copy facts between records; link IDs instead.
