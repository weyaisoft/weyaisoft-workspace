<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 -->
# Full-world check scaling at 84132ae

Ticket 446, native release compiler, base commit
`84132aeb589fc3bad8e30f1443aa13e6e98d2edf`, seed `cas-s4`, host `windows-host`.
The source change adds a per-snapshot child index and native opt-in phase timers.
It changes no schema, diagnostic, phase gate or incremental-check contract.
Raw measurements, input hashes and composition are in
[check-scaling-84132ae.json](check-scaling-84132ae.json). Each successful process
is saved there immediately. The input packages are the retained ticket-423 worlds;
their baseline is loaded by the compiler at this ticket's base commit.

## Profile before the fix

These are fresh release processes at the base commit with only the same timing
spans added that are used after the fix. `CAPC_PROFILE=1` prints tab-separated
elapsed seconds to stderr. Sum all records for a phase. Parse covers JSON parsing
and its finite-number/depth/surrogate checks; schema covers document shapes and
index validation; resolve includes private-world construction and its child index.
Types, logic, text, family, catalogue, policy, acceptance and confidentiality cover
their full-world calls. Family and catalogue have separate spans. File reads,
schema-file auditing, document clones outside resolve, final report assembly and
teardown are outside these spans. Timed processes include that work in wall time.
No change-set input is included in these full-world profiles.

| Phase, seconds | 2,000 | 10,000 | 20,000 | 20k / 2k |
|---|---:|---:|---:|---:|
| Parse | 0.017599 | 0.067401 | 0.130066 | 7.39 |
| Schema | 0.410278 | 1.600700 | 3.150440 | 7.68 |
| Resolve | 0.080346 | 1.603914 | 9.582274 | 119.26 |
| Types | 0.034311 | 0.923927 | 6.255323 | 182.32 |
| Logic | 0.017948 | 0.121598 | 0.237772 | 13.25 |
| Text | 0.004539 | 0.027702 | 0.051359 | 11.32 |
| Family | 0.000445 | 0.008810 | 0.011653 | 26.17 |
| Catalogue | 0.001921 | 0.014294 | 0.026315 | 13.70 |
| Policy | 0.017869 | 0.701383 | 5.848888 | 327.32 |
| Acceptance | 0.022457 | 0.523209 | 8.867910 | 394.88 |
| Confidentiality | 0.015601 | 0.465258 | 3.046829 | 195.29 |
| Entire process | 0.818358 | 6.242078 | 37.569426 | 45.91 |

The repeated operation is `World::component_nodes`: each call scanned every
capsule to reconstruct the home-to-children map before walking a small reachable
component. Tests and traces invoke it in resolve, types, policy, acceptance and
confidentiality. As independent generated components and their tests multiply,
this scan multiplies with them. At 20,000, those five phases consumed most of the
process time. Ordinary schema checking recompiles patterns, but its measured
growth is approximately proportional to input size; it was not the quadratic
operation in this workload and is unchanged.

## Profile after the fix

Prepare the child map once after world assembly. Reuse it for all roots and phases;
the reachable walk still uses `World::op`, including its type fallback. Preserve
the original sorted child order and visited-set handling of cycles and missing
targets. Each private change-set trial discards its cloned index and rebuilds it
after its sound puts/deletes. Direct insertion invalidates the derived index;
ad-hoc phase-test worlds use the original scan as a fallback.

| Phase, seconds | 2,000 | 10,000 | 20,000 | 20k / 2k |
|---|---:|---:|---:|---:|
| Parse | 0.016489 | 0.070283 | 0.127739 | 7.75 |
| Schema | 0.412775 | 1.628749 | 3.124218 | 7.57 |
| Resolve | 0.062518 | 0.299120 | 0.733173 | 11.73 |
| Types | 0.019508 | 0.098755 | 0.178802 | 9.17 |
| Logic | 0.020553 | 0.110224 | 0.201728 | 9.82 |
| Text | 0.004723 | 0.024992 | 0.045857 | 9.71 |
| Family | 0.000738 | 0.005511 | 0.010631 | 14.40 |
| Catalogue | 0.002160 | 0.012490 | 0.022690 | 10.51 |
| Policy | 0.006319 | 0.034334 | 0.065124 | 10.31 |
| Acceptance | 0.001264 | 0.005913 | 0.012061 | 9.54 |
| Confidentiality | 0.008349 | 0.055469 | 0.115844 | 13.88 |
| Entire process | 0.676002 | 2.505709 | 4.909642 | 7.26 |

Before profile binary SHA-256:
`5b108a0107042dcf26528452efaa7a5941c1d6c0a72c78dcdf0e387e12d3efe9`.
After profile binary SHA-256:
`543b4683a7c58cae529e7cbfb1fc0941a56851862deb190f1405d0d52f4a1357`.
Profiles are single observations, taken serially with no other test suite from
this seat running. They include instrumentation overhead. Sub-millisecond rows
and growth ratios are particularly sensitive to scheduler noise.

## Release timings without profiling

These are fresh serial check processes with profiling unset, using the unchanged
worldgen timer. Each row is one observation, not a median. Check and emit from
other seats may share the PC; no suite from this seat ran alongside these rows.

| Capsules, baseline included | Wall seconds | Peak native working set MiB |
|---:|---:|---:|
| 500 | 0.325258 | 29.68 |
| 1,000 | 0.403878 | 42.84 |
| 2,000 | 0.655306 | 68.87 |
| 5,000 | 1.474048 | 143.75 |
| 10,000 | 2.890860 | 271.57 |
| 20,000 | 5.333723 | 525.97 |
| 50,000 | 12.868417 | 1304.63 |

Repeat the acceptance sizes in separate fresh processes:

| Capsules | Wall seconds | Peak native working set MiB |
|---:|---:|---:|
| 20,000 | 4.907693 | 525.99 |
| 50,000 | 12.683978 | 1304.87 |

Both observations meet the targets at each acceptance size: under 10 s for 20,000
and under 30 s for 50,000. With five times as many capsules, 2k to 10k grows about
4.41 times; 10k to 20k grows 1.85 times for twice as many; 20k to 50k grows 2.41
times for 2.5 times as many. These ratios use the first ordinary-timing pass.
Final native timing binary SHA-256:

`e5841ca1d2cbeb8fcb6cfec88e4ac8d9b51b879a0a261556d2311932d9af5072`.

The release timing build includes the final regression and trace comments; its
code implements the same index as the after-profile build. Build flags:
`cargo build --release --offline -p capsule-compiler --bin capc`.

## Verification

`cargo test --offline` passed: 56 compiler unit tests, the emit CLI test,
three compiler-Wasm ABI tests and five generated-type tests. The differential
passed with zero disagreements on 397 corpus and 231 supplemental cases, including
phase cutoffs, diagnostic lists, change-set sound-put handling and ordered name
suggestions. It took 46.79 s in the full workspace run and 35.68 s when repeated
under `cargo test --offline -p capsule-compiler --test differential`; both are
within the 50 s budget. The new reachability regression covers groups, calls,
cycles, missing roots, insertion invalidation and private snapshot isolation.
The repository fail-fast Python suite passed all 106 tests. All 24 profile rows
and nine ordinary timing rows were reconciled against the raw JSON, including
the growth ratios and memory unit conversions.

## Round 2: schema-index timer and main integration

The review found overlapping timers when `structure` dispatched a schema-index
document to `index`. The structure timer now starts after that early return;
`index` retains its own timer for direct callers. A CLI regression keeps both
runs in custom-input mode and verifies that one additional accepted index input
adds exactly one schema record. It reproduced two records before the fix and
passes after it. Keeping custom-input mode constant matters because any input
disables the baseline change-set trials and their capsule shape-check timers.

Main at `e690e12e90e7e2aada807888c93d1934fbcc2bac` was integrated, retaining
both tickets' trace mappings and evidence. The full offline workspace suite
passed on that combined code, including the new profiler regression. The
differential passed twice with zero disagreements, in 44.56 s and 42.79 s,
within the 50 s budget.

The original profiles and 500-to-50,000 scaling observations above are retained.
Those worlds have no schema-index input document: their startup index is checked
directly, and their generated inputs are packages. The nested dispatch timer was
therefore absent from those profiles. This round changes timer placement only;
the child-index implementation and ordinary timing path are unchanged. The
scaling benchmarks were not repeated in this round.

## Reproduction and interpretation

Build offline with `cargo build --release --offline -p capsule-compiler --bin capc`.
Generate each size with the unchanged command
`node tools/worldgen/generate.mjs N temp/world-N cas-s4`. Read `manifest.json` and
pass every listed input to `capc check --schemas capsuleer-schemas`. Use the
unchanged `tools/worldgen/time.py` `run(command, log)` helper for hidden child
processes, wall time and Windows kernel PeakWorkingSetSize sampling every 10 ms.
For phase profiles set `CAPC_PROFILE=1`; unset it for ordinary release timings.
Use the recorded parent commit plus the timing spans for the before profile, and
this ticket's source for the after profile. The native compiler binary hash and
per-package input hashes identify every measurement.

This is a full recheck. The index is local to a checked snapshot; it is not an
incremental change-set checker or a stored cache. Building the ordered index costs
O(N log N) and each walk follows its reached nodes/edges, with ordered-set lookup.
Dense graphs, deep ownership and many tests of a single large graph may cost more
than independent fixed-size generated components. The generator's repeated type
and component mix is synthetic. These native wall and working-set observations
do not establish Fork reducer CPU or Wasm linear-memory compliance.
