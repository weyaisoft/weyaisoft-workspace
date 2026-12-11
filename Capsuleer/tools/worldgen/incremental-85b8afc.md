<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Held-world change-set checking at 85b8afc

Base commit `85b8afcf3a23124584ecb47761ef2e846b8ab004`, seed `cas-s4`; host `windows-host`, `Windows-11-10.0.26300-SP0`. Started `2026-10-28T12:07:15Z`. Source hashes and each observation are retained in the adjacent JSON. Before means the full trial reference path in the same release executable; after means the selective path. Both share snapshot plumbing, baseline caches and identical validation functions. The full reference retains the original whole-world phase traversal. These timings compare validation work, rather than claiming historical timings from a different binary.

One immutable Session::with_world per size, warmed by a complete accepted check. The generator is unchanged; its change-ten file replaces ten capsules. Each mode runs three times against that held baseline, full first, without installing the trial. Every timed report must accept and match the full report exactly. CAPC_PROFILE is enabled; warm-up, world generation and baseline loading are excluded. Wall time includes private snapshot setup and every stage-two phase.

Times are seconds. Schema sums the ordinary schema records for the envelope and sound puts. trial.schema encloses some of those records and is deliberately not counted again. The five-phase median is the median of each run's summed five times, not the sum of separately rounded medians. Baseline resolve/setup, parse and stage-two checks remain separate from the five trial validation phases.

| Capsules | Phase | Full reference median s | Incremental median s |
|---:|---|---:|---:|
| 2,000 | schema | 0.002558 | 0.002608 |
| 2,000 | trial.resolve | 0.032768 | 0.000089 |
| 2,000 | trial.types | 0.026340 | 0.000000 |
| 2,000 | trial.logic | 0.025755 | 0.000000 |
| 2,000 | trial.text | 0.005878 | 0.000140 |
| 2,000 | five phases combined | 0.094199 | 0.002837 |
| 2,000 | wall | 0.153361 | 0.057455 |
| 2,000 | baseline resolve/setup | 0.002567 | 0.002094 |
| 2,000 | family | 0.000772 | 0.000741 |
| 2,000 | catalogue | 0.002402 | 0.002226 |
| 2,000 | trial.policy | 0.007064 | 0.006679 |
| 2,000 | trial.acceptance | 0.013882 | 0.012103 |
| 2,000 | trial.confidentiality | 0.001545 | 0.001281 |

N=2,000: selective dependency closure 10 capsules (including supporting nodes); five-phase ratio 3.0117%.

| 10,000 | schema | 0.002357 | 0.003272 |
| 10,000 | trial.resolve | 0.174070 | 0.000149 |
| 10,000 | trial.types | 0.131434 | 0.000000 |
| 10,000 | trial.logic | 0.135813 | 0.000000 |
| 10,000 | trial.text | 0.027193 | 0.000465 |
| 10,000 | five phases combined | 0.455480 | 0.004206 |
| 10,000 | wall | 0.769779 | 0.285947 |
| 10,000 | baseline resolve/setup | 0.009237 | 0.009217 |
| 10,000 | family | 0.006135 | 0.006156 |
| 10,000 | catalogue | 0.016693 | 0.013334 |
| 10,000 | trial.policy | 0.049532 | 0.043257 |
| 10,000 | trial.acceptance | 0.076934 | 0.071434 |
| 10,000 | trial.confidentiality | 0.013753 | 0.012647 |

N=10,000: selective dependency closure 10 capsules (including supporting nodes); five-phase ratio 0.9234%.

| 50,000 | schema | 0.002624 | 0.002305 |
| 50,000 | trial.resolve | 0.784579 | 0.000147 |
| 50,000 | trial.types | 0.589388 | 0.000000 |
| 50,000 | trial.logic | 0.627731 | 0.000000 |
| 50,000 | trial.text | 0.159522 | 0.004236 |
| 50,000 | five phases combined | 2.105360 | 0.006685 |
| 50,000 | wall | 3.632000 | 1.344415 |
| 50,000 | baseline resolve/setup | 0.037263 | 0.037331 |
| 50,000 | family | 0.035327 | 0.031975 |
| 50,000 | catalogue | 0.067193 | 0.063107 |
| 50,000 | trial.policy | 0.247534 | 0.186216 |
| 50,000 | trial.acceptance | 0.390003 | 0.365564 |
| 50,000 | trial.confidentiality | 0.072853 | 0.066784 |

N=50,000: selective dependency closure 10 capsules (including supporting nodes); five-phase ratio 0.3175%.


## Remaining full-world work

Family, catalogue, policy, acceptance and confidentiality are unchanged stage-two checks. Snapshot table/node/text bookkeeping and the per-trial component child index still scale with world size. Port and provenance maps are cloned/merged in the types timing so the later full-world phases receive a complete view. Global catalogue value/type checks and standalone traces are retained in the per-capsule phases: their diagnostics may change when a referenced capsule changes. They are independent of the number of unrelated generated capsules. Text-key bookkeeping still scans the reference ledger, while selected capsule prose checks are incremental.

Dependency selection uses reader edges for capsule-valued strings and type/catalogue defaults, plus bidirectional structural links for homes, wires, calls and writers. It intentionally includes support nodes and can include data/prose lookalikes; it does not interpret those as semantic references or alter diagnostics. Shared structural hubs can make the closure large. Replacements changing only revision and text reuse resolve/types/logic results and check the touched prose and affected text-key readers. Revision conflicts and stored-trace revisions are still checked independently. Invalid baselines and non-change-set extra documents use full checking. Full checking remains available for trial equivalence and no-input audits.

Reproduce with `python -B tools/worldgen/time-changes.py tools/worldgen/incremental-85b8afc.json` in the documented validation environment. The script invokes the ignored release Cargo timing test, starts children hidden, stops on failures and atomically saves each completed trial. The script refuses to overwrite an existing result. Native timings do not establish Fork CPU or module-memory compliance; the synthetic generator repeats fixed component profiles.
