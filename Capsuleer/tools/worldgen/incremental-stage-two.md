<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Held-world change-set checking at 7322f57

Base commit `7322f5710331a93fbedd671d0bb98bb1f0cf2591`, seed `cas-s4`; host `owner-System-Product-Name`, `Linux-7.0.0-38-generic-x86_64-with-glibc2.43`. Started `2026-10-28T13:53:11Z`. Source hashes and each observation are retained in the adjacent JSON. All three modes run in the same release executable: full is the full trial reference path; incremental is the session's incremental path on change-ten; semantic is the incremental path on change-ten with `secret: false` added to each of its ten capsules, a field the world-wide phases read that changes no verdict. change-ten itself changes only revisions and prose. Which incremental shortcuts a mode reaches depends on the commit: see the compiler README.

One immutable Session::with_world per size, warmed by a complete accepted check (which builds the session's summaries). The generator is unchanged; its change-ten file replaces ten capsules. Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time is the whole check, every phase included.

Times are seconds, medians of three runs. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. The five-phase and world-wide medians are the medians of each run's sums, not sums of separately rounded medians. Family covers both family and catalogue when an incremental path takes them together.

| Capsules | Phase | Full reference | Incremental | Semantic |
|---:|---|---:|---:|---:|
| 2,000 | schema | 0.002051 | 0.002010 | 0.002032 |
| 2,000 | trial.resolve | 0.026923 | 0.000062 | 0.002001 |
| 2,000 | trial.types | 0.010923 | 0.000000 | 0.001941 |
| 2,000 | trial.logic | 0.015416 | 0.000000 | 0.000172 |
| 2,000 | trial.text | 0.002763 | 0.000137 | 0.000208 |
| 2,000 | five phases combined | 0.058145 | 0.002213 | 0.006367 |
| 2,000 | baseline resolve/setup | 0.000681 | 0.000628 | 0.000648 |
| 2,000 | family | 0.000280 | 0.000000 | 0.000521 |
| 2,000 | catalogue | 0.001537 | 0.000000 | 0.000000 |
| 2,000 | trial.policy | 0.005291 | 0.000000 | 0.000220 |
| 2,000 | trial.acceptance | 0.005830 | 0.000000 | 0.000266 |
| 2,000 | trial.confidentiality | 0.000630 | 0.000000 | 0.000025 |
| 2,000 | world-wide phases combined | 0.013559 | 0.000000 | 0.001032 |
| 2,000 | wall | 0.084884 | 0.013627 | 0.020902 |

N=2,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 3.8054%.

| 10,000 | schema | 0.002215 | 0.002219 | 0.002256 |
| 10,000 | trial.resolve | 0.135525 | 0.000063 | 0.005519 |
| 10,000 | trial.types | 0.063880 | 0.000000 | 0.007074 |
| 10,000 | trial.logic | 0.090990 | 0.000000 | 0.000180 |
| 10,000 | trial.text | 0.017541 | 0.000426 | 0.000894 |
| 10,000 | five phases combined | 0.314937 | 0.002698 | 0.015895 |
| 10,000 | baseline resolve/setup | 0.002599 | 0.002681 | 0.002677 |
| 10,000 | family | 0.003040 | 0.000000 | 0.001291 |
| 10,000 | catalogue | 0.009142 | 0.000000 | 0.000000 |
| 10,000 | trial.policy | 0.030252 | 0.000000 | 0.000231 |
| 10,000 | trial.acceptance | 0.039366 | 0.000000 | 0.000320 |
| 10,000 | trial.confidentiality | 0.005132 | 0.000000 | 0.000028 |
| 10,000 | world-wide phases combined | 0.086754 | 0.000000 | 0.001871 |
| 10,000 | wall | 0.465335 | 0.064106 | 0.082354 |

N=10,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.8567%.

| 50,000 | schema | 0.003165 | 0.002616 | 0.002624 |
| 50,000 | trial.resolve | 0.673369 | 0.000073 | 0.032481 |
| 50,000 | trial.types | 0.346851 | 0.000000 | 0.033937 |
| 50,000 | trial.logic | 0.506608 | 0.000000 | 0.000185 |
| 50,000 | trial.text | 0.107195 | 0.001967 | 0.004656 |
| 50,000 | five phases combined | 1.632704 | 0.004656 | 0.073892 |
| 50,000 | baseline resolve/setup | 0.014220 | 0.012492 | 0.012554 |
| 50,000 | family | 0.020538 | 0.000000 | 0.001328 |
| 50,000 | catalogue | 0.054128 | 0.000000 | 0.000000 |
| 50,000 | trial.policy | 0.168462 | 0.000000 | 0.000243 |
| 50,000 | trial.acceptance | 0.271059 | 0.000000 | 0.000482 |
| 50,000 | trial.confidentiality | 0.042893 | 0.000000 | 0.000031 |
| 50,000 | world-wide phases combined | 0.554669 | 0.000001 | 0.002090 |
| 50,000 | wall | 2.674549 | 0.323109 | 0.426923 |

N=50,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.2852%.


Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-recheck.json` in the documented validation environment, choosing an unused output name. The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.
