<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010 -->
# S4 measurements and architecture finding

These are native observations from the table-backed reducer logic, with the compiler unchanged.
The local Fork run is pending at the seat handoff. Append its observations to
[results-native-recheck.json](results-native-recheck.json) with [run-fork.py](run-fork.py); the raw file retains both environments.
The earlier attempt's observations remain in [results-native.json](results-native.json).

Base checkout: `8bc5c534a77ad39f17edc2709a789a4579d83b0f`, with this ticket's uncommitted sources identified by hashes in the JSON.
Host: `windows-host`; native runs started `2026-10-28T17:18:40Z`. Rust compiler identity, source/input hashes and the
native harness hash are recorded there. The release Wasm module built offline to wasm32-unknown-unknown:
**1,726,864 bytes**, SHA-256 `9dd5a7c4d19dbe8edc21dc7d6f38643d2738babbc86c44224d6b3934b10e0f43`. There is no module-size cap in the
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
| 2,000 | accepted | 0.028727 | 0.697564 | 0.000040 | 0.758647 |
| 2,000 | refused | 0.030806 | 0.659687 | skipped | 0.718889 |
| 10,000 | accepted | 0.139903 | 3.623208 | 0.000050 | 3.950786 |
| 10,000 | refused | 0.142046 | 3.160991 | skipped | 3.455777 |
| 50,000 | accepted | 0.674709 | 16.325661 | 0.000048 | 17.784830 |
| 50,000 | refused | 0.790635 | 18.506207 | skipped | 20.239521 |

Memory in MiB (1 MiB = 1,048,576 bytes). Read/check/write columns are peak live Rust heap allocations, including
the retained table baseline, excluding allocator overhead and stacks. The last column is the call-only sampled
peak resident set, including native allocator overhead and stacks, at a 1 ms sampling interval. Shorter RSS peaks
can be missed. A refused call never enters the write phase. Each value is the median of three per-call peaks.

| Capsules | Outcome | Read heap | Check heap | Write heap | Sampled RSS |
|---:|---|---:|---:|---:|---:|
| 2,000 | accepted | 18.7 | 75.4 | 55.7 | 95.8 |
| 2,000 | refused | 18.7 | 73.8 | skipped | 94.1 |
| 10,000 | accepted | 85.6 | 340.4 | 254.5 | 397.3 |
| 10,000 | refused | 85.6 | 333.9 | skipped | 390.6 |
| 50,000 | accepted | 420.3 | 1685.2 | 1247.6 | 1917.5 |
| 50,000 | refused | 420.3 | 1633.3 | skipped | 1868.3 |

## Limits and decision for ARC-0014

The owner's answer to shared item 1, quoted in ticket 550 and the Fork's low-latency guide, gives approximately
60 s CPU/fuel per reducer call, 1 GiB linear memory per instance, and no module-size cap. Fuel or memory exhaustion
aborts the call and its transaction. Native wall time is not host fuel, and native heap/RSS is not Wasm linear memory.

| Capsules | Native comparison with the quoted numbers | Does the Fork call fit? |
|---:|---|---|
| 2,000 | Both workloads have median wall time below 60 s and sampled RSS below 1 GiB. | Unknown: the lead must run the build-94 probe. |
| 10,000 | Both workloads have median wall time below 60 s and sampled RSS below 1 GiB. | Unknown: the lead must run the build-94 probe. |
| 50,000 | Both workloads have median wall time below 60 s; both native requested heap and sampled RSS exceed 1 GiB. | Unproven, with a memory concern requiring a host measurement. Native memory alone cannot establish a Wasm failure. |

**Do not accept ARC-0014 as proven by these native results.** Its revision-4 design needs a compiler API that
exports/restores checked summaries and advances them with an accepted change in the same transaction. That API
must bind summaries to world revision, schemas and compiler version, invalidate them when those differ, and retain
a full-check fallback. This checkout exposes no such API; the spike therefore rebuilds the checked session from
all rows on every call. At 50,000 capsules that puts seconds of full-world reconstruction and checking under the
single writer lock. Even passing the host fuel limit would not make that the short incremental reducer the Fork
guide calls for.

Persisted state is capsules, locale entries, original document placement/templates, world revision and the sealed
loading state. The schema set is compiled into the module. Parsed schemas, documents, dependency closure, ports,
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
