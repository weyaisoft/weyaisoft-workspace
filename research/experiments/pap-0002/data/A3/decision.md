# Decision: verify now with Fable and Sonnet, release provisionally, cross-vendor check in 3 days

## Decision
Verify all 50 now; don't wait and don't use Opus alone. Fable 5.2 and Sonnet 5.5 check each record independently, in fresh contexts, not told the extractor. Records go out as `verified-provisional (same-family)`. When the other vendor returns, it re-checks these 50 and the unchecked 53-record round.

## Protocol
1. **Quote check in code:** exact match of each quote against the source. A failed match means the record is held.
2. **Two verifiers, not Opus.** Opus is the extractor. arxiv-2502.01534 claim-0002 found the most leakage when judge = generator (23.6%), less for a same-series other model (8.9%), least across series (2.8%).
3. **Release** only if both verifiers return `supported` or `minor-issue`. A material flag from either: fix, re-check, hold until the other vendor checks.
4. **Planted errors:** add 10 real records with seeded errors (overstated, unsupported, misattributed), indistinguishable from the rest. This gives recall before day 3.

## Bias estimate
- **Measured:** our Claude and non-Anthropic verifiers agreed on 44 of 45 material errors, a same-family miss rate of about 2% (95% CI about 0.1–12%; my Clopper-Pearson calculation). Limits: n is small, the disagreement's direction is unknown, and we don't know if that Claude verifier was the extractor's model.
- **Minor issues:** kappa is about 0.17, so judges disagree even without family effects. Bias and noise can't be separated here.
- **Papers:** arxiv-2609.17857 claim-0002 finds a same-family lift of 0.034–0.084 on a 0–1 support scale. arxiv-2410.21819 claim-0004 finds judges favour lower-perplexity text; a sibling model's output plausibly reads as low-perplexity (my inference).
- **Paper limits:** all preprints, unreplicated, open-ended pairwise preference in non-Claude models, not source-grounded checking. claim-0003 of arxiv-2609.17857 is still `fixed-awaiting-recheck`.
- **My judgment:** a small lenient bias, roughly 0–10% of material errors missed. Larger on minor issues and on judging what a passage implies than on verbatim facts.
- **Anecdote:** Steinberger says a GPT-5 verifier finds holes in Opus output (peter-steinberger-meth-0006). Observed, not measured.

## What I will measure
1. **Recall on planted errors,** for each verifier and both combined.
2. **Cross-vendor miss rate:** material errors the other vendor flags that both Anthropic verifiers passed. Pool the 50 new, 53 round and 45 prior records (about 148).
3. **Direction:** for each disagreement, is the Anthropic verdict more lenient or stricter? Run a sign test; lenient skew means family bias, balance means noise.
4. **Agreement:** kappa on material vs not, and on all five verdicts, for Fable vs Sonnet and each vs the other vendor.
5. **Stop condition:** same-family checking becomes the default only if all hold:
   - combined planted-error recall is 10/10;
   - pooled miss rate is at most 1 per 50;
   - no significant lenient skew (p ≥ 0.05).

   Otherwise a cross-vendor check is required before release. These thresholds are my judgment.
