---
name: capsuleer-seat-basics
description: The traps every Capsuleer InterChat seat hits whatever its role - which turns can write, merge rounds and the trace-map hashes they break, README conflicts, reporting the commands you ran, flaky timeouts, spec stages on tickets with no behaviour, and asking the lead instead of refusing. Read it at the start of every Capsuleer seat turn (implement, spec, review, QA, merge round or mail) alongside your role skill, and whenever a stage looks blocked, contradictory or read-only, even if the stage itself seems routine.
---
<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->

# Basics for every Capsuleer seat

Your role skill (`capsuleer-developer`, `capsuleer-reviewer` or `capsuleer-qa`) says how to do your stage. This one
covers what goes wrong whatever the stage. Each item below cost the team at least one round or a stalled ticket. They
are the cheap mistakes: knowing them is the difference between a stage that lands and one that comes back.

## Know what kind of turn you're in

- **A claimed task gives you a writable checkout.** An implement, spec or merge round arrives as an offered task you
  claim. Only a claimed task gives you a writable checkout on the ticket's branch.
- **A mail turn is read-only.** When the lead mails you, answer the question; don't try to implement. If the mail asks
  for work, say in your reply that you'll do it once the task is offered to you, and name the task. Then the lead knows
  to re-offer it. A reply saying "read-only, can't" with nothing else stalls the ticket.
- **Check your base before you trust what you see.** Run `git log --oneline -1` and compare with the ticket's base or
  main. If your checkout is on an old snapshot (for example "Snapshot unfinished seat edits"), say so in your first
  line. Text the ticket cites may simply not be there yet.

## Merge rounds and the trace map

A merge round brings main into the ticket's branch. The automatic main merge has two side effects that fail the
`Traceability` gate:

- **It clears hashes.** For each file both sides changed, it sets `reviewed_sha256: null` in `PRD/traceability.yaml`,
  even when the file merged cleanly. Review the merged file, then set its hash. A file you didn't touch can still be
  one of these.
- **`update_trace_hashes.py` re-wraps unrelated entries.** In a merge round, don't commit that rewrite. Run it in a
  scratch copy to learn which hashes changed, then edit only those `reviewed_sha256` lines in place with your edit
  tool. On a hosted (Linux) checkout, `sha256sum <file>` gives the value. The validator hashes text with CRLF turned
  into LF, so on a Windows checkout take the value from the validator instead.
- **Entries aren't in strict path order.** The line above the next `- path:` isn't always your file's hash. Find the
  entry by its `- path: <file>` line and edit the hash inside that entry.
- **A README both sides changed:** keep every paragraph from both sides, main's first, unless the lead's addition says
  otherwise. Then fix the hash. Never drop a paragraph to make the conflict go away.

Then run `validate_traceability.py --base origin/main` (or the ticket's recorded base when origin/main is missing in
a hosted checkout, and say which you used).

## Report what you ran

Every `Tests:` line lists each command you ran and how it ended, copied from the output: `npm --ignore-scripts test
-- --bail 1: 41 files, 834 passed, 3 skipped`. A verdict that says "ran the full suite" with `Tests: none reported`
can't be used as evidence, and the lead has to run everything again. List anything you didn't run as **not run**,
with the reason.

## A failure that's only load

The full app suite on a busy host can push a slow test past vitest's 5 s timeout ("Test timed out in 5000ms"). Before
calling it a regression:

1. Rerun that test file on its own.
2. If it passes alone, say so, with both results, and don't fail the stage for it. Name the test so the lead can open a
   ticket to make it faster.
3. If it fails alone too, it's real.

Never raise a timeout to get past it.

## Stages that don't fit the ticket

- **A spec stage on a ticket with no behaviour to test** (docs only, a speed-up that changes no result): write what
  the lead's addition asks for, such as a guard test that the coverage stays the same. If there's nothing to write,
  finish at once with outcome `fail` and the one-line reason `no behaviour to spec: lead should skip the spec`.
  Don't spend the turn on it.
- **Instructions that contradict each other:** don't guess and don't refuse silently. Finish quickly with `fail`,
  quote the two instructions, and say which one you'd follow. The lead fixes the ticket, and the next turn starts
  straight away.
- **Blocker IDs:** answer only blocker IDs that appear in a findings artifact. Never invent one from a lead's note: the
  bus refuses results that cite unknown IDs.

## Small things that cost whole rounds

- Run each command as its own call. Hosted turns refuse `a && b`.
- Use the pinned `python` and `node` on linux-host, and the validation venv's Python by its full path on Windows.
- A lead's addition may land while you work. Re-read the ticket before you finish.
- Code blocks in a ticket amendment arrive stripped: an addition that ends at "```diff" had a patch that didn't
  survive. Say so instead of guessing the patch.
