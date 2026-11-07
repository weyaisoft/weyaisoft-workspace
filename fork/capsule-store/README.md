<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010 -->
<!-- trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022 -->
# Capsule-store spike S4

This module tests the compiler inside the capsule store's write transaction. The host probe defaults to Fork build 97.
It stores capsule declarations, locale text, stored setting values (system, shared, personal, locale and
override scopes) and each local profile's person-lifetime state, with source-document templates/order and world
metadata.
Schemas are embedded at build time. Image emission runs after commit; production caller authorization belongs to
later store work.

Accepted load batches check only affected capsules and effective styles against the held session.
Refusals may check the full prefix to preserve capc's diagnostics. Load timings, including the earlier
attempts that exceeded the five-second target, are retained in [results](results.md).

The load and write reducers are:

- `load_world_batch(batch, finish)`: `batch` is JSON
  `{ "sequence": zero_based_index, "total": batch_count, "documents": [[source_name, document_text], ...] }`.
  The native loader plans dependency-complete batches once, outside the module. It preserves source order by
  closing forward dependencies over contiguous ranges, so cycles stay together. Documents remain indivisible;
  4096 capsules is the target batch size, not a limit on a dependency component. A full client-side preflight
  returns capc's report for a refused world before uploading it.
  Each completed batch checks and advances the retained session at revision zero, and commits its rows and
  checkpoint together. Missing/repeated batches and an early `finish` are refused. Only the declared final batch
  sets `finish: true`; sealing performs no whole-world check. Writes stay unavailable until then.
  For oversized wire bodies, send `{ "sequence": index, "total": count, "offset": utf8_byte_offset,
  "text": chunk_of_the_encoded_documents_array, "last": boolean }`. Chunks stage bytes until the complete
  dependency batch can be checked. Wrong offsets, interleaved sequences and incomplete sealing write nothing.
  A refused batch preserves its preceding checked prefix. A sealed world refuses more loads.
  Contrast checks only added/replaced capsules and changed type defaults; a new or changed theme checks
  every applicable part. The work list is private to a trial and is not checkpoint state. The loader avoids
  copying the whole checked cache for rollback: if the post-advance baseline audit refuses, it rebuilds
  the known-good preceding prefix on that rare path.
  Small one-call fixtures may still use `[[source_name, document_text], ...]` with `finish: true`.
- `apply_change_set(name, change_set)`: `name` is the source label used in compiler diagnostics;
  `change_set` is the original JSON string. The compiler checks before any writes. A refusal returns its complete
  report JSON as the reducer error, with no table changes. A saving call writes every put, delete, locale entry,
  stored setting value (`set`) and reset, person-state write (`state`) and reset (`state_reset`), and advances the
  world revision once, in the same Fork transaction. A set's `themes` (ticket 2697) are written in the same
  transaction: a new theme as a document row of its own, a newer version in place of the held theme's row, so the
  next emit carries it.
  `check_only: true` returns the same verdict with no writes or revision increment. Backend errors propagate, so
  the Fork rolls back earlier writes as well.
- `setting_values(capsule, person)` (a procedure): returns every non-personal stored value (system, shared, locale
  and override scopes) plus only that person's own personal values, optionally narrowed to one capsule. A call with
  no person returns no personal values, so no caller reads another profile's personal values (REQ-0022). The native
  harness calls the same Rust function.
- `person_state(profile, capsule)` (a procedure): returns only that local profile's stored person-state rows,
  optionally narrowed to one capsule. A call with no profile returns nothing, and another profile's rows are never
  returned (REQ-0022). The native harness calls the same `person_states(&store, profile, capsule)` function.
- `app_image()` (a procedure): returns the last successfully emitted image as an optional `AppImage` row, with
  `revision` (the world revision it was built from) and `image` (the compiler's UTF-8 output), or no row before
  the first successful emit. `singleton` is always zero. The native harness calls `app_image(&store)`.

## Revision subscriptions

`world_revision` is the only public table. Clients may subscribe to `SELECT * FROM world_revision`
to learn when to re-read the filtered procedures. After the world's load seals it holds exactly one row:
`singleton` (always 0), `world_revision` (the current committed world revision) and `image_revision`
(the revision of the latest successfully emitted app image, or null before the first emit).
Revision 0 is a real image revision, distinct from null. The table must never hold capsule data, setting
values, person state, profile names or text. Every other table, including scheduled jobs, stays private.

Load sealing creates the row in the load transaction. Each accepted saving change set updates its world
revision in the saving transaction; the later image emit updates its image revision in the image transaction.
An image may therefore trail the world, and several saves may coalesce into one emit. Partial loads,
refusals, check_only calls and failed transactions leave the notification unchanged. Checkpoint jobs and
settled image jobs do not rewrite it. Profile-only changes also advance these revision numbers without
publishing the profile or its values. Clients still read values and person state through their filtered procedures.

The `read_world_revision()` procedure and native harness both call `world_revision(&store)` to read this persisted
row. Before load sealing it returns no row. An existing database without the new notification gets its row
on the next saving change or successful pending image emit, retaining the last image's revision.

## App image emission

Sealing the load and each accepted saving change set mark `world.image_pending` and schedule one `image_job`,
in the same transaction as their rows. Partial loads, refused calls and `check_only` calls request no image work.
The job's `emit_app_image` reducer accepts only the database identity and runs in its own transaction after commit.
It calls the same `emit_app_image(&mut store)` function as the native harness, using the compiler's
`Session::emit_documents` on the authoritative documents reconstructed from the store. It does not rely on the
warm write cache or reproduce compiler rules.

The private `latest_app_image` table holds one latest successful image. Pending commits coalesce into one job; when it
runs it reads the newest world revision. The image and clearing the pending flag commit together. An already
current or newer image is never replaced by an older one, and an invocation with no pending work writes nothing.
Image and checkpoint jobs have separate flags, so either may finish first without losing the other's request.

If document reconstruction, compilation or the image write fails, the previous image and its revision remain in
place, and the pending flag remains set. The module records `APP_IMAGE_EMIT_FAILED` with the attempted world
revision and error in the Fork module logs, and returns the error so the Fork rolls back the transaction.
The native helper returns that error; clearing an injected write fault lets the harness retry the same store.
A later accepted saving call ensures a job exists if one is no longer scheduled.

Stored personal values advance the world revision, but app images only point at the personal layer; they do not
embed its values. The app must combine the image with the `setting_values` read path. A personal value alone can
therefore produce identical image bytes at a newer revision; edits to capsule declarations or their text change
the emitted bytes. Person-state writes and resets never change the image: it declares a capsule's state fields, not
any profile's values, and state rows aren't source documents.

The table adapter and native harness call the same Rust functions. They do not mirror compiler rules.
Document reconstruction keeps original source names, capsule-array order and locale declarations, so the
report matches `capc` on the same named world and trial. New standalone capsules and new locale-entry documents
receive source names containing the change label and accepted world revision, matching `Session::advance`.
Capsules and text are stored once in the authoritative rows; document templates omit those bodies.

Stored setting values have their own table, one row per capsule, setting and scope, plus the person for a personal
value or the locale for a locale value; the address is keyed as the compiler's settings check keys it. A row holds
the value's revision and its whole setting-value document. Each value is its own source document, like a standalone
capsule: values loaded with the world keep their source names, and a new address gets `<label>@<revision>.set[i].value`.
The store checks that name against the active source names before writing, because the compiler's advance indexes only
the names it generates; a collision refuses with `R_DOCUMENT_NAME` and writes nothing. A replacement updates its row in
place; a reset removes the row and its source document, so a full-check restart can't bring it back. Two loaded values at
one address refuse the load. The load planner closes a change set's `set` and `reset` entries over the stored values
they address, since those documents declare no id or name. The compiler keeps accepted values in its checked world
and checkpoint, but not in its source documents, and a warm session's diagnostics cite a value by its change-set
entry path, where a full-check restart cites the store's source name. Deleting a capsule that still has stored values
is a compiler refusal, so the store never keeps orphaned rows.

Person-lifetime state (ticket 1624's `state` and `state_reset` entries) has its own `stored_person_state` table, one
row per capsule, field and profile, keyed as the compiler keys its held state, with the value's JSON text and its
revision (the replaced revision plus one, or 1 for a first write). A reset removes the row. State rows are not source
documents, and no world document carries them, so a load adds none (a baseline trial change set with state entries is
checked, not applied). The checkpoint holds the compiler's held rows. A restart that rebuilds the session from rows
(no current checkpoint, or one from another build) checks the documents and then calls
`Session::seed_person_state` with every stored row before any change set is checked, so later revisions and the
compiler's stranded-row rule (deleting a capsule, or putting it without the field, refuses unless the same change set
resets its rows) hold after every kind of restart. A row the rebuilt world no longer accepts refuses the seed, and the
call reports why.

## State and the current compiler API

The module holds one checked compiler session in memory, keyed by the authoritative world revision and,
while loading, the checked source count. A cache ahead of a host-rolled-back prefix is discarded. A warm call
uses `check_change_set`; an accepted saving call prepares row writes, advances the session, and commits the rows,
world metadata and a checkpoint request in one transaction. One scheduled reducer persists the latest session
after commit, coalescing pending revisions. The checkpoint includes the store's separate Cargo.lock. This stores
compiler checking state, not a second implementation of validation or resolved renderer settings.

After a restart, the first call restores the checkpoint. Expected schema and compiler identities come from the
running binary; the catalogue identity and revision come from the checked world record, never from the blob.
A changed lockfile, environment mismatch or damaged blob causes one full check from authoritative rows. Its
fresh checkpoint is persisted after the next accepted write; refused sets and dry runs never alter tables.
The fallback session remains warm in memory even when its first trial is refused.

A failed write discards the advanced memory cache; the next call restores the previous committed state, or
fully checks authoritative rows if the checkpoint predates that state. The revision guard also discards a cache
ahead of the database if the host aborts the reducer transaction. Native
transaction snapshots copy only database state and start with an empty memory cache, matching a restart.
During loading a pending row can hold unfinished batch bytes. Each accepted prefix has a saved checkpoint;
after a restart the next batch restores that prefix. An incompatible loading checkpoint refuses rather than
rechecking the entire prefix in one call. Sealing keeps the last accepted state. Repeated change labels remain safe: new capsule and locale source
names include `@<accepted-world-revision>`. The store tracks source-document count alongside revision so report
counts stay equal to a full compiler check after additions and deletions. After the first saving change, baseline
trial change-set sources are marked inactive, matching `advance` without deleting their historical contents.
Full-check recovery reconstructs only active sources, so it cannot replay those trials at a newer revision.

Source names are unique keys. The compiler constructor, checkpoint save/restore and store loader refuse
duplicates with `R_DOCUMENT_NAME`, naming the source and both zero-based positions. This includes names
in earlier accepted batches; chunk bytes are checked once their batch is complete. Advance checks generated capsule and locale names against
the retained index before changing any source. A collision preserves the checked session and all table rows;
an ordinary database write failure still discards the advanced cache as described above.

Advancing a warm session updates touched source entries, text references and dependency edges. World summaries
refresh the changed capsules and their readers; unchanged label contributions keep their node numbers.
Checkpoint serialization emits those summaries in full-rebuild order. The compiler regression compares saved
bytes and subsequent reports against an independently rebuilt world at 500 and 2,000 capsules.
The source-name index is retained between advances: replacement-only writes leave it untouched, additions index
only appended documents, and deletions update only positions in the shifted suffix without copying its names.

## Build and test

From this directory, using the vendored dependencies configured in `../.cargo/config.toml`:

```powershell
cargo test --offline -- --test-threads=1
cargo build --release --target wasm32-unknown-unknown --offline
```

The ordinary tests compare reports with `capc`, check dry runs and refused sets leave every table unchanged,
inject write failures, and exercise a capsule/text commit followed by deletion. `tests/setting_values.rs` saves,
reads back, resets and restarts stored setting values, and refuses stale replacements. `tests/person_state.rs` does
the same for each profile's person state, reads it back per profile only, and checks stranded rows and the image.
`tests/app_image.rs` checks byte equality with capc, revisions, coalescing and recovery, and
`tests/image_edges.rs` checks request flags, independent checkpoint work, rollback boundaries, failed compilation
and the monotonic revision guard. The measurement/export tests
are ignored by the ordinary suite. The release artifact is
`target/wasm32-unknown-unknown/release/capsule_store.wasm`; [results](results.md) record its byte count and hash.

From the repository root, run native measurements with the validation Python:

```powershell
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B fork/capsule-store/measure.py fork/capsule-store/results-native-reproduction.json
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B fork/capsule-store/measure.py fork/capsule-store/results-load-reproduction.json --load-only
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B fork/capsule-store/test_probe.py -f
```

Choose a new output filename when reproducing measurements; the driver refuses to overwrite evidence.
The load driver records each completed call before continuing, including checkpoint persistence and peak live
Rust heap. It checks 10,000 and 50,000 capsules and stops at the first accepted call taking five seconds or more.
It also measures a refused final batch, checks its report against a full load and verifies unchanged tables
and checkpoint bytes. That rare full-prefix fallback has no five-second target; calls over 60 seconds are
flagged in the record. `--load-refused-only` repeats just those refusal observations.
Planning and independent full equivalence audits run outside the measured calls. The host probe accepts `--capsules N`
for one world size and defaults to `E:/Fork/releases/v2.7.0-stopfast-build97-r1/bin/spacetimedb-cli.exe`
with `--memory-limit-gib 2`. Native timings and heap peaks do not establish Fork fuel or linear-memory use.
`--warm-accepted-only` runs just the three 50,000-capsule warm accepted calls required after a write-path
repair. It records `warm_accepted_complete: true` and `native_complete: false`; this limited result is not
a full matrix or a host-probe input. Omitting the flag retains the full matrix and host-probe workflow.
Round 2 measurements are in `results-native-round2.json`;
`results-native.json` and `results-native-recheck.json` retain earlier observations.
Ticket 721's checked-session attempts and the incremental-advance continuation are recorded in
[results.md](results.md#ticket-721-checked-sessions-2026-10-29). The last complete matrix is in
`results-checked-session-round3-complete.json`; `native_complete: true` marks a completed host-probe input.
Its `source_normalized_sha256` hashes replace CRLF with LF and preserve every other byte, so they can be
compared with Git's committed source blobs. Raw source hashes remain available in `source_sha256`.
The driver checks the normalized hashes again before marking the matrix complete.
Round 4's repaired source is measured in `results-checked-session-round4.json`, limited to three warm
accepted calls at 50,000 capsules. The earlier complete matrix retains its earlier source identity.
For a future host probe of changed source, use the full measurement command above with a fresh filename;
the limited round 4 result deliberately cannot serve as its input.
The interrupted `results-checked-session-round3.json` retains seven earlier observations and is incomplete.
The first complete matrix (`results-checked-session-incremental.json`) and earlier failed observations,
including `results-checked-session-round1.json`, remain as historical evidence. Round 2's retained results
also describe an earlier measured source; use round 3 for the integrated implementation.
It builds the release native test harness, generates deterministic `cas-s4` worlds, and runs the reducer logic
on 2,000, 10,000 and 50,000 capsules, three accepted and three refused calls each.
The generator's change-ten has `check_only: true`; the saving measurement changes that flag to false.
The refused variant also makes the first `replaces_revision` stale. All other generated data is unchanged.
The report reference is the compiler's native path API with the same named documents and trial.

Each observation has a fresh process and freshly loaded, checked tables. A dry run primes the checked session
outside timing. Three warm accepted and refused observations per size reuse it; one restart control for each
outcome discards only that memory cache before timing. Loading and the independent report reference
are outside timing. Checkpoint persistence runs after the call marker and its seconds are recorded separately,
matching the scheduled reducer rather than hiding its cost in the check/write call. Reading/restoring, checking
and writing have separate wall-time and live-heap peaks; whole-call time
also includes cleanup. Live heap counts requested Rust allocations, including retained table rows, but excludes
allocator overhead and stacks. A separate 1 ms RSS sampler covers only the call markers and can miss shorter peaks.
RSS includes native allocator overhead and stacks. Neither is Wasm linear memory or Fork fuel.
Every verified observation is saved before another call starts; a failure stops the run.

## Run CAS against a local store

One command starts a local Fork store loaded with CAS and prints the app address that uses it. From the repository
root, with the validation venv's Python:

```powershell
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B scripts/dev_store.py
```

In order, `scripts/dev_store.py`:
1. starts `E:/Fork/releases/v2.7.0-stopfast-build97-r1-production/bin/spacetimedb-standalone.exe` on
   `127.0.0.1:3299` (`--port`), hidden, with its data in `temp/dev-store/fork` (`--data-dir` moves the whole
   folder) and its token-signing key pair in `temp/dev-store/keys` (`--jwt-pub-key-path` and `--jwt-priv-key-path`;
   the standalone creates the pair the first time), unless something already answers on that port;
2. builds this crate for wasm32 (release, offline) and publishes it to `capsuleer-dev` (`--db`) with the Fork CLI,
   using a CLI config it creates in `temp/dev-store/` for that server and logs in with a token the standalone issues.
   It never reads or writes the operator's CLI config;
3. loads the world: this crate's embedded baseline (the files `build.rs` embeds, in its order) and every JSON file
   in `packages/cas/frame/`, sorted, through `load_world_batch`, planned by `run-fork.py`'s `ordered_load_requests`;
4. waits for the scheduled image emit, checks `app_image` returns an image, and prints
   `http://127.0.0.1:5173/?store=http://127.0.0.1:3299&db=capsuleer-dev&profile=owner` (`--profile`, a Token). Run
   `npm run dev` in `app/` and open it.

A second run reads the actual stored CAS capsules and text using the owner's isolated CLI login and compares
them with `packages/cas/frame/`. It puts new or changed capsules, deletes removed package capsules, and puts
changed or new text in one `apply_change_set`. Other source packages are untouched. It ignores formatting and
revision-only differences, supplies the next stored capsule revision when needed (reporting the adjustment),
and reports put, deleted and unchanged counts. Text has no deletion operation in the change-set contract:
removed text entries are retained and the text deletion count is zero. No differences means no writes.
Saved setting values and all profiles' person state are never reset by the script. It reports affected saved
setting addresses (capsule, setting and scope), leaving the store to accept or refuse them. A refusal prints
the store's reason, saves none of the set, and still opens the app against the existing world. An accepted
refresh waits for the new image before printing the address. The live old-store check is skill `capsuleer-build` step 5, on a copy of the store.
`--reset` publishes over its own database with the data cleared and loads it again; a new `--db` starts another. It
refuses to publish over, or reset, a database it didn't create: it records each database it publishes, with its
identity, in `temp/dev-store/dev-store.json`. A standalone it starts is recorded by PID and OS creation time.
`--stop` terminates it only when both still match, regardless of whether its port answers. On Windows, the check
and termination use the same process handle. Missing processes, reused PIDs and older records without a creation
time are forgotten without a signal; a standalone it found running is left alone. If the recorded standalone matches
but can't be stopped, `--stop` says so, keeps the record and exits with an error, so it can be tried again.

Every child process starts hidden. The standalone's, cargo's and the CLI's output goes to `standalone.log`,
`build.log` and `cli.log` in `temp/dev-store/`, and the CLI config with the login token and the standalone's key pair
stay there; nothing prints a token or a key. `--standalone` and `--cli` select other executables. `scripts/tests/test_dev_store.py` tests the script
against a fake host; the live run is skill `capsuleer-build` step 5. If a run reports `InvalidSignature`, the saved
login belongs to a server whose data was replaced: delete `temp/dev-store/cli-<port>.toml` and run it again.

## Local Fork probe

Run by hand. Use the existing local build-97 standalone through its normal operator workflow.
From the repository root, with an unused prefix:

```powershell
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B fork/capsule-store/run-fork.py fork/capsule-store/results-load-reproduction.json --capsules 50000 --server http://127.0.0.1:3299 --prefix capsuleer-s4-check --config-path temp/s4-login/cli.toml
```

The CLI defaults to `E:/Fork/releases/v2.7.0-stopfast-build97-r1/bin/spacetimedb-cli.exe`;
`--cli` selects another executable.
The required `--config-path` must contain a login token issued by the selected standalone. Prepare a separate
CLI configuration for that server through its normal login workflow. The script uses a disposable copy for every
CLI call, including version, publish and logs, and leaves the supplied file and the operator's normal config intact.
Never commit that login file or include it in results. An old server's saved login can fail with InvalidSignature.

Build 95 defaults to `--memory-limit-gib 2`. A build-94 control requires its executable with
`--cli <path-to-build94-cli> --memory-limit-gib 1` and a fresh database prefix. The results retain the executable hash,
version and selected limit; the script reports comparisons with both memory limits. This flag records the host's
limit and does not raise it. The approximately 60 s CPU/fuel budget is unchanged.

The script rebuilds offline, records the CLI and
Wasm hashes, and creates a new database per size/run. It refuses existing names and never clears, deletes, restarts
or stops anything. Keep the created databases and results for review.

Publication and log retrieval use that CLI. Reducer calls use its documented HTTP JSON protocol, avoiding
Windows command-line limits for package-sized arguments. Only a loopback HTTP server is accepted.
Load requests are bounded to 512 KiB of encoded HTTP JSON by default, including both layers of escaping.
`--max-load-bytes` can select a smaller body limit for a differently configured server. Large sources are chunked
without changing names, order, content or reconstructed compiler inputs. The script finalizes the world, then calls the refused variant before the
saving variant, so both see revision zero. It compares the refused error body with the entire native report.
Host timer spans use `LogStopwatch`, not a reducer timestamp or unsupported Wasm clock. The final
`memory_size` page count includes the instance's prior high-water mark; Wasm memory cannot shrink.
Host execution-duration and fuel-use response headers are retained without any auth headers.

Each call and its module log records are appended to the same results JSON before validation. Missing spans,
a fuel/memory trap, a different refusal or any other failure stops the script. Native observations remain intact.
Host results are pending until this script runs: native time/RSS cannot establish compliance with the quoted
approximately 60 s CPU/fuel budget and 1 GiB linear memory limit. There is no module-size cap.
