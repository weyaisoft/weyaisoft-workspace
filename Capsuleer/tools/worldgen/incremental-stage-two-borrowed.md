<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Held-world change-set checking at d751805

Base commit `d751805b3e074bf7b6d81077dd20bce3af6d735f`, seed `cas-s4`; host `windows-host`, `Windows-11-10.0.26300-SP0`. Started `2026-10-28T16:02:47Z`. Source hashes and each observation are retained in the adjacent JSON. All three modes run in the same release executable: full is the full trial reference path; incremental is the session's incremental path on change-ten; semantic is the incremental path on change-ten with `secret: false` added to each of its ten capsules, a field the world-wide phases read that changes no verdict. change-ten itself changes only revisions and prose. Which incremental shortcuts a mode reaches depends on the commit: see the compiler README.

One immutable Session::with_world per size, warmed by a complete accepted check (which builds the session's summaries). The generator is unchanged; its change-ten file replaces ten capsules. Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time is the whole check, every phase included.

Times are seconds, medians of three runs. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. The five-phase and world-wide medians are the medians of each run's sums, not sums of separately rounded medians. Family covers both family and catalogue when an incremental path takes them together.

| Capsules | Phase | Full reference | Incremental | Semantic |
|---:|---|---:|---:|---:|
| 2,000 | schema | 0.002058 | 0.001873 | 0.001920 |
| 2,000 | trial.resolve | 0.027600 | 0.000079 | 0.002199 |
| 2,000 | trial.types | 0.020203 | 0.000000 | 0.002574 |
| 2,000 | trial.logic | 0.018662 | 0.000000 | 0.000166 |
| 2,000 | trial.text | 0.005007 | 0.000124 | 0.000217 |
| 2,000 | five phases combined | 0.073126 | 0.002070 | 0.006989 |
| 2,000 | baseline resolve/setup | 0.001757 | 0.001510 | 0.001553 |
| 2,000 | family | 0.000619 | 0.000000 | 0.000547 |
| 2,000 | catalogue | 0.001996 | 0.000000 | 0.000000 |
| 2,000 | trial.policy | 0.006352 | 0.000000 | 0.000208 |
| 2,000 | trial.acceptance | 0.009988 | 0.000000 | 0.000264 |
| 2,000 | trial.confidentiality | 0.001118 | 0.000000 | 0.000018 |
| 2,000 | world-wide phases combined | 0.020527 | 0.000000 | 0.001031 |
| 2,000 | wall | 0.102723 | 0.007440 | 0.014812 |

N=2,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 2.8311%.

| 10,000 | schema | 0.002120 | 0.002131 | 0.002159 |
| 10,000 | trial.resolve | 0.138431 | 0.000130 | 0.009568 |
| 10,000 | trial.types | 0.095960 | 0.000000 | 0.011484 |
| 10,000 | trial.logic | 0.101987 | 0.000000 | 0.000183 |
| 10,000 | trial.text | 0.024256 | 0.000534 | 0.000860 |
| 10,000 | five phases combined | 0.372565 | 0.002840 | 0.025072 |
| 10,000 | baseline resolve/setup | 0.006991 | 0.007437 | 0.007156 |
| 10,000 | family | 0.005450 | 0.000000 | 0.001410 |
| 10,000 | catalogue | 0.012351 | 0.000000 | 0.000000 |
| 10,000 | trial.policy | 0.034639 | 0.000000 | 0.000230 |
| 10,000 | trial.acceptance | 0.062249 | 0.000000 | 0.000321 |
| 10,000 | trial.confidentiality | 0.011845 | 0.000000 | 0.000021 |
| 10,000 | world-wide phases combined | 0.125601 | 0.000000 | 0.001980 |
| 10,000 | wall | 0.534496 | 0.034234 | 0.061070 |

N=10,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.7622%.

| 50,000 | schema | 0.002152 | 0.002110 | 0.002071 |
| 50,000 | trial.resolve | 0.647887 | 0.000119 | 0.038020 |
| 50,000 | trial.types | 0.445203 | 0.000000 | 0.044310 |
| 50,000 | trial.logic | 0.528282 | 0.000000 | 0.000186 |
| 50,000 | trial.text | 0.129206 | 0.002608 | 0.003865 |
| 50,000 | five phases combined | 1.749212 | 0.004832 | 0.088306 |
| 50,000 | baseline resolve/setup | 0.031447 | 0.031125 | 0.030528 |
| 50,000 | family | 0.028604 | 0.000000 | 0.001525 |
| 50,000 | catalogue | 0.065791 | 0.000000 | 0.000000 |
| 50,000 | trial.policy | 0.183544 | 0.000000 | 0.000247 |
| 50,000 | trial.acceptance | 0.304947 | 0.000000 | 0.000443 |
| 50,000 | trial.confidentiality | 0.056009 | 0.000000 | 0.000024 |
| 50,000 | world-wide phases combined | 0.650789 | 0.000000 | 0.002239 |
| 50,000 | wall | 2.575245 | 0.144447 | 0.256566 |

N=50,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.2762%.


Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-recheck.json` in the documented validation environment, choosing an unused output name. The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.
