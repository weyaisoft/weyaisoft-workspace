<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0024 REQ-0025 REQ-0030 REQ-0031 REQ-0036 ARC-0014 IMP-0010 -->
# Worlds for spike S4

Generate a deterministic workload with Node and the installed schemas, without new dependencies:

```powershell
node tools/worldgen/generate.mjs 2000 temp/s4-world my-seed
node tools/worldgen/test.mjs
```

`test.mjs` checks each generated world with capc (the debug build in `target/`, or the path given as its argument).

The output directory must be empty. `manifest.json` lists the world input files, exact capsule counts and
composition. Pass only its `inputs` to a checker; the manifest is measurement metadata, and `change-ten.json`
is a separate trial. For a world that fits in one package:

```powershell
node capsuleer-schemas/validate.mjs temp/s4-world/package-0000.json
target/release/capc.exe check temp/s4-world/package-0000.json
target/release/capc.exe emit --output temp/s4-image.json temp/s4-world/package-0000.json
target/release/capc.exe check temp/s4-world/package-0000.json temp/s4-world/change-ten.json
```

N includes the catalogue/core and valid-example baseline, currently 408 capsules. Sizes below that baseline
are refused. Extra documents drop the baseline's example change-set trials, as both checkers do. The generator
does not change or copy the installed schemas. Same size, seed and installed corpus produce identical package,
manifest and change-set bytes; no clock or output-directory name enters those files.

This is a workload model, not a forecast of CAS's final composition. Each cycle adds a complete graph component
and nine small UI capsules. UI shapes are pages, panels, groups, menus, keymaps, and tab, cell and setting-field
families. Forms are panels/groups with setting-field capsules; there is no separate core `form` type. New shell
containers keep host fan-out bounded. Programs retain their wires and data-cell dependencies; scripts retain
flows, bindings and effects; machines retain owned actions and variables. Secrets and trace/test components
also recur. Packages group at most the schema's allowed capsule count. References outside a copied component
continue to name the installed baseline; internal references are renamed together. Text is base-locale package
text. Settings retain declared values and the installed catalogue's layered defaults. The manifest reports
the resulting type mix rather than assuming the requested size establishes representative coverage.

## Native measurements

Build release mode, then run the benchmark on Windows using Python's standard library:

```powershell
cargo build --release --offline -p capsule-compiler --bin capc
& D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B tools/worldgen/time.py temp/s4-native
```

Choose a fresh directory. The script generates 500, 1,000, 2,000, 5,000 and 10,000-capsule worlds, checks each
with its trial once, untimed, then runs check and emit three times apiece, serially. It also checks ten revisioned
replacements against the 2,000-capsule world three times. This includes loading/checking the base world and
the checker's private trial, not just an incremental edit. Refused processes stop the run; children start hidden.
Keep other test suites idle during timing.

`results.md` contains the small table; `results.json` retains individual measurements, composition, seed, host,
commit, compiler binary hash and image hashes. Logs and images remain beside it. Every image must hold exactly
N capsules, pass emit's normal schema check and have the same hash across three runs. Each completed trial is
saved. After an interruption, use the same command with `--resume`: completed trials are retained, and the
commit, executable hash, seed, host and saved input hashes must match. The continuation timestamp and retained
trial count are recorded.

Wall time includes a fresh process, baseline/input loading, checks and, for emit, construction, canonical encoding
and writing. Runs share a warmed filesystem cache; no warm-up is excluded. Memory is the largest Windows kernel
peak-working-set counter observed across three runs, sampled every 10 ms. It is resident process memory, not
module linear memory. Polling gives wall times about 10 ms of granularity. Check writes no image.

The Fork guide at `D:/Projects/Fork/wiki/web/low-latency-apps.md` gives about 60 seconds of CPU and 1 GiB of module
memory per reducer call. Native wall time and working set are different quantities: these establish native cost,
not compliance inside the Fork. S4 still needs a module build and size, reducer CPU/fuel and linear-memory
measurements, and store transaction overhead on the actual Fork build. Use the scaling table to select S4's
initial sizes and identify costs needing measurement inside the module.

The run on `windows-host` at compiler base `5bfe832` is preserved in the tracked
[results table](results-5bfe832.md). The original per-trial `results.json` and input hashes were lost;
only the aggregates remain. Later runs retain their raw JSON alongside their summaries, for example
[check-scaling-84132ae.json](check-scaling-84132ae.json). Check medians ranged from 0.234 s at 500 capsules
to 4.254 s at 10,000. The 2,000-capsule ten-replacement trial took 0.853 s. Emit grew from 6.867 s to
173.589 s, with 1,144 MiB peak native working set at 10,000. Start S4 with check/change-set measurements
at 500 and 2,000, and keep large-image emission as an explicit capacity test: it dominates native cost.
Thirty completed trials were kept across the supervisor restart; the three 10,000-capsule emits finished
afterward, using the same executable and byte-identical regenerated inputs.

<!-- trace: ARC-0011 IMP-0009 BRN-0022 BRN-0028 -->
## Image size and capacity experiments

[The image report](image-size-b72eb04.md) breaks down the 2,000 and 10,000-capsule images,
compares default pooling, absolute and relative body tokens, and per-app reachability, and measures gzip
and Brotli. It retains the native check/emit observations through 100,000 capsules and fits memory
crossings for the requested budgets. The simulated memory savings and native-to-Fork limitations are
explicit; these are measurements for a format decision, with no compiler or contract change.

`image-size.mjs image.json output.json` analyzes an existing canonical image. `image-size.test.mjs`
checks body round trips and pooling, literal-data preservation, app closure and byte reconciliation.
`capacity.py output-directory` reuses `time.py`'s hidden-process memory sampler, taking one run per
workload and size, saving each result and doubling beyond 50,000 while its conservative forecast fits
free memory. Use `--resume` only with the same compiler, commit, seed and host. `image-report.py`
regenerates the report from the tracked raw JSON without running the compiler. See the report for
commands, exact inputs, compression settings and the synthetic workload's limitations. Use real app
fixtures before deciding on a token format: unique generated text prevents exact body sharing here.
