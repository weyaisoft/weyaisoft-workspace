---
name: implementation-review
description: Use when a review starts - a reviewer brief (reviewer A or B, code review, review the PR or diff), gh pr review or gh pr diff, or the GitHub review tools - and when answering review findings. Gives the bugs reviews here missed (edge input, sibling paths, state and order, failure paths, concurrency, checks that do not measure what they claim, the repo's record rules) and how to handle findings (real bugs fixed with a scoped test, edge cases to triage, review sized to the risk), with real incidents of each. Not for writing the change (implementation).
---

Parent: implementation. Shared: also draws on reviewing, testing-evaluating and data-schemas. The review pass itself
is in the reviewing skill.

# At a review

## What the review must catch

Sixty-six bugs in agent-built PRs passed their authors' own checks and were caught later by the automatic Codex
review. Follow each change outward: its callers and sibling paths, what happens on failure, two actors at once,
edge input. Then:

- **Evidence code.** A check, metric, screenshot tool or replay script runs on a known-pass and a known-fail case
  before its result is trusted.
- **The repo's record rules.** Revisions bumped with history, schema-driven UI, evidence for any limit, in the order
  the validator expects.

## Handling findings

- Fix critical, security and ordinary bugs now, each with one scoped regression test. Log edge cases to triage and
  move on; Codex findings get the same treatment.
- Size the review to the risk: trivial work gets the orchestrator's own review; reviewer B only when A fixed
  something; scope it to the work implemented.
- Re-reviewing a fix, try to break it.

## Correct and incorrect

**Shipped edge, failure and concurrency bugs** (66 bad)
- Incorrect: the file was written before approval settled, so denied saves still overwrote it;
  read-aloud ignored the voice-off setting replies honoured; memory restore deleted the live database
  before the backup copy succeeded; VM cleanup could delete another task's VM on a name collision; removing a script step reordered the rest.
- Correct: make each step fail, try two actors at once, search every sibling path, before handing over.

**Checks that did not measure what they claimed** (21 bad)
- Incorrect: reproduce.py printed a mismatch and still exited 0; a removed-lines diff subtracted an empty
  set, so every Q2 result was invalid; the completion check counted reading a test file as test evidence; the screenshot tool captured the wrong image for proof.
- Correct: run the check on a case that must fail.

**Broke the repo's record rules** (4 bad)
- Incorrect: a contract changed without a revision bump or history; revisions bumped before review-only
  changes, so validation failed; approval UI built directly in React against AGENTS.md; an
  unevidenced 16-field cap.
- Correct: read the rules for the touched files before reviewing.

**Looped on edge cases** (3 bad, 6 good)
- Incorrect: up to a fifth review of one change on edge cases.
- Correct: reviewer A fixed the real Codex renumbering bug on PR 166 and logged the concurrency edge case as triage
  issue 167; reviewer B fixed a security hole with a regression test and triaged the rest; reviewers triaged edge cases each round and let the change merge.

**Review not sized to the change** (3 bad, 2 good)
- Incorrect: independent reviews for simple changes; a lead reviewed a child's work and planned another
  review on top; reviews wider than the work implemented.
- Correct: A found nothing on issue 176, so no B ran; a security review alternated A and B with edge cases
  to triage until A was clean at loop 4.

**Trusted the previous fix** (2 good)
- Correct: reviewer A showed "the L3 fix had a gap" and fixed it; A found the doubled matcher, fixed it
  and reran the installer tests.
