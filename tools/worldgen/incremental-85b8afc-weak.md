<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Failed prototype: undirected dependency graph

This is retained evidence from the first attempt, which failed the 10% target.
The undirected dependency graph connected every capsule through shared defaults.
The final measurements are in incremental-85b8afc.md; these rows are not the final
implementation's performance.

Base commit `85b8afcf3a23124584ecb47761ef2e846b8ab004`, seed `cas-s4`; host `windows-host`, `Windows-11-10.0.26300-SP0`. Started `2026-10-28T11:58:48Z`. Source hashes and each observation are retained in the adjacent JSON. Before means the full trial reference path in the same release executable; after means the selective path. Both share snapshot plumbing, baseline caches and identical validation functions. The full reference retains the original whole-world phase traversal. These timings compare validation work, rather than claiming historical timings from a different binary.

One immutable Session::with_world per size, warmed by a complete accepted check. The generator is unchanged; its change-ten file replaces ten capsules. Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time includes private snapshot setup and every stage-two phase.

Times are seconds. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. The five-phase median is the median of each run's summed five times, not the sum of separately rounded medians. Baseline resolve/setup, parse and stage-two checks remain separate from the five trial validation phases.

| Capsules | Phase | Full reference median s | Incremental median s |
|---:|---|---:|---:|
| 2,000 | schema | 0.002239 | 0.002741 |
| 2,000 | trial.resolve | 0.030775 | 0.034700 |
| 2,000 | trial.types | 0.022922 | 0.034122 |
| 2,000 | trial.logic | 0.024669 | 0.025718 |
| 2,000 | trial.text | 0.006150 | 0.006013 |
| 2,000 | five phases combined | 0.088112 | 0.109039 |
| 2,000 | wall | 0.150551 | 0.175837 |
| 2,000 | baseline resolve/setup | 0.002195 | 0.003379 |
| 2,000 | family | 0.001031 | 0.000696 |
| 2,000 | catalogue | 0.002462 | 0.002740 |
| 2,000 | trial.policy | 0.008696 | 0.007823 |
| 2,000 | trial.acceptance | 0.011378 | 0.012569 |
| 2,000 | trial.confidentiality | 0.001235 | 0.001746 |

N=2,000: selective dependency closure 2,000 capsules (including supporting nodes); five-phase ratio 123.7510%.

| 10,000 | schema | 0.002755 | 0.002326 |
| 10,000 | trial.resolve | 0.155088 | 0.180898 |
| 10,000 | trial.types | 0.109952 | 0.132088 |
| 10,000 | trial.logic | 0.124378 | 0.129968 |
| 10,000 | trial.text | 0.026127 | 0.029202 |
| 10,000 | five phases combined | 0.410776 | 0.476136 |
| 10,000 | wall | 0.714574 | 0.749653 |
| 10,000 | baseline resolve/setup | 0.008798 | 0.008233 |
| 10,000 | family | 0.006147 | 0.006182 |
| 10,000 | catalogue | 0.014299 | 0.014123 |
| 10,000 | trial.policy | 0.044619 | 0.037057 |
| 10,000 | trial.acceptance | 0.076771 | 0.068501 |
| 10,000 | trial.confidentiality | 0.012888 | 0.011354 |

N=10,000: selective dependency closure 10,000 capsules (including supporting nodes); five-phase ratio 115.9114%.

| 50,000 | schema | 0.002513 | 0.002584 |
| 50,000 | trial.resolve | 0.883293 | 0.886582 |
| 50,000 | trial.types | 0.609994 | 0.669122 |
| 50,000 | trial.logic | 0.661414 | 0.631456 |
| 50,000 | trial.text | 0.140230 | 0.154532 |
| 50,000 | five phases combined | 2.297443 | 2.355129 |
| 50,000 | wall | 3.936177 | 3.776723 |
| 50,000 | baseline resolve/setup | 0.044169 | 0.041262 |
| 50,000 | family | 0.034331 | 0.030886 |
| 50,000 | catalogue | 0.069112 | 0.065998 |
| 50,000 | trial.policy | 0.217297 | 0.202536 |
| 50,000 | trial.acceptance | 0.453584 | 0.374657 |
| 50,000 | trial.confidentiality | 0.076078 | 0.072445 |

N=50,000: selective dependency closure 50,000 capsules (including supporting nodes); five-phase ratio 102.5108%.


## Remaining full-world work

Family, catalogue, policy, acceptance and confidentiality are unchanged stage-two checks. Snapshot table/node/text bookkeeping and the per-trial component child index still scale with world size. Port and provenance maps are cloned/merged in the types timing so the later full-world phases receive a complete view. Global catalogue value/type checks and standalone traces are retained in the per-capsule phases: their diagnostics may change when a referenced capsule changes. They are independent of the number of unrelated generated capsules. Text-key bookkeeping still scans the reference ledger, while selected capsule prose checks are incremental.

Dependency selection uses a conservative undirected closure of capsule-valued strings, homes, calls and type/catalogue defaults. It intentionally includes support nodes and can include data/prose lookalikes; it does not interpret those as semantic references or alter diagnostics. Shared hubs can make the closure large. Invalid baselines and non-change-set extra documents use full checking. Full checking remains available for trial equivalence and no-input audits.

Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-85b8afc.json` in the documented validation environment. The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.
