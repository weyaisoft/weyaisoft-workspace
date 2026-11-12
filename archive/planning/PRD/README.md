<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 BRN-0006 REQ-0006 ARC-0006 IMP-0006 BRN-0004 REQ-0004 ARC-0004 IMP-0004 -->
# Planning and traceability

Every substantive planning entry is an item with a permanent ID. Each item is
defined once; other records link to it. Items 0001 to 0006 describe the
repository's own tooling; the rest plan the product, starting with the first
release, CAS (`REQ-0022`).

| File | Item prefix | Examples of item kinds |
| --- | --- | --- |
| `brainstorm.yaml` | `BRN` | Idea, question, assumption, research finding |
| `prd.yaml` | `REQ` | Requirement, goal, constraint, risk, acceptance criterion |
| `architecture.yaml` | `ARC` | Component, interface, data model, design constraint |
| `implementation.yaml` | `IMP`, `TST` | Delivery task, migration, acceptance test |

Documents have `DOC` IDs. `kind` describes an item's purpose. Put long explanations
in YAML multiline `description` fields; do not bury separately actionable items
in prose. IDs, review notes, revision history, and evidence are record metadata,
not additional product items requiring their own IDs.

Keep accepted intent separate from optional designs. When an accepted entry contains
an unapproved mechanism or alternative, retain the accepted behaviour on its existing
ID and move the option to a linked `draft` item. Use `kind: open_question` for a
decision awaiting an answer. A link to a draft does not approve that draft. Preserve
identity, state, permissions and other agreed boundaries when splitting records.

Record behavioural dependencies in `links`, not only in prose. Check representative
impact results after changing the graph. A glossary entry may refer readers to its
derived behaviours without depending on them; adding reverse links would create
cycles. Add dependencies where a change requires downstream review, rather than
connecting every mention of a related topic.

## Create and link items

Allocate the next unused number for the relevant prefix, with at least four
digits. Check the shared branch before allocating; concurrent branches may still
collide, and validation must resolve that before merge. Never rename or reuse an
existing ID. Start revisions at 1 with a matching history entry.

Each link contains `id`, `relation`, `reviewed_revision`, and a meaningful
`review_note`. These are the supported relationships:

- `derives_from`: brainstorm to brainstorm, or requirement to brainstorm/requirement.
- `implements`: architecture to requirement; implementation to requirement and architecture.
- `verifies`: test to requirement.
- `depends_on`: same-stage dependency, or test to implementation/test.
- `supersedes`: replacement to a retired item of the same stage.

Links point upstream. Every active architecture item implements a requirement;
every implementation item links to both requirement and architecture; every test
verifies a requirement. Dependencies cannot contain cycles. `origin_ids` must
list exactly the brainstorm items reachable through the dependency links,
including the item's own ID for brainstorm records.

A split gets new IDs with links to the earlier item where appropriate. When
retiring the earlier item, replace active dependencies on it, preserve the
record, and use `supersedes` for the historical relationship. Historical
replacement links do not introduce active dependencies or supply origin links.

## Revisions and impact

When an item's meaning, status, dependencies, origins, or evidence changes,
increase its revision and append a history entry describing why. Never rewrite
old history entries. Changing a link's `reviewed_revision` and `review_note`
alone does not change the dependent item's contract and does not require an
item revision bump. The containing document's revision still increases whenever
its parsed content changes.

Retired items may retain stale historical reviews, but no record may claim a
review of an upstream revision that does not exist.

Run impact analysis before changing upstream behavior:

```powershell
python scripts/validate_traceability.py --impact BRN-0001
```

This reports affected item IDs and files, permits stale revision reviews, and
lists files whose content hashes have not yet been refreshed.
It is not a passing validation result. Resolve each stale review by inspecting
the change, updating downstream work if needed, and recording the upstream
revision reviewed. A review note may explain that no downstream change was
needed. Do not automatically advance review versions or revise product behavior.

Validation against a Git baseline detects unchanged revision numbers, rewritten
history, removed IDs, and reuse of retired IDs. The initial migration from the
empty starters has no previous IDs to preserve. Later PRs compare against their
base commit; CI checks the proposed merge result so conflicting ID allocations
on separate branches are caught before integration.

## Files, code, and tests

`traceability.yaml` maps every tracked or new nonignored file to reviewed item
revisions. Use exact repository-relative paths; broad wildcard exemptions are not
supported. Every file references its brainstorm origin and requirement. Files
with role `implementation` also reference an `IMP`; test files reference a `TST`.
An artifact referencing an `IMP` or `TST` must also reference every requirement
that item directly implements or verifies. A shared brainstorm origin alone
does not establish that a file satisfies a requirement.

Comment-capable files use `mode: inline` and a `trace:` comment in their native
comment syntax. The union of annotated IDs must equal the file mapping. Put a
declaration near the top; annotate individual functions, classes, or significant
blocks when a file serves different requirements. The current tool validates
file coverage and annotation IDs; review must assess whether block placement is
accurate and sufficiently detailed.

JSON, binary assets, empty environment examples, and lockfiles can use
`mode: manifest` with an explanation. Generated files use `mode: generated` and
explicit `generated_from` paths; their source chain must be acyclic. Ignored
scratch files and dependencies are outside inventory, but files already tracked
remain in scope even when a later ignore rule matches them. Traceability does
not make it acceptable to commit secrets.

Third-party source that must stay byte-for-byte as published, such as Rust
crates vendored for offline builds, uses one `mode: vendored` entry for its
directory instead of an entry and a trace comment per file:

```yaml
- path: vendor/crates
  role: support
  mode: vendored
  reason: Crates vendored for offline builds; editing them breaks their checksums.
  provenance:
    source: https://crates.io
    lock_file: Cargo.lock
  licence: vendor/crates/LICENSES.md
  references: [...]
  reviewed_sha256: null
```

The entry covers every tracked file under the directory; none of them may be
mapped on its own or carry an annotation requirement. `provenance` names the
`source` and a `version`, a `lock_file`, or both; `reason`, `provenance` and
`licence` are required, and the licence and lock files must be tracked files.
Vendored directories cannot be nested, and one with no tracked files is
refused. Its digest covers the sorted paths and content hashes of every file
under it, so an edit, addition, removal or rename anywhere needs review like
any other file.

Each mapping records a `reviewed_sha256` digest. File changes invalidate that
review even if their ID comments stay unchanged. Text hashes normalize CRLF to
LF so Windows checkouts and Linux CI agree. The artifact map alone uses a null
digest to avoid hashing itself; its schema, links, and annotations are checked.

After reviewing changed files and their links, explicitly record current hashes:

```powershell
python scripts/update_trace_hashes.py
```

This updates hashes only. It does not add missing mappings, repair IDs, or
advance reviewed revisions. Read its diff before publishing; a digest records
which content was reviewed, not proof that a human or model reviewed it well.

`draft` and `accepted` items do not need downstream implementation. An
`implemented` requirement needs architecture, a completed implementation, and a
mapped implementation artifact. A `verified` requirement additionally needs a
verified test item with a mapped test artifact. Every verified item needs an
evidence path and the passing check performed. Evidence files must be mapped,
durable repository files, not ignored scratch output. An existing test source
plus its exact successful invocation is suitable for reproducible checks;
time-sensitive external observations should retain their actual evidence.

## Run the checks

Python 3.11 or newer is supported. Install pinned validation dependencies into
a virtual environment under `temp/` and use that environment's Python:

```powershell
python -m venv temp/traceability-venv
temp/traceability-venv/Scripts/python.exe -m pip install -r scripts/requirements.lock
temp/traceability-venv/Scripts/python.exe scripts/validate_traceability.py --base origin/main
temp/traceability-venv/Scripts/python.exe -m unittest discover -s scripts/tests -f
```

On Linux, the environment executable is `temp/traceability-venv/bin/python`.

Then turn on the Git hooks once per clone (every worktree of the clone shares them):

```powershell
git config core.hooksPath .githooks
```

`pre-commit` refuses staged lines or files that look like secrets. `pre-push` runs the two checks above and the
CAS checks below when the pushed commit is the clean checked-out HEAD. Both use this environment's Python and stop
if it is missing.

## CAS pipeline and failure log
<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0024 REQ-0027 ARC-0009 IMP-0013 -->

`scripts/cas_pipeline.py` passes every JSON document under `packages/cas/` to one `capc check` (through
`cargo run --offline`). capc adds them to the world it already loads, including the shared valid examples, and
stops at the first refusing phase; the script prints capc's diagnostics and fails. With no documents it checks
nothing and says so. `scripts/failure_log.py` checks `packages/cas/failures.yaml`.

| Where | Failure log | capc over CAS |
| --- | --- | --- |
| `pre-push` (clean HEAD only) | always | when a file `ci_paths.py` selects for Cargo changed since `origin/main`, or Git can't tell |
| Traceability workflow | always | under `ci_paths.py`'s `compiled` output, after the compiler builds |

`ci_paths.py` selects `packages/cas/` (except `failures.yaml`), `scripts/cas_pipeline.py` and its test beside the
compiler, schema and tool paths. A failure-log-only change stays a records-only run.

When building CAS turns up a schema gap or a compiler fault, add an entry to `failures` (the schema is
`templates/schemas/failure-log.schema.json`):

```yaml
- id: FAIL-0001            # next unused number
  date: '2026-10-28'       # the day it was found
  kind: schema_gap         # or compiler_fault
  what_failed: The bar schema has no slot for a header's trailing actions.
  concerns: {schema: capsuleer-schemas/schemas/capsule.schema.json}   # or {capsule: <id>}
  status: open
```

To close it, set `status: closed`, add `fix` as the full 40-character commit SHA or `PR <number>`, and add
`test: {file: <repository path>, name: <test name>}` for the test that proves the fix. Open entries have no fix.
The name is a synchronous, non-generator unittest method (`test_name` or `Class.test_name`) in a `.py` file, a `#[test]`
function not marked `#[ignore]` in a `.rs` file, or a `test(...)`/`it(...)` title in a JavaScript or TypeScript
file; a name only in a comment or string doesn't count, and other files are refused. The check also refuses an
open entry with a test or fix, duplicate ids, impossible dates and anything else the schema doesn't allow. Before
release, run `python -B scripts/failure_log.py --release` to refuse open entries and run each named test. The plain
check does not run tests.

Register the file map's merge driver once per clone as well. `.gitattributes` already sends `PRD/traceability.yaml`
to it, and the clone's config applies to every worktree. Give the environment's Python by
its absolute path (`.../temp/traceability-venv/bin/python` on Linux), since worktrees have no `temp/` venv of their
own. Name the script by the absolute path of a checkout that stays on `main` too: a relative path, or a checkout
left on an old branch, runs an old driver for every merge in every worktree (pattern
`merge_driver_runs_a_stale_checkout`):

```powershell
git config merge.tracemap.name "PRD/traceability.yaml entry-by-entry merge"
git config merge.tracemap.driver "D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B D:/Projects/Capsuleer-merge/scripts/merge_trace_map.py %O %A %B"
```

`scripts/merge_trace_map.py` merges the map entry by entry, keyed by path, so tickets that map different files no
longer conflict there. One side's addition, change or deletion is taken, untouched entries are copied byte for byte
in their existing order, and theirs' new entries go after the entry they follow on their side. When both sides
changed an entry's `reviewed_sha256` differently, the driver uses `git merge-tree` to preview the merged artifacts
and records the validator's hash for each conflict-free file or vendored folder. The preview disables the trace-map
driver to avoid recursion and uses an isolated temporary index and selected files under `temp/`; it leaves the live
index and working files alone. The hash is part of the merge result, including a `--no-commit` merge, without relying
on hooks. Conflicted artifacts, files containing conflict markers, and merge contexts without unambiguous Git merge
heads keep a null hash: review them before running `scripts/update_trace_hashes.py`. Anything else changed differently on both sides, a deletion against a
change, or a different `schema_version` or other top-level key is a real conflict: that entry alone gets standard
conflict markers and the merge stops for you to resolve it. Without the registration Git falls back to its line
merge. GitHub's own merges, its "Update branch" button included, never run merge drivers, so bring main into a
branch locally with `git merge`.
The driver preserves existing entry bytes, including their line endings; generated blocks use LF. Scratch merge
tests write Git control files with explicit LF and check raw output bytes on Windows too. Register the
driver in the shared clone; test changes to it in scratch repositories without changing shared Git config.
Fetch the base branch before comparing. Without `--base`, validation explicitly
reports that it did not check history. The CI workflow supplies the PR base SHA,
runs validation before the test suites, and stops on the first
failing check. Update the direct requirements and lock together when changing
dependencies, then verify them in a clean environment.

<!-- trace: BRN-0007 REQ-0023 REQ-0027 REQ-0036 ARC-0012 IMP-0013 TST-0011 -->
`Traceability` runs on PR updates and pushes to main. Validation and the Python suite always run.
For app changes (including `app/vendor/`), workflow or path-filter changes, and main pushes, it also installs
the vendored npm packages offline, builds the app, runs Vitest and runs the screen check in headless Chrome.
CI sets `CAPSULEER_CHROME=1` to use the runner's installed Chrome; without it, Linux uses Playwright Chromium.
On PRs, Cargo and Node run only when the diff from the PR base touches `crates/`, `vendor/`,
root `Cargo.*` files, `.cargo/`, `capsuleer-schemas/`, `tools/`, `.github/`,
`scripts/ci_paths.py` or `scripts/tests/test_ci_paths.py`. Deleted paths count,
including a source renamed outside these directories; a failed diff fails the job.
The pip cache follows `scripts/requirements.lock`. The Cargo target cache follows
the runner OS, full Rust compiler identity and `Cargo.lock`, with a new entry per
revision and reuse of compatible entries. Pushes to main run every step without
consulting the path filter, and validate revisions against the previous main SHA.
Since the round-two update, main no longer requires PR branches to be up to
date before merging (`strict=false`); full push checks catch failures caused by
combining merges. Workflow and filter changes also run every PR step so changes
to the CI routing exercise the Cargo cache and toolchain setup. Local tests cannot establish
cache reuse or minutes saved; only a live Actions run shows them.

The CI job is named `Traceability`. It becomes a merge gate only after GitHub
branch protection or a ruleset requires that check. Local checks and workflow
files alone do not prevent a permitted user from bypassing them. Schema and
link checks cannot prove that code satisfies a requirement; tests and review
remain necessary.

GitHub Actions no longer runs for this account, so run the same checks locally with the validation Python:
`python -B scripts/ci.py --event pr` runs a pull request's quick gates against `origin/main` (`--base REF` for
another base), and `--event push` runs every step, as on main. It reads the steps from the workflow and the
selection from `ci_paths.py`, starts each one hidden, and stops at the first failure with its last 40 lines.
`--list` prints the steps it would run without running them. After the quick gates, `--event pr` also runs
`scripts/impacted_tests.py`, the scripts, Rust and app tests the change reaches (see `scripts/README.md`), and
remembers a pass for the same tree and base.
