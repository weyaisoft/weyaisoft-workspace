<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Held-world change-set checking at 49dc526

Base commit `49dc526cde34aa738004d4069101b5d71fbd4cdb`, seed `cas-s4`; host `owner-System-Product-Name`, `Linux-7.0.0-38-generic-x86_64-with-glibc2.43`. Started `2026-10-28T13:52:10Z`. Source hashes and each observation are retained in the adjacent JSON. All three modes run in the same release executable: full is the full trial reference path; incremental is the session's incremental path on change-ten; semantic is the incremental path on change-ten with `secret: false` added to each of its ten capsules, a field the world-wide phases read that changes no verdict. change-ten itself changes only revisions and prose. Which incremental shortcuts a mode reaches depends on the commit: see the compiler README.

One immutable Session::with_world per size, warmed by a complete accepted check (which builds the session's summaries). The generator is unchanged; its change-ten file replaces ten capsules. Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time is the whole check, every phase included.

Times are seconds, medians of three runs. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. The five-phase and world-wide medians are the medians of each run's sums, not sums of separately rounded medians. Family covers both family and catalogue when an incremental path takes them together.

| Capsules | Phase | Full reference | Incremental | Semantic |
|---:|---|---:|---:|---:|
| 2,000 | schema | 0.002058 | 0.002038 | 0.002043 |
| 2,000 | trial.resolve | 0.027154 | 0.000062 | 0.001717 |
| 2,000 | trial.types | 0.010946 | 0.000000 | 0.001873 |
| 2,000 | trial.logic | 0.015364 | 0.000000 | 0.000169 |
| 2,000 | trial.text | 0.002781 | 0.000140 | 0.000194 |
| 2,000 | five phases combined | 0.058512 | 0.002239 | 0.005982 |
| 2,000 | baseline resolve/setup | 0.000698 | 0.000679 | 0.000688 |
| 2,000 | family | 0.000278 | 0.000451 | 0.000427 |
| 2,000 | catalogue | 0.001573 | 0.001750 | 0.001738 |
| 2,000 | trial.policy | 0.005360 | 0.005952 | 0.005755 |
| 2,000 | trial.acceptance | 0.005901 | 0.006970 | 0.006435 |
| 2,000 | trial.confidentiality | 0.000614 | 0.000609 | 0.000602 |
| 2,000 | world-wide phases combined | 0.013708 | 0.015728 | 0.014920 |
| 2,000 | wall | 0.085664 | 0.030761 | 0.033728 |

N=2,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 3.8260%.

| 10,000 | schema | 0.002265 | 0.002235 | 0.002283 |
| 10,000 | trial.resolve | 0.137617 | 0.000064 | 0.006567 |
| 10,000 | trial.types | 0.063283 | 0.000000 | 0.006877 |
| 10,000 | trial.logic | 0.090227 | 0.000000 | 0.000181 |
| 10,000 | trial.text | 0.017645 | 0.000447 | 0.000916 |
| 10,000 | five phases combined | 0.311018 | 0.002747 | 0.016858 |
| 10,000 | baseline resolve/setup | 0.002735 | 0.002693 | 0.002709 |
| 10,000 | family | 0.002878 | 0.002938 | 0.003569 |
| 10,000 | catalogue | 0.009655 | 0.009293 | 0.009460 |
| 10,000 | trial.policy | 0.030950 | 0.031770 | 0.030811 |
| 10,000 | trial.acceptance | 0.038834 | 0.038118 | 0.037086 |
| 10,000 | trial.confidentiality | 0.004846 | 0.004767 | 0.004646 |
| 10,000 | world-wide phases combined | 0.087109 | 0.087411 | 0.085488 |
| 10,000 | wall | 0.463504 | 0.151659 | 0.166433 |

N=10,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.8832%.

| 50,000 | schema | 0.003070 | 0.002943 | 0.003032 |
| 50,000 | trial.resolve | 0.678637 | 0.000070 | 0.031785 |
| 50,000 | trial.types | 0.346687 | 0.000000 | 0.033550 |
| 50,000 | trial.logic | 0.499966 | 0.000000 | 0.000185 |
| 50,000 | trial.text | 0.102032 | 0.003792 | 0.004750 |
| 50,000 | five phases combined | 1.626128 | 0.006786 | 0.073408 |
| 50,000 | baseline resolve/setup | 0.013733 | 0.012587 | 0.013244 |
| 50,000 | family | 0.020179 | 0.020157 | 0.019958 |
| 50,000 | catalogue | 0.054129 | 0.055169 | 0.054800 |
| 50,000 | trial.policy | 0.167757 | 0.172603 | 0.167387 |
| 50,000 | trial.acceptance | 0.264995 | 0.266233 | 0.259006 |
| 50,000 | trial.confidentiality | 0.041002 | 0.044378 | 0.042172 |
| 50,000 | world-wide phases combined | 0.547875 | 0.559867 | 0.542776 |
| 50,000 | wall | 2.527786 | 0.887944 | 0.961469 |

N=50,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.4173%.


Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-recheck.json` in the documented validation environment, choosing an unused output name. The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.
