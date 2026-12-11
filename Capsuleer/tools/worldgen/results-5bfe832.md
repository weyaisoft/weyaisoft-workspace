<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0024 REQ-0025 REQ-0030 REQ-0031 REQ-0036 ARC-0014 IMP-0010 -->
# Native compiler scaling at 5bfe832

These are the original ticket 375 measurements, preserved here without re-measuring.

- Compiler commit: `5bfe832e3ef41e986380160c627702edd7e9ed22`, release build.
- Executable SHA-256: `826faa77da09753f323f082632f9c800ec030676eec9e0523115da1f2dd22c6c`.
- Seed: `cas-s4`; host: `windows-host`, Windows 11, `AMD64 Family 26 Model 68 Stepping 0, AuthenticAMD`.
- Measurement started: `2026-10-28T06:09:19Z`.
- Each size includes the installed 408-capsule catalogue/core and valid-example baseline.

Each row contains three fresh native processes run serially. Wall time is the median; memory is the largest
Windows kernel peak-working-set counter observed across those runs, sampled every 10 ms. Emit includes checks,
image construction, canonical encoding and file writing. Image sizes are bytes; check writes no image.

| Capsules (baseline included) | Workload | Median wall s | Peak working set MiB | Image bytes |
|---:|---|---:|---:|---:|
| 500 | check | 0.234 | 30.2 | — |
| 500 | emit | 6.867 | 71.4 | 3094665 |
| 1,000 | check | 0.359 | 42.7 | — |
| 1,000 | emit | 15.407 | 131.8 | 6751086 |
| 2,000 | check | 0.644 | 68.7 | — |
| 2,000 | emit | 32.747 | 251.4 | 14163628 |
| 2,000 | check+ten | 0.853 | 101.4 | — |
| 5,000 | check | 1.688 | 143.9 | — |
| 5,000 | emit | 87.083 | 605.9 | 36459351 |
| 10,000 | check | 4.254 | 271.3 | — |
| 10,000 | emit | 173.589 | 1144.0 | 73386735 |

`check+ten` checks one change set of ten revisioned replacements against the 2,000-capsule world. Its timing
includes base-world loading/checking and the private trial; it is not the cost of an incremental edit alone.

Thirty completed trials survived the supervisor restart. The three 10,000-capsule emits were completed afterward
using the same executable; the restored generator reproduced every retained input and change set byte-for-byte.
This table preserves aggregates and metadata from the saved `temp/worldgen-s4-native/results.md` and `results.json`.
The original per-trial `results.json` and input hashes were lost; only the aggregates remain. The individual trials
and detailed restart record cannot be verified from this table; do not reconstruct them from the aggregates.
Later runs retain their raw JSON alongside their summaries, for example [check-scaling-84132ae.json](check-scaling-84132ae.json).

Emit dominates native cost. For S4, start with check/change-set measurements at 500 and 2,000 capsules and keep
large-image emission as an explicit capacity test. These native wall times and resident working sets do not
establish Fork reducer CPU or module linear-memory costs against its approximately 60 s CPU and 1 GiB limits.
