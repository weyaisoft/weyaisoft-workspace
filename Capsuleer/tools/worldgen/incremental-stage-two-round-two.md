<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Held-world change-set checking at d751805

Base commit `d751805b3e074bf7b6d81077dd20bce3af6d735f`, seed `cas-s4`; host `windows-host`, `Windows-11-10.0.26300-SP0`. Started `2026-10-28T15:59:53Z`. Source hashes and each observation are retained in the adjacent JSON. All three modes run in the same release executable: full is the full trial reference path; incremental is the session's incremental path on change-ten; semantic is the incremental path on change-ten with `secret: false` added to each of its ten capsules, a field the world-wide phases read that changes no verdict. change-ten itself changes only revisions and prose. Which incremental shortcuts a mode reaches depends on the commit: see the compiler README.

One immutable Session::with_world per size, warmed by a complete accepted check (which builds the session's summaries). The generator is unchanged; its change-ten file replaces ten capsules. Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time is the whole check, every phase included.

Times are seconds, medians of three runs. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. The five-phase and world-wide medians are the medians of each run's sums, not sums of separately rounded medians. Family covers both family and catalogue when an incremental path takes them together.

| Capsules | Phase | Full reference | Incremental | Semantic |
|---:|---|---:|---:|---:|
| 2,000 | schema | 0.002151 | 0.002145 | 0.002185 |
| 2,000 | trial.resolve | 0.028738 | 0.000084 | 0.002420 |
| 2,000 | trial.types | 0.019918 | 0.000000 | 0.003121 |
| 2,000 | trial.logic | 0.020289 | 0.000000 | 0.000167 |
| 2,000 | trial.text | 0.005394 | 0.000120 | 0.000226 |
| 2,000 | five phases combined | 0.076252 | 0.002348 | 0.008056 |
| 2,000 | baseline resolve/setup | 0.001997 | 0.002002 | 0.001999 |
| 2,000 | family | 0.000675 | 0.000000 | 0.000613 |
| 2,000 | catalogue | 0.002201 | 0.000000 | 0.000000 |
| 2,000 | trial.policy | 0.006185 | 0.000000 | 0.000220 |
| 2,000 | trial.acceptance | 0.011674 | 0.000000 | 0.000286 |
| 2,000 | trial.confidentiality | 0.001731 | 0.000000 | 0.000018 |
| 2,000 | world-wide phases combined | 0.022620 | 0.000001 | 0.001147 |
| 2,000 | wall | 0.127910 | 0.028576 | 0.037694 |

N=2,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 3.0795%.

| 10,000 | schema | 0.002267 | 0.002163 | 0.002124 |
| 10,000 | trial.resolve | 0.140052 | 0.000110 | 0.008716 |
| 10,000 | trial.types | 0.097148 | 0.000000 | 0.010129 |
| 10,000 | trial.logic | 0.107296 | 0.000000 | 0.000177 |
| 10,000 | trial.text | 0.025010 | 0.000391 | 0.000859 |
| 10,000 | five phases combined | 0.371740 | 0.002698 | 0.022192 |
| 10,000 | baseline resolve/setup | 0.007891 | 0.007057 | 0.006089 |
| 10,000 | family | 0.006577 | 0.000000 | 0.001504 |
| 10,000 | catalogue | 0.012786 | 0.000000 | 0.000000 |
| 10,000 | trial.policy | 0.035972 | 0.000000 | 0.000227 |
| 10,000 | trial.acceptance | 0.061785 | 0.000000 | 0.000322 |
| 10,000 | trial.confidentiality | 0.010735 | 0.000000 | 0.000020 |
| 10,000 | world-wide phases combined | 0.126272 | 0.000001 | 0.002093 |
| 10,000 | wall | 0.643766 | 0.116966 | 0.130504 |

N=10,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.7257%.

| 50,000 | incomplete (3 full, 3 incremental, 0 semantic) | pending | pending | pending |

Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-recheck.json` in the documented validation environment, choosing an unused output name. The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.
