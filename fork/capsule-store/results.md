<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010 -->
# S4 measurements and architecture finding

These are native observations from the table-backed reducer logic, with the compiler unchanged.
The local Fork run is pending at the seat handoff. Append its observations to
[results-native-round2.json](results-native-round2.json) with [run-fork.py](run-fork.py); the raw file retains both environments.
Earlier observations remain in [results-native.json](results-native.json) and [results-native-recheck.json](results-native-recheck.json).

Base checkout: `9a22d20c746cfd44203d06a8d3a56eef17227adc`, with this ticket's uncommitted sources identified by hashes in the JSON.
Host: `windows-host`; native runs started `2026-10-28T17:58:41Z`. Rust compiler identity, source/input hashes and the
native harness hash are recorded there. The release Wasm module built offline to wasm32-unknown-unknown:
**1,736,597 bytes**, SHA-256 `444c7c07d8f881bf80ae079067b03f1f9446bd6793c0eb321a7d61b826c1ceda`. There is no module-size cap in the
owner's quoted limits.

## Native observations

Each row is the median of three calls in separate native test processes, after loading checked table rows.
The saving workload is worldgen's change-ten with `check_only` set false. The refusal also gives its first put a
stale `replaces_revision`. Every observed report, including diagnostic order, matched `capc` on the same named
world and trial. Saving calls committed all ten replacements and the revision; refused calls left the entire
world fingerprint and revision unchanged. Verification and initial loading are outside the timed call.

Seconds; column medians need not sum to the whole-call median. Whole-call time includes schema/session creation,
all compiler phases, write preparation and cleanup. The raw observations retain cleanup time explicitly.

| Capsules | Outcome | Read | Check | Write | Whole call |
|---:|---|---:|---:|---:|---:|
| 2,000 | accepted | 0.034958 | 0.833010 | 0.000051 | 0.906472 |
| 2,000 | refused | 0.035408 | 0.939198 | skipped | 1.009864 |
| 10,000 | accepted | 0.173616 | 3.732609 | 0.000046 | 4.077513 |
| 10,000 | refused | 0.191554 | 4.057396 | skipped | 4.437426 |
| 50,000 | accepted | 0.910915 | 19.037072 | 0.000048 | 20.790052 |
| 50,000 | refused | 0.785953 | 17.627906 | skipped | 19.193482 |

Memory in MiB (1 MiB = 1,048,576 bytes). Read/check/write columns are peak live Rust heap allocations, including
the retained table baseline, excluding allocator overhead and stacks. The last column is the call-only sampled
peak resident set, including native allocator overhead and stacks, at a 1 ms sampling interval. Shorter RSS peaks
can be missed. A refused call never enters the write phase. Each value is the median of three per-call peaks.

| Capsules | Outcome | Read heap | Check heap | Write heap | Sampled RSS |
|---:|---|---:|---:|---:|---:|
| 2,000 | accepted | 18.7 | 75.4 | 55.7 | 95.9 |
| 2,000 | refused | 18.7 | 73.8 | skipped | 94.0 |
| 10,000 | accepted | 85.6 | 340.4 | 254.5 | 396.6 |
| 10,000 | refused | 85.6 | 333.9 | skipped | 390.1 |
| 50,000 | accepted | 420.3 | 1685.2 | 1247.6 | 1921.8 |
| 50,000 | refused | 420.3 | 1633.3 | skipped | 1868.6 |

## Round 2 transport checks

An offline sweep used the exported measurement fixtures and `load_requests`, serialized each full HTTP argument
body, decoded both JSON layers, and reconstructed every source. Names, source order, text and UTF-8 offsets all
matched the originals. These observations exercise the real fixture sizes without sending HTTP requests.

| Capsules | Source documents | Load requests | Largest encoded body (bytes) |
|---:|---:|---:|---:|
| 2,000 | 59 | 62 | 524,288 |
| 10,000 | 61 | 82 | 524,288 |
| 50,000 | 71 | 179 | 524,288 |

The maintained Python regressions cover encoded-body bounds, escaped/multibyte text, a disposable config on every
CLI call and comparisons against both memory limits. The native reducer regression compares chunked and ordinary
table contents, rejects incorrect offsets and interleaved sources, prevents incomplete sealing, and injects a
write failure during continuation. These checks do not replace the lead's live host rerun.

## Limits and decision for ARC-0014

Build 94 has approximately 60 s CPU/fuel per reducer call, 1 GiB linear memory per instance, and no module-size cap,
as quoted in ticket 550 and the Fork's low-latency guide. The lead's later amendment announces 2 GiB per instance
in a coming Fork build; it is not established as live here. The fuel budget is unchanged. Fuel or memory exhaustion
aborts the call and its transaction. Native wall time is not host fuel, and native heap/RSS is not Wasm linear memory.

| Capsules | Native comparison | Build 94: 1 GiB | Announced build: 2 GiB |
|---:|---|---|---|
| 2,000 | Both workloads have median wall time below 60 s and sampled RSS below both memory limits. | Lead-reported calls on the earlier module fit; the revised chunk loader still needs a host rerun. | Reported 59.3 MiB is below 2 GiB, but the future build is untested. |
| 10,000 | Both workloads have median wall time below 60 s and sampled RSS below both memory limits. | Unknown: loading hit HTTP 413 before this fix; rerun required. | Unknown: no host measurement; rerun with the new CLI when live. |
| 50,000 | Both workloads have median wall time below 60 s; native requested heap and sampled RSS exceed 1 GiB but remain below 2 GiB. | Unproven, with a native memory concern. A Wasm failure is not inferred. | Unknown: native memory below 2 GiB does not establish linear-memory or fuel compliance. |

The lead reported three build-94 runs of the earlier module at 2,000 capsules: accepted calls took 0.989–1.194 s,
refused calls 1.034–1.087 s, and peak linear memory was 59.3 MiB. These are the ticket amendment's observations,
not new seat measurements. At 10,000 capsules, HTTP 413 blocked loading; 10,000 and 50,000 host calls remain
unmeasured. Round 2 adds a disposable CLI login configuration and encoded-body-bounded chunks for the rerun.

**Do not accept ARC-0014 as proven by these native results.** Its revision-4 design needs a compiler API that
exports/restores checked summaries and advances them with an accepted change in the same transaction. That API
must bind summaries to world revision, schemas and compiler version, invalidate them when those differ, and retain
a full-check fallback. This checkout exposes no such API; the spike therefore rebuilds the checked session from
all rows on every call. At 50,000 capsules that puts seconds of full-world reconstruction and checking under the
single writer lock. Even passing the host fuel limit would not make that the short incremental reducer the Fork
guide calls for.

Persisted state is capsules, locale entries, original document placement/templates, world revision and the sealed
loading state. An unfinished source is retained in one pending document row during chunked loading and must be
completed before sealing. The schema set is compiled into the module. Parsed schemas, documents, dependency closure, ports,
provenance and phase caches are rebuilt on each call, with no checked session kept globally between calls.
No resolved setting values are stored as cache copies. Source inspection and these observations support the
persisted-summary API work before the full store; the API change belongs to a compiler ticket.

## Live evidence to add

The seat did not publish, start a server or run the host driver, as required by the ticket.
See [README.md](README.md) for the exact command the lead runs against an existing local
standalone. It creates new databases without clearing existing state, loads batches, then measures a refusal and a
saving call at each size, three times. It appends host read/check/write/total spans, fuel/duration headers and
linear-memory page observations to the same JSON, retaining native evidence and any first failure. A completed
host call establishes that invocation stayed within the enforced fuel budget; missing/trapped calls remain failures
or unknowns, never inferred successes. Review the appended observations and refresh the trace hash before committing.

## Host results (lead, 2026-10-28)

The lead ran `run-fork.py` on ticket 550's final commit (13ce833) against a fresh Fork build-94 standalone on
127.0.0.1:3299, with a server-issued login in a separate CLI config. The raw file is
[results-host-build94.json](results-host-build94.json). Three runs per size; each call is one change set, timed
inside the module.

| Capsules | Accepted call | Refused call | Peak linear memory |
|---:|---:|---:|---:|
| 2,000 | 0.943-0.979 s | 1.019-1.065 s | 59.1 MiB |
| 10,000 | 4.389-4.704 s | 4.691-5.152 s | 259.2 MiB |
| 50,000 | not reached | not reached | not reached |

At 50,000 capsules the load's final full-world check failed with HTTP 402 "Module energy budget exhausted": one
full check of that world doesn't fit a reducer call's fuel on build 94. Rebuilding and re-checking the whole world
per call therefore fits up to about 10,000 capsules, at seconds per write, and fails outright by 50,000. The store
needs the persisted checked state that ticket 579 builds; ARC-0014 stays draft until the store uses it.

## Ticket 721: checked sessions (2026-10-29)

The observations above describe S4 before checked-session integration. Ticket 721 now keeps the compiler's
session by world revision, restores its bound checkpoint after a restart, and advances it after an accepted
change set. A scheduled reducer serializes the latest accepted state after commit. Native measurements exercise
that same persistence function after the foreground call and record its duration separately. The seat has not
run the revised module on a Fork host; these measurements establish neither fuel nor linear-memory compliance.

Each observation starts in a new native process with checked tables and primes the session outside timing.
Warm measurements reuse it. Restart controls discard only the memory cache before the measured call, retaining
the saved state. Every completed observation compares the full report with the compiler reference and checks
the accepted rows or refused-world fingerprint. Raw records include source/input hashes and the binary identities.

Two earlier attempts remain as evidence:

- [Synchronous checkpoints](results-checked-session.json), started at `2026-10-29T08:09:23Z`, put serialization
  inside the write. Its 50,000-capsule accepted median was 1.833155 s. It was interrupted after that missed target;
  some observations overlapped other checks, so it is diagnostic evidence rather than an isolated timing gate.
- [Deferred checkpoints](results-checked-session-deferred.json), started at `2026-10-29T08:17:12Z`, moved
  persistence after commit. Its 50,000-capsule accepted median was 0.579559 s; the driver stopped at the failed
  0.5 s target. Checkpoint serialization for those three calls took 1.180579-1.317647 s after commit.

The deferred attempt also completed these smaller-world controls (seconds):

| Capsules | Outcome | Warm median, three runs | Restart, one run |
|---:|---|---:|---:|
| 2,000 | accepted | 0.048495 | 0.141367 |
| 2,000 | refused | 0.039891 | 0.141150 |
| 10,000 | accepted | 0.146622 | 0.581066 |
| 10,000 | refused | 0.166747 | 0.612727 |

These are retained observations of that attempt's source hashes, not measurements of a later revision.

The [earlier foreground path](results-checked-session-round1.json), started at `2026-10-29T08:22:59Z`, also removes
the redundant environment fingerprint after `advance`. Change sets cannot change catalogue inputs; persistence
recomputes that fingerprint after commit. It tests 50,000 capsules first to fail early on the target:

| Accepted warm run | Whole call (s) | Check (s) | Write, including advance (s) |
|---:|---:|---:|---:|
| 1 | 0.647463 | 0.179488 | 0.467807 |
| 2 | 0.560302 | 0.123087 | 0.437103 |
| 3 | 0.548590 | 0.136403 | 0.412067 |

The whole-call median is **0.560302 s**, above the required **0.5 s** target. The driver stops there, so this
source revision has no completed refused or restart measurements and no complete measurement matrix.
`Session::advance` still walks every source capsule and text entry, rebases source paths and updates the compiler's
world summaries (`checkpoint.rs` and `resolve.rs`). The store's warm path does no full-world reconstruction or
full check. Further compiler performance work is outside this ticket's permission to change only the generated
document names in `checkpoint.rs`. This result does not satisfy ticket 721 or establish ARC-0014 acceptance.

That attempt's offline Wasm artifact is 3,875,698 bytes, SHA-256
`b9d9190329c2ca1f1d506ab678e98957aebcee46a7b46bbb0f0a0bc7c645abd6`. A lead host probe remains necessary;
native requested heap or sampled RSS must not be substituted for Wasm linear memory or reducer fuel.

### Earlier continuation: saved-state equivalence blocker

The continuation from `8c97e2b`, on checkout `d50be9c`, adds
`advanced_state_bytes_and_next_reports_match_a_rebuilt_world` in the compiler's incremental tests. It independently
materializes a chain at 500 and 2,000 capsules, including a mixed add/replace/delete set, added and replaced text,
and a semantic edit. Each step compares source documents, saved bytes and the next dry/saving check reports.
Text deletion has no change-set representation today; the test does not invent one.

The retained implementation already fails the first byte comparison at 500 capsules, after adding two capsules
and their titles. Both snapshots are 2,994,524 bytes; the first differing byte is at offset 2,418,651. Temporary
section instrumentation located it after the identical world, type and dependency sections, inside the saved
world summary. That instrumentation was removed after diagnosis. The test stops at this first failure, so it
does not establish the remaining chain or the 2,000-capsule case.

The amended file scope does not include the helpers needed for the requested incremental advance:

- `src/incremental.rs`: `Summary` and its private `Readers` lists own the saved summary. `Readers::add` appends
  refreshed units, whereas rebuilding traverses capsules in sorted order; the observed difference is in that
  ordering. `Readers::remove` scans all reader lists, and `Summary::advance` reconstructs the label base.
- `src/text.rs`: the private reference list and locale tables need source rebasing and updates for only touched
  entries. Its current `apply` scans the reference list; `add` cannot remove or rebase existing references.
- `src/confidentiality.rs`: `LabelBase::new`, called by summary advance, reconstructs every contribution and the
  graph. An incremental label-base update needs access to its private internals.

These paths are relative to `crates/capsule-compiler/`. Changing them is outside the continuation's explicit
permission for `checkpoint.rs`, the advance path in `resolve.rs`, and `tests/incremental.rs`. No production
optimization is left in this continuation and no new timing claim is made. The regression and diagnosis are
retained for a scope amendment; the earlier store implementation and measurement evidence remain intact.

### Incremental advance continuation

The lead extended the scope to the compiler's summary, text and confidentiality helpers. The continuation
keeps reader lists in rebuild order, updates source paths and text references only for touched capsules,
and refreshes dependency edges and label contributions for changed declarations and their readers. Source-array
deletions also rebase the suffix whose positions move. Label node numbers remain stable while the session is
warm; checkpoint serialization restores the full rebuild's numbering and ordering. Unused node slots are reused
so insert/delete chains do not retain every historical capsule name.

The retained regression now passes at 500 and 2,000 capsules. Each accepted step has byte-equal saved state
to the independently rebuilt world, and the subsequent dry and saving reports agree. This supersedes the
scope blocker above; the earlier failed observations remain evidence of their recorded source revisions.

Offline verification of this continuation passed: the store's six ordinary tests (two measurement/export tests
ignored), the release Wasm build, the root `cargo test --offline`, all 147 Python script tests and the nine
host-probe parser/transport tests. The root differential had zero disagreements and took 34.20 s. The new
Wasm artifact is 4,109,115 bytes, SHA-256
`cda8a83fbaa4261188c4502a5b642e9feeef659f294338e2b4f7ea4a3343ff59`.

The [incremental-advance observations](results-checked-session-incremental.json), started at
`2026-10-29T09:18:40Z`, pass the 50,000-capsule warm accepted target:

| Accepted warm run | Whole call (s) | Write, including advance (s) | Checkpoint after commit (s) |
|---:|---:|---:|---:|
| 1 | 0.213326 | 0.027584 | 1.320253 |
| 2 | 0.194078 | 0.026789 | 1.367502 |
| 3 | 0.199124 | 0.031815 | 1.408364 |

The whole-call median is **0.199124 s**, below the **0.5 s** target. The three runs' requested live-heap peak
was 2,224,683,137 bytes; sampled RSS was 2,693,550,080-2,694,250,496 bytes. These native figures do not establish
that the module fits either Fork memory limit. A live host probe is still needed.

All 24 observations completed; the raw file is marked `native_complete: true`. Every observation's report and
commit/refusal invariants passed. Warm medians are from three runs; each restart control is one observation:

| Capsules | Outcome | Warm median (s) | Restart (s) |
|---:|---|---:|---:|
| 2,000 | accepted | 0.021267 | 0.271067 |
| 2,000 | refused | 0.054336 | 0.293652 |
| 10,000 | accepted | 0.059161 | 1.143766 |
| 10,000 | refused | 0.221011 | 1.295155 |
| 50,000 | accepted | 0.199124 | 4.507236 |
| 50,000 | refused | 1.103874 | 8.273274 |

This completed raw file retains that revision's observations. Native times, requested heap and sampled RSS remain
observations of the native harness, not Fork fuel or Wasm linear-memory measurements.

### Earlier evidence: round 2, retaining the source-document index

Review found that advance still recreated the source-name index on every call. That made a single replacement
allocate in proportion to the number of standalone source documents, even though the packaged-world target
passed. The index now moves forward with the session. A replacement does not visit it; additions index only
the new tail; removals discard their names and update the positions in the suffix that shifted, retaining
the remaining name allocations.

The compiler regression `a_replacement_does_not_reallocate_all_standalone_source_names` measures only
`Session::advance`, after checking the trial outside the allocation
counter. A one-capsule description replacement used 896 allocations with 20 standalone documents and 896
with 2,000. It then deletes the first and last inserted sources and replaces a surviving middle source after
its position moves; the full audit passes. Counts are thread-local so concurrent tests cannot affect them.
The earlier timing records above remain observations of their recorded source revisions.

Round 2 verification passed: the root `cargo test --offline` (differential: zero disagreements, 34.86 s),
the store's six ordinary tests (two measurement/export tests ignored), the offline release Wasm build,
all 147 Python script tests and all nine host-probe parser/transport tests. The Wasm artifact is 4,105,348 bytes,
SHA-256 `68c81f7b362c014ab1797607377422ee2e85b555e0a79a3235642bec6ed5efff`.

The [round 2 measurements](results-checked-session-round2.json), started at `2026-10-29T09:51:11Z`, completed
all 24 observations and are marked `native_complete: true`. The 50,000-capsule warm accepted calls took
0.232935, 0.276127 and 0.239229 s, giving a median of **0.239229 s**, below the **0.5 s** target.
Each observation passed its compiler-report and commit/refusal checks. Warm medians use three runs; each
restart control is one observation:

| Capsules | Outcome | Warm median (s) | Restart (s) |
|---:|---|---:|---:|
| 2,000 | accepted | 0.011678 | 0.160154 |
| 2,000 | refused | 0.038608 | 0.209284 |
| 10,000 | accepted | 0.027750 | 0.939282 |
| 10,000 | refused | 0.180876 | 1.226503 |
| 50,000 | accepted | 0.239229 | 5.481796 |
| 50,000 | refused | 1.183282 | 6.294687 |

For the warm accepted 50,000-capsule calls, checkpoint persistence after commit took 1.630860-1.928915 s.
Requested live heap peaked at 2,224,683,137 bytes; sampled RSS ranged from 2,693,140,480 to 2,694,627,328 bytes.
Use this round's completed raw file for the lead's host probe. These native measurements establish neither
Wasm linear-memory use nor Fork reducer fuel compliance.

### Earlier evidence: round 3, interrupted before completion

The supervisor supplied integrated head `8699d1b14599d0c9bd2f11756898f7ca27135a7b`, whose parents are
the reviewed `de75a437863fa7922f1a6684fe36583b76e14ae7` and main
`3fc7828f9918692f408892a93294adc7478d321a`. There are no unresolved conflicts, and the store and compiler
advance implementation files are unchanged from the reviewed parent.

The [round 3 record](results-checked-session-round3.json), started at `2026-10-29T11:38:32Z`, retains seven
observations before a supervisor restart stopped the run. It is explicitly marked `native_complete: false`.
The three 50,000-capsule warm accepted calls took 0.2178723, 0.2257085 and 0.2552019 seconds; their median
is **0.2257085 seconds**, below the 0.5-second target. The accepted restart control took 5.4565583 seconds.
The three warm refused calls took 1.1491983, 1.3006051 and 0.9667299 seconds. Each saved observation passed
the harness's report and transaction checks. The refused restart control and both smaller worlds remain
unmeasured in this attempt. Preserve this partial evidence and use a new filename for a complete retry.

The driver now records raw source hashes and `source_normalized_sha256`, replacing CRLF with LF while
preserving every other byte. It rechecks normalized hashes before marking a matrix complete. A small
local check confirmed that line endings compare equal and content changes remain distinct. The full
post-run source audit did not run because the matrix was interrupted.

Before interruption, the store's six ordinary tests passed (two measurement/export tests ignored), and
the offline release Wasm build passed. The artifact is 4,085,426 bytes, SHA-256
`3c897c30b78758fd8ab39a5f0f9c90c7f2729ce4774fd16339505ddb1517b276`.
The root Cargo suite and differential, Python suite, trace hash refresh and traceability validation remain
pending for this integrated attempt. The live Fork probe remains a lead-only open acceptance item;
these native observations establish neither Wasm memory use nor reducer fuel compliance.

### Round 3 complete: measurements bound to the integrated source

The supervisor retained the interrupted work in `e7377f4c8e4dd36cbcbbb0f642a53246572b327c` and merged main
`c1eb717de06b3c6e670a77c605f6853313d883cd` into integrated head
`b4d28333271ba40fdbcd7677b4c8abdc8839b181`. No unresolved conflicts remain. The store and compiler advance
implementation files match the reviewed `de75a437863fa7922f1a6684fe36583b76e14ae7` implementation.

The [complete round 3 record](results-checked-session-round3-complete.json), started at
`2026-10-29T11:50:43Z`, contains all 24 fresh observations and is marked `native_complete: true`.
This seat ran no other test suite during the measurements. Every observation passed its compiler-report and
commit/refusal checks. The three 50,000-capsule warm accepted calls took 0.2335207, 0.2105064 and
0.2168772 seconds, giving a median of **0.2168772 seconds**, below the **0.5-second** target.
Warm medians use three observations; each restart control is one observation:

| Capsules | Outcome | Warm median (s) | Restart (s) |
|---:|---|---:|---:|
| 2,000 | accepted | 0.014392 | 0.195899 |
| 2,000 | refused | 0.041760 | 0.215287 |
| 10,000 | accepted | 0.047943 | 0.908659 |
| 10,000 | refused | 0.184721 | 1.002521 |
| 50,000 | accepted | 0.216877 | 5.009513 |
| 50,000 | refused | 0.925726 | 5.332505 |

All 27 `source_normalized_sha256` entries independently matched both the final working source files and
their committed blobs read with `git show b4d28333271ba40fdbcd7677b4c8abdc8839b181:<path>`. The comparison
replaces CRLF with LF and preserves every other byte. None of those source files changed in this retry;
the pending changes add the retained results and update documentation and traceability. The driver also
rechecked those hashes before marking the matrix complete. The original raw hashes remain in the JSON.

For the warm accepted 50,000-capsule calls, checkpoint persistence after commit took 1.4832214-1.7852751
seconds. Requested live heap peaked at 2,224,683,137 bytes; sampled RSS ranged from 2,693,468,160 to
2,695,360,512 bytes. The freshly rebuilt release Wasm artifact is 4,085,426 bytes, SHA-256
`3c897c30b78758fd8ab39a5f0f9c90c7f2729ce4774fd16339505ddb1517b276`.

Offline verification on this integrated head passed: the store's six ordinary tests (two measurement/export
tests ignored and run separately by the driver), the release Wasm build, all nine host-probe parser/transport
tests, all 147 Python script tests and the root `cargo test --offline`. The root differential checked 625 cases
with zero disagreements in 33.04 seconds. Its two optional timing tests were ignored, not run. The source-index
allocation regression and byte-equal saved-state/next-report regression both passed in the root suite.

Use the complete round 3 file for the lead's future host probe. Earlier results, including the interrupted
round 3 file, remain historical evidence. The live Fork probe was not run: the disposable endpoints are
offline, and production is not a substitute. These native results establish neither Wasm linear-memory
use nor Fork reducer fuel compliance; that acceptance item remains open for ARC-0014.

### Round 4: refuse duplicate source identities before mutation

The source-name index remains keyed by name, with uniqueness enforced at its input boundaries.
`R_DOCUMENT_NAME` identifies the source name and both zero-based document positions. The compiler's
constructor, checkpoint save and checkpoint restore refuse duplicate names; the store applies the same
compiler check to a load batch before committing any rows, including staged batches and chunk starts.
Advance checks only its generated names against the retained index before applying any source edits.
If that preflight refuses, the store retains its unchanged warm session and all table rows.

The package regression reproduced the original defect before the fix: two packages relabelled with one
name were accepted. It now refuses that world before a replacement can be checked or saved. Other passing
regressions cover checksum-valid duplicate names at restore, capsule and locale generated-name collisions,
unchanged saved session bytes, unchanged loader/store rows and a successful subsequent distinct-name write.
The earlier allocation regression still reports 896 replacement advance allocations at both 20 and 2,000
standalone source documents.

Because the write path gained the collision preflight, the [round 4 record](results-checked-session-round4.json)
reruns the three warm accepted calls at 50,000 capsules. It started at `2026-10-29T13:04:29Z` on base
`911cc5d7efd245621da87ca182d2e7d1f421d735`, with the repair's source hashes recorded separately.
This seat ran no other test suite during measurement. Each call passed its report and commit checks:

| Run | Whole call (s) | Checkpoint after commit (s) |
|---:|---:|---:|
| 1 | 0.2397800 | 1.5444434 |
| 2 | 0.2299812 | 1.8550049 |
| 3 | 0.2228973 | 1.7211676 |

The median is **0.2299812 seconds**, below the **0.5-second** target. All 27 normalized source hashes matched
the final measured files. The record has `warm_accepted_complete: true` and `native_complete: false`:
it is a targeted write-path check, not a new full matrix or a host-probe input. The earlier full matrices
remain evidence for their recorded sources. Neither Wasm linear-memory use nor Fork fuel was measured.

The release Wasm build passed: 4,115,839 bytes, SHA-256
`86d57773b451289e7553f0d85cc722ee3f221c07a656ddaba4dd16f62b557ad9`.
The store suite passed eight ordinary tests (two measurement/export tests ignored), and all nine
host-probe parser/transport tests passed. The root `cargo test --offline` passed, including the byte-equal
saved-state/next-report regression and all new duplicate-name checks. Its differential checked 625 cases
with zero disagreements in 42.05 seconds; two optional timing tests were ignored, not run. All 164 Python
script tests passed. Traceability results are reported in the round's stage handoff. The previously reported
host-load fuel and memory findings remain follow-up work.

### Round 5: separate mutation identity from diagnostic paths

Distinct names such as `package.json` and `package.json.capsules[0]` are valid inputs. The old mutation
lookup confused the second document with the first package's member because both render to the same
diagnostic path. The new regression fails with that lookup and passes with an index keyed by capsule ID,
whose value is the actual source document name and an optional member slot. Display paths are no longer
parsed or compared to choose a mutation target. Exact duplicate document names still refuse.

The index is derived once from the checked source documents on first use or checkpoint restore. Advance
updates replacements, additions, deletions and members whose slots shift after deletion; replacement-only
writes retain the rest of the index. This derived index adds no checkpoint payload fields.

Compiler and store regressions cover both input orders, a package source name containing `.capsules[`,
member replacement and deletion, a replacement after its slot shifts, and an independent edit to the
alias-shaped standalone document. Each step compares the resulting source documents with an independent
model, runs a fresh full-world audit and compares checkpoint bytes with the full rebuild. Restores between
steps exercise reconstruction of the same mutation mapping. The existing duplicate-name, generated-name
collision, rollback and replacement-allocation checks remain in their suites.

The store suite passed nine ordinary tests, with two measurement/export tests ignored. The compiler's
incremental suite passed twelve tests, with its optional timing test ignored. All nine host-probe tests
and all 164 Python script tests passed. The release Wasm build and root `cargo test --offline` passed.
The root differential reported zero disagreements in 32.71 seconds. Its incremental suite
also passed twelve tests, with its timing test ignored; the separate state-memory timing test was ignored.

The [round 5 record](results-checked-session-round5.json) contains three fresh warm accepted calls at
50,000 capsules, measured with no other suite from this seat running. It started at
`2026-10-29T15:25:49Z` on base `120693dd8320ce99713294552ee2692b71e00940`; its source hashes identify
the uncommitted identity repair measured on that base. Every call passed report and commit checks:

| Run | Whole call (s) | Checkpoint after commit (s) |
|---:|---:|---:|
| 1 | 0.1993284 | 1.5195652 |
| 2 | 0.1839057 | 1.5300786 |
| 3 | 0.2058281 | 1.5245376 |

The median is **0.1993284 seconds**, below the **0.5-second** target. The driver and an independent
hash check matched all 27 normalized source hashes to the final working files. The record has
`warm_accepted_complete: true` and `native_complete: false`: it is a targeted write-path recheck,
not a replacement for the earlier full matrices or a host-probe input. Earlier observations remain
evidence for their recorded sources.

The release Wasm artifact is 4,133,499 bytes, SHA-256
`b62184053593523519a58cea0e3fa2da532c7a62bd51e688f52339daaccefd5b`.
Live Fork memory and initial-load fuel remain separate follow-up work; these native measurements and
regressions do not establish host-capacity compliance. The live probe was not run on this offline seat;
the lead retains the existing `run-fork.py` path and complete earlier matrix for that follow-up.

#### Verification after merging main

The merge at `6d5e69a` preserves the saved repair in `3af6b46`: their `crates/` and `fork/` trees are
identical. All 27 normalized source hashes in the round 5 measurement record match this checkout.
The 0.1993284-second warm accepted median therefore remains evidence for the same source; no new
native timing run was needed. The original measurement JSON is retained unchanged.

The fresh release Wasm build passed, including its Wasm v1 header check. Its artifact is 4,133,573 bytes,
SHA-256 `b79c055ab6c11c9bd68d8debbacc999846184bf1eeffa676b4a7f2d6dc9b9c2e`.
It differs byte-for-byte from the earlier artifact recorded above; the normalized source match does
not assert binary identity. The checkout's raw-byte differences from the measurement record are limited
to the Rust source files whose CRLF/LF-normalized hashes still match.

The fresh store suite passed nine tests, with two measurement/export tests ignored, and all nine
host-probe parser/transport tests passed. The root differential reported zero disagreements in
40.14 seconds. The remaining root and repository gate results are recorded in the stage handoff.

## Ticket 990: dependency-complete initial loads

### Initial attempts (superseded by the continuation below)

The saved implementation plans dependency-complete source ranges outside the module, keeps reference cycles
in one batch, and retains original source names and order. Numbered batches commit their accepted prefix
and checkpoint together; missing or repeated batches, premature sealing and further load batches after sealing refuse.
Transport chunks stage bytes until a complete dependency batch is available. The final accepted batch
seals the world without adding a separate full audit. The host driver defaults to build 95 and 2 GiB,
and accepts `--capsules N` to select one world size.

This is not yet a bounded loader. The contrast checker calls `world.table("capsule")`, ignoring the
selected batch, and `Session::load_documents` uses a full-prefix check when its incremental result refuses.
The former needs a change in `crates/capsule-compiler/src/contrast.rs`, outside ticket 990's current scope.
That phase must check only affected subjects while retaining full-check diagnostics. The refusal recovery
also needs an incremental equivalent before every reducer call can satisfy the ticket. These paths have
been left explicit rather than skipping checks or changing compiler verdicts.

The compiler regression `dependency_complete_loads_match_full_state_and_refusals` passed on `56c09a3`.
It compares generated worlds at 500 and 2,000 capsules, checkpoint restoration between batches, reference
cycles, ordered reports, byte-equal rebuilt state and an unchanged prefix after refusal.

A further store regression simulated the host rolling back table writes after a load call had installed its
memory cache. It reproduced a false `R_DOCUMENT_NAME` refusal on retry: every load prefix has revision zero,
so the revision alone could not distinguish the advanced cache. The load path now also compares its held
source count with the authoritative world record and restores the committed prefix when they differ.
The regression passed after this guard was added. This change is later than the timing record below;
no final-source performance acceptance is claimed.

### Retained attempts

All records retain their original observations and source hashes. Each call is timed in the release native
harness; planning and the independent final full audit are outside call timing. The allocator's peak live
Rust heap includes retained tables and input batches. These are native timings and heap observations,
not Fork fuel or Wasm linear-memory measurements.

| Record | Size | Recorded calls | Last loaded capsule count | Slowest recorded call (s) | Peak live Rust heap (bytes) | Result |
|---|---:|---:|---:|---:|---:|---|
| [First attempt](results-load-round1.json) | 10,000 | 3 | 10,000 | 4.370106 | 611,996,931 | Stopped at an incorrect source-JSON comparison in the harness; the first call's output was not captured. |
| [Corrected audit](results-load-round1-recheck10000.json) | 10,000 | 4 | 10,000 | 3.8516725 | 611,996,931 | Selected size verified; full matrix incomplete. |
| [Earlier matrix](results-load-round1-matrix.json) | 10,000 | 4 | 10,000 | 2.6713051 | 611,996,931 | Size verified. |
| [Earlier matrix](results-load-round1-matrix.json) | 50,000 | 7 | 24,985 | 5.2683984 | 1,569,219,159 | Stopped at the first call over five seconds. |
| [Latest recheck, before rollback guard](results-load-round1-recheck50000.json) | 50,000 | 12 | 45,465 | 5.7483014 | 2,858,661,854 | Stopped at the first call over five seconds; not sealed or fully audited. |

The latest recheck starts from `56c09a3bb12afb8d4239f359d9b1a77ce0e18c0f`; its 23 normalized
source hashes identify the measured code before the rollback guard. It retains the optimization that extends
capsule/text source indexes after appends instead of rebuilding all source/literal indexes. The target
batch size is 4,096 capsules. A source document remains indivisible, so this target does not bound a
dependency component or split a larger document.

### 50,000-capsule calls before the rollback guard

| Sequence | Capsules in batch | Loaded capsules | Call (s) | Peak live Rust heap (bytes) |
|---:|---:|---:|---:|---:|
| 0 | 409 | 409 | 0.2884796 | 73,572,817 |
| 1 | 4,096 | 4,505 | 1.8891862 | 286,741,997 |
| 2 | 4,096 | 8,601 | 2.2687285 | 516,662,894 |
| 3 | 4,096 | 12,697 | 2.5707966 | 771,912,101 |
| 4 | 4,096 | 16,793 | 2.8896840 | 1,005,814,344 |
| 5 | 4,096 | 20,889 | 3.3387527 | 1,280,738,293 |
| 6 | 4,096 | 24,985 | 4.0854289 | 1,564,864,743 |
| 7 | 4,096 | 29,081 | 4.0054415 | 1,753,495,007 |
| 8 | 4,096 | 33,177 | 4.4395746 | 1,938,263,270 |
| 9 | 4,096 | 37,273 | 4.6118560 | 2,124,379,400 |
| 10 | 4,096 | 41,369 | 4.5835913 | 2,489,356,996 |
| 11 | 4,096 | 45,465 | 5.7483014 | 2,858,661,854 |

There are 14 planned batches. Sequence 11 was accepted but exceeded the native target, so the harness
stopped immediately; sequences 12 and 13 were not run. `load_complete` remains false. No successful
50,000-capsule load, final-source 10,000-capsule rerun or live build-95 probe is claimed. Memory remains
the separate follow-up identified in the ticket.

### Incremental contrast and measured completion

The lead widened the scope to contrast checking and approved full-prefix recovery on refused loads.
Accepted trials now check only added/replaced capsules and changed type defaults. A new or changed theme
checks every applicable part; unchanged themes retain their accepted result. Full diagnostics are still
collected on refusal. The selection is trial metadata, excluded from checkpoint encoding.

The accepted path also avoids copying the complete dependency graph and summary before each advance.
If the post-advance audit of baseline trial documents refuses, it rebuilds the preceding checked prefix
on that rare path. A regression forces that audit failure, compares its report with a full load, checks
byte-equal recovery and then accepts another batch.

[The contrast-only attempt](results-load-round1-incremental-contrast.json) stopped at 49,561 capsules:
sequence 12 took 5.3177732 seconds. It is retained with its original source hashes and incomplete status.

[The completed measurement](results-load-round1-final.json) started at 2026-10-29T20:53:05Z, from
`bdef3a14db8f0419390605a44449b83309ecdbbc` plus the resolved main merge and working edits identified by its
23 normalized source hashes. The driver checked those hashes again before setting
`load_complete: true`. The release harness target was 4,096 capsules per batch; documents and
dependency components remain indivisible. Planning and independent full audits were outside call timing.
Each size sealed successfully, reconstructed the original named documents and saved state byte-equal to
an independent full load. Calls include checkpoint serialization and its table commit.

| Capsules | Accepted calls | Slowest accepted call (s) | Peak live Rust heap, accepted (bytes) | Refused final batch (s) | Peak live Rust heap, refused (bytes) |
|---:|---:|---:|---:|---:|---:|
| 10,000 | 4 | 1.9763242 | 610,231,435 | 3.8495208 | 764,262,134 |
| 50,000 | 14 | 4.7838288 | 3,073,432,022 | 19.8369272 | 3,692,610,714 |

The refused batch introduces a normal-text contrast failure. Its complete report equals a full load's,
and tables and saved checkpoint bytes remain unchanged. Both refusal calls were below about 60 seconds;
their full-prefix fallback is explicitly outside the five-second accepted-call target.

### Completed load calls

| World size | Sequence | Capsules in batch | Loaded capsules | Call (s) | Peak live Rust heap (bytes) |
|---:|---:|---:|---:|---:|---:|
| 10,000 | 0 | 409 | 409 | 0.2435760 | 39,101,674 |
| 10,000 | 1 | 4,096 | 4,505 | 1.7055281 | 252,522,232 |
| 10,000 | 2 | 4,096 | 8,601 | 1.9763242 | 482,446,097 |
| 10,000 | 3 | 1,399 | 10,000 | 1.1150334 | 610,231,435 |
| 50,000 | 0 | 409 | 409 | 0.2842957 | 73,572,817 |
| 50,000 | 1 | 4,096 | 4,505 | 1.7380131 | 286,993,375 |
| 50,000 | 2 | 4,096 | 8,601 | 1.9569533 | 516,917,240 |
| 50,000 | 3 | 4,096 | 12,697 | 2.3165372 | 772,166,218 |
| 50,000 | 4 | 4,096 | 16,793 | 2.5320403 | 1,006,068,378 |
| 50,000 | 5 | 4,096 | 20,889 | 2.7516106 | 1,280,996,674 |
| 50,000 | 6 | 4,096 | 24,985 | 3.0213445 | 1,565,124,161 |
| 50,000 | 7 | 4,096 | 29,081 | 3.2246118 | 1,753,754,991 |
| 50,000 | 8 | 4,096 | 33,177 | 3.5100003 | 1,938,522,801 |
| 50,000 | 9 | 4,096 | 37,273 | 3.7696145 | 2,121,897,332 |
| 50,000 | 10 | 4,096 | 41,369 | 4.0624854 | 2,489,616,616 |
| 50,000 | 11 | 4,096 | 45,465 | 4.2315264 | 2,858,925,401 |
| 50,000 | 12 | 4,096 | 49,561 | 4.7838288 | 3,060,791,916 |
| 50,000 | 13 | 439 | 50,000 | 3.4827463 | 3,073,432,022 |

Live native heap includes retained tables and input batches. The 50,000-capsule peaks exceed 2 GiB;
memory remains separate follow-up work. Native wall time and heap are neither Fork fuel nor Wasm linear
memory. No live host probe was run. The lead's probe now defaults to the build-96 CLI at
`E:/Fork/releases/v2.7.0-fabbus-build96-r1/bin/spacetimedb-cli.exe`, retains
`--memory-limit-gib 2`, and can select one size with `--capsules N`.

### Verification of the completed implementation

The resolved merge retains ticket 918's dependency-closure fix and its regression. Offline checks passed:

- Store `cargo test --offline -- --test-threads=1`: one ordering unit test and 12 integration tests passed;
  three measurement/export tests were ignored. The load measurement test ran separately in release mode
  for accepted and refused loads at both sizes, as recorded above.
- Store `cargo build --release --target wasm32-unknown-unknown --offline`: passed. The artifact is
  4,247,671 bytes with a Wasm v1 header, SHA-256
  `88024218951b91670fb3a9cc782d53070e5fb333ca6e4f72537cad92aeb651d2`.
- Root `cargo test --offline`: passed, including 17 incremental tests (one optional timing test ignored).
  The differential had zero disagreements in 30.08 seconds. Its isolated budget run also passed with
  zero disagreements in 28.04 seconds, below the 50-second budget.
- Validation Python `-B fork/capsule-store/test_probe.py -f`: 10 tests passed; `run-fork.py --help`
  exposed the one-size option and build-96, 2 GiB default without contacting a server.
- Validation Python `-B -m unittest discover -s scripts/tests -f`: 165 tests passed.
- All 23 normalized measurement source hashes matched the final checkout in a separate read-only check.
  Traceability validation against `origin/main` passed with 180 items and 1,071 files; `git diff --check`
  passed. The trace-map conflict is resolved in the file; the supervisor stages and commits the merge.

### Ticket 990, round 2: setting dependencies in object keys

The new store regression failed with the unchanged `d7b0e85` planner: a full-check accepted
world was refused during batching with `R_UNKNOWN_NAME` at
`setter.json.values.content.loadkeys.enabled`. A capsule-bearing document separates the setter
from its later setting package, and the target batch size is one capsule.

The planner now inspects object keys as well as string values at every depth. The regression
passes, keeps the setter, intervening capsule and package together, and seals with checkpoint
bytes equal to a full load. Ordering unit coverage also checks nested values, defaults and policy keys.

For the 10,000- and 50,000-capsule fixtures, every regenerated input hash matches
`results-load-round1-final.json`. A native comparison compiled the original `d7b0e85` planner
and the fixed planner and found identical batches, including source names, contents and order:

- 10,000: 409, 4,096, 4,096 and 1,399 capsules.
- 50,000: 409, twelve batches of 4,096, then 439 capsules.

The round-1 measurements above are retained under the lead's round-2 instruction; they were
not rerun or relabelled as measurements of this revision. Its recorded source hashes describe
the original run. This repair changes planning outside the module; reducer execution is unchanged.

### Ticket 990, round 3: busy-host observations and timing policy

The lead reported two fresh 50,000-capsule runs on the normal working host, with
other seats using the CPU. These observations were not isolated; this seat did
not run them. Both used a target batch size of 4,096 and stopped at the first
call exceeding the five-second assertion, so neither is a completed load run.

| Lead-reported run | Host CPU load | Stopped call (sequence) | Loaded capsules | Call (s) | Same call in the retained run (s) |
|---|---:|---:|---:|---:|---:|
| 1 | About 68% | 8 | 33,177 | 5.090 | 3.5100003 |
| 2 | 49% | 10 | 41,369 | 5.040 | 4.0624854 |

The lead described the overall slowdown as 1.1–1.3 times the recorded durations.
For the two named stopped calls, the ratios calculated from the table are about
1.45 and 1.24 respectively; that overall range does not bound every call.

The lead withdrew the timing failure and specified that the five-second target
is judged on an isolated run, best of two, applying the measurement approach in
decision `differential_budget_isolated` to this load benchmark. Busy-host results
remain observations of contention, rather than the budget acceptance check.
The retained completed run's slowest accepted call was 4.7838288 seconds; its
original inputs, source hashes and per-call observations above remain unchanged.
No code or batch-size change was made for this round. The lead will run the
50,000-capsule accepted-load QA on a quiet host, best of two with CPU load
recorded; this seat has not recorded a new isolated run or a live Fork probe.

## Ticket 1142: compressed, streamed checked state

The checked state is now format 2: `CAPSTATE\x02`, then a raw deflate stream (miniz_oxide 0.8.9, level 1), then the
SHA-256 of both. `Session::save_state` encodes straight into the deflate stream and `restore_state` decodes straight
from the inflate stream, so neither holds the raw state in one buffer. A format-1 state is refused as an unsupported
format. `MemoryStore` and the `checked_state` table keep only these compressed bytes.

### Host and method

All runs were on `linux-host`, in the hosted seat's tool container: 16 logical CPUs and a cgroup cap of 2 GiB of RAM
(`memory.max` 2,147,483,648) plus 2 GiB of swap. The load column is the host's 1-minute load average before and
after each run. Builds are release (`cargo 1.96.1`). The world is `tools/worldgen/generate.mjs 50000 … cas-s4`,
with the 4,096-capsule target batch. Base: `763d6a9` with this ticket's working changes.

The container cap distorts timings here. Once the process's resident memory nears 2 GiB, it swaps, and calls slow
down by 5-30 times. That isn't the code: heap counts are identical from run to run. So time on this host is
judged only for calls that stay below the cap, and the 5 s target needs a rerun on a host without a 2 GiB cap.

### Load calls at 50,000 capsules

| Sequence | Loaded capsules | Run 1 (s) | Run 2 (s) | Peak live heap (bytes) | Compressed state (bytes) | Earlier raw-format peak (bytes) |
|---:|---:|---:|---:|---:|---:|---:|
| 0 | 409 | 0.264507 | 0.280 | 69,240,331 | 458,298 | 73,572,817 |
| 1 | 4,505 | 1.547846 | 1.543 | 268,413,162 | 3,239,189 | 286,993,375 |
| 2 | 8,601 | 1.711430 | 1.701 | 419,196,413 | 5,980,735 | 516,917,240 |
| 3 | 12,697 | 1.890001 | 1.905 | 605,216,909 | 8,719,104 | 772,166,218 |
| 4 | 16,793 | 2.024315 | 2.382 | 783,887,484 | 11,462,883 | 1,006,068,378 |
| 5 | 20,889 | 2.201413 | 2.221 | 965,265,105 | 14,200,742 | 1,280,996,674 |
| 6 | 24,985 | 2.388219 | 2.416 | 1,155,012,580 | 16,942,106 | 1,565,124,161 |
| 7 | 29,081 | 2.582747 | 2.577 | 1,344,690,681 | 19,669,120 | 1,753,754,991 |
| 8 | 33,177 | 2.710220 | 2.747 | 1,533,373,793 | 22,401,904 | 1,938,522,801 |
| 9 | 37,273 | 2.868141 | 2.884 | 1,719,070,778 | 25,149,831 | 2,121,897,332 |
| 10 | 41,369 | 14.725783 (swapping) | 25.383 (swapping) | 1,925,589,657 | 27,890,210 | 2,489,616,616 |
| 11 | 45,465 | 28.008 (swapping) | - | 2,107,666,771 | 30,655,333 | 2,858,925,401 |
| 12 | 49,561 | 49.684 (swapping) | - | 2,290,039,468 | 33,417,086 | 3,060,791,916 |
| 13 | 50,000 | 96.650 (swapping) | - | 2,371,071,421 | 33,703,398 | 3,073,432,022 |

- Run 1: 02:05:20Z-02:06:51Z, load 1.54 before, 1.12 after.
- Run 2: 02:24:33Z-02:26:34Z, load 0.42 before, 1.14 after.
- Both runs used the unchanged harness, which stops at the first call over 5 s, so they end at sequence 10. Their peaks
  are identical.
- Sequences 11-13 come from a third run: a scratch copy of the harness with the two assertions removed and one extra
  save after each call, outside the call's timing. It accepted every batch and passed the full audit
  (`S4_LOAD_VERIFIED`). Its calls 0-9 matched runs 1 and 2 to within about 0.1 s, and its peaks for sequences
  0-10 to within about 0.1 MB. A separate diagnostic overlapped its last two calls, so their times are not clean
  either way.
- The earlier raw-format peaks are the completed run above, recorded on windows-host.

Results against the targets:

- **Slowest accepted call (the 5 s target):** met. On the lead's quiet, uncapped run below, every one of the 14
  calls at 50,000 was accepted; the slowest took 3.6708 s (run 1, sequence 12), best of two 3.6541 s. The seat runs
  above stop at sequence 10 only because the 2 GiB container swaps.
- **Peak live heap (an observation, not a target):** at 50,000 capsules it is 2,371,071,421 bytes (2,261 MiB),
  702,360,601 bytes below the raw format's 3,073,432,022. The lead withdrew the native 1,900 MiB target: this peak
  counts the harness's tables and input batches in the same process, which the Fork keeps in the host, outside the
  module's 2 GiB. `measure_load_calls` now records the peak and asserts only the 5 s call time. The live probe
  below settles memory.

The scratch run also measured live heap between calls. After the last call the process holds 1,865,766,677 bytes:
the checked session, the store's tables and the harness's input batches. The last call's peak is about 505 MB above
that. A save on the loaded session, including its 33.7 MB result, peaks 149,949,706 bytes above it; the rest is the
load check and advance.

### Load calls at 50,000 capsules on a quiet, uncapped host (lead)

The lead's run, quoted here: `measure_load_calls --ignored`, release, at `e841f6b`, on the world from
`generate.mjs 50000 … cas-s4` with the 4,096-capsule batch target, in the team's pinned Rust image
(sha256 `6ce0d824…`). Host: `linux-host` (AMD Ryzen 7 5800X, 16 threads, 45 GiB RAM, 28 GiB available), booked
exclusively, with no memory cap on the container.

- Run 1: 05:02:34Z-05:03:50Z, load 1.78 at start and 1.24 at end.
- Run 2: 05:03:50Z-05:05:05Z, load 1.24 at start and 1.34 at end.
- Both runs accepted all 14 calls, passed the full audit (`S4_LOAD_VERIFIED`) and ended `test ok`. Peak heap and
  compressed size were identical in both runs.

| Sequence | Run 1 (s) | Run 2 (s) | Peak live heap (bytes) | Compressed state (bytes) |
|---:|---:|---:|---:|---:|
| 0 | 0.2287 | 0.2266 | 68,773,389 | 456,256 |
| 1 | 1.4583 | 1.4560 | 265,966,478 | 3,218,794 |
| 2 | 1.6350 | 1.6516 | 414,429,436 | 5,945,945 |
| 3 | 1.8380 | 1.8535 | 597,916,333 | 8,672,108 |
| 4 | 2.0138 | 1.9972 | 774,515,228 | 11,386,584 |
| 5 | 2.1353 | 2.1241 | 953,821,585 | 14,109,836 |
| 6 | 2.3397 | 2.3373 | 1,138,526,810 | 16,852,807 |
| 7 | 2.4928 | 2.4980 | 1,325,395,327 | 19,562,229 |
| 8 | 2.6418 | 2.6498 | 1,511,287,191 | 22,272,070 |
| 9 | 2.8275 | 2.8336 | 1,694,168,480 | 24,997,907 |
| 10 | 3.1634 | 3.1535 | 1,897,794,959 | 27,709,768 |
| 11 | 3.4027 | 3.4140 | 2,076,971,517 | 30,454,882 |
| 12 | 3.6708 | 3.6541 | 2,256,506,374 | 33,196,459 |
| 13 | 2.2897 | 2.3026 | 2,336,515,271 | 33,489,470 |

The slowest accepted call is 3.6708 s (run 1, sequence 12), best of two 3.6541 s: under the 5 s target. The peak
live heap is an observation (see above).

### Live probe on Fork build 97 (lead)

The lead's observations, quoted here; the raw file is `fork/capsule-store/live-probes/build97-1142-fef596d-50000.json`.
Code: `fef596d` (this ticket's saved work). Fork build 97 (CLI commit `98be9c8e1`), a fresh standalone on
127.0.0.1:3297 at 2 GiB per instance, `run-fork.py --capsules 50000`, three runs, 2026-10-30 03:39-03:45 GMT.

- Every load call returned HTTP 200, and all three databases sealed (sequence 13, finish true). Build 96 had trapped
  at batch 10 with `rust_oom` on the raw format.
- Peak linear memory: 1,707,540,480 bytes in every run.
- Slowest load call inside the Fork: 8,397,969 µs (run 2, batch 12). The slowest call per run was 8.40 s, 8.40 s
  and 7.42 s. These are in-Fork times; the native 5 s target applies to the native harness.
- After the load: an accepted change set took 0.137-0.167 s in total, a refused one 1.655-1.808 s.
- Module: 4,328,292 bytes, SHA-256 `99164d57…` (as quoted).

`run-fork.py` now defaults to build 97's CLI, `E:/Fork/releases/v2.7.0-stopfast-build97-r1/bin/spacetimedb-cli.exe`.

### Cost of compression

Measured on the session after sequence 9 (37,273 capsules), the largest point that stays below the cap, best of two
(02:26:40Z-02:28:12Z, load 1.05 before, 1.01 after; scratch diagnostics, not shipped):

| Step | Seconds | Bytes |
|---|---:|---:|
| Encode the state without compression (counted, not kept) | 0.282163 | 227,558,944 |
| `save_state` (encode through deflate) | 0.702637 | 25,166,748 |
| Inflate only, discarding the output | 0.148487 | 227,558,944 |
| `restore_state` (inflate and decode) | 2.298296 | - |

- On save, compression costs about 0.42 s at this size, a 9.0:1 ratio. The saved bytes are identical after a
  restore and save.
- On restore, inflating costs about 0.15 s of the 2.30 s; the rest is decoding and rebuilding indexes.
- The save's own transient is 111,462,520 bytes at sequence 9 and 149,949,706 at 50,000. The raw format's save at
  sequence 9 added 549,299,334 bytes: its 181,326,431-byte buffer and its growth.
- At 50,000 capsules the cost is shown by the per-call totals of the lead's uncapped run, not by a separate split:
  each call's time includes its compressed save and table commit. Against the raw-format record in
  [results-load-round1-final.json](results-load-round1-final.json) (same world and batches), sequence 12 took
  4.7838 s raw and 3.65-3.67 s compressed, and sequence 13 took 3.4827 s raw and 2.29-2.30 s compressed.
  Compression made the load faster, not slower.

The raw format at sequence 9 on this host also swapped: its call took 24.6 s and peaked at 2,107,730,397 bytes. So
no like-for-like raw timing exists here. The comparison above is with the raw format's windows-host run.
