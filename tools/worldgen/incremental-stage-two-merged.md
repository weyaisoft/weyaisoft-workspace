<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Held-world change-set checking at 39c99a4

Base commit `39c99a4bb818b7075308bf59230536acfa1ba143`, seed `cas-s4`; host `windows-host`, `Windows-11-10.0.26300-SP0`. Started `2026-10-28T17:50:37Z`. Source hashes and each observation are retained in the adjacent JSON. All three modes run in the same release executable: full is the full trial reference path; incremental is the session's incremental path on change-ten; semantic is the incremental path on change-ten with `secret: false` added to each of its ten capsules, a field the world-wide phases read that changes no verdict. change-ten itself changes only revisions and prose. Which incremental shortcuts a mode reaches depends on the commit: see the compiler README.

One immutable Session::with_world per size, warmed by a complete accepted check (which builds the session's summaries). The generator is unchanged; its change-ten file replaces ten capsules. Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time is the whole check, every phase included.

Times are seconds, medians of three runs. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. The five-phase and world-wide medians are the medians of each run's sums, not sums of separately rounded medians. Family covers both family and catalogue when an incremental path takes them together.

| Capsules | Phase | Full reference | Incremental | Semantic |
|---:|---|---:|---:|---:|
| 2,000 | schema | 0.002201 | 0.002125 | 0.002192 |
| 2,000 | trial.resolve | 0.028984 | 0.000102 | 0.002921 |
| 2,000 | trial.types | 0.020803 | 0.000000 | 0.003480 |
| 2,000 | trial.logic | 0.020847 | 0.000000 | 0.000187 |
| 2,000 | trial.text | 0.005088 | 0.000141 | 0.000283 |
| 2,000 | five phases combined | 0.078523 | 0.002369 | 0.009109 |
| 2,000 | baseline resolve/setup | 0.001887 | 0.001684 | 0.002049 |
| 2,000 | family | 0.000605 | 0.000000 | 0.000618 |
| 2,000 | catalogue | 0.002181 | 0.000000 | 0.000000 |
| 2,000 | trial.policy | 0.006286 | 0.000000 | 0.000231 |
| 2,000 | trial.acceptance | 0.010458 | 0.000000 | 0.000373 |
| 2,000 | trial.confidentiality | 0.001628 | 0.000000 | 0.000020 |
| 2,000 | world-wide phases combined | 0.020994 | 0.000001 | 0.001270 |
| 2,000 | wall | 0.110154 | 0.009468 | 0.020100 |

N=2,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 3.0168%.

| 10,000 | schema | 0.004799 | 0.003915 | 0.004459 |
| 10,000 | trial.resolve | 0.301081 | 0.000177 | 0.014073 |
| 10,000 | trial.types | 0.167399 | 0.000000 | 0.020770 |
| 10,000 | trial.logic | 0.191452 | 0.000000 | 0.000319 |
| 10,000 | trial.text | 0.040599 | 0.001433 | 0.001567 |
| 10,000 | five phases combined | 0.696795 | 0.005294 | 0.040944 |
| 10,000 | baseline resolve/setup | 0.018519 | 0.012461 | 0.011300 |
| 10,000 | family | 0.009269 | 0.000000 | 0.001953 |
| 10,000 | catalogue | 0.020852 | 0.000000 | 0.000000 |
| 10,000 | trial.policy | 0.065693 | 0.000000 | 0.000484 |
| 10,000 | trial.acceptance | 0.122405 | 0.000000 | 0.000605 |
| 10,000 | trial.confidentiality | 0.029430 | 0.000000 | 0.000039 |
| 10,000 | world-wide phases combined | 0.259432 | 0.000001 | 0.003019 |
| 10,000 | wall | 1.040617 | 0.064739 | 0.121400 |

N=10,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.7598%.

| 50,000 | schema | 0.002722 | 0.002475 | 0.002150 |
| 50,000 | trial.resolve | 1.191365 | 0.000129 | 0.041177 |
| 50,000 | trial.types | 0.910151 | 0.000000 | 0.049828 |
| 50,000 | trial.logic | 0.777713 | 0.000000 | 0.000249 |
| 50,000 | trial.text | 0.157397 | 0.003267 | 0.004291 |
| 50,000 | five phases combined | 3.039143 | 0.005872 | 0.097737 |
| 50,000 | baseline resolve/setup | 0.035604 | 0.040461 | 0.035794 |
| 50,000 | family | 0.029726 | 0.000000 | 0.001459 |
| 50,000 | catalogue | 0.074680 | 0.000000 | 0.000000 |
| 50,000 | trial.policy | 0.200945 | 0.000000 | 0.000258 |
| 50,000 | trial.acceptance | 0.368961 | 0.000000 | 0.000491 |
| 50,000 | trial.confidentiality | 0.064430 | 0.000000 | 0.000024 |
| 50,000 | world-wide phases combined | 0.737985 | 0.000001 | 0.002232 |
| 50,000 | wall | 3.968584 | 0.163224 | 0.268657 |

N=50,000: dependency closure 10 capsules (incremental), 65 (semantic); five-phase ratio 0.1932%.


Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-recheck.json` in the documented validation environment, choosing an unused output name. The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.
