---
name: testing-evaluating
description: Use whenever testing or evaluating work or saying how it turned out. That covers writing, picking or running tests; checking a fix before handover or merge; planning or running an experiment, benchmark, eval, A/B comparison or sweep; and any reply that says work is done, ready, fixed or working, hands work over, answers whether something works or how much a change helped, passes on a sub-agent's result, or quotes a test count, rate, speed-up, figure or result line. Load it even when the facts look plain and you are only writing that reply. Gives the order for proving a change (fewest tests that cover what changed, then the live path the owner uses, then a report with evidence) and for an experiment (one change against a baseline, checked on the first few items, smallest deciding run first), with real incidents of each mistake. Not for reviewing someone else's diff (reviewing) or finding the cause of a fault (debugging).
---

# Testing and evaluating

Done means proven on the thing the owner uses. A passing test, a sub-agent's word or a plausible number is
evidence on the way there. Most owner corrections in this area came from one of two habits: claiming it works
without trying it where he would, and running far more (or the wrong) tests and experiments than the question
needed.

## Proving a change

1. **Decide what proves it** before running anything: the behaviour the owner will meet, and where (the running
   app, the device, real programs, a real browser, the game).
2. **Pick tests by the behaviour changed.** Run the named tests that assert it, not only your new tests, and not
   the whole suite. For a changed fixture, data file or schema example, run the tests that assert the changed key or
   value; a file every test loads does not put every test in scope. If the scoped set still comes to most of the
   suite, say so and ask first. A full run only for wide impact (shared core, build, dependencies, schema, test
   infrastructure) or when asked.
3. **Fail fast.** Stop at the first failure, fix it, rerun only that test until it passes, then the scoped set.
   Never fix one failure per full-suite run.
4. **Prove it on the live path.** Run the changed thing where the owner uses it and check the running copy is the
   one you edited. Exercise every path the change touches (each mode, each speaking path, each game), not one.
   Look at visuals, listen through audio capture, read the receiving side yourself; don't ask the owner what he
   sees or hears when a tool can tell you.
5. **Check the whole brief.** Every item asked for, not just the one you worked on.
6. **Report with evidence.** What ran, with its result line; what did not run and why. Figures come from raw data
   you read this session; an estimate is labelled unverified. A sub-agent's claim is rechecked on the real thing
   or attributed to it. End with a verdict even when a run stopped.
7. **If the owner will see or hear the run,** tell him before it starts, run one at a time, and keep test sound
   out of his headset unless he agrees.

## Writing tests

- Test against the real thing where the bug would live. A fake of the thing under test hides its bugs; substitute
  only true boundaries (clock, network transport, temp folder or database).
- A fix for a real bug adds one regression test that fails without the fix.

## Code that produces evidence

Checks, metrics, replay and reproduction scripts, eval harnesses, screenshot tools and completion checks are code
whose bugs turn into false results. Before trusting a number from one, run it on a case with a known answer: one
that must pass and one that must fail. Then read it for the misses seen here: exit code 0 on a mismatch; rows
scored that were never generated; arms compared over different populations; cost or time charged to the wrong arm;
shared mutable state across workers; a flag or relative path not passed through to child processes; a check that
marks something verified after testing a different surface.

## Experiments and evals

1. **Write the plan first:** the question, the metric the owner named, the settings he specified, and the result
   that would answer it. Measure that, not a nearby number. Cover every mode the work covers.
2. **One change against doing nothing,** with items, model, settings, machine load and measurement identical.
   Reuse a baseline already on file rather than rerunning it; add no arms nobody asked for. Don't leak the answer
   to the agent under test. Time things on a quiet machine. When the thing under test is a tool for an agent,
   tell the agent to use it; a run where the tool sat unused says nothing about the tool.
3. **Smallest run that decides it first,** then scale. Stop scaling once the small case fails, and stop testing once
   the answer is known. Apply the change the evidence already supports before paying for another run.
4. **Check it took effect** on the first few items: the tool was called, the input under test (scout, oracle,
   setting, prompt) is what you think. Look at logs and outputs, not the score. If a result is surprising or
   implausible, or the data may be stale, find out why before reporting it.
5. **Count a change's effect from when it went live,** never over history from before it.
6. Inside T3, long model-calling runs go through a delegated sub-agent so they show in the lineage.
7. **Report** both setups, the item count, the full comparison table side by side, the difference against run-to-run
   noise, and what was not tested.

## Always-on rules

Lessons with no moment a hook can tell apart: they hold all the time. Counts are incidents mined from agent session history; the ids name them in that record.

**Fewest tests that prove the change; full runs only when asked** (14 bad; always-on until a hook counts repeated
corrections for `testing-evaluating-same-correction`)
- Incorrect: the full 1,160-test suite six times for small fixes; the owner "repeating myself every
  turn" about full gates.
- Correct: the tests that cover the change, fail fast, the failure rerun alone.

**Fail fast and report what ran** (5 bad; always-on until a hook counts repeated failures for
`debugging-same-check-fail`)
- Incorrect: fixed one failing test per full-suite run; ended a QA turn without a verdict.
- Correct: rerun only failures, stop on a regression, end with a verdict.

**Recheck a sub-agent's claim on the real thing, or attribute it** (1 bad, 2 good)
- Incorrect: quoted a test child's count as its own verified run, then withdrew it.
- Correct: reran the tests itself and attributed the fails-without-fix result to the reviewer; marked
  an unmeasured latency estimate as not yet verified.

**One change against the right baseline, like for like, only the arms asked, measuring what the owner named**
(17 bad)
- Incorrect: claimed a 2.9x gain comparing two modes and an offline figure; added a GPT arm and a repeat
  arm to an experiment scoped to results already on file; measured a number the owner does not care about
  instead of top 5 and top 10; framed a retrieval experiment around word choice.
- Correct: the owner's question, his metric, his settings, one change against an identical baseline.

**Count a change's effect from when it went live** (2 bad, 1 good)
- Incorrect: judged skill use from all-history figures.
- Correct: recounted from the change and stated the window's limits.

**Sound and devices: silent or agreed, and the observer told first** (3 bad)
- Incorrect: voice tests in the owner's headset at 4AM, then back to back; a benchmark he was
  meant to watch started without telling him.
- Correct: tell him first, one run at a time, silent unless he agrees.

Lessons on proving that experiment code measures what it claims are in the fleet-experiment skill, which owns the
experiments folder.

## Children

Each child is its own skill. The reminder hook names it when its moment comes; a child marked "turn end" is named by the turn-end reply check, and one marked "repeat" once a hook counts repeats. Until that check is live, load the child yourself at that moment.

- `testing-evaluating-test-run`: running tests (named by the test-run reminder). Which tests cover the change.
- `testing-evaluating-merge`: merging (git merge, gh pr merge, the GitHub merge tool). Tests and checks before a
  merge.
- `testing-evaluating-done-claim` (turn end): the reply says something is done, fixed or working. Proof on the live
  path, every item finished.
- `testing-evaluating-same-correction` (repeat): the owner gives the same testing correction again. Fewest tests.

Shared children named after another skill that also hold this skill's lessons:

- `workflow-launch`: starting a sub-agent. Test designs that do not leak the answer.
- `prd-spec-plan` (turn end): the reply proposes a plan. The smallest deciding check first.
- `implementation-review` and `implementation-pr-open`: a review starts, a PR opens. Checks that measure what they
  claim.
- `debugging-same-check-fail` (repeat): the same check fails again. Fail fast.
