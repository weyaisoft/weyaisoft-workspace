# Decision: verify now with two Anthropic models, re-check with the other vendor

## Decision
Combination: verify the 50 now with two Anthropic verifiers, release passes as provisional, and run the non-Anthropic verifier on all 50 when its quota returns (~3 days).

## Protocol
1. String-match each quote against the source; reject if not verbatim.
2. Verifiers Opus 5.5 (fresh context) and Fable 5.2 (a different model from the extractor) each get only source and record, no extractor identity or reasoning, independently.
3. Plant 10 unannounced errors: real records altered to be overstated (4), unsupported (3) or misattributed (3).
4. Status `verified-same-family` only if both return supported or minor-issue; any material verdict means hold, fix, re-verify. Minor issues are logged, not blocking (near-chance agreement, below).
5. On quota return, the other vendor checks these 50 plus the 53-record round; material flags are pulled and fixed; only then `verified`.

## Bias estimate
Measured (own data): on 45 records checked by both, the Claude and non-Anthropic verifiers "agreed on 44 of 45 material errors". In the latest round, Opus checking Opus flagged 26/53 (4 overstated, 1 unsupported, 21 minor), so same-model checking is not rubber-stamping.

Estimate (my judgment from those numbers): a same-family verifier misses about 2% more material errors (1/45). The exact 95% upper bound is about 12% (Clopper-Pearson, 1 of 45). For 50 records: ~1 extra miss expected, up to ~6 plausible. The two-verifier gate should lower this (unmeasured).

Limits:
- n=45 is small, and the wording leaves open whether 45 is records or material errors. If few of the 45 had real errors, shared "no error" verdicts inflate the agreement.
- The direction of the one disagreement is not given. So 2% bounds disagreement; it does not prove leniency.
- On minor issues, kappa is about 0.17, near chance. That shows noise, not which verifier is biased.
- Papers in scope, from my training memory, not re-read: 2306.05685 (MT-Bench self-enhancement), 2404.13076 (self-recognition drives self-preference), 2410.21819 (self-preference). They measure preference between generations, not source checking; transfer is my assumption. I can't cite 2502.01534 or 2609.17857.
- Context-file records (Steinberger's GPT-5-checks-Opus) are observations, not bias measurements; cmp-0001 is an open hypothesis.

## What I will measure
1. Planted-error recall per verifier and per error class. Target: the pair catches at least 9/10.
2. How often Opus and Fable agree on material status (kappa) and on minor issues.
3. Vendor vs Anthropic pair on the 50: material-status kappa; disagreements split by direction, McNemar test. Anthropic-passed/vendor-flagged count is the bias measure.
4. The same for the 53-record round.

Stop condition: if the vendor finds 2 or more material errors among records the Anthropic pair passed, or planted recall is below 9/10, future batches wait for cross-vendor verification before release.
