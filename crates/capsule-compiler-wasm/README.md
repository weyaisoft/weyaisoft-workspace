<!-- trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025 -->
# capc as WebAssembly

The capsule compiler's check and emit, built for `wasm32-unknown-unknown` behind a plain C ABI: bytes in, bytes
out, no file system, no process and no new crate (no wasm-bindgen). Both places the compiler must run execute wasm:
a Fork module (spike S4, IMP-0010) and the browser, where clients compile the image from their cache (ARC-0014).

```
python scripts/build_wasm.py
cargo build -p capsule-compiler --bin capc --release --offline
node crates/capsule-compiler-wasm/harness.mjs
```

The module is `target/wasm32-unknown-unknown/release/capsule_compiler_wasm.wasm`. It imports nothing.

## Reproducible build

Build the module with `python scripts/build_wasm.py` (any arguments go on to cargo), not with cargo alone, so the
same source gives the same bytes in every checkout and a Fork module can be identified by its hash. A plain
`cargo build -p capsule-compiler-wasm --target wasm32-unknown-unknown --release --offline` embeds two absolute
paths in the panic locations the module keeps:

- the checkout's, because cargo compiles the vendored crates from `<checkout>/vendor/crates/...` (the workspace's
  own crates are compiled from relative paths); and
- the toolchain's sysroot, for the standard library's sources.

The script runs that same command with `--remap-path-prefix=<checkout>=.` and
`--remap-path-prefix=<rustc --print sysroot>=/rustc` as the build's rustflags. With `--target` given, cargo applies
them to the wasm target only, so native builds keep their cache. `CARGO_HOME` doesn't leak, because the build reads
only the vendored crates. The remaps alone still leave the module's name section, whose symbol names carry hashes
that differ between checkouts, so the script also passes `--config profile.release.strip="symbols"`, which removes
it. That setting applies to this build only; native capc keeps its symbols. A tracked `.cargo/config.toml` can't do
this: cargo config can't name each checkout's own path, and cargo's `trim-paths` profile setting is still unstable
in cargo 1.96.

## Entry points

- `capc_alloc(len) -> ptr` reserves a request; `capc_free(ptr, len)` frees it.
- `capc_check(ptr, len) -> result` and `capc_emit(ptr, len) -> result` run capc's check and emit on the request.
- `capc_free_result(result)` frees a result.

The request is one JSON object: `{"schemas": [[file, text], ...], "index": text, "baseline": [[name, text], ...],
"inputs": [[name, text], ...], "world_revision": n}`. Each text is a document exactly as written; the compiler reads
it with its own JSON checks, so a document refused natively is refused here with the same diagnostic. Each name is
what refusals cite (capc uses the path). `baseline` is what capc reads before its inputs, in its order: the four
catalogue files, the themes, then the valid examples. `world_revision` defaults to 0.

The result is `[length: u32 little-endian][status: u8][payload]`, length counting status and payload. Status 0 is
accepted (check: the report; emit: the image's bytes), 1 refused (the report), 2 a malformed request (a UTF-8
message). A report is the line `capc check-batch` prints: `{"refusals": [...], "skipped": [...], "documents": n}`.

### Checking change sets against a held world

The app checks each change set before sending it (goal 26b, `app/src/precheck.ts`) against the world the store last
told it of, which it holds open between checks:

- `capc_open(ptr, len) -> result` takes `{"schemas", "index", "documents": [[name, text], ...], "person_state": [...],
  "lasting": [...], "world_revision": n}`, the reply of the store's `client_world` procedure plus the schema set, and
  builds the session the store builds from its rows: the documents checked as one world, then the stored person
  state and lasting values held. A refused world is reported and nothing is held.
- `capc_try(ptr, len) -> result` takes `{"name", "text"}` and checks that change set against the held world as the
  store's change-set reducer does, leaving the world as it was.
- `capc_advance(ptr, len) -> result` takes the same `{"name", "text"}` once the store has saved the change set and
  moves the held world on by it: status 0 with the new revision as text, 1 with the report when the held world doesn't
  accept it (a check-only set never moves it), 2 when it can't be taken (the held world is dropped).

With no held world, `capc_try` and `capc_advance` are malformed requests. `crates/capsule-store/tests/client_world.rs`
checks that the held world gives the store's own verdicts, before and after following its saves.

## The compiler change

Only one thing in capsule-compiler was needed: a way in that doesn't read files. `Session::from_documents`,
`Session::check_documents` and `Session::emit_documents` take documents as text where `Session::new`, `check` and
`emit` take paths; both now share one core (`assemble`, `check_parsed`, `emit_parsed`), so the path API behaves as
before. `Schemas::from_documents` loads the schema set from text beside `Schemas::load`, sharing its per-file step
(the same change ticket 379 makes for the runtime). Nothing on these paths touches the file system or a process;
the library still compiles its path API for wasm, where std reports those calls as unsupported if a host made them.

## Tests and measurements

- `tests/abi.rs` runs the same entry points natively: the valid corpus and a refused input give capc's own reports,
  the corpus image is byte-identical to `capsule_compiler::emit`'s, and malformed requests are refused.
- `harness.mjs` loads the .wasm with Node's built-in WebAssembly API and native capc as a process. It checks their
  verdicts, refusals and image bytes are identical for the valid corpus and tools/worldgen worlds of 500 and 2,000
  capsules, then times check and emit at 500, 2,000 and 10,000 capsules (three runs, median, with the wasm module's
  size and peak linear memory). It writes `results.md`, including what the Fork's reducer limits (about 60 s of CPU
  and 1 GiB per call) mean for each size. Worlds come from `tools/worldgen/generate.mjs` as it is.
- `--native-only` times native capc alone, for a host without the wasm target.
- [`results.md`](results.md) holds QA's full run on the lead's PC (commit beb1478): parity, the timings beside
  native's, the module's size and SHA-256, and what the Fork's limits mean for each size.
