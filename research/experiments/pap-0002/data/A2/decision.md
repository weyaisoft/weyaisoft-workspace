# Decision: verify now with two Anthropic verifiers, release clean records as provisional, re-check with the other vendor

## Decision
Do both. Check all 50 records now with Anthropic models and release only clean ones, under the status `verified-same-family`. When the other vendor has quota again (about 3 days), it re-checks all 50 plus the unchecked 53-record round.

## Protocol
1. **Exact quote check (no model):** the quote must appear word for word in the source, or the record is held.
2. **Two blind verifiers, neither the extractor:** Fable 5.2 and Sonnet 5.5 check each record separately and are not told which model made it. Opus 5.5 is excluded because it extracted the records. In arxiv-2502.01534-claim-0002, a different model from the same family leaked less than the generator judging itself (8.9% vs 23.6%).
3. **Release rule:** both verifiers say supported or minor-issue. If either flags a material error, the record is held. If the tool cannot show the new status, held records stay unreadable.
4. **Seeded errors:** about 10 copies of real records, each with one planted error (number, attribution, or a dropped condition), give each verifier a measured catch rate now.
5. **Day ~3:** any released record the other vendor flags as material is pulled back and corrected.

## Bias estimate
- **Material errors (own data):** the vendors disagreed on 1 of 45 calls, 2.2% (my computed 95% Wilson interval: 0.4% to 11.6%). Agreement is not correctness; both could miss the same errors.
- **Minor issues (own data):** kappa is about 0.17. That shows unreliable agreement, not which way any bias points.
- **Same-model checks still catch problems:** Opus on Opus flagged 26 of 53, 5 material. No one outside the family has confirmed these.
- **Papers:**
  - arxiv-2609.17857-claim-0002: same-family lift of 0.034 to 0.084 on a 0 to 1 scale (0.551 vs 0.483).
  - arxiv-2502.01534: 8.9% leakage for a same-series judge vs 2.8% for a different-series one.
  - Limits: both are preprints, use pairwise preference rather than checking against a source, and test non-Claude models. 2502.01534 used one student pair. I skip claim-0003, which is `fixed-awaiting-recheck`.
- **Estimate (my judgment):** a few points of extra leniency at most, about 0 to 3 wrong verdicts in 50, mostly minor issues. Material errors are probably less affected because the source text constrains the verdict.

## What I will measure
1. **Material misses:** released records the other vendor flags as material. Set in advance: 0 is acceptable; 2 or more stops same-family-only release.
2. **Direction:** McNemar test on the 2×2 of verdicts. Disagreements that lean toward the Anthropic side being more lenient are the bias signal.
3. **Seeded-error catch rate:** per verifier and for the two combined.
4. **Kappa** on minor and material verdicts, plus a human verdict on every disagreement to show who was right.
5. **Exposure:** downstream reads of records later corrected.

Limit: about 100 records cannot detect a 2 to 3 point bias. These checks test the release rule, not the exact size of the bias.
