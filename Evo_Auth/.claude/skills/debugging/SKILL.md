---
name: debugging
description: Use when something is broken, wrong, slow or flaky and the cause is not yet known, when a fix did not work, when two fixes in a row failed the same check, or when you are tempted to add a guard, retry or workaround to make a symptom go away.
---
# Debugging

Fix the root cause, not the place where it surfaced. A symptom fix hides the evidence and leaves the fault free to
surface somewhere else.

## Find the cause

1. **Reproduce it** with the exact version, config and inputs. With no reproduction yet, instrument until you have one.
2. **Ask why at each step** until the answer is a wrong decision in the code, not a consequence of an earlier one.
   Read the actual error and the actual state; do not guess.
3. **Is the state that triggered it legitimate?** If the system may be in that state, the code that broke on it is
   the cause, and the fix belongs there. If the state should never exist, a check where it broke only hides the bug:
   find what produced the state. Guards, retries, swallowed errors and clamped values are how bugs hide.
4. **Fix the pattern**: find every place with the same fault.
5. **Prove it.** The reproduction now passes; add a regression test (see the `testing` skill).

A failure that appears only after a restart usually comes from persisted state: config, caches, lock files.

## When fixes keep failing, attack the premise

When two fixes that share a premise have failed the same check, stop. Write the premise down in one sentence. Find
an observation that would come out differently if it were false, and make it. Follow the evidence. Do not start a
third fix until the premise has been tested.

## Ask for theories, not answers

When you ask another model or agent for help, ask for ranked theories, each with the test that would confirm or rule
it out, not for "the fix". Then run the tests, not the fixes.

## The human isolates the layer; the agent builds probes

Agents propose wrong causes confidently; one built a 10,000-line "fix" that changed nothing. When the failing layer
is something only the owner can see (their screen, device, browser tools, hardware), ask them inline to isolate it
and say exactly what to look at. Meanwhile, build throwaway probes: a toggle, a log line, a counter, a minimal
script. Keep probes in `temp/` or behind a dev flag and delete them once the cause is known.

If the deciding fact took a deep dig to find, propose the cheap, always-on signal that would have shown it at once
(a log line, a metric, a check). If that is outside the issue, open it as a `triage` issue.

Adapted in part from pstack's fix-root-causes and attack-the-premise principles (Lauren Tan, MIT).
