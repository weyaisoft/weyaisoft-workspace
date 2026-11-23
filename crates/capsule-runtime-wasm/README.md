<!-- trace: ARC-0013 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 IMP-0011 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0024 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 -->
# The runtime as WebAssembly

This crate exposes `capsule-runtime` through a plain C ABI. It builds as both a `cdylib` for
`wasm32-unknown-unknown` and an `rlib` for native ABI tests. The wrapper reads no files, starts no
processes and adds no third-party dependency. The WASM module imports nothing; the host supplies
the app image and all recorded inputs.

From the repository root, with Rust's `wasm32-unknown-unknown` target installed and Node available:

```sh
cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline
cargo test --offline -p capsule-runtime-wasm
node crates/capsule-runtime-wasm/harness.mjs
```

The module is `target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm`.
The spec gates can also be run together with `node crates/capsule-runtime-wasm/tests/acceptance.mjs`.
For the repository gates, set `CAPSULEER_PYTHON` to the traceability environment's Python if it is
outside this checkout. Those gates run `cargo test --offline` and the traceability validator.

## Buffers

Use the compiler WASM crate's ownership pattern:

1. `capr_alloc(len) -> ptr` reserves a request. Write its UTF-8 JSON bytes there.
2. `capr_call(ptr, len) -> result` returns an independently owned result buffer.
3. `capr_free(ptr, len)` frees the request using its original pointer and length.
4. Read the result, then call `capr_free_result(result)` once.

A result is `[length: u32 little-endian][status: u8][UTF-8 JSON]`. Length counts status and payload,
excluding the four-byte length header. Every payload is one JSON object. Status is:

- `0`: a result, including a run that ended with a coded `failure`.
- `1`: a runtime refusal, `{code, reason}`, preserving the runtime's code and message.
- `2`: malformed request, `{code: "R_REQUEST", reason}`.

Request and result buffers do not own sessions. They can be freed in any order without resetting
session state. Pointers and lengths must follow the C contract: readable allocated request bytes,
unaltered result headers, matching frees and no double frees. After a WASM call, reacquire views of
`memory.buffer` because the module may have grown its memory.

## Session calls

Each request has an `op`. `open` takes the image as a JSON object, such as the contents of
`app/cas-image.json`, and a locale string:

```json
{"op":"open","image":{},"locale":"en-GB"}
```

Replace `{}` with the complete app image; an empty image is refused. Success returns
`{session: id, left_out: {capsule: {code, reason}}, kept_refused: [...]}`: `session` is a positive JavaScript-safe integer, and `left_out`
names each capsule loading left out (a malformed capsule, or a program, script or machine that uses one) with why;
the rest of the image runs.

`open` also takes an optional `kept` list: the session, device, person and world values the host kept from an earlier
session, as `[{variable, instance?, value}]` (decision `variable_lifetimes`). `instance` names a machine instance
for a machine's own variable and is left out, or null, otherwise; `value` is the raw value. The runtime refuses an
entry for a capsule that isn't a variable, a variable whose lifetime is run, a value of the wrong type, or
an instance on a variable that isn't a machine's. Such an entry is usually stale (a newer image dropped the
variable or changed its type or lifetime), so the session opens without it and the reply's `kept_refused` lists it as
`{variable, instance, code, reason}` for the host to forget. A malformed entry, or a second entry for the same
variable and instance, is the host's mistake and refuses the whole `open`. Later calls carry that `session`:

| op | Other fields | Result |
| --- | --- | --- |
| `start_machine` | `machine`, optional string `instance`, optional `inputs` | `MachineRun` |
| `machine_event` | `machine`, `event`, optional string `instance`, optional `inputs` | `MachineRun` |
| `run` | `script`, `trigger`, optional `inputs` | `ScriptRun` |
| `evaluate` | `program`, optional `inputs` | `Evaluation::to_json()` |
| `keep` | `kept`, as `open` takes it | `{kept_refused, lasting}`: the session's lasting values become exactly these - they replace what earlier runs left, and a value not given goes back to its declared value - as after the host replays machines to the states they had on screen, or when a store reset or refusal drops one |
| `inspect` | none | `{shared: {id: Runtime}, machines: {id: {state?, variables?, instances?: {instance: {state, variables}}}}, lasting}` |
| `close` | none | `{closed: id}` |

Machine and script results use their Rust structs' field names, including effects, emits and
failures. Runtime values use `Runtime::to_json()`. Port values use `capsule#port` keys, as evaluation
results do. Script compensation failures are `[step, Runtime]` pairs. Inspection includes only
started machines and committed shared variables. Machines' local variables stay with their instance.

Machine and script results, and `inspect`, also carry `lasting`: every session, device, person and world value the session now
holds, as `[{variable, instance, lifetime, value}]` sorted by variable then instance, with `instance` null outside a
machine. A host keeps these by lifetime (session values in page memory, for the session
that replaces this one while the app runs; device values on the device, person values per profile, world values
for everyone) and passes them back in `kept` when it next opens a session. A run that fails commits none, and a
write to a run-lifetime shared variable is dropped when the run ends, so it raises no `state.changed`.

Omitting `instance` selects the machine's default instance and preserves the original result and inspection
shape: `machines[id] = {state, variables}`. Named instances appear under `machines[id].instances[instance]`,
each with its own `{state, variables}`. A machine with only named instances has no default `state` or
`variables`; one with only the default instance has no `instances` key. An empty string is a named instance,
distinct from the default. Other non-string instance values, including null, are malformed requests.
Only the two machine operations accept `instance`.

Each (machine, instance) pair starts once and keeps its state, local variables and stateful rule history apart.
An event to an unstarted pair is refused with `R_MACHINE`. Every start or event has the existing run budgets;
all instances use the same session's shared variables, recorded inputs, clock and run machinery. A failed run
rolls back that instance's state and local writes and commits no shared write. MachineRun results retain their
original fields; the request selects the instance.

Each session retains its own loaded image and runtime state. `close` releases both and invalidates
the handle; handles are never reused. Dropping a WASM instance releases all its sessions. Native
callers must keep calls for a session on the same thread: the registry belongs to the calling thread.

## Recorded inputs

Omitted `inputs` means `Inputs::new()`. An input object may contain:

| Field | Shape | Rust builder |
| --- | --- | --- |
| `at` | integer milliseconds since epoch | `at` |
| `clock` | array of integer milliseconds | `clock` |
| `events` | `[{event, at, payload: object}]` | `recorded_event` |
| `completions` | `[{step, at, outputs: object}]` | `effect_completed` |
| `ports` | `[[capsule, port, JSON]]` | `json` |
| `values` | `[[capsule, port, Runtime JSON]]` | `value` |
| `state` | `[[capsule, field, JSON]]` | `state` |
| `stored` | `[[store, capsule, setting, JSON]]` | `stored` |

`ports` carries ordinary data, even when that data looks like a Runtime wrapper. `values` explicitly
uses `{state: "known", value: JSON}`, `{state: "unknown", reason}` or
`{state: "error", code, reason}`. Known values are parsed with the resolved port's value type through
the runtime's `Value::parse`; malformed known values become `parse_failed` values. Unknown and error
values cross the runtime's existing validation boundary. The wrapper does not reproduce operation,
time, budget, event or completion rules. If both `ports` and `values` supply a port, `values` wins;
repeated entries within a list use the last entry, matching the Rust builders.

Unknown fields, wrong JSON shapes and missing required fields are malformed requests. Invalid images,
missing runtime targets and invalid recorded clocks are runtime refusals. Parsing finishes before
an operation runs, so malformed input cannot partially change a session.

## Coverage

The unchanged spec's `tests/abi.rs` calls the exported entry points natively, comparing results with
`Session`. The Node harness instantiates the module with no imports and checks the CAS bar's
hidden/visible/hidden sequence, script and program calls, refusals, malformed bytes and session
isolation. Neither uses union or ranges branches. `tests/edges.rs` covers malformed input fields,
state input parity and closing sessions.

## Measurement

A module built with the `measure` feature (the runtime's, `crates/capsule-runtime/README.md`,
Measurement) also takes `"past_ceilings": true` on `open` (`Image::load_past_ceilings`) and
`"unbudgeted": true` in `inputs` (no step, time, value or memory budget), and its `evaluate` and
`run` replies carry `measured: {peak_bytes, largest_value}`. Build it into its own target folder under the ignored temp/,
so the app's module, which never has the feature, isn't replaced:

```sh
cargo build -p capsule-runtime-wasm --features measure --target wasm32-unknown-unknown --release --offline --target-dir temp/target-measure
node crates/capsule-runtime-wasm/measure.mjs --wasm temp/target-measure/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm --cases /tmp/claude-1000/lm-out
```

`measure.mjs` runs every case `tests/list_measure.rs` wrote to the cases folder, in a fresh instance
each time, timing the `capr_call` the app's `src/runtime.ts` makes. Each case's steps, byte figures
and outcomes must equal the native run's, or it lists the differences and exits 1. It writes
`wasm.json` and `table.md` there. With `--set budgets` it runs the budget cases' plans instead
(`budgets.json`, written with `LIST_MEASURE_SET=budgets`), recording each call's time, how much the
module's memory grew and the image's open, and writes `budgets-wasm.json`; it fails the same way
unless each case ends as natively.
