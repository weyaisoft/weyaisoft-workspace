<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 -->
# capsule-runtime

This crate landed on main through ticket 457, from ticket 379's signed-off commit bfdd143.

## Shared schema checks

The embedded schemas already load once per process. Ticket 526 also prepares their
patterns once, through `Schemas::prepare_patterns`, in that same loader. Images,
schema-owned values and host wrappers continue through the existing admission
boundary. `Schemas::prepared_checker` borrows that immutable schema set for the
process lifetime. It reuses pattern outcomes and successful referenced fragments,
keyed by the exact JSON value and the identities of both the rule and its base
document. It never caches refusals. A changed value must be checked, and the same
value under another rule cannot reuse the first rule's success. Rust's immutable
borrow prevents changing the rules underneath a checker. Distinct successful
fragments remain in memory for the checker's lifetime; this trades memory for
repeated validation work, rather than caching whole admitted images or evaluations.

The embedded catalogue JSON, setting definitions and the eight possible schema
dependency digests are also shared. Each image still has its own capsule and
program checks, and each evaluation still admits its host values.

`warm_schema_checks_still_refuse_bad_values_and_images` repeats malformed JSON,
prebuilt values and images after successful checks. The compiler's prepared-pattern
regression compares complete diagnostics with its ordinary checker and changes a
rule after warming it.

### Native measurements

Measured on this PC on the ticket branch based on `4cd5fa7`, offline, with serial
tests and unchanged existing runtime assertions. The first baseline package run
(`cargo test -p capsule-runtime --offline -- --test-threads=1`) took 207.206 s:
43.70 s in the corpus test and 157.79 s in evaluation tests, plus build/runner time.
The second baseline runs those same unmodified test binaries directly, avoiding
a rebuild from the edited sources. Subsequent measurements below use the prepared
checker. These are native elapsed times, not browser or Fork measurements.

| Serial debug runtime suite | Run 1 (s) | Run 2 (s) |
|---|---:|---:|
| Before | 207.206 | 206.650 |
| After, built binaries; full cargo command | 9.416 | 9.594 |

The second baseline used the unit, corpus and evaluation executables produced by
the first baseline cargo command; both passed all existing assertions. After
timings include cargo and its doc-test runner, with compilation completed before
measurement. An earlier pattern-only prototype took 29.147 s, including a build:
it still repeated image-shape validation (16.853 s over 150 image loads in a
temporary evaluation-test probe). The fragment checker and shared metadata remove
that repeated work. The probe was removed before the final timings.

`cargo test -p capsule-runtime --release --offline --test corpus -- --nocapture --test-threads=1`
evaluated the corpus's 25 programs once in **0.000506 s**, excluding image emission
and loading. The whole release corpus test, including emission, loading, the
second deterministic evaluation and 13,692 setting resolutions, passed in 0.97 s.
