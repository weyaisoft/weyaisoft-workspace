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
  never remembers a refusal. A changed part is checked again, and the same part
  under another rule can't reuse the first rule's success. Rust's borrow keeps the
  rules from changing under it. After each check, retained string capacities plus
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
once, is refused again with the same reason. Keying the cache on the rule alone (a
deliberate break) makes it fail. The compiler's
`prepared_patterns_keep_refusals_paths_and_changed_rules` compares complete
diagnostics with the ordinary checker, and changes a rule after warming it.

`repeated_load_and_drop_does_not_retain_historical_images` runs in its own test
binary with a counting allocator. It loads and drops four image variants with
distinct 1 MiB text values, checking live allocations after every replacement.
It also checks repeated refusal after eviction. Disabling eviction makes this
regression fail; with eviction enabled it passes.

### Measurements

Measured on the Windows cap-dev seat with
`cargo test -p capsule-runtime --offline -- --test-threads=1`, debug, after the
tests were built. The before results are retained from the earlier attempt's
logs (`temp/526-before-1.log` and `temp/526-before-2-*.log`); they were not rerun
in this continuation. They report test-binary times, without command overhead.
The after results were measured in this continuation with a stopwatch around
the whole command, including Cargo and doc tests.

| Serial debug runtime suite | Run 1 | Run 2 |
|---|---:|---:|
| Before (corpus + evaluate) | 43.70 + 157.79 = 201.49 s | 48.33 + 158.23 = 206.56 s |
| After (corpus + evaluate) | 5.87 + 2.91 = 8.78 s | 5.59 + 2.97 = 8.56 s |
| After, whole command | 8.989 s | 8.803 s |

`cargo test -p capsule-runtime --release --offline --test corpus -- --nocapture`
evaluated the corpus's 25 programs once in **0.000519 s**, excluding image emission
and loading. The whole release corpus test, with emission, loading, the second
evaluation and 13,692 setting resolutions, finished in 0.92 s.
