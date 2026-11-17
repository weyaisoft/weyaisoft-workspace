---
name: debugging
description: Use when something is broken, wrong, slow, crashing or flaky and the cause is not yet known, when a fix did not work, when the owner reports the same fault again, before you tell anyone what caused a fault, and when you are tempted to add a restart, watchdog, guard, retry or workaround to make a symptom go away. Gives the order for finding a cause from evidence (look at what the owner sees, name a cause only once checked, suspect your own code first, test one theory at a time, keep a list of what is ruled out) and real incidents of each mistake. Not for looking up facts, docs or settings (research), proving a fix before handover (testing-evaluating) or removing probes afterwards (cleanup).
---

# Debugging

Fix the root cause, not the place where it surfaced. Almost every owner correction here came from the same habit:
naming a cause nobody had checked, then trying fixes on top of it.

## Find the cause

1. **Look at the evidence first.** Reproduce it with the exact version, config and inputs, and look at what the
   owner is looking at (the screenshot, the log, the settings screen) before changing anything.
2. **Name a cause only once you have checked it** against the logs, the config or the live figures. Until then it
   is a theory, and you say so. Ask why at each step until the answer is a wrong decision in the code, not a
   consequence of an earlier one.
3. **Suspect your own code first.** Your capture, parser, script or setting is more likely to be wrong than the
   owner's screen or input.
4. **The owner's observation is evidence.** When the owner says something is on, tested or visible, take it as fact
   and look for another cause. Don't re-check it to prove them wrong.
5. **Test one theory at a time** with a small probe whose result would differ if the theory were false: a toggle, a
   log line, a minimal script, kept in `temp/`. Report what it showed.
6. **Keep a list of what is ruled out and what has been tried,** and read it before each step. Don't re-check what
   is settled or re-apply a fix that is already in.
7. **Fix the cause, not the symptom.** A restart loop, a watchdog, a retry or an explanation of why the wrong output
   is fine leaves the fault in place. A wrong value on screen is a bug. Is the state that triggered it legitimate?
   If the system may be in that state, the code that broke on it is the cause, and the fix belongs there. If the
   state should never exist, a check where it broke only hides the bug: find what produced the state.
8. **Fix every place with the same fault,** not only the one that was reported.
9. **Prove it** where the fault was seen. When only the owner can see that layer (their screen, device or
   hardware), ask them inline to confirm. Add a regression test (testing-evaluating).

A fault the owner reports a second time is fixed at its cause before anything else.

A failure that appears only after a restart usually comes from persisted state: config, caches, lock files.

If the deciding fact took a deep dig to find, propose the cheap, always-on signal that would have shown it at once
(a log line, a metric, a check). If that is outside the issue, open it as a `triage` issue.

## When fixes keep failing

After two fixes have failed the same check, stop. Write down the premise they share in one sentence, find an
observation that would come out differently if it were false, and make it. No third fix until the premise has been
tested. If your own evidence runs out, search for published reports of the fault (research).

## Ask for theories, not answers

When you ask another model or agent for help, ask for ranked theories, each with the test that would confirm or rule
it out, not for "the fix". Then run the tests, not the fixes.

Adapted in part from pstack's attack-the-premise principle (Lauren Tan, MIT).

## Always-on rules

Lessons with no moment a hook can tell apart: they hold all the time. Counts are incidents mined from agent session history; the ids name them in that record.
These two also sit in `debugging-same-check-fail` and stay always-on until a hook counts repeated failures.

**Fix the root cause; after two failed fixes, stop and establish it** (4 bad)
- Incorrect: answered a frozen listener with an auto-restart watchdog; one ghosting fix after another
  with no cause found, "0 progress"; a resolution reset left unfixed after three reports.
- Correct: find why it fails and fix that.

**The owner's observation is evidence** (3 bad)
- Incorrect: insisted USB debugging was off after the owner turned it on; re-checked settings as if his
  tested result were wrong.
- Correct: take it as fact and look elsewhere.

## Children

Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

- `debugging-diagnosis` (turn end): the reply names a cause. Evidence from the live system first, a guess marked as
  one.
- `debugging-same-check-fail` (repeat): the same check fails again. Stop after two failed fixes, rerun only
  failures.

Shared children named after another skill that also hold this skill's lessons:

- `prd-spec-plan` (turn end): the reply proposes a plan. Track what has been tried and ruled out.
