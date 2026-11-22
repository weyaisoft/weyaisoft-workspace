# pap-0002 decision

## Decision
**A combination.** Verify now with Anthropic models. Release only records with no material flag, tagged `verified:anthropic-only`. When the other vendor returns (about 3 days), re-check all 50, then promote, fix or pull each one.

## Protocol
1. **Check without an LLM:** each quote must match the source exactly (whitespace normalised). Records that fail are held.
2. **Two blind verifiers, neither one the extractor:** Fable 5.2 and Sonnet 5.5. Each sees only the record and the source, not the extractor's reasoning or the other verdict. Haiku is excluded (judgment: too weak to be the only material check).
3. **Release** only if both say supported or minor-issue. Any overstated, unsupported or misattributed verdict means hold and fix, then wait for the vendor.
4. **Minor-issue verdicts are advice, not a gate:** cross-vendor kappa is about 0.17.
5. **Seeded errors:** about 10 copies of real records with planted errors (overstated scope, misattribution, a claim not in the quote), mixed in blind and never released.

## Bias estimate
- **Material errors:** Claude and the other vendor agreed on 44 of 45 material-error calls. With 1 disagreement in 45, the exact 95% upper bound on the disagreement rate is about 12% (my calculation, not measured). The last round had 5 material errors in 53 records, so expect about 5 here. Even at that bound, about 0–1 could slip past one verifier. Two verifiers lower this, though by less than two independent checks would, because shared blind spots are likely (judgment).
- **Minor issues:** a kappa of about 0.17 is near noise, so bias there could be large.
- **Not toothless:** Opus 5.5 checking Opus 5.5 flagged 26 of 53 (4 overstated, 1 unsupported).
- **Limits:**
  - The sample is only 45.
  - Agreement is not correctness: shared blind spots look like agreement.
  - The 45 may differ from this batch.
  - The 53-record round has no cross-vendor check, so its flags show strictness, not accuracy.
  - The direction of any bias has never been measured.

## What I'll measure
1. **Seeded-error recall (now):** per verifier and for the pair. Target: the pair catches at least 9 of 10.
2. **Cross-vendor re-check (day 3):** the vendor checks all 50 blind, plus the 53-record round.
   - Agreement on material errors versus the 44 of 45 baseline.
   - Kappa on the five-level verdict.
   - Direction of disagreement: Anthropic passed and the vendor flagged, versus the reverse. A lopsided split means leniency.
3. **False releases:** released records later confirmed materially wrong. The owner settles each disagreement by reading the source.
4. **Pass/fail, set in advance:** same-family checking is good enough without a cross-vendor check only if:
   - at most 1 released record turns out materially wrong,
   - seeded recall is at least 90%, and
   - disagreements lean toward Anthropic leniency by no more than about 2:1.

   Otherwise, hold records until a cross-vendor check.
5. **Fable versus Sonnet:** agreement and seeded recall, to pick one verifier later.
