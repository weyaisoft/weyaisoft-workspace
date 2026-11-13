---
name: prd-spec
description: Turn the user's idea into an agreed spec in the planning records, from first pitch to a build order with checks the user can run. Use when the user pitches an app, feature or change, says brainstorm, spec, PRD, plan it, or "planning only", asks for mockups before approval, or a spec must be handed to another repository's agent. Not for building, reviewing or merging the work (workflow).
---
# From idea to spec

The spec is the planning records. Each kind of fact has one place, listed in `PRD/README.md`. `scripts/spec.py render` prints a readable spec from the records; never write one by hand.

## The conversation

1. **Scope lock.** When the user says planning only, nothing gets built. Record that as a decision.
2. **Capture the pitch** as draft `idea` items in the user's own words.
3. **Research before asking.** Answer what you can from the code, the records, the web and other agents, and record findings with sources and dates. Settle anything that isn't taste, direction, money or the user's accounts yourself, and record it as a `decision`.
4. **Ask little.** Two or three numbered questions a turn, each with your default. Short answers are complete answers. Record each answer straight away.
5. **New ideas mid-stream** become draft items with a one-line acknowledgement.
6. **Standing rules.** A rule the user states for everything ("schema driven") is an accepted `standing_rule`.
7. **Mock anything visual** before asking for approval: copy `templates/mockup.html` to `PRD/mockups/REQ-NNNN.html`, set the requirement's `mockup` with approval `pending`, and show it on screen. Record the user's answer in `approval` with the date.
8. **Read back** product items as plain numbered points and get a yes before accepting them.
9. **Goals and checks.** Finish with goals in build order, each with a `user_check` the user can follow (open X, do Y, see Z).
10. **Edge cases** go in only when a real user could plausibly hit them.
11. **Stack is a default, not a question.** TypeScript; a web app's backend is self-hosted Convex on Postgres 17
    (never MySQL); realtime or shared-state apps may use the user's SpacetimeDB fork. Record the choice as a
    `decision`. Another language or backend needs a one-line reason in that decision.

## Done

The user has accepted the goals and requirements, visual requirements have approved mockups, every requirement has a check, and no `open_question` the build depends on is open. Run `scripts/validate_planning.py` and `scripts/spec.py render`, and show the user the rendered goals and build order. Before each ticket, run `scripts/spec.py ticket IMP-NNNN` and fix the gaps it lists.

When another repository builds it, hand over the rendered spec and answer the receiving agent's questions yourself.
