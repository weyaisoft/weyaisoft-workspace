<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 REQ-0026 ARC-0014 IMP-0010 -->
<!-- trace: BRN-0008 BRN-0009 BRN-0017 BRN-0020 BRN-0022 BRN-0026 BRN-0028 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 REQ-0022 -->
# Capsule store

The capsule store keeps the world and checks every write with the capsule compiler inside the write's transaction.
It stores capsule declarations, locale text, stored setting values (system, shared, personal, locale and override
scopes), each local profile's person-lifetime state and lasting values, with source-document templates and order,
world metadata, the change-set log, live-state history and effect requests. Schemas are embedded at build time.

This crate is the store's logic. It runs on a self-hosted Convex backend: `app/convex/` holds the Convex functions,
and each one runs this crate, built for wasm32 (`src/abi.rs`), inside its query or mutation. The compiler in the wasm is
the only judge of every write; the TypeScript only moves rows.

## How a call runs

A function reads the tables its call needs (`app/convex/tables.ts` `NEEDS`) and passes them, with the call's named
arguments and the time, to the module as JSON (`src/snapshot.rs`). The module runs the call on those rows
(`Snapshot`, a `MemoryStore` that stops the call if it reaches for a table it wasn't given) and answers with its
result and the writes it made, in order. The function makes the writes in the same transaction. A refusal throws a
`ConvexError` whose data is the store's reason (a compiler report's JSON for a refused change set), and Convex keeps
none of the call's writes. Each call gets a fresh wasm instance, so no call sees another's memory: the checked session
is restored from the checkpoint row each call, or rebuilt from the rows when the checkpoint is behind the world.

Text larger than 512 KiB (a document template, the app image, the checkpoint, a logged change set) is kept in
`chunk` rows of at most 256K UTF-16 units, never splitting a surrogate pair, because a Convex document holds at most
1 MiB (a compiled limit, not a setting). The functions read it back whole.

The store's entry points, each a Convex mutation or query with the same arguments by name:

- Mutations: `apply_change_set(name, change_set)`, `apply_command(name, change_set, profile, requests)`,
  `undo_change_set(revision, profile)`, `rollback_capsules(revision, capsules, change_set)`,
  `record_live_state(profile, capsule, record, retention, fresh)`, `settle_request(id, profile, state, reason)`,
  `load_world_batch(batch, finish)` and `adopt_shipped_core()`; and the branches' (below): `branch_open(profile,
  maker?)`, `branch_apply(branch, name, change_set)`, `branch_undo(branch, revision, profile, maker?)`,
  `promote_branch(branch, profile, changes)` and `discard_branch(branch, profile, maker?)`.
- Queries: `rollback_plan`, `history`, `setting_values`, `setting_values_as_of`, `setting_values_as_of_time`,
  `image_as_of`, `person_state`, `lasting`, `live_history_as_of`, `effect_requests`, `client_world`, the branches'
  `branches`, `read_branch_revision(branch)`, `branch_read(branch, op, args)` and `branch_diff(branch, locale, person)`,
  and the row reads `app_image`, `read_world_revision` and `read_store_audit`.
- Every mutation and query above but `read_world_revision`, which holds the revisions only, also takes `key`, the
  store's access key, and refuses a call without it or with another: Convex answers a call from any web page (its CORS
  allows every origin, with no setting to narrow it). `scripts/dev_store.py` derives the key from the admin key, sets
  it on the deployment as `CAS_STORE_KEY` on every start and sends it with its own calls; `scripts/cas.py` gives it
  to the app as `VITE_CAS_STORE_KEY`. It is never printed.
- Internal, callable only with the admin key: `owner_tables` (the world's rows, for `scripts/dev_store.py`'s
  refresh), `run_jobs` and `kick_jobs` (the scheduled work, below).

`load_world_batch(batch, finish)`: `batch` is JSON
`{ "sequence": zero_based_index, "total": batch_count, "documents": [[source_name, document_text], ...] }`.
Documents remain indivisible. Each completed batch checks and advances the session at revision zero and commits its
rows and checkpoint together. Missing or repeated batches and an early `finish` are refused. Only the declared final
batch sets `finish: true`; writes stay unavailable until then. For a batch larger than one request, send
`{ "sequence": index, "total": count, "offset": utf8_byte_offset, "text": chunk_of_the_encoded_documents_array,
"last": boolean }`. Chunks stage bytes in a pending document row until the complete batch can be checked. Wrong
offsets, interleaved sequences and incomplete sealing write nothing. A refused batch keeps its checked prefix. A
sealed world refuses more loads. The CAS world loads in one request.

`apply_change_set(name, change_set)`: `name` is the source label used in compiler diagnostics; `change_set` is the
original JSON string. The compiler checks before any writes. A refusal gives its complete report JSON, with no table
changes. A saving call writes every put, delete, locale entry, stored setting value (`set`) and reset, person-state
write (`state`) and reset (`state_reset`), themes and catalogue steps, logs the change set, and advances the world
revision once, all in one transaction. `check_only: true` returns the same verdict with no writes.

### Branches of the world (REQ-0015)

A branch (`src/branch.rs`, the `branch` table) is a run of change sets held apart from the shared world: who made it,
the shared revision it began at, and its change sets in order. Nothing models the world a second time: the world as a
branch has it is the shared world now with the branch's change sets replayed on a copy of its rows (`branch_world`),
each rebased on the copy's revision and checked by the compiler as any change set is. The shared world is never written
by a branch until a person promotes it.

- `branch_open` opens a branch for a person (by profile) or an agent (`maker: "agent"`) at the shared revision now.
- `branch_apply` checks a change set against the branch's world (its `base_world_revision` is the branch's revision,
  `read_branch_revision`) and keeps it on the branch when accepted; only the branch's maker, as the change set's
  `made_by` says, changes it. `branch_undo` undoes a change on the branch as `undo_change_set` would, keeping the undo
  on the branch, so a branch's revisions only rise.
- `branch_read(branch, op, args)` answers the shared world's reads (`app_image`, emitted from the branch's rows;
  `setting_values`, `client_world`, `history`, the branch's changes over the shared world's; `person_state`, `lasting`)
  for the branch's world. `branch_diff` gives what the branch changes against the shared world now: each capsule made,
  changed (the fields and own setting values that differ) or deleted, each stored value set, changed or removed that
  the reader may read (a secret's never), each theme added or changed, and each text entry added or changed, titled in
  the locale.
- `promote_branch` is a person's only. `changes` is how many change sets the branch held in the diff the person was
  shown; a branch holding another number is refused, with nothing written. It checks the branch again against the
  shared world, then applies each change set through `apply_change_set`, in order, each a revision of its own in
  History with its maker, so each is undoable like any other; then the branch is dropped. `discard_branch` drops a
  branch; its maker discards it, and a person an agent's. Neither writes anything else.
- A branch whose base moved is checked again every time it is read, written or promoted: a capsule, stored value or
  text entry the branch touches that a change set saved since the branch began also touched is a conflict, refused
  (`R_BRANCH_CONFLICT`) naming each capsule and the revision that changed it; a change that no longer fits for another
  reason is refused with the compiler's reasons led by which change it was (`R_BRANCH_REPLAY`). A refusal writes
  nothing. `tests/branches.rs` proves each, and `app/convex/store.test.ts` that Convex keeps exactly the module's rows.

`setting_values(capsule, person)` returns every non-personal stored value plus only that person's own personal values,
optionally narrowed to one capsule. A call with no person returns no personal values (REQ-0022).
`person_state(profile, capsule)` returns only that profile's rows. `app_image()` returns the last emitted image row,
or null before the first emit.

## Revision subscriptions

The app subscribes to one query, `read_world_revision`, over the Convex client's WebSocket; Convex sends its row again
whenever it changes. After the load seals it holds exactly one row: `singleton` (always 0), `world_revision` (the
current committed world revision) and `image_revision` (the revision of the latest emitted app image, or null before
the first emit), and `image_changed` once an image is emitted (the revision whose emit last changed the image's text,
apart from the world revision the image names, #1118). It never holds capsule data, setting values, person state, profile names or text; clients read those
through the filtered queries.

The load's sealing transaction creates the row. Each accepted saving change set updates its world revision; the
later image emit updates its image revision, and moves `image_changed` only when the image's text changed, so a save of
values alone doesn't make a reader read the whole image again. An image may trail the world, and several saves may coalesce into one
emit. Partial loads, refusals and check-only calls leave the row unchanged.

## Scheduled work

A commit that needs a checkpoint, an app image or an audit adds a `job` row of that kind, one per kind waiting, so
pending revisions coalesce. One runner, `run_jobs`, works through them one at a time, each in a `run_job` transaction:
a waiting image first, since the app shows a change to a capsule only once its image arrives (issue 897), then the
others oldest first. Two at once would only fail each other's transactions, and no job reads what another writes. It
runs `persist_checked_state`, `emit_app_image` or `audit_store` as the module says, makes its writes, deletes the row,
and schedules itself again while rows remain. A run that asks for its own kind
again keeps its row at the back of the queue. A run the store refuses, or whose module call fails, logs
`CHECKPOINT_FAILED`, `APP_IMAGE_EMIT_FAILED` or `STORE_AUDIT_FAILED` with the revision and reason, writes nothing and
ends its job; the next commit that needs one adds it again. A failed audit logs `STORE_AUDIT_FAILED` with its report.

A run that loses its transaction to other commits on every retry, or whose writes break a Convex limit, keeps its
row, logs `STORE_JOB_RUN_FAILED` and is tried once more at once; after a second failure the row waits with no runner.
`kick_jobs` starts a runner when rows wait and none is pending or running; a Convex cron
(`app/convex/crons.ts`) calls it every minute, and `scripts/dev_store.py` calls it on every start.

The image emit uses the compiler's `Session::emit_documents` on the documents reconstructed from the rows. An already
current or newer image is never replaced by an older one. App images point at the personal layer without embedding its
values, so the app combines the image with `setting_values`.

Stored setting values have their own table, one row per capsule, setting and scope, plus the person for a personal
value or the locale for a locale value. Each value is its own source document; a new address gets
`<label>@<revision>.set[i].value`, checked against the active source names (`R_DOCUMENT_NAME`). A reset removes the
row and its source document. Deleting a capsule that still has stored values is a compiler refusal, so the store never
keeps orphaned rows. Person-lifetime state has its own table, one row per capsule, field and profile; a session rebuilt
from rows seeds every stored row before any change set is checked, so the compiler's stranded-row rule holds after a
rebuild.

## Limits

Convex's defaults stop the store: a call runs the compiler over the whole world in wasm, which takes longer than the
default 1 s and more memory than the default 64 MiB. `scripts/dev_store.py` starts the backend with the limits below
(`KNOBS`, read by the backend's `crates/common/src/knobs.rs` from its environment). They were set from the CAS world
(238 documents, 667 capsules, 1,696 text entries), measured on 2026-11-13 on this repository's Windows PC with the
pinned backend: a fresh load, 20 saves made one after another, an undo, a rollback plan, every read query and the
jobs they scheduled, read from the backend's function log (time, read and write sizes, documents) and the
`STORE_CALL` line each store call logs (wasm memory).

| Call | Time | Read | Written | Wasm memory |
|---|---|---|---|---|
| `load_world_batch` (the whole world, 1.31 MB of arguments) | 1.15 s | | 2.35 MB, 2,615 documents | 43.8 MB |
| `apply_change_set`, with a stale checkpoint | 0.71 s | 2.08 MB, 2,638 documents | 0.02 MB | 42.9 MB |
| `emit_app_image` job | 1.22 s | 14.16 MB, 2,678 documents | 4.34 MB | 99.8 MB |
| `persist_checked_state` job | 0.66 s | 3.89 MB | 0.91 MB | 41.6 MB |
| `audit_store` job | 0.52 s | 1.13 MB | | 39.6 MB |
| `image_as_of` (returns 4.94 MB) | 1.00 s | 1.14 MB | | 86.3 MB |
| `app_image` (returns 4.94 MB) | 0.06 s | 4.34 MB | | |

Every call also passed with the JS heap at its 64 MiB default.

| Setting | Default | Set | Why |
|---|---|---|---|
| `DATABASE_UDF_USER_TIMEOUT_SECONDS` | 1 | 20 | The longest call took 1.22 s. |
| `ISOLATE_MAX_ARRAY_BUFFER_TOTAL_SIZE` | 64 MiB | 512 MiB | The module's memory reaches 99.8 MB. |
| `ISOLATE_MAX_USER_HEAP_SIZE` | 64 MiB | 256 MiB | Every call fits the default; four times it leaves room. |
| `TRANSACTION_MAX_READ_SIZE_BYTES` | 16 MiB | 128 MiB | The emit reads 14.2 MB; history, undo and rollback read the whole log, which grows with every save. |
| `TRANSACTION_MAX_READ_SIZE_ROWS` | 32,000 | 200,000 | 2,678 rows today; the log adds a row per save. |
| `TRANSACTION_MAX_READ_SET_INTERVALS` | 4,096 | 32,768 | The load looks up each of about 2,600 keys before inserting it. |
| `TRANSACTION_MAX_USER_WRITE_SIZE_BYTES` | 16 MiB | 64 MiB | The emit writes 4.3 MB and the load 2.35 MB. |
| `MAX_BYTES_WRITTEN_PER_SECOND` | 4 MiB | 64 MiB | One emit writes 4.3 MB; with the default, emits and the writes beside them were refused with HTTP 429. |
| `UDF_EXECUTOR_OCC_MAX_RETRIES` | 4 | 16 | A job conflicts with saves committed while it runs, and is retried. |

`FUNCTION_MAX_ARGS_SIZE` (16 MiB; the load sends at most `LOAD_BYTES`, 4 MiB), `FUNCTION_MAX_RESULT_SIZE` (16 MiB; the
largest reply is 4.94 MB) and `TRANSACTION_MAX_NUM_USER_WRITES` (16,000; the load writes 2,615) stay at their
defaults. The backend listens on 127.0.0.1 only.

## Build and test

From the repository root, using the vendored dependencies:

```powershell
cargo test --offline -p capsule-store
cargo build --release --offline --target wasm32-unknown-unknown -p capsule-store
cd app; npm test -- --project convex
```

The Rust tests run the store's logic natively on `MemoryStore`: they compare reports with `capc`, check that dry runs
and refused sets leave every table unchanged, and cover each entry point, the jobs, restarts from the checkpoint and
from rows, and the edges of the image and checkpoint work. `app/convex/store.test.ts` runs the Convex functions in
convex-test's backend with the release module on the CAS world: every write's rows equal the module's tables after
it, a refusal keeps nothing, each entry point answers, a failing job ends logged, big text survives chunking, and only
the revision notice and the module's answers are public. The release artifact is
`target/wasm32-unknown-unknown/release/capsule_store.wasm`.

The measurements of the store on its earlier host, and the probes that took them, are in this repository's history
under `fork/capsule-store/` (removed by ticket 563).

## Run CAS against a local store

`scripts/cas.py` starts the store and the app together (`app/README.md`). For the store alone, from the repository
root with the validation venv's Python:

```powershell
temp/traceability-venv/Scripts/python.exe -B scripts/dev_store.py
```

In order, `scripts/dev_store.py`:
1. fetches the pinned self-hosted Convex backend (`BACKEND_URL`, checked against `BACKEND_SHA256`) into
   `temp/convex-backend/<tag>/` the first time;
2. starts it hidden on `127.0.0.1:3299` (`--port`; its HTTP actions take the next port), with the store's data in
   `temp/dev-store/capsuleer-dev/` (`--data-dir`, `--db`) and the limits above, unless this script's own backend for
   that store already answers there;
3. builds this crate for wasm32 (release, offline) and deploys `app/convex/` with the Convex CLI, pointed at the backend
   by its self-hosted URL and admin key;
4. loads the world: this crate's embedded baseline (the files `build.rs` embeds, in its order) and every JSON file in
   `packages/cas/frame/`, sorted, through `load_world_batch`;
5. waits for the scheduled image emit, checks `app_image` returns an image, and prints
   `http://127.0.0.1:5173/?store=http://127.0.0.1:3299&db=capsuleer-dev&profile=owner` (`--profile`, a Token). Open
   it after starting the app with `scripts/cas.py --data-dir temp/dev-store`, which gives the app the store's access
   key.

Each store has its own instance secret, made by the script, and the admin key the backend's `keygen` derives from it,
both kept in the store's folder under `temp/` (ignored by Git) and never printed. The key reaches the CLI in its
environment and the admin-only functions in a request header; the secret is the backend's own argument.

A second run deploys again (which keeps every row) and refreshes CAS: it reads the world's rows with `owner_tables`
and compares them with `packages/cas/frame/`. It puts new or changed capsules, deletes removed package capsules, and
puts changed or new text in one `apply_change_set`. Other source packages are untouched. It ignores formatting and
revision-only differences, supplies the next stored capsule revision when needed (reporting the adjustment), and
reports put, deleted and unchanged counts. No differences means no writes. Before that, a newer shipped core is
adopted (`adopt_shipped_core`), the setting catalogue is stepped one released version at a time, and missing or older
shipped themes come in, each as its own checked set. Saved setting values and all profiles' person state are never
reset. A refusal prints the store's reason, saves none of the set, and still opens the app against the existing world.
An accepted refresh waits for the new image before printing the address.

`--reset` stops its backend and clears its own store, then loads it again; a store left half loaded is cleared the
same way. A new `--db` starts another store, stopping this script's backend for the first (its data stays). It
refuses a port something it didn't start answers on. A backend it starts is recorded by PID and OS creation time in
`temp/dev-store/dev-store.json`. `--stop` terminates it only when both still match, regardless of whether its port
answers; on Windows the check and termination use the same process handle. Missing processes, reused PIDs and
records without a creation time are forgotten without a signal. If the recorded backend matches but can't be stopped,
`--stop` says so, keeps the record and exits with an error.

Every child process starts hidden. The backend's, cargo's and the CLI's output goes to `backend.log` (in the store's
folder), `build.log` and `deploy.log` in `temp/dev-store/`. `scripts/tests/test_dev_store.py` and
`scripts/tests/test_dev_store_refresh.py` test the script against a fake host.
