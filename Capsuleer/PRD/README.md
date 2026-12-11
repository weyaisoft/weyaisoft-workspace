# Planning records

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
- An accepted `standing_rule` applies to all work; `scripts/spec.py` lists the standing rules with every
  ticket.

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

## Change records with the records command

Change every record (planning items, `decisions`, `pitfalls`, `PRD/adoption`) with `scripts/records.py`, never
by editing the file. It allocates IDs, bumps revisions with a history entry, keeps `origin_ids` and document
revisions in step, and runs the same checks as `validate_records.py` before it writes. A change that would fail is
refused with the reason and nothing is written, so no validator run is needed after it. In a Fleet project the
hook hands back a hand edit of a record (Edit, Write, inline Python, `sed -i`, a redirect) and names the command
for it. Which files are records comes from the schemas' `x-fleet-records` lists.

```bash
python scripts/records.py add REQ --kind requirement --title "Export CSV" --description "..." \
  --link BRN-0002 derives_from "Follows the idea." --why "Owner asked for exports."
python scripts/records.py set REQ-0002 --status accepted --why "Owner accepted the read-back."
python scripts/records.py link IMP-0003 ARC-0002 implements --note "..." --why "..."
python scripts/records.py review IMP-0003 --note "Upstream rename; no change needed."
python scripts/records.py evidence TST-0004 --path evidence/run.txt --check "unit tests passed" --why "..."
python scripts/records.py decision --text "..." --why "..." --file src/export.py
python scripts/records.py put adoption status verified
```

`python scripts/records.py --help` lists every command; each takes `--help`.

## Create and link items

Allocate the next unused number for the relevant prefix, with at least four
digits. Check the shared branch before allocating; concurrent branches may still
collide, so check the records again after merging. Never rename or reuse an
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

To see which items depend on one you are about to change:

```bash
python scripts/validate_planning.py --impact BRN-0001
```

This lists the affected item IDs and allows stale revision reviews. Resolve each
by inspecting the change, updating downstream items if needed, and recording the
upstream revision reviewed. A review note may explain that no downstream change
was needed.

`--base REF` compares the records with a Git commit and refuses unchanged
revision numbers, rewritten history, removed IDs and reuse of retired IDs.

`draft` and `accepted` items do not need downstream implementation. An
`implemented` requirement needs architecture and a completed implementation. A
`verified` requirement additionally needs a verified test item. Every verified
item needs an evidence path and the passing check performed; evidence files are
kept in Git, not ignored scratch output.

## Requirement IDs in PRs and commits

Put the requirement IDs a change serves in its PR title and commit messages,
for example `Add invoice export (REQ-0012)`. Find the work for a requirement with
`git log --grep REQ-0012`. Files carry no trace comments and no file-to-requirement
map is kept.

## Finding code

`.fleet/codemap.md` lists every folder and file with its purpose,
entry points and callers. `scripts/code_map.py` generates it from the files Git
tracks; it is git-ignored and never edited by hand. The SessionStart brief
rebuilds it when a file or the commit checked out has changed, and reuses it
otherwise. Run `python scripts/code_map.py` to rebuild it after larger changes. A
file's purpose comes from its module docstring or first comment, so keep those
accurate.

## Run the checks

Python 3.11 or newer is supported. Run the checks with the PC's shared Fleet
interpreter, `~/.fleet/python` (`Scripts/python.exe` on Windows, `bin/python`
on Linux and macOS). Run `bootstrap/setup_pc.py` from the Fleet kit once per PC
to create it with the pinned validation dependencies:

```bash
~/.fleet/python/Scripts/python.exe scripts/validate_records.py
```

The hook launchers find it on their own when `.fleet/python` is missing or
names an interpreter that no longer exists. To bind this seat to another
interpreter, write its path to the ignored `.fleet/python`.
A project Fleet sets up new has nothing to adopt, so its adoption record says `not_needed`.
On a project reconciling earlier rules and records, the adoption record stays in progress until consolidation and
actual checks are complete.

## Optional integrations

Preserve existing Git and Claude hook chains. The Fleet source kit's `integrations/` guide
explains the optional SessionStart brief and staged-secret scan. Copying templates does not
install or activate these integrations.

Decisions, pitfalls, adoption and planning records use separate schemas. `validate_records.py`
is read-only and checks all of them (planning records through `validate_planning.py`, with
stale upstream reviews allowed); `--ready` also checks completed adoption, resolved conflicts
and recorded passing checks. No evidence command stored in a record is executed.
