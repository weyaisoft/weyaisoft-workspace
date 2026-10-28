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
  rules from changing under it. What it keeps grows only with the distinct images
  a process loads.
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

### Measurements

Measured on the hosted linux-host seat with
`cargo test -p capsule-runtime --offline -- --test-threads=1`, debug, after the
tests were built. Seconds are the test binaries' own times (corpus, then evaluate),
and the whole command for the after runs. Before is main at `1297aae`, without
ticket 526.

| Serial debug runtime suite | Run 1 | Run 2 |
|---|---:|---:|
| Before (corpus + evaluate) | 47.07 + 163.68 = 210.75 s | 47.50 + 163.36 = 210.86 s |
| After (corpus + evaluate) | 6.58 + 3.43 = 10.01 s | 6.58 + 3.43 = 10.01 s |
| After, whole command | 10.68 s | 10.68 s |

Of the corpus test's 6.6 s, about 4.7 s is the compiler's own debug-build emission of
the corpus image, which this crate doesn't change. The first check of that image
takes about 1.8 s; a second load takes about 0.2 s. Ticket 526's earlier attempt,
whose checker also kept host values, measured the whole command at 9.4-9.6 s on
its own machine.

`cargo test -p capsule-runtime --release --offline --test corpus -- --nocapture`
evaluated the corpus's 25 programs once in **0.000358 s**, excluding image emission
and loading. The whole release corpus test, with emission, loading, the second
evaluation and 13,692 setting resolutions, finished in 0.79 s.
