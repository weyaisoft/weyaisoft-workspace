<!-- trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 -->
# Planning and traceability

Every substantive planning entry is an item with a permanent ID. Each item is
defined once; other records link to it. The starter items describe the adopted planning method, plus one
standing rule: schema driven. Product items are added from the adopting project's own intent, never copied
from another product.

Every item's `kind` comes from a fixed list for its stage, and the schema refuses any other:

| File | Prefix | Kinds |
| --- | --- | --- |
| `brainstorm.json` | `BRN` | `idea`, `open_question`, `decision`, `research_finding`, `standing_rule`, `term` |
| `prd.json` | `REQ` | `goal`, `requirement`, `constraint` |
| `architecture.json` | `ARC` | `component`, `interface`, `data_model`, `constraint` |
| `implementation.json` | `IMP`, `TST` | `task`, `spike`, `migration`; `automated_test`, `user_check` |

`method` is allowed in every stage for the planning-method starter items only. Some kinds carry typed fields:

- `research_finding` needs `sources`: each with `ref` (URL or repository path) and `checked` (date).
  Findings migrated from older records without sources carry `legacy_gaps: [sources]` instead.
- `user_check` needs `steps`: what the user does and sees, in order. No other kind takes steps.
- A requirement may carry `mockup`: `path` (always `PRD/mockups/<its ID>.html`) and `approval`
  (`state` pending, approved or rejected; `date` once decided; optional `note`). An accepted,
  implemented or verified requirement needs its mockup approved.
- An accepted `standing_rule` applies to every delivery task: each active `IMP` must have it among its
  `origin_ids`, which it gets when a requirement it implements derives from the rule.

`PRD/` holds only these records, `README.md` and `mockups/REQ-NNNN.html`, each named by its requirement.
Evidence lives outside it. Files that predate this rule are listed in the adoption record's
`legacy_files` until they move to their place; nothing else is accepted. `scripts/spec.py render` prints
the spec from the records; `scripts/spec.py ticket IMP-NNNN` reads back one task and its gaps.

Documents have `DOC` IDs. Put long explanations in record `description` fields (escape line breaks in JSON strings); do not bury
separately actionable items in prose. IDs, review notes, revision history, and evidence are record
metadata, not additional product items requiring their own IDs.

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

```bash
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

`traceability.json` maps every tracked or new nonignored file to reviewed item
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

```bash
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

```bash
python -m venv temp/traceability-venv
```

```bash
temp/traceability-venv/Scripts/python.exe -m pip install -r scripts/requirements.lock
```

Use the actual base commit or ref in place of BASE_REF below (never an assumed branch):

```bash
temp/traceability-venv/Scripts/python.exe scripts/validate_traceability.py --base BASE_REF
```

```bash
temp/traceability-venv/Scripts/python.exe scripts/validate_records.py --ready
```

```bash
temp/traceability-venv/Scripts/python.exe -m unittest discover -s scripts/tests -f
```

On Linux/macOS, the environment executable is `temp/traceability-venv/bin/python`.
Record the verified executable and repository bindings in `memory.json` → `project`.
The starter adoption record remains in progress until consolidation and actual checks are complete.

## Optional integrations

Preserve existing Git and Claude hook chains. The Fleet source kit's `integrations/` guide
explains the optional records brief, staged-secret scan, CI job and trace-map merge driver.
Copying templates does not install or activate these integrations. A workflow file is not
proof of branch protection; check live rules before calling any check required.

Tracking records and adoption use separate schemas. `validate_records.py` is read-only;
`--ready` checks completed adoption, resolved conflicts and recorded passing checks.
The traceability validator also validates these records when the tracking schemas are present.
No evidence command stored in YAML is executed by either validator.
