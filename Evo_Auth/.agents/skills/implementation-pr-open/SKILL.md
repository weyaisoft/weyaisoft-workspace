---
name: implementation-pr-open
description: Use when opening a pull request (gh pr create or the GitHub create tool) and when an outside review comment such as a Codex finding arrives on one. Says what to exercise before the PR goes to review (edge input, sibling paths, failure and concurrency paths), how to prove each check or measurement in it does what it claims, and which repo record rules to follow, with real incidents of each. Not for the reviewer's own pass (reviewing).
---

Parent: implementation. Shared: also draws on testing-evaluating and data-schemas.

# Before the PR goes to review

Every incident here is a bug an outside reviewer found on an agent's PR after the author's own checks had passed.

1. **Exercise the paths, not only the happy one.** Edge input (negative, zero, fractional, past a cap), every sibling
   path doing the same job (other modes, widths, hosts, renderers), each step failing, and two actors at once.
2. **Prove each check measures what it claims.** Run any check, metric, replay or screenshot tool in the PR on a case
   that must pass and one that must fail.
3. **Follow the repo's record rules.** Revisions and history, schema-driven UI, evidence for any limit, order the
   validator expects.
4. **When a review comment arrives,** fix a real bug with a scoped regression test, log an edge case to triage, and
   answer the thread.

## Correct and incorrect

**Edge, failure and concurrency paths not exercised** (66 bad)
- Incorrect: group size accepted negative and fractional values, corrupting the guest count; the
  save-approval fallback vanished at phone width; host layout tracks skipped when an app had a bar; target selection and action were not atomic, so cleanup could hit another task's VM.
- Correct: try the bad inputs, every sibling path and a failing step before opening the PR.

**Checks in the PR proved nothing** (21 bad)
- Incorrect: an offline replay flag was not passed to child processes, so replay could make live model calls; experiment cost charged to the wrong arm; a pre-commit hook recorded unstaged edits as
  committed; a snapshot ran different logic from the live screen.
- Correct: a known-pass and a known-fail case for each check.

**Record rules broken** (4 bad)
- Incorrect: a contract changed with no revision bump; approval UI built in React against AGENTS.md; an unevidenced field cap.
- Correct: read the repo's rules for the touched files first.
