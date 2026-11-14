# Capsuleer

Capsuleer builds apps from capsules: schemas and capsule documents make the UI. CAS, the Capsule App Shell, is
the first app.

Start CAS and its local store (a self-hosted Convex backend, fetched on the first start) hidden with
`temp/traceability-venv/Scripts/python.exe -B scripts/cas.py` on Windows or `temp/traceability-venv/bin/python -B
scripts/cas.py` on Linux; add `--stop` to stop both ([setup](#setup), [details](app/README.md#start-against-a-local-store)).
Add `--blank` to start a new, blank world instead: one capsule in the middle of the screen, in a store of its own
(`temp/cas-blank/`), so CAS's store is untouched. Use `--blank --stop` to stop it, and `--port` and `--app-port` to
run it beside CAS.
CAS runs on Windows x64 and Linux x64, the platforms the pinned backend is built for.

## Setup

You need Git, Python 3 with venv, Rust (rustup) with the `wasm32-unknown-unknown` target and Node.js 22.12 or later
(Vite's minimum). Cargo and npm work offline from `vendor/` once these are installed. On Ubuntu 24.04:

```sh
sudo apt-get update && sudo apt-get install -y git curl build-essential python3-venv
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y && . "$HOME/.cargo/env"
rustup target add wasm32-unknown-unknown
# Node.js 22.12 or later, for example from https://nodejs.org/en/download (Ubuntu's own package is too old)
```

Then, from the repository root (on Windows use `temp/traceability-venv/Scripts/python.exe` for the venv's Python):

```sh
python3 -m venv temp/traceability-venv
temp/traceability-venv/bin/python -m pip install -r scripts/requirements.lock
(cd app && npm ci --offline --cache vendor/npm)
temp/traceability-venv/bin/python -B scripts/cas.py
```

The first start builds the store and runtime modules and fetches the backend, then prints the address to open in a
browser. Run it again to reuse what is running; `--stop` stops it, and the store's values stay for the next start.

## Where things are

- `app/`: the React app that draws a compiled app image.
- `crates/`: the capsule compiler (`capc`), runtime, types and their WebAssembly builds.
- `app/convex/`: the capsule store's Convex functions, which run the store module (`crates/capsule-store`) as wasm.
- `capsuleer-schemas/`: the schemas, catalogue, themes and examples.
- `packages/cas/`: CAS's capsule documents.
- `scripts/`: start CAS (`cas.py`, `dev_store.py`), check packages (`cas_pipeline.py`), build the runtime
  (`build_wasm.py`) and regenerate the time-zone table (`tzdata_table.py`), with their tests.
- `tools/worldgen/`: generates deterministic test worlds for load and scaling measurements.
- [`docs/manual/`](docs/manual/README.md): the manual, with screenshots.
- `archive/`: the old working process (rules, records, planning, hooks, skills and helper scripts), kept for
  reference and not used.
- `temp/`: ignored scratch space.

## Checks

With the venv from [Setup](#setup) (`temp/traceability-venv/bin/python` on Linux):

```powershell
temp/traceability-venv/Scripts/python.exe -m unittest discover -s scripts/tests -f
cargo test --offline
cd app; npm test
```

An app test run keeps its temporary files in a `capsuleer-test-run-<pid>-*` folder of its own under the system temp
folder (`app/test-temp-run.mjs`). A test file takes its folders with `tempFolder()` from `app/test-temp.mjs`, which
removes them when the file ends; anything still there when the run ends fails the run. The screen check and the
screenshot tool do the same with `capsuleer-screen-check-run-<pid>-*` and `capsuleer-screenshot-run-<pid>-*`
(`app/temp-runs.mjs`), also when stopped with Ctrl+C. A run killed outright leaves its folder, and the next start of
any of the three removes it.

To prove something on screen, take screenshots with `app/shots.mjs` (see [Screenshots](app/README.md#screenshots)),
not a script of your own: it builds and serves the app, or uses a running CAS, and cleans up after itself.
