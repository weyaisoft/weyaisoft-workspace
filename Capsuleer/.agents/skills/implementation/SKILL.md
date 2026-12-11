---
name: implementation
description: Use when building or changing code, config, docs or a feature, as the implementor or as a lead doing the work itself, and before handing the branch over. Gives what to change and what to leave alone, the project rules to read first, how to finish the thing rather than a partial version, when to stop and report a gap in the brief or spec instead of working round it, and the self-review pass to run on your own diff before anyone reviews it, with real incidents of each mistake. Not for planning what to build (prd-spec), finding the cause of a fault (debugging), proving it works (testing-evaluating) or reviewing someone else's diff (reviewing).
---

# Implementation

Two habits produced most of the trouble: changing things nobody asked for, and handing over a diff that had not been
followed outward. Sixty-four bugs in agent-built PRs passed their authors' own checks and were then caught by the
automatic Codex review; each needed someone to follow the change to its callers, other paths and failure cases.

## Before you start

- Read the project's rules for the area: AGENTS.md, CLAUDE.md, design rules and recorded decisions. Every new element
  follows them (if everything is a capsule, the new thing is a capsule).
- Stay on this repo's task. Work that belongs to another project is reported, not started.
- Put things where the owner said: the folder, the screen, the file.

## While building

- Change only what was asked. A request to remove a column removes that column and adds nothing. No new rules,
  limits, caps, features or size changes he did not ask for.
- Leave settings he controls alone; don't hard-code a value that overrides his choice.
- Deliver the content the brief describes in the form it describes (natural scripts, a voice per character), not a
  version of your own.
- Do the cheap filter before the expensive step, so slow work runs only on what is left.
- Work in progress stays on a branch, never on main.
- When the brief, spec or a test does not hold against what you find (a ruling that is wrong, a path the change needs
  but may not touch, two records that disagree, a fault in the harness or a package), stop that part and report it
  with the evidence and your recommendation. Don't change a pinned test, hard-code a value or follow a wrong mapping
  to get past it. Keep doing the parts that do not depend on it.
- Error messages and logs never carry keys or tokens; redact before an error is shown.

## Finish it

- Build the proper thing before showing it. Don't offer a partial version for him to judge.
- Switch on the features his system needs; a needed feature left off is not done.
- A doc you refresh matches the current version, not an older one.
- Say what you changed, in the handover.

## Before handing over

Load the reviewing skill and run its pass on your own diff: callers and sibling paths, state and order, bounds and
input shapes, trust boundaries, failure paths, concurrency, removals and renames, project rules. Fix what you find
before the reviewer sees it. Then prove it (testing-evaluating).

## Always-on rules

Lessons with no moment a hook can tell apart: they hold all the time. Counts are incidents mined from agent session history; the ids name them in that record.

**Run the tests covering every file the change touches before handing back** (1 bad)
- Incorrect: a trigger change doubled the hook matcher and broke an installer test it did not run.
- Correct: the tests for every touched file.

**Build the proper thing and fix the root cause before showing it** (2 bad)
- Incorrect: offered a partial version for the owner to judge; moved the docked feed log instead of
  fixing why its settings did nothing.
- Correct: the finished thing, fixed at its cause.

**The repo the task is about; a new repo where the owner said** (4 bad)
- Incorrect: committed to an unrelated repo during GPU work; started cataloguing another project from
  the Fleet repo; created a repo in the wrong folder.
- Correct: check the working directory before editing or committing.

**Work on a branch; a new release, not a changed published one** (1 bad)
- Incorrect: a WIP commit changing catalogue release 3 in place landed on main and was redone as release 4.
- Correct: a branch until finished, and a new release.

**No keys in error messages or logs** (1 bad)
- Incorrect: store argument errors echoed the store access key.
- Correct: redact before an error is surfaced.

**Leave settings the owner controls; switch on what his systems need** (2 bad)
- Incorrect: a launch resolution hard-coded over his own; needed features left off in production.
- Correct: his settings stay his; needed features on.

**The project's design rules for every new element** (1 bad)
- Incorrect: new UI items that were not capsules and could not collapse.
- Correct: read the rules for the area first.

**A refreshed document matches the live version** (1 bad)
- Incorrect: the manual still described builds 92 to 94 when 98 was current.
- Correct: check it against the live version.

**Cheap filter first, expensive work on what is left** (1 bad)
- Incorrect: fetched every job description before filtering the jobs.
- Correct: filter first.

**Stop and report a gap in the brief or spec instead of working round it** (10 good)
- Correct: stopped on an unexpected WebKit cookie result instead of changing the probe to pass (b-206); stopped when a
  spec ruling did not hold on Convex, and the ruling was withdrawn (b-207); asked how to supply the backend's instance
  secret instead of hard-coding one (b-208); raised three contradictions between mockup and server before building
  (b-209); stopped on a rule conflict instead of changing a pinned test (b-210); raised two blockers with a
  recommendation before building (b-211); reported a harness fault and a package fault instead of working round them
  (b-212, b-213); reported the brief's wrong mockup mapping and followed the right mockup (b-214); stopped on a
  blocker in step 0 and was answered with an addendum (b-215). The lead thanked each one.
- Incorrect: a pinned test edited, a value hard-coded or a wrong instruction followed so the work could carry on.

**Build for the owner's real use** (3 good)
- Correct: drag and drop for pinned pools worked first time in his use; likewise the post picker and the attention alert.

## Children

Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

- `implementation-review`: a review starts (a reviewer brief, gh pr review or gh pr diff, the GitHub review tools).
  What reviews here missed and how findings are handled.
- `implementation-pr-open`: opening a pull request (gh pr create, the GitHub create tool), and an outside review
  comment arriving on one. Paths to exercise and checks to prove before review.
- `implementation-commit`: git commit. Only what was asked, in the layout specified, and say what changed.
