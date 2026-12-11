<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Scripts

Store maintained development, validation, migration, and maintenance scripts here.
Document each script's purpose, invocation, dependencies, inputs, outputs, and
side effects in its header or an accompanying guide.

Keep one-off experiments in `temp/`. Write disposable output there too, unless a
tool requires another location. Resolve paths explicitly so scripts do not depend
on an accidental working directory.

`scripts/ci.py` runs the Traceability workflow's checks locally, in its order: `--event pr` for a pull
request's quick gates (compared with `--base`, default `origin/main`), `--event push` for every step. It
stops at the first failing step and shows its command, exit code and last 40 lines; `--list` only prints
the steps. App steps need `npm ci --offline --cache vendor/npm` and the runtime module built first.

After a pull request's quick gates pass, `--event pr` runs `scripts/impacted_tests.py`, which runs the tests the
change reaches and stops at the first failure. A change is everything the working tree differs from the base in:
commits, uncommitted edits and new untracked files.

- each scripts test file whose recorded reads include a changed path, and any file with no record yet. An audit
  hook in the test process and its Python children records what the file opened and listed, one record per file in
  `temp/impacted-tests/reads/` in the main checkout. A record only grows; a failure also marks it reached by any change until the file passes again; a child
  that isn't Python is seen only by the paths it is started on;
- `cargo test` for each changed crate and every crate that depends on it by path, run from the workspace's own
  folder so cargo reads its settings. Schema, package, image and `tools/worldgen` files count as a change to
  `capsule-compiler`; a workspace's lock, manifest, `.cargo` settings or vendored crates reach all of it;
- `vitest related` for changed app, package and schema files, the files that still name a deleted one, and the
  runtime's loaders when a runtime crate changed.

A pass on a clean tree is remembered for the tree and base in `temp/impacted-tests.json`, so landing the same code
doesn't rerun it. `--list` shows the plan. The whole suites still run after merge.
