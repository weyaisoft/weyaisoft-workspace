<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Held-world change-set checking at e994c31

Base commit `e994c313adc70fb30832cbd8a73107b508488c11`, seed `cas-s4`; host `windows-host`, `Windows-11-10.0.26300-SP0`. Started `2026-10-28T12:22:11Z`. Source hashes and each observation are retained in the adjacent JSON. Before means the full trial reference path in the same release executable; after means the selective path. Both share snapshot plumbing, baseline caches and identical validation functions. The full reference retains the original whole-world phase traversal. These timings compare validation work, rather than claiming historical timings from a different binary.

One immutable Session::with_world per size, warmed by a complete accepted check. The generator is unchanged; its change-ten file replaces ten capsules. Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time includes private snapshot setup and every stage-two phase.

Times are seconds. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. The five-phase median is the median of each run's summed five times, not the sum of separately rounded medians. Baseline resolve/setup, parse and stage-two checks remain separate from the five trial validation phases.

| Capsules | Phase | Full reference median s | Incremental median s |
|---:|---|---:|---:|
| 2,000 | schema | 0.003772 | 0.002582 |
| 2,000 | trial.resolve | 0.050403 | 0.000112 |
| 2,000 | trial.types | 0.029409 | 0.000000 |
| 2,000 | trial.logic | 0.035204 | 0.000000 |
| 2,000 | trial.text | 0.007608 | 0.000148 |
| 2,000 | five phases combined | 0.118158 | 0.002928 |
| 2,000 | wall | 0.208889 | 0.073431 |
| 2,000 | baseline resolve/setup | 0.003234 | 0.002539 |
| 2,000 | family | 0.001384 | 0.000875 |
| 2,000 | catalogue | 0.003493 | 0.002448 |
| 2,000 | trial.policy | 0.012161 | 0.008384 |
| 2,000 | trial.acceptance | 0.020291 | 0.014841 |
| 2,000 | trial.confidentiality | 0.003072 | 0.002370 |

N=2,000: selective dependency closure 10 capsules (including supporting nodes); five-phase ratio 2.4783%.

| 10,000 | schema | 0.003618 | 0.002627 |
| 10,000 | trial.resolve | 0.186607 | 0.000153 |
| 10,000 | trial.types | 0.124335 | 0.000000 |
| 10,000 | trial.logic | 0.146738 | 0.000000 |
| 10,000 | trial.text | 0.033730 | 0.000842 |
| 10,000 | five phases combined | 0.508105 | 0.003246 |
| 10,000 | wall | 0.848296 | 0.281337 |
| 10,000 | baseline resolve/setup | 0.010962 | 0.007850 |
| 10,000 | family | 0.007530 | 0.006303 |
| 10,000 | catalogue | 0.017156 | 0.014228 |
| 10,000 | trial.policy | 0.052550 | 0.047713 |
| 10,000 | trial.acceptance | 0.079506 | 0.070332 |
| 10,000 | trial.confidentiality | 0.014773 | 0.014387 |

N=10,000: selective dependency closure 10 capsules (including supporting nodes); five-phase ratio 0.6389%.

| 50,000 | schema | 0.002452 | 0.002672 |
| 50,000 | trial.resolve | 0.991820 | 0.000190 |
| 50,000 | trial.types | 0.612554 | 0.000000 |
| 50,000 | trial.logic | 0.673933 | 0.000000 |
| 50,000 | trial.text | 0.136134 | 0.005410 |
| 50,000 | five phases combined | 2.321144 | 0.008613 |
| 50,000 | wall | 3.960610 | 1.611459 |
| 50,000 | baseline resolve/setup | 0.034481 | 0.040696 |
| 50,000 | family | 0.030901 | 0.038834 |
| 50,000 | catalogue | 0.068687 | 0.079745 |
| 50,000 | trial.policy | 0.219132 | 0.227612 |
| 50,000 | trial.acceptance | 0.443591 | 0.442245 |
| 50,000 | trial.confidentiality | 0.071195 | 0.074940 |

N=50,000: selective dependency closure 10 capsules (including supporting nodes); five-phase ratio 0.3711%.


## Remaining full-world work

Family, catalogue, policy, acceptance and confidentiality are unchanged stage-two checks. Snapshot table/node/text bookkeeping and the per-trial component child index still scale with world size. Port and provenance maps are cloned/merged in the types timing so the later full-world phases receive a complete view. Global catalogue value/type checks and standalone traces are retained in the per-capsule phases: their diagnostics may change when a referenced capsule changes. They are independent of the number of unrelated generated capsules. Text-key bookkeeping still scans the reference ledger, while selected capsule prose checks are incremental.

Dependency selection uses reader edges for capsule-valued strings and type/catalogue defaults, plus bidirectional structural links for homes, wires, calls and writers. It intentionally includes support nodes and can include data/prose lookalikes; it does not interpret those as semantic references or alter diagnostics. Shared structural hubs can make the closure large. Replacements changing only revision and text reuse resolve/types/logic results and check the touched prose and affected text-key readers. Revision conflicts and stored-trace revisions are still checked independently. Invalid baselines and non-change-set extra documents use full checking. Full checking remains available for trial equivalence and no-input audits.

Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-recheck.json` in the documented validation environment, choosing an unused output name. The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.
