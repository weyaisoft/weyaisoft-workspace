---
name: reviewing
description: Use whenever acting as a reviewer - reviewing a pull request, branch, diff or a sub-agent's work, as reviewer A or B or reviewer-fixer, in the orchestrator's final review before a merge, or when answering automatic review findings such as Codex comments. Gives the review pass that catches what agents' own reviews have missed (callers and sibling paths, state and order, failure paths, concurrency, trust boundaries, bounds, removed references, project rules, evidence code), what to fix now and what goes to triage, the round rules and the reply. Not for writing the change or for testing your own work (testing-evaluating).
---

# Code review

Sixty-six bugs in product code passed the agents' own reviews and were then caught by the automatic Codex review on
GitHub, with 21 more in checks and experiment code (testing-evaluating). Every one falls in a group below, and
almost none could be seen in the diff lines alone: each needed the reviewer
to follow the change outward, to its callers, its other paths, its failure and its neighbours. Read the diff, then
do the pass.

## Scope and size

- Review the work implemented: the whole diff from the base as reviewer A, or A's fix commits as reviewer B.
  Nothing beyond it.
- A trivial change (docs, copy, a config value, a one-line fix with an obvious check) gets the orchestrator's own
  review and no reviewer sub-agent. Don't review a child's work and then hand it to another reviewer as well.
- B runs only when A fixed something. If B fixes something, a new round starts. At most 3 rounds, 5 when security
  fixes are needed; then the branch goes to the orchestrator with the open findings.
- First read the brief's purpose and the project's rules for the touched files (AGENTS.md, CLAUDE.md, recorded
  decisions, docs on the behaviour).

## The pass

For each changed unit, ask these. Each is a kind of bug reviews here missed, with its count.

1. **Callers and sibling paths (13).** Search for every caller and every other path doing the same job: other
   modes, screen widths, settings, request types, renderers, hosts, environments (shallow checkout, a working
   folder that is not the repo root). Does each one get the change, or does one keep the old behaviour?
2. **State and order (17).** Does anything become permanent before the thing it waits for settles (written before
   approval, marked done before a file is chosen, redrawn before the data is saved)? Is derived state recomputed
   on every transition: close, expire, pause, resume, remove, replace, an empty start, another tab? Do numbers the
   owner has already seen stay stable?
3. **Bounds and input shapes (9).** Negative, fractional, zero, equal endpoints, past a cap or truncation,
   validated before or after an adjustment, a prefix shared by other ids.
4. **Trust boundaries (8).** Outside text matched loosely (a conditional "approve it only if", quoted words, number
   words), paths that pass through a symlink, secrets piped into tools that print them, an address a repo's .env can
   override, a permission check that misses a binding.
5. **Failure paths (5).** Make each step fail. Is the old thing destroyed before its replacement exists? Is half an
   update left? Does a fallback report success? Does a crash look like a verdict?
6. **Concurrency and ownership (4).** Two actors at once (read-merge-write, select-then-act), name collisions,
   cleanup through a default endpoint that reaches someone else's resource.
7. **Removals and renames (4).** Search docs, rules, skills, AGENTS.md and CLAUDE.md, aliases and tests for what
   was removed or renamed.
8. **Project rules and decisions (4).** Does the change contradict a documented order, a recorded decision, an area
   the rules forbid changing, or how sibling readers parse the same file?
9. **Evidence code (2).** A check, metric or test helper is run on a known-pass and a known-fail case before you
   accept it (see testing-evaluating).
10. **Tests (1, and 17 merges that left main failing).** Run the tests that read what the diff touches, fixtures and
    data files included, not only the new tests.

## What to fix, and the reply

- Fix critical bugs, security holes and ordinary bugs someone hits in normal use. Smallest fix, one regression test
  per real bug, then rerun the scoped tests.
- Everything else is an edge case: open a triage issue and move on. Don't loop on it.
- Automatic review findings (Codex) get the same treatment: real bugs fixed, edge cases triaged, each thread answered.
- Re-reviewing a previous fix, try to break it rather than trust it.
- Never sign off work you know needs more.
- Reply exactly `Clean` if nothing qualifies, else the findings ledger (workflow skill), every earlier entry marked
  resolved or open.

## Always-on rules

Lessons with no moment a hook can tell apart: they hold all the time. Counts are incidents mined from agent session history; the ids name them in that record.

**Sign off only complete, checked work** (1 bad)
- Incorrect: signed off a ticket it knew needed more work.
- Correct: list the gap as open; sign off only complete, checked work.

## Children

This skill has no child of its own: its review lessons sit in shared children named after implementation, because
most of their incidents come from there. Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

- `implementation-review`: a review starts (a reviewer brief, gh pr review or gh pr diff, the GitHub review tools).
  The bugs reviews missed, triage, sizing the review, breaking the previous fix.
- `implementation-commit`: git commit. A reviewer's fix proven with a scoped test.
