---
name: testing
description: Use when you write, change, pick, run or delete tests, when a change needs proof before handover, when a test is flaky, slow or needs a sleep to pass, or when a reviewer's fix needs a regression test.
---
# Testing

Tests exist to catch behaviour that can break. Scope them to the issue and use the fewest tests that prove it.
Breakage outside the issue is left to CI where the repo has it; that trade-off is deliberate.

## What to test

- **Behaviour that can break**: orchestration, protocol and format translation, parsing outside input, auth and
  permission guards, persistence and migrations, race fixes, and calculations whose wrong answer still looks plausible.
- **Skip** what the type system guarantees, trivial logic, copy text and tests that only mirror mock calls.
- **Extend an existing test** before adding a new one, at the lowest layer where the failure shows.
- **Logic, data, state or protocol bug**: write the failing test first and watch it fail, then fix.
- **Visual bug**: take before-and-after captures (same view, same size, same data) with `app/shots.mjs` in place of a unit test.
- A reviewer's fix adds **one regression test**, and only when it fixes a real bug.

## How to write them

- **No sleeps, polling, timeouts, retries or wall-clock assertions.** A test that needs a timeout to pass is wrong.
  Fix a flaky test; never retry it into passing.
- **Substitute only true boundaries**: the clock, randomness, a network transport replaying recorded real traffic,
  a temp directory, a temp database. Do not mock the project's own modules, because then the test proves the mock.
- **Realistic seed data.** An empty database is a bad test. Use a small fixture shaped like real data, with no secrets
  or personal data.
- Cover the foreseeable bad inputs for the behaviour: empty, malformed, missing, repeated.

## How to run them

- **Pick by impact.** Follow the changed code to what depends on it (imports, the call graph, or tools such as
  `vitest --findRelatedTests`, `go list -deps`, `pytest-testmon`) and run the tests that cover it. Run a full
  discovery run only when the owner asks.
- **Fail fast** (`pytest -x`, `python -m unittest -f`, `vitest --bail 1`, `go test -failfast`). Fix the first
  failure, rerun only it until it passes, then rerun the scoped set.
- **Report** what ran and the result line from its output, plus what did not run and why. A check that did not run
  has not passed.

## Deleting tests

Delete a test only with a reason for each one: what it pinned and why that no longer matters. Put the reason in the
commit message. Correct a test that contradicts behaviour the owner required, and say which test and why.
