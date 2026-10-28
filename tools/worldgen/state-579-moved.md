<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007 -->
# Saved checked-session measurements

Base `a04ca263f34009d6a62f02d09ee406ae32247b68` with the source hashes in `state-579-moved.json`; seed `cas-s4`. Host `windows-host`, `Windows-11-10.0.26300-SP0`, started `2026-10-28T20:23:07Z`.

Each observation uses a fresh release process with a counting allocator. The baseline is fully checked and saved, then dropped before restoration. The first check after restore uses the generator's change-ten, with check_only=false to allow advance; its ordered report must equal a full check. After advancing, a full audit must accept. Setup, serialization, compression and the audit are outside the three timed calls. Timing includes allocator instrumentation; a separate thread samples process resident memory every 1 ms. Heap peaks are exact live Rust allocation bytes, resident peaks are sampled working sets, and both include the baseline buffers and allocator retention. They are native measurements, not Fork linear-memory or fuel evidence.

Sizes use gzip level 6 and Brotli quality 5, matching image-size.mjs. Restore rebuilds compiled schema patterns once and reconstructs persisted indexes and accepted phase results; it does not validate the world again. Advance materializes changed documents and updates reusable results without a full check; source/text indexes and dependency/label graphs still have world-sized work (see the compiler README). The check column is the complete first incremental call.

| Capsules | Raw bytes | Gzip bytes | Brotli bytes | Restore s | Check s | Advance s |
|---:|---:|---:|---:|---:|---:|---:|
| 2,000 | 10314997 | 891399 | 489846 | 0.091762 | 0.009373 | 0.028787 |
| 10,000 | 49670664 | 3897847 | 2013923 | 0.422698 | 0.032374 | 0.113255 |
| 50,000 | 248694332 | 18922046 | 9329045 | 2.138724 | 0.153426 | 0.487092 |

Memory below is the median of three per-call peaks in MiB; each raw observation also retains the heap at entry.

| Capsules | Phase | Peak live heap MiB | Peak resident MiB |
|---:|---|---:|---:|
| 2,000 | restore | 67.612 | 83.836 |
| 2,000 | check | 68.419 | 85.578 |
| 2,000 | advance | 75.801 | 94.410 |
| 10,000 | restore | 336.945 | 342.160 |
| 10,000 | check | 347.655 | 355.039 |
| 10,000 | advance | 362.105 | 372.574 |
| 50,000 | restore | 1570.892 | 1646.902 |
| 50,000 | check | 1631.593 | 1713.602 |
| 50,000 | advance | 1600.040 | 1709.762 |

50,000-capsule first-check gate: passed (median under 0.5 s).

Reproduce: `python -B tools/worldgen/time-state.py tools/worldgen/state-recheck.json`. Choose an unused output name; existing evidence is never overwritten. The driver prebuilds once, then runs calls sequentially, writes each completed phase atomically, and stops at the first failure. No other builds or tests should run during these observations. Source hashes identify the measured implementation, including uncommitted changes.
