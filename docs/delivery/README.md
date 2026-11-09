<!-- trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 -->
# Delivery speed audit

How long a slice takes from its first commit to merge, what slows it, and what changes. Measured on 2026-11-09 from
492 merged pull requests, 1,437 GitHub runs, this project's Claude Code transcripts and the records. All times are
UK (GMT). The figures come from `scripts/delivery/` (rerun it to update them), and the research sources are listed at
the end.

## Answer first

- **Time per slice hasn't grown.** The median time from first commit to merge was 0.3 to 2.0 h on every day from
  27 Oct to 9 Nov.
- **The checks after a merge have grown about tenfold.** The median green run on main took 10.5 min on 28 Oct and
  110.7 min on 8 Nov. Most of that is the whole app suite: 1.1 min on 29 Oct, 85.1 min on 8 Nov. Over the same
  period app test files grew from 13 to 126, and Rust tests from 196 to 858.
- **Main is red 29% of the time.** It was red for 98.6 of the 335.8 h since its first run, in 26 spells, and 139 of
  469 runs on main failed. The PR gate
  runs none of the test suites; they run only after a merge, so a break shows up about 100 min later. In the solo era,
  5 of 48 slices existed only to turn main green again.
- **Fewer slices merge per day.** It was 29 to 45 a day from 27 Oct to 2 Nov, and 6 to 12 a day from 3 to 6 Nov. The team
  changed on 7 Nov, so codebase growth isn't the only cause.

## Trend

| Day | PRs | Slices | Lead time median / p90 (h) | Main run median (min) | Red main runs | App test files | Rust tests |
|---|---|---|---|---|---|---|---|
| 27 Oct | 57 | 30 | 0.3 / 1.8 | 0.6 | 0/57 | 0 | 27 |
| 28 Oct | 53 | 35 | 0.7 / 2.7 | 10.5 | 1/51 | 5 | 145 |
| 29 Oct | 45 | 35 | 1.4 / 3.2 | 26.9 | 1/45 | 13 | 196 |
| 30 Oct | 53 | 45 | 1.4 / 4.5 | 42.3 | 15/49 | 13 | 480 |
| 31 Oct | 51 | 39 | 1.2 / 5.6 | 41.3 | 6/47 | 43 | 618 |
| 1 Nov | 33 | 29 | 1.7 / 4.6 | 50.6 | 11/33 | 73 | 618 |
| 2 Nov | 42 | 35 | 2.0 / 6.1 | 52.3 | 29/38 | 93 | 657 |
| 3 Nov | 17 | 12 | 1.9 / 3.8 | 78.6 | 8/17 | 99 | 663 |
| 4 Nov | 17 | 10 | 0.4 / 34.5 | 79.5 | 5/17 | 101 | 683 |
| 5 Nov | 23 | 9 | 1.5 / 4.9 | 84.2 | 7/20 | 106 | 724 |
| 6 Nov | 10 | 6 | 0.9 / 2.7 | 92.7 | 0/10 | 112 | 746 |
| 7 Nov | 15 | 7 | 0.3 / 1.1 | no green run | 15/15 | 116 | 768 |
| 8 Nov | 45 | 32 | 0.7 / 3.1 | 110.7 | 30/45 | 126 | 858 |
| 9 Nov (to 09:22; test counts at 09:48) | 19 | 9 | 0.4 / 1.4 | 98.4 | 11/19 | 127 | 898 |

Notes on the table:

- Lead time runs from the first commit on the branch to the merge. Slices are `feat/` and `fix/` branches plus
  InterChat ticket branches.
- "Main run" counts green push runs only.
- InterChat seats built tickets up to 6 Nov; from 7 Nov one builder works with internal sub-agents.

## Where a slice's time goes (solo era, 47 slices, 35.6 active hours)

| Rank | What | Share | Evidence |
|---|---|---|---|
| 1 | Tests and local gates | 27.0% | Up to 71% of test time was reruns within an hour of a failed run of the same kind. vitest failed 77 of 232 runs, cargo test 126 of 273. That 71% is an upper bound, since the method shows each new test failing first. |
| 2 | The builder's own model time | 25.5% | Thinking, writing code, records and PR text. |
| 3 | Waiting on build sub-agents | 22.5% | 27 agents, median 24 min, p90 67.5 min; the builder sat idle for 8.0 h of their run time. |
| 4 | Waiting on review sub-agents | 8.5% | 80 reviews for 48 slices (1.7 each), 23 of them second or later rounds; median 6.1 min. |
| 5 | Red main | 9.1% repair slices, plus 6.2% watching CI | Repair PRs 442, 454, 466, 487 and 497. The 9.1% is a different cut: those slices' time is also counted in ranks 1 to 4. A red main shows only when the roughly 100-minute push run ends. |
| 6 | Reading in the shell | 2.3% | git, grep, sed, inline Python. |
| 7 | Polling and sleep loops | 2.1% | |
| 8 | Context compaction | 1.8% | 22 compactions, 21.4 min. Re-reading afterwards isn't measured. |
| 9 | Live checks on a store copy | 1.5% | |
| 10 | Records and landing tools | 1.2% | Records PRs are 37% of PRs in the solo era (29 of 79), against 13% before. |

Small: regenerating files (0.3%), builds (0.3%), worktree setup (0.1%). A finished background task reaches the
builder in a median 2.2 s, so notification wait costs nothing.

A second red-main case came in on the morning of 9 Nov, after this data was fetched. 12d (PR 501) passed the local
PR gate, but main's push run failed `scripts/tests/test_cas_help.py`, because the gate doesn't run the scripts tests.
PR 503 fixed it at 09:48. The same morning 12d took four full app-suite runs: each run stopped at the first stale
test (`--bail 1`), so each stale expectation cost a whole run.

## What real teams do

- **Engineers as gardeners.** Theo Browne (t3.gg) and Lauren Tan (@poteto) both say the engineer's job is now tending
  the codebase so agents can produce mergeable work.
  - Theo: T3 Code went from 2 to 400 merged PRs a day with three people able to merge. He deleted about 258k lines of
    low-value tests with no traced regressions, added a check that fails a PR within 45 s, and makes review agents
    score until they converge.
  - Tan: every weed you pull becomes a rule so it can't grow back. Fix in this order: architecture, then lint or CI,
    then a skill or rule, then a human.
- **Run only the tests a change touches; run everything on a schedule.**
  - Meta halved testing cost and still caught over 99.9% of faulty changes.
  - Stripe runs about 5% of its suite per build.
  - Anthropic selects tests from past results.
  - Shopify, ordering tests by past failure rate, caught 80% of failures with 60% of the selected suite.
- **Cap review rounds and re-review only the new diff.** The Claude Code team caps at three rounds. Mean rounds fell
  from 2.08 to 1.32, and single-round passes rose from 65% to 78%.
- **Verify inside the agent's loop before the PR**, so the gate rarely fails. Boris Cherny estimates this alone gives
  2 to 3 times better results.
- **Quarantine flaky tests and keep end-to-end tests few.** Google found about 16% of its tests had some flakiness,
  and suggests roughly 70% unit, 20% integration and 10% end-to-end tests.
- **Cut setup overhead.** At Shopify, 68% of CI time went on setup before any test ran.
- **DORA 2025:** AI raises throughput and instability together, small batches amplify the gain, and "AI will not fix
  broken engineering systems".

## What changes

The builder decides these (skill `wwud`). Each one is reversible, and owner can overturn any of them.

1. **The PR gate runs the tests the change touches.** That covers vitest `related`, `cargo test` for each changed
   crate, and the scripts tests that read a changed path (CAS frame JSON reaches `test_cas_help.py`). A break is then
   caught before the merge, not 100 min after it. This targets rank 5 and the red-main share.
2. **Stale tests are found before the full suite runs.** When a change renames or adds ids, grep the tests for them
   first. Run the app suite's three projects (unit, timers, browser) side by side, each still stopping at its first
   failure, so one pass can find up to three. This targets rank 1's reruns.
3. **Records go in the slice's own PR.** The drift hook already accepts a merge that carries `changelog.yaml`, so
   each slice needs one PR, not two. This targets rank 10 and the extra gate run.
4. **Never sit idle on a sub-agent.** While a build or review agent runs, do the next independent step; take small
   builds directly. This targets ranks 3 and 4.
5. **Review rounds are capped at three, and re-reviews look only at the new diff.** A finding that repeats becomes a
   capc, lint or test rule, not more prose.
6. **The measurement reruns at the end of every goal**, and its numbers are added to this page, so a slowdown shows
   up while it's small.

owner's call, because each changes his rules, his account or the product's coverage:

- **Fail fast on the full suite.** It costs a full run per stale test; change 2 keeps fail-fast and cuts that cost.
- **Pruning tests.** Measure each test file's run time and its catches, then bring owner a list. Nothing is deleted
  without his go-ahead.
- **Making GitHub's push run faster** (sharding, caching). It runs on his GitHub account, which he stopped paying for
  in decision `github_gate_retired`, and the result is information only.

## Rerun

From the repository root, with `gh` signed in:

```
python -I scripts/delivery/fetch_github.py
python -I scripts/delivery/transcripts.py
python -I scripts/delivery/records.py
python -I scripts/delivery/analyse.py
```

Output goes to `temp/delivery/`.

## Where the measurement is weak

- The repository is 14 days old, so the daily table carries the trend.
- The team changed on 7 Nov, which blurs "slower because bigger".
- Lead time starts at the first commit, so scouting and design before it are missed.
- Seat-era time shares cover the lead session only; the seats' transcripts aren't here.
- Failed runs are found from exit codes and output text.
- CI step timings are a sample: 252 of 1,437 runs.
- 9% of shell commands are unclassified.

## Sources

- Theo Browne:
  - "Coding Isn't About Code Anymore", https://www.youtube.com/watch?v=GtJKFhztgdM (Nov 2026)
  - write-ups at https://finance.biggo.com/news/8152715d604b4e26 (5 Nov 2026) and
    https://finance.biggo.com/news/84aa7e46129c57ce (7 Nov 2026)
- Lauren Tan, https://x.com/poteto/status/2090546476464451907 (about 20 Aug 2026)
- DORA 2025, https://dora.dev/insights/balancing-ai-tensions/
- Anthropic, https://claude.dev/blog/solving-code-review-at-anthropic/ (15 Oct 2026) and
  https://claude.com/resources/articles/agentic-coding-is-straining-ci-heres-how-we-scaled-test-impact-analysis-at-anthropic
  (Sep 2026)
- Meta, https://arxiv.org/abs/1810.05286 (2019)
- Stripe, https://stripe.dev/blog/selective-test-execution-at-stripe-fast-ci-for-a-50m-line-ruby-monorepo (Apr 2026)
- Shopify, https://shopify.engineering/faster-shopify-ci (2021) and
  https://shopify.engineering/test-budget-time-constrained-ci-feedback (2022)
- Google, https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html (2016) and
  https://testing.googleblog.com/2015/04/just-say-no-to-more-end-to-end-tests.html (2015)
- Boris Cherny, quoted at https://paddo.dev/blog/how-boris-uses-claude-code/
