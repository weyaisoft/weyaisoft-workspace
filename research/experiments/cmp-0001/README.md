# Experiment: reviewer setups on planted defects (tests cmp-0001, q-review-who)

Hypothesis under test (comparisons/comparisons.jsonl, cmp-0001): the reviewer setups recorded for
Theo, Poteto, Jarred Sumner and Peter Steinberger find planted defects at similar rates and differ
in cost and false positives; strict three-provider diversity may add recall only where one vendor's
models share blind spots.

## Benchmark
10 synthetic pull requests with 20 planted defects (logic, concurrency, security, scope creep).
Set A (PRs 01-05) was written by a Claude model and set B (PRs 06-10) by an OpenAI model, so author
family can be checked against reviewer family. Ground truth stayed outside the reviewers' reach
until all reviews were written; it is committed here afterwards (`truth-A.json`, `truth-B.json`).

## Setups (paired design: setups share independent reviewer runs within a replicate)
| Setup | Engineer analogue | Reviewers |
|---|---|---|
| a. three-provider council | Theo (t3code "Council review") | Claude Opus 5.5 + GPT 6.2 Sol + third provider ("Abliteration", model family unknown) |
| b. mixed panel with two same-vendor seats | Poteto (pstack panels Fable/Opus/Gemini; Gemini unavailable here, replaced by GPT 6.2 Sol) | Claude Fable 5.2 + Claude Opus 5.5 + GPT 6.2 Sol |
| c. two same-vendor adversarial reviewers, diff only | Jarred Sumner (separate contexts and roles) | Claude Opus 5.5 x2 (correctness/concurrency adversary; security/scope adversary), see only pr.md + change.diff |
| d. one cross-vendor reviewer | Peter Steinberger (other vendor reviews) | GPT 6.2 Sol |

All reviewers at high effort; 3 replicates. Generic reviewers use `REVIEW-BRIEF.md`; setup c uses
`REVIEW-BRIEF-ADVERSARIAL.md`. A setup's findings are the union of its reviewers' findings.

## Measures
Planted-defect recall (per class), unplanted real findings and false positives (blind-graded by
two graders from different families, agreement reported), wall time per reviewer task.
Token counts are not exposed by the orchestration layer and are not measured.

## Not in this run
The expert human reference review in the original test design: no human reviewer is used (owner
decision); the union of all findings, graded, serves as the reference for unplanted defects.
