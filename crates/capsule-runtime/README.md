<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 ARC-0013 IMP-0011 -->
# capsule-runtime

This crate landed on main through ticket 457, from ticket 379's signed-off commit bfdd143.

## Shared schema checks

The embedded schemas load once per process, and ticket 526 compiles their patterns
once in that same loader (`Schemas::prepare_patterns`). Every check still goes
through the same admit boundary, with the compiler's schema checker:

- **App images** are checked by one checker kept for the process
  (`Schemas::prepared_checker`). It also remembers the parts of images it accepted,
  keyed by their exact JSON and the identity of the rule and its base document, so
  an image loaded again, or one sharing most of its parts, is checked quickly. It
  regenerates refusal diagnostics on every call. A changed part is checked again,
  and the same part under another rule can't reuse the first rule's success. Bare
  references to the same target share a cache entry; a reference with additional
  constraints keeps its own entry. Rust's borrow keeps the rules from changing
  under it. After each check, retained string capacities plus
  a 128-byte allowance per cache entry are counted. When that exceeds 4 MiB, all
  cached values and pattern inputs are evicted; compiled patterns remain shared.
  This bounds historical data between checks. It does not reject larger images
  or limit the temporary memory needed to validate one image.
- **Host values** (inputs, schema-owned structured values) are checked with the
  compiled patterns and a fresh cache per call (`Schemas::check`). Nothing is kept
  from one call to the next, since host inputs vary without end.

The embedded catalogue JSON, setting definitions and the schema dependency digests
(at most eight sets) are also built once. Each image still gets its own capsule and
program checks, and each evaluation still admits its host values.

`warm_schema_checks_still_refuse_bad_values_and_images` loads the valid fixture
image to warm the image checker. Three times over, it then checks that a malformed
image sharing most of its parts is still refused, and that a bad style value, refused
once, is refused again with the same reason. The compiler's
`prepared_patterns_keep_refusals_paths_and_changed_rules` compares complete
diagnostics with the ordinary checker, changes a rule after warming it, and checks
that a reference's sibling constraints still apply after warming another reference
to the same target.

`repeated_load_and_drop_does_not_retain_historical_images` runs in its own test
binary with a counting allocator. It loads and drops four image variants with
distinct 1 MiB text values, checking live allocations after every replacement.
It also compares complete runtime refusals after eviction. In this continuation,
live allocations after warming were 6,623,393 bytes; after each replacement they
alternated between 4,296,613 and 6,623,393 bytes. Temporarily disabling eviction
made the regression fail at 10,818,017 live bytes. Restoring eviction made it pass.

### Measurements

Round 1 measured on the Windows cap-dev seat with
`cargo test -p capsule-runtime --offline -- --test-threads=1`, debug, after the
tests were built. The before results below were recorded in round 1 from
`temp/526-before-1.log` and `temp/526-before-2-*.log`. Those logs are unavailable
in this checkout, and the baseline was not rerun in round 2. They report
test-binary times, without command overhead. Round 1's after results used a
stopwatch around the whole command, including Cargo and doc tests.

| Serial debug runtime suite | Run 1 | Run 2 |
|---|---:|---:|
| Before (corpus + evaluate) | 43.70 + 157.79 = 201.49 s | 48.33 + 158.23 = 206.56 s |
| After (corpus + evaluate) | 5.87 + 2.91 = 8.78 s | 5.59 + 2.97 = 8.56 s |
| After, whole command | 8.989 s | 8.803 s |

Round 1's `cargo test -p capsule-runtime --release --offline --test corpus -- --nocapture`
evaluated the corpus's 25 programs once in **0.000519 s**, excluding image emission
and loading. The whole release corpus test, with emission, loading, the second
evaluation and 13,692 setting resolutions, finished in 0.92 s.

#### Round 2 continuation

Measured on Windows in the cap-dev-2 checkout, continuing the bounded-cache fix
from `ff84950` on `1afba63`. Before sharing bare-reference targets, the up-to-date
serial command took 11.962 s. The earlier build-and-test run took 12.572 s,
including 2.49 s of compilation. Reusing a target's validation result across bare
references avoids repeated checks and duplicate retained values; references with
sibling constraints retain separate identities. This optimization is confined
to the opt-in prepared checker.

The final two runs of
`cargo test -p capsule-runtime --offline -- --test-threads=1` passed with the
build up to date. The whole-command stopwatch includes Cargo and doc tests.

| Serial debug runtime suite | Run 1 | Run 2 |
|---|---:|---:|
| Corpus test | 5.29 s | 5.12 s |
| Evaluate tests | 3.13 s | 3.03 s |
| Allocation regression | 0.47 s | 0.44 s |
| Whole command | 9.626 s | 8.893 s |

`cargo test -p capsule-runtime --release --offline --test corpus -- --nocapture --test-threads=1`
passed: the 25 programs evaluated once in **0.000544 s**, excluding emission
(0.590257 s) and image loading (0.229410 s). The entire test finished in 0.85 s.

`cargo test --offline` passed, with the existing ignored profiling test unchanged.
The standalone command
`cargo test -p capsule-compiler --offline --test differential -- --nocapture --test-threads=1`
passed twice with zero disagreements: 34.33 s and 32.89 s of test-binary time
(36.183 s and 33.057 s for the whole commands; the first also compiled). The
best isolated time is below the 50 s budget. The full-suite differential took
42.66 s. The Python repository suite passed all 130 tests with
`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B -m unittest discover -s scripts/tests -f`.
