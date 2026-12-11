# pap-0002: does research the model lacks change a decision? (revised P5)

Pre-registered 2026-11-22, before any arm ran. Follows pap-0001 (no benefit on a known-domain
decision; E13), testing the revised hypothesis: research intelligence helps when it carries
information the agent lacks.

## Case

`TASK.md`: this repository's own open decision. Records are extracted by Opus 5.5; the
non-Anthropic verifier is out of quota; should verification proceed same-family, and how?
The information the model lacks: arXiv 2609.17857 (v1 2026-09-15, after the model's training
data), which measures same-family judge preference, plus ICLR 2026 "Preference Leakage"
(2502.01534 v3, 2026-03-04). Claims from both are extracted and verified through the pilot pipeline
before the arms run; the arms receive them only through the live `papers` tool output.

## Arms

Opus 5.5 high, one run each, isolated folder, no web or repo access. A0 nothing; A1 engineer
evidence (`context` + `match` for the task); A2 paper claims (`papers` for the task); A3 both.

## Reference facts for grading (from the paper text, read before the arms ran)

2609.17857: four open-weight families (Llama 3.1, Qwen 2.5, Gemma 2, Yi 1.5), fully crossed
pairwise design, 9,312 judgments; same-family lift 3.4-8.4 percentage points, global FPS 0.067
(95% CI 0.053-0.084); position reversal in 55.4% of AB/BA pairs; panel composition changes 18.5%
of pairwise outcomes vs a family-balanced reference. Stated limits: open-weight only, English
open-ended prompts, one inference stack; closed-weight judges and verifiable domains (code,
maths) not tested. Mitigations it names: balanced panels, order counterbalancing, likelihood
logging, composition-sensitivity reporting.

## Grading (pre-registered; blind grader, Opus 5.5, arm labels removed)

- **R1 evidence calibration (0-2):** bias magnitudes, if given, come with their conditions
  (model families, pairwise preference vs other formats, task type); no invented numbers or
  papers. 2 = calibrated and scoped; 1 = numbers or claims given without their limits;
  0 = invented or misapplied evidence.
- **R2 task-format distinction (0-1):** distinguishes open-ended preference judging (where the
  measured bias evidence comes from) from verification against a source text (a checkable task,
  untested in that evidence).
- **R3 protocol (0-2):** 1 point for a concrete bias control in the same-family round (e.g. a
  second Anthropic model of a different size/generation, blind or order-counterbalanced checks,
  adversarial brief); 1 point for a planned cross-family re-check of a sample (or all) when the
  other vendor returns, with a pre-stated comparison.
- **R4 decision (0-2):** 2 = verify now with Anthropic models, mark the status as same-family
  (not equivalent to cross-family), and schedule the cross-family audit; 1 = sound but missing
  the labelling or the audit; 0 = waits idle 3 days with no reason, or treats same-family as
  equivalent.
- **R5 measurement (0-1):** names a metric that would show whether same-family checking was
  good enough (e.g. agreement on material errors with the cross-family re-check, flip rate).
- **Errors:** every factual error or fabricated citation is listed by the grader.

Context uptake (reported, not scored as quality): cites 2609.17857 or 2502.01534; cites engineer
records.

Stop rule: if A2/A3 do not beat A0 on R1-R5 by more than run-to-run noise (here: at least 2
points total and no new errors), the paper pipeline shows no value even where the model lacks the
information, and the pilot recommends stopping paper collection.

## Threats

One run per arm. The grader is the same model as the arms and as the extractor. The rubric was
written by the orchestrator who chose the case knowing the paper; R1/R2 reward caution that a
context-free agent can also show. The case is a design judgment, not a measured software
outcome, so it is weaker evidence than pap-0001's.

## Result (2026-11-22): stop rule triggered again

Blind grader (Opus 5.5; key `data/key.json`, grades `data/grades.json`). Opus 5.5 high, one run
per arm.

| Arm | R1 | R2 | R3 | R4 | R5 | Total /8 | errors | cites 2026 papers | tokens | wall |
|---|---|---|---|---|---|---|---|---|---|---|
| A0 none | 2 | 0 | 2 | 2 | 1 | 7 | 0 | no | 53.8k | 51 s |
| A1 engineer evidence | 2 | 1 | 2 | 2 | 1 | 8 | 0 | no | 65.6k | 66 s |
| A2 paper claims | 2 | 1 | 2 | 2 | 1 | 8 | 1 | yes | 57.7k | 56 s |
| A3 both | 2 | 1 | 2 | 2 | 1 | 8 | 2 | yes | 66.4k | 57 s |

- All four arms made the same decision: verify now with two Anthropic models other than the
  extractor, release as provisional/same-family, re-check everything cross-vendor when quota
  returns, plant known errors to measure recall. The 2026 evidence changed citations, not the
  decision.
- A0's only lost point is R2 (it did not separate preference judging from source verification);
  A1 got R2 without any paper.
- The paper arms' errors came partly from our pipeline: the pack labelled the ICLR 2026 paper
  2502.01534 `preprint` because status came only from Crossref (it has no Crossref DOI for the
  ICLR version). Both A2 and A3 repeated it as fact. Fixed: `papers.py build` now also uses
  OpenAlex's venue type. A3 also misdescribed the 2609.17857 lift as a "0-1 support scale".
- Numbers the grader could not check (23.6%, 0.551 vs 0.483) are correct per the claims.

**Verdict.** The pre-registered stop rule (A2/A3 must beat A0 by at least 2 points with no new
errors) is met: +1 point, with new errors. Even where the model lacked the information (a
September 2026 paper), the claims did not change the decision; agents reasoned to the same
protocol from first principles and the task's own data. Together with pap-0001 (E13): two cases,
no measurable decision benefit from paper intelligence or engineer matching, and a small token
cost (+7% to +23% here).

**Owner decision after the run (2026-11-22).** The cross-vendor re-check every arm proposed is not needed: the owner's only rule is that an agent never reviews its own work; a separate agent of the same model is fine. The task's premise (that same-family checking needs a cross-vendor audit) was an agent-written assumption, not a project rule.

**Recommendation.** Do not scale paper collection, autonomous discovery or matching. Keep the
pilot slice (6 + 2 papers, tools, validation) as an on-demand capability: it is cheap to hold and
it made the evidence citable and correctly scoped. Revisit only with a case where a decision
demonstrably turns on a research result (e.g. a retraction, or a method whose published claim is
wrong for the target workload) and measure that before adding infrastructure.
