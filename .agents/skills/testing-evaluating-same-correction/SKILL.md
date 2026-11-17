---
name: testing-evaluating-same-correction
description: Use when the owner corrects the same testing habit again - a full suite, repo gate or long CI run for a small change, or tests far out of proportion to the work. Says to run the fewest tests that prove the change, scoped to it, with full runs only when asked, with real incidents of each mistake. Not for choosing tests the first time (testing-evaluating-test-run).
---

Parent: testing-evaluating. Until a hook counts repeated corrections, this lesson is also always-on in the parent.

# Fewest tests that prove it

- Run the tests that cover the change, and no more. A full suite or repo gate runs only when the owner asks.
- Size the check to the change: removing a scroll bar does not need a full-suite review.
- When a run is long, run the acceptance tests first, one target per command.

## Correct and incorrect

**Full runs for small changes, again** (14 bad)
- Incorrect: the full suite or repo gate for a small change, across five projects, with the owner "repeating myself
  every turn"; 40-minute full-suite probes where a scoped check would do; 50-minute test runs; 20 minutes and a full-suite review to remove a scroll bar from an
  icon; the whole compiler suite single-threaded, so the run limit hit before the acceptance tests ran.
- Correct: the scoped tests, fail fast, full runs only on request.
