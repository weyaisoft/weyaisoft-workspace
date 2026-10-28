<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010 -->
# Capsule-store spike S4

This module tests the compiler inside the capsule store's write transaction on Fork build 94.
It stores capsule declarations and locale text, with source-document templates/order and world metadata.
Schemas are embedded at build time. Scoped setting values, overrides, personal state, image emission and
production caller authorization belong to later store work.

The two reducers are:

- `load_world_batch(batch, finish)`: `batch` is JSON `[[source_name, document_text], ...]`.
  Batches stage the generated world. The final batch checks the complete reconstructed world before sealing it.
  An unsuccessful final batch writes nothing from that batch; earlier staging batches remain unavailable to
  `apply_change_set`. Loading a sealed world is refused. Use a fresh database for another fixture.
- `apply_change_set(name, change_set)`: `name` is the source label used in compiler diagnostics;
  `change_set` is the original JSON string. The compiler checks before any writes. A refusal returns its complete
  report JSON as the reducer error, with no table changes. A saving call writes every put, delete and locale entry,
  and advances the world revision in the same Fork transaction. `check_only: true` returns the same verdict with
  no writes or revision increment. Backend errors propagate, so the Fork rolls back earlier writes as well.

The table adapter and native harness call the same Rust functions. They do not mirror compiler rules.
Document reconstruction keeps original source names, capsule-array order and locale declarations, so the
report matches `capc` on the same named world and trial. New standalone capsules and new locale-entry documents
receive stable `stored/...` source names. Capsules and text are stored once; document templates omit those bodies.

## State and the current compiler API

Only declarations, text, document placement, revision and the loading/sealed state carry between calls.
There is no process-global checked session. Every call reads all rows, reconstructs the named JSON documents,
parses the embedded schemas, creates `Session::from_documents`, and calls `Session::check_documents`.
That session rebuilds its baseline checks, dependency closure, ports, provenance and phase caches.
Its trial uses the available stage-one shortcuts; world-wide phases still run in full in this checkout.
It drops all compiler state before the reducer finishes. Resolved setting values are never copied into tables
(decision `capsule_caches`).

ARC-0014 revision 4 calls for summaries maintained in the same transaction. The available public compiler API
cannot serialize, restore or advance a checked session and its summaries. This spike therefore measures the
full reconstruction cost rather than claiming that design is implemented. Before accepting ARC-0014, the compiler
needs a versioned persisted-summary API keyed by world revision, schema set and compiler version, with an atomic
accepted-change update and a full-check fallback. Alternatively the architecture must explicitly accept rebuilding
the entire session under the write lock at the measured cost. The compiler is outside this ticket's edit scope.

## Build and test

From this directory, using the vendored dependencies configured in `../.cargo/config.toml`:

```powershell
cargo test --offline -- --test-threads=1
cargo build --release --target wasm32-unknown-unknown --offline
```

The ordinary tests compare reports with `capc`, check dry runs and refused sets leave every table unchanged,
inject write failures, and exercise a capsule/text commit followed by deletion. The measurement/export tests
are ignored by the ordinary suite. The release artifact is
`target/wasm32-unknown-unknown/release/capsule_store.wasm`; [results](results.md) record its byte count and hash.

From the repository root, run native measurements with the validation Python:

```powershell
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B fork/capsule-store/measure.py fork/capsule-store/results-native-reproduction.json
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B fork/capsule-store/test_probe.py -f
```

Choose a new output filename when reproducing measurements; the driver refuses to overwrite evidence.
The completed continuation's measurements are in `results-native-recheck.json`;
`results-native.json` retains the earlier attempt's observations.
It builds the release native test harness, generates deterministic `cas-s4` worlds, and runs the reducer logic
on 2,000, 10,000 and 50,000 capsules, three accepted and three refused calls each.
The generator's change-ten has `check_only: true`; the saving measurement changes that flag to false.
The refused variant also makes the first `replaces_revision` stale. All other generated data is unchanged.
The report reference is the compiler's native path API with the same named documents and trial.

Each call has a fresh process and freshly loaded, checked tables. Loading and the independent report reference
are outside timing. Reading, checking and writing have separate wall-time and live-heap peaks; whole-call time
also includes cleanup. Live heap counts requested Rust allocations, including retained table rows, but excludes
allocator overhead and stacks. A separate 1 ms RSS sampler covers only the call markers and can miss shorter peaks.
RSS includes native allocator overhead and stacks. Neither is Wasm linear memory or Fork fuel.
Every verified observation is saved before another call starts; a failure stops the run.

## Lead-only local Fork probe

The seat does not run this step. Start the existing local build-94 standalone through its normal operator workflow.
From the repository root, with an unused prefix:

```powershell
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B fork/capsule-store/run-fork.py fork/capsule-store/results-native-recheck.json --server http://127.0.0.1:3000 --prefix capsuleer-s4-check
```

The CLI defaults to `E:/Fork/releases/v2.7.0-caphost-build94-r1/bin/spacetimedb-cli.exe`;
`--cli` can name the operator's build-94 executable explicitly. The script rebuilds offline, records the CLI and
Wasm hashes, and creates a new database per size/run. It refuses existing names and never clears, deletes, restarts
or stops anything. Keep the created databases and results for review.

Publication and log retrieval use that CLI. Reducer calls use its documented HTTP JSON protocol, avoiding
Windows command-line limits for package-sized arguments. Only a loopback HTTP server is accepted.
The script loads one source document per batch, finalizes the world, then calls the refused variant before the
saving variant, so both see revision zero. It compares the refused error body with the entire native report.
Host timer spans use `LogStopwatch`, not a reducer timestamp or unsupported Wasm clock. The final
`memory_size` page count includes the instance's prior high-water mark; Wasm memory cannot shrink.
Host execution-duration and fuel-use response headers are retained without any auth headers.

Each call and its module log records are appended to the same results JSON before validation. Missing spans,
a fuel/memory trap, a different refusal or any other failure stops the script. Native observations remain intact.
Host results are pending until this script runs: native time/RSS cannot establish compliance with the quoted
approximately 60 s CPU/fuel budget and 1 GiB linear memory limit. There is no module-size cap.
