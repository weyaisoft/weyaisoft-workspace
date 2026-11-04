<!-- trace: BRN-0011 BRN-0012 BRN-0013 BRN-0027 BRN-0030 BRN-0038 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 -->
# Revision writes: types, catalogues and schemas in a change set

Date: 2026-11-03. Base: cdd641cf20bc3e4fd432bf1304f2179add34b2af (origin/main). Ticket 2571, research only: no
product file changes here.

REQ-0025 says a change set carries "new revisions of types, catalogues and schemas, checked as one unit against the
world and saved all or nothing". ARC-0018 lists them in the change set's write vocabulary. Audit 2478
(`PRD/research/imp-0022-audit.md:101`) found `change-set.schema.json` has no field for any of them. This file records
how the world, both checkers and the store hold the three today (section 1), proposes the change-set fields, checks and
store writes (section 2), and lists the questions only owner or the lead can settle, with the build split into
tickets (section 3).

Probe documents were written to `target/rev-probe/` (Git ignores `/target/`, `.gitignore:20`) and checked on top of
the shipped catalogue and the valid examples, as both checkers' file mode does. Each probe's contents are given where
it is quoted.

## 1. How it works today

### 1.1 Loading

**validate.mjs**
- Schemas are installed files, not world documents. At start-up every file in `schemas/` except `index.json` is read
  into one `schemas` map keyed by `$id` (`capsuleer-schemas/validate.mjs:80`, `:91-99`), and the index is checked
  against them (`:102-116`, `:204-205`).
- A document's `schema` tag maps to a `$id` through a fixed table that names only `@1` tags (`BY_SCHEMA`,
  `validate.mjs:206-213`). A tag missing from the table is refused as an unknown "schema" (`:215-218`).
- The base world is `catalogue/settings.json`, `setting-ledger.json`, `text.en-GB.json`, `core.json` and the themes
  (`BASE`, `validate.mjs:2274`), then the valid examples.
- `add` (`validate.mjs:265-310`) places each document in the world, which `newWorld` defines (`:226-233`):
  - A setting catalogue appends `{version, ids, since}` to `world.catalogues` and adds each setting to
    `world.settings`, keyed by setting id (`:272-275`, `addSetting` `:311`).
  - The core catalogue adds its types, units, ops, events, effects, errors, renderers and capsules (`:278-292`).
  - A standalone `capsule-type@1` document is added to `world.types` (`:294`); a package's types go in the same map
    (`:303`).
  - `world.types` is keyed by type id alone (`addType`, `:313`): a second document with the same id is refused,
    whatever its `version`.

**capc (crates/capsule-compiler)**
- `Schemas::load` reads `schemas/` the same way, keyed by `$id` (`src/schema.rs:183-198`). The document tags it accepts
  are a fixed list of `@1` tags (`DOCUMENT_TYPES`, `src/schema.rs:32-45`).
- The baseline world is the same four catalogue files, the themes and `examples/valid` (`src/lib.rs:508-520`).
- `World::add` (`src/resolve.rs:536-620`) inserts setting-catalogue settings, core and package entries, standalone
  types and capsules into tables keyed by kind and id. `World::insert` refuses an id already in its table with
  `R_DUPLICATE` (`src/resolve.rs:502-535`).
- Setting-catalogue documents are also kept whole in `World.catalogues`, and the ledger in `World.ledger`
  (`src/resolve.rs:346-347`, `:581-586`).

**fork/capsule-store**
- Every loaded document becomes a `Document` row whose `template` is the document's JSON (`split`,
  `fork/capsule-store/src/lib.rs:295-322`).
- Capsules (standalone, or inside core and package documents), text entries and setting values are split out into
  their own rows. Everything else, including `capsule-type@1`, `setting-catalogue@1`, the ledger, core and package
  metadata, stays whole in its document's template. `materialize` (`:270-293`) puts the documents back together for
  the compiler.
- The world row keeps `catalogues`, a digest (`lib.rs:103`). It is the checkpoint's `StateBinding.catalogues`: the
  sha256 of every core, package, capsule-type, setting-catalogue and setting-ledger document, with their capsules and
  text left out (`crates/capsule-compiler/src/checkpoint.rs:403-414`). A restored checkpoint whose binding differs is
  refused ("catalogues", `checkpoint.rs:446`).

### 1.2 Two versions at once, and what pins a capsule or an image

Neither checker can hold two versions of one type or catalogue.

Probe `type-v2.json` is `examples/valid/status-line.json`'s type `statusline.panel` with `"version": 2`:

```
$ node capsuleer-schemas/validate.mjs target/rev-probe/type-v2.json
REFUSED type-v2.json: type statusline.panel defined twice
$ cargo run -q --offline -p capsule-compiler --bin capc -- check target/rev-probe/type-v2.json
{"phase":"resolve","code":"R_DUPLICATE","capsule":"","path":"target/rev-probe/type-v2.json","message":"type statusline.panel is declared twice","fix":"Remove the duplicate declaration; updates belong in a change set.","nearest":[]}
```

Probe `catalogue-v2.json` is a `setting-catalogue@1` document at `"version": 2` holding only the shipped catalogue's
first setting, `logic.wait_timeout_ms`:

```
$ node capsuleer-schemas/validate.mjs target/rev-probe/catalogue-v2.json
REFUSED catalogue-v2.json: setting logic.wait_timeout_ms defined twice
$ cargo run -q --offline -p capsule-compiler --bin capc -- check target/rev-probe/catalogue-v2.json
{"phase":"resolve","code":"R_DUPLICATE",...,"message":"setting logic.wait_timeout_ms is declared twice","fix":"Remove the duplicate declaration; updates belong in a change set.",...}
```

capc's fix text says updates belong in a change set, but no change set can carry one yet (section 1.4).

Schemas could in principle sit side by side (`urn:capsuleer:keymap:1` and `:2` are different map keys). In practice
nothing could name the second: both tag tables list only `@1`.

What pins things to one version:

- **A capsule pins its type exactly.** `type: {id, version}` (`schemas/capsule.schema.json:19-20`) must equal the held
  type's version. validate.mjs checks it at `validate.mjs:1179`, capc as `R_TYPE_VERSION` at
  `src/resolve.rs:893-905`. Probe `pin-v2.json` is a capsule `probe.pinned` with `type: {id: panel, version: 2}`:

  ```
  $ node capsuleer-schemas/validate.mjs target/rev-probe/pin-v2.json
  REFUSED capsule probe.pinned (pin-v2.json): type panel is version 1, not 2
  $ cargo run -q --offline -p capsule-compiler --bin capc -- check target/rev-probe/pin-v2.json
  {"phase":"resolve","code":"R_TYPE_VERSION","capsule":"probe.pinned","path":"target/rev-probe/pin-v2.json.type.version","message":"type panel is version 1, not 2","fix":"Pin the installed type version.","nearest":[]}
  ```

- **A stored setting value pins no version.** It names a capsule and a setting id. It is checked against the
  setting's current definition and against its capsule's type policy (`validate.mjs:2051-2062`).

- **An image pins the catalogues and the schema set.**
  - `built_against` holds `core`, `setting_catalogue` and `schema_index` (`schemas/app-image.schema.json:17-24`).
  - capc writes the highest core and setting-catalogue `version` it holds (`src/emit.rs:538-541`, `:612`) and the
    schema digest (`src/emit.rs:813`).
  - The runtime compiles both catalogues into itself (`crates/capsule-runtime/src/lib.rs:101-102`, `include_str!`).
    It refuses an image built against a different version ("built against {part} version {}, but this runtime ships
    version {}", `R_CATALOGUE`, `lib.rs:229-233`) or a different schema digest (`R_DIGEST`, `lib.rs:244`).
  - So an image built after a catalogue revision can't be read by a runtime built before it.

- **A package declares schema versions, but nothing checks them.** It declares `requires.schema_versions`
  (`schemas/package.schema.json:17`), yet `grep -n schema_versions capsuleer-schemas/validate.mjs
  crates/capsule-compiler/src/*.rs` prints nothing.

### 1.3 What evolution.rs checks between catalogue versions

`crates/capsule-compiler/src/evolution.rs` doesn't compare two catalogue documents. It checks the one world it is given
for complete history (`catalogue_check`, `:137-247`). validate.mjs makes the same checks (`validate.mjs:2066-2091`):

| Check | capc | validate.mjs |
|---|---|---|
| No setting is `since` a version above its catalogue's | `E_SETTING_SINCE`, `:150-157` | `:2068` |
| Every catalogue setting is in the ledger | `E_LEDGER_MISSING`, `:158-166` | `:2069` |
| Every ledger setting is still in the catalogue: settings are never removed | `E_SETTING_LOST`, `:168-180` | `:2071` |
| A migration moves exactly one version | `E_MIGRATION_STEP`, `:192-201` | `:2086` |
| Each layer's migration chain starts at 1 with no gap | `E_MIGRATION_GAP`, `:203-219` | `:2078-2081` |
| The setting catalogue's version has a migration from every version below it | `E_CATALOGUE_MIGRATION`, `:220-245` | `:2082-2083` |

Migration steps can rename a setting, map values, retire values, retype capsules and rename a part
(`schemas/migration.schema.json:17-26`). validate.mjs checks that rename and retype targets exist
(`validate.mjs:2087-2090`). The valid corpus already holds a setting-catalogue migration from 1 to 2
(`examples/valid/migration-catalogue-2.json`) while `catalogue/settings.json` stays at `"version": 1`. Nothing checks
a type's `version` against its history: no type history exists.

### 1.4 How a change set's put is checked against a trial world today

The change set's properties are `schema id made_by intent base_world_revision check_only put delete set reset state
state_reset text` (`node -e` over `schemas/change-set.schema.json`'s `properties`). `put.capsule` is
`$ref urn:capsuleer:capsule:1` (`change-set.schema.json:20-23`), so only a capsule can be put.

Probe `change-set-type.json` is a change set whose `put[0].capsule` is a `capsule-type@1` document and which has an
extra `"types": []`:

```
$ node capsuleer-schemas/validate.mjs target/rev-probe/change-set-type.json
REFUSED change-set-type.json.put[0].capsule.schema: must be "capsuleer/capsule@1"
REFUSED change-set-type.json.put[0].capsule: unknown field "version"
... (one line each for label_key, purpose, renderer, policy, parts)
REFUSED change-set-type.json: unknown field "types"
$ cargo run -q --offline -p capsule-compiler --bin capc -- check target/rev-probe/change-set-type.json
{"phase":"schema","code":"S_REQUIRED",...,"message":"missing \"type\""...}   (and missing revision, owner, origin, text)
... "unknown field version" ... "message":"unknown field types"
```

**validate.mjs `checkChangeSet`** (`validate.mjs:2123-2256`):
1. A bad envelope stops the check. A put whose capsule fails its shape is refused, and the rest is still checked
   (`:2124-2131`).
2. It checks `base_world_revision` against the world (`:2132-2133`).
3. It deep-copies the world into `trial` (`:2134`). Each sound put checks `replaces_revision` against the stored
   revision, and the capsule's own `revision` must be that plus one. The capsule then replaces the trial's entry
   (`:2139-2149`).
4. Deletes, setting `set`/`reset`, `state`/`state_reset` and `text` apply to the trial with the same revision rules
   (`:2150-2231`).
5. A delete of a capsule another capsule still uses is refused (`:2235-2249`).
6. The trial is set to the next world revision and the whole-world `meaning(trial)` check runs (`:2252-2255`). This is
   the step that makes every surviving capsule, stored value and stored state pass against everything the set changed.

**capc** (`src/resolve.rs:1940-2060` and on) does the same. It clones the world into `trial` (`:1959`); a put that
isn't a sound capsule never reaches it (`:1972-1980`). It refuses `R_REPLACES_REVISION`, `R_CAPSULE_REVISION` and
`R_DUPLICATE_TOUCH` (`:1982-2025`), puts the capsule in the trial's table (`:2039-2046`) and then runs every phase over
the trial.

**Incremental checks.** The held session's incremental check (`src/incremental.rs:3-9`) splits world-wide checks into
units, one per capsule, stored value or trace (`:16-22`), and re-runs only the units a change touches. Types and
catalogues are not units. `Session::check_change_set` (`src/checkpoint.rs:471-490`) accepts exactly one change-set
document.

**The store.**
- `apply_cached` (`fork/capsule-store/src/lib.rs:549-591`) checks the set in the held session and refuses anything
  but a change set (`:559-561`).
- `prepare` (`:416-503`) turns put, delete, text, set, reset and state into row patches.
- All of it commits as one patch, with the session's `advance`, or not at all (`:567-588`).
- The code says outright that "change sets cannot edit catalogue inputs. Their trusted identity is unchanged"
  (`:573-574`): the foreground save doesn't change the catalogue binding; checkpoint persistence recomputes it
  after the foreground write (`checkpoint_pending`).

## 2. Proposal

### 2.1 Fields

Three new optional arrays, alongside `put`:

```json
{
  "types": [{ "type": { "schema": "capsuleer/capsule-type@1", "id": "...", "version": 2, "...": "..." }, "replaces_version": 1 }],
  "catalogues": [{ "catalogue": "setting_catalogue", "replaces_version": 1, "version": 2,
                   "add": [ { "id": "...", "since": 2, "...": "..." } ], "revise": [], "migration": { "schema": "capsuleer/migration@1", "...": "..." } }],
  "schemas": [{ "adopt": "urn:capsuleer:keymap:2", "replaces": "urn:capsuleer:keymap:1" }]
}
```

- **types**: the whole `capsule-type@1` document, with `replaces_version` named on the entry as `replaces_revision` is
  for a put.
  - A new type: `replaces_version: null` and `version: 1`.
  - The next version: `replaces_version` is the held version and `version` is one more.
  - A type document is small (`schemas/capsule-type.schema.json` has 15 properties), so carrying it whole is
    reasonable.
- **catalogues**: a delta, not a whole document, because the setting catalogue holds 130 settings (`node -e` over
  `catalogue/settings.json`).
  - It is a delta because settings are never removed (section 1.3).
  - `add` gives new setting definitions, each `since` the new version.
  - `revise` gives replacement definitions for existing ids.
  - `migration` is the `setting-catalogue` migration from `replaces_version` to `version`. It is required unless the
    world already holds that step: `E_CATALOGUE_MIGRATION` needs one, and a second copy of a held step would break the
    chain (`E_MIGRATION_GAP` sorts the `from_version`s and expects 1, 2, ...).
  - No "new catalogue" exists: the world has exactly one setting catalogue and one core, at fixed paths
    (`src/lib.rs:512-515`, `validate.mjs:2274`). A new set of settings comes as a package. So
    `replaces_version: null` is refused, and `catalogue: "core"` is refused until question Q2 is settled.
- **schemas**: adopt by reference. A schema is installed code-side data that both checkers and the runtime's digest
  read (section 1.1, 1.2), so a change set names a `$id` the installed toolchain already ships rather than carrying
  schema text (question Q4).
  - A new schema: `replaces: null` for a `$id` with no earlier version.
  - The next version: `replaces` names the adopted `$id` it supersedes.

### 2.2 Checks (both checkers, in the trial, before `meaning(trial)`)

**Types**
1. **Version.** `replaces_version` equals the held version, or null when the id is new. A stale or missing one is
   refused like a stale put (`R_REPLACES_VERSION`). `version` is exactly `replaces_version + 1`, or 1 for a new type.
2. **Ownership.** A core type can't be revised (Q2). A package's type can be revised only by a set made by that
   package or the system (Q6). One id appears at most once across `types`.
3. **Pins.** The trial holds only the new version, as today's one-per-id tables do (Q1). Every capsule that survives
   the set and pinned the old version must be re-put in the same set, pinned to the new version. Otherwise the set is
   refused naming each one ("capsule X still pins type T version N"). This is the same rule REQ-0025 gives deleting a
   used capsule.
4. **What may change.** The `id` can't change. Removing a part, host, form or policy key, changing the renderer, or
   tightening a policy is allowed only if every surviving capsule and stored value still passes. `meaning(trial)`
   already checks this: setting values against type policy (`validate.mjs:2061`), hosts, parts, design values and
   renderer contracts. No separate list of forbidden changes is needed.
5. **Puts in the same set.** Puts are checked against the trial's new type. A put pinned to `version + 1` without the
   matching `types` entry is refused as today (`R_TYPE_VERSION`).
6. **Incremental checks.** A type revision touches every unit of every capsule of that type (`src/incremental.rs:16-22`
   has no type units). The session falls back to the full check for that phase.

**Setting catalogue**
1. **Version.** `replaces_version` equals the held catalogue version, and `version` is one more.
2. **New settings.** Each `add` id is new, `since` equals `version`, and the trial's ledger becomes the held ledger
   plus the added ids in order (`E_LEDGER_MISSING` would otherwise fire).
3. **Revised settings.** Each `revise` id exists. Its `group` and `since` are unchanged and it keeps every scope a
   stored value uses. Every stored value and every capsule's own value must still pass its new `value_type`, unless the
   `migration` maps or retires it.
4. **Migration.** The trial holds exactly one migration from `replaces_version` to `version`: the carried one, or
   one already in the world, never both. Its steps run on the trial's stored values before `meaning(trial)`, and its
   rename and retype targets exist.
5. **Runtime.** The store refuses a revision whose `version` its runtime doesn't ship: images it emitted afterwards
   would be refused by `R_CATALOGUE` (`crates/capsule-runtime/src/lib.rs:229-233`). File mode checks without that
   limit (Q3).

**Schemas**
1. **Installed.** The adopted `$id` is installed and listed in `schemas/index.json`.
2. **Version.** It names the same schema as `replaces` (same `urn:capsuleer:<name>:`), with version exactly one more.
   `replaces` must be the currently adopted `$id`.
3. **Stored documents.** Every stored document and value checked against the old schema must pass the new one, or be
   moved by a migration in the same set. The document tag table (`BY_SCHEMA`, `DOCUMENT_TYPES`) becomes the world's
   adopted set rather than a constant.
4. **Puts in the same set** are checked against the adopted schema.

**All kinds, with puts**
- **Order.** Revisions apply to the trial first, then puts, deletes, set, reset, state and text, then
  `meaning(trial)`.
- **All or nothing.** One refusal anywhere refuses the whole set. An entry left unchecked because the revision it
  depends on failed is named "unchecked", as today's `set` entries are for a refused put (`validate.mjs:2165`).

### 2.3 What the store must do

- **Types.** Write each revised type as one `Document` row:
  - A standalone type replaces its document's `template`.
  - A package's type replaces its entry in the package document's template.
  - A new type gets a row named `{name}@{revision}.types[i].type`, as new capsules are named (`lib.rs:431-437`).
- **Setting catalogue.** Rewrite the catalogue document's template with the added and revised settings and the new
  `version`. Append the added ids to the ledger document. Add the migration as a new document row.
- **Schemas.** Record the adopted set in the world row (a new field beside `catalogues`, `lib.rs:103`).
- **The binding.** Recompute `StateBinding.catalogues` (and `schemas` for an adoption) in the same commit
  (`checkpoint.rs:403-414`). Today's comment that change sets can't edit catalogue inputs (`lib.rs:573-574`) then no
  longer holds. A checkpoint persisted with the old binding would be refused on restore (`checkpoint.rs:446`).
- **Commit.** Mark `checkpoint_pending` and `image_pending`, as today (`lib.rs:575-576`). Commit everything in the one
  patch, so an interrupted save leaves no partial row (REQ-0025).
- **Check only.** With `check_only: true`, write nothing (`lib.rs:562`).

### 2.4 Examples

**Type, valid**: `statusline.panel` gains a part, and its one capsule is re-pinned in the same set. On the corpus
world, `statusline.panel` is version 1 and `statusline.panel.main` is revision 1 (`examples/valid/status-line.json`).

```json
{
  "schema": "capsuleer/change-set@1", "id": "statusline.badge-part", "made_by": { "kind": "package", "id": "statusline" },
  "intent": "Give the status panel a badge part.", "base_world_revision": 0, "check_only": true,
  "types": [{ "replaces_version": 1, "type": {
    "schema": "capsuleer/capsule-type@1", "id": "statusline.panel", "version": 2, "label_key": "type.panel",
    "purpose": "A panel whose own program publishes its status text.", "renderer": "frame", "forms": ["full", "compact"],
    "policy": { "*": "on" },
    "parts": [{ "name": "frame", "label_key": "part.frame" }, { "name": "status_line", "label_key": "part.status_line" }, { "name": "badge", "label_key": "part.frame" }],
    "hosts": [{ "name": "children", "label_key": "host.children", "accepts": ["*"], "max_children": 32 }],
    "logic": { "op": "program" } } }],
  "put": [{ "replaces_revision": 1, "capsule": {
    "schema": "capsuleer/capsule@1", "id": "statusline.panel.main", "type": { "id": "statusline.panel", "version": 2 }, "revision": 2,
    "owner": { "kind": "package", "id": "statusline" }, "origin": { "made_by": { "kind": "package", "id": "statusline" }, "created_ms": 1793059200000 },
    "text": { "title_key": "type.panel", "intent": "Publish this panel's status from its own text rule.", "description": "A panel with a declared status output wired from a constant text rule inside it." },
    "ports": [{ "name": "status", "direction": "out", "value_type": { "kind": "text", "max_bytes": 128, "format": "plain" } }],
    "wires": [{ "from": { "capsule": "statusline.panel.main.message", "port": "out" }, "to": { "capsule": "statusline.panel.main", "port": "status" } }] } }],
  "delete": [], "text": {}
}
```

**Type, refused**: the same `types` entry with no put. The checkers would print
`statusline.badge-part.types[0]: capsule statusline.panel.main still pins type statusline.panel version 1`.

```json
{
  "schema": "capsuleer/change-set@1", "id": "statusline.badge-part-unpinned", "made_by": { "kind": "package", "id": "statusline" },
  "intent": "Revise the panel type but leave its capsule on the old version.", "base_world_revision": 0, "check_only": true,
  "types": [{ "replaces_version": 1, "type": { "schema": "capsuleer/capsule-type@1", "id": "statusline.panel", "version": 2,
    "label_key": "type.panel", "purpose": "A panel whose own program publishes its status text.", "renderer": "frame",
    "policy": { "*": "on" }, "parts": [{ "name": "frame", "label_key": "part.frame" }, { "name": "status_line", "label_key": "part.status_line" }],
    "hosts": [{ "name": "children", "label_key": "host.children", "accepts": ["*"], "max_children": 32 }], "logic": { "op": "program" } } }],
  "put": [], "delete": [], "text": {}
}
```

A new type has the same shape with `"replaces_version": null` and `"version": 1`. Giving a new id `"version": 2` is
refused ("a new type starts at version 1").

**Setting catalogue, valid**: version 1 to 2 adds one setting. The corpus world already holds the migration from 1
to 2 (`examples/valid/migration-catalogue-2.json`), so the entry carries none and the held one applies.

```json
{
  "schema": "capsuleer/change-set@1", "id": "catalogue.v2-badge", "made_by": { "kind": "system", "id": "release" },
  "intent": "Add appearance.badge to the setting catalogue.", "base_world_revision": 0, "check_only": true,
  "catalogues": [{ "catalogue": "setting_catalogue", "replaces_version": 1, "version": 2,
    "add": [{ "id": "appearance.badge", "group": "appearance", "value_type": { "kind": "bool" }, "default": false,
      "scopes": ["shared", "personal"], "label_key": "setting.appearance.badge.label", "since": 2 }],
    "revise": [] }],
  "put": [], "delete": [], "text": { "en-GB": { "setting.appearance.badge.label": "Badge" } }
}
```

**Setting catalogue, refused**: `"version": 3` against held version 1 is refused ("expected version 2"). The revise
narrows `appearance.opacity` (an int from 0 to 100, `catalogue/settings.json`) to at most 50. In a world holding a
stored opacity above 50, with no migration step mapping it, that stored value would also be refused by its existing
range check, naming this revision entry.

```json
{
  "schema": "capsuleer/change-set@1", "id": "catalogue.v2-opacity", "made_by": { "kind": "system", "id": "release" },
  "intent": "Cap opacity at 50 per cent.", "base_world_revision": 0, "check_only": true,
  "catalogues": [{ "catalogue": "setting_catalogue", "replaces_version": 1, "version": 3, "add": [],
    "revise": [{ "id": "appearance.opacity", "group": "appearance", "value_type": { "kind": "int", "min": 0, "max": 50, "unit": "percent" },
      "default": 50, "scopes": ["shared", "personal"], "label_key": "setting.appearance.opacity.label", "since": 1,
      "help_key": "setting.appearance.opacity.help" }] }],
  "put": [], "delete": [], "text": {}
}
```

**Schema, valid**: adopt the next keymap schema. This is valid only once a toolchain ships
`urn:capsuleer:keymap:2`. Today `schemas/index.json` lists only `:1`, so in today's corpus this example is refused, as
the next one is.

```json
{
  "schema": "capsuleer/change-set@1", "id": "schemas.keymap-2", "made_by": { "kind": "system", "id": "release" },
  "intent": "Move the world to keymap schema 2.", "base_world_revision": 0, "check_only": true,
  "schemas": [{ "adopt": "urn:capsuleer:keymap:2", "replaces": "urn:capsuleer:keymap:1" }],
  "put": [], "delete": [], "text": {}
}
```

**Schema, refused**: it skips a version and names a schema that isn't installed. The checkers would print
`schemas[0]: urn:capsuleer:menu:3 isn't an installed schema` and `schemas[0]: adopts version 3 after 1; expected 2`.

```json
{
  "schema": "capsuleer/change-set@1", "id": "schemas.menu-3", "made_by": { "kind": "system", "id": "release" },
  "intent": "Jump the menu schema ahead.", "base_world_revision": 0, "check_only": true,
  "schemas": [{ "adopt": "urn:capsuleer:menu:3", "replaces": "urn:capsuleer:menu:1" }],
  "put": [], "delete": [], "text": {}
}
```

## 3. Open questions and the build

### 3.1 For owner or the lead

| # | Question | Option the evidence favours | Why |
|---|---|---|---|
| Q1 | After a new type version is saved, does the old one stay in the world? | No. The world holds one version per type id, and every capsule pinned to it is re-pinned in the same set. | Both checkers key types by id alone and refuse a second version (section 1.2 probes, `validate.mjs:313`, `resolve.rs:502-535`). Migrations "keep originals" (`migration.schema.json:5`), so history survives without a second live version. (An earlier draft cited `lib.rs:420-428` here; those lines deactivate a session's baseline trial documents, not superseded type versions. Corrected by the lead on 2026-11-04 after review 2576.) Holding two versions would re-key every type table and the image. |
| Q2 | Who may revise the core catalogue or a core type? | No change set. The core ships with a release. | The runtime compiles `core.json` in (`capsule-runtime/src/lib.rs:101`) and refuses images built against another core version (`:229-233`). Its ops, renderers and effect actions are code, so a data-only core revision couldn't run. |
| Q3 | May a running store save a setting-catalogue revision? | Only to a version its runtime ships. Otherwise file mode only, for release tooling. | The runtime refuses an image whose `built_against.setting_catalogue` differs from its own (`lib.rs:229-233`). The alternative, the image carrying its catalogue, changes ARC-0011's "the runtime ships the catalogue" and is a larger decision. |
| Q4 | Is a schema revision data the change set carries, or a schema the toolchain ships that the set adopts? | Adopt by reference. | Schemas load from installed files in both checkers (`validate.mjs:91-99`, `schema.rs:183-198`) and feed the runtime's digest (`lib.rs:244`). A new schema's meaning checks are code, so schema text alone in a change set couldn't be checked. |
| Q5 | Can a change set revise a package's type, or only a new package version? | Yes, the change set may revise it, since puts already edit package capsules (`lib.rs:304-309`, `prepare` `:430-439`). A package's own `version` bump stays a separate install question. | It keeps one write path. Package types have no history today either. |
| Q6 | Who may make a type revision: any person, or only the owning package or the system? | The owning package or the system for a package's types; anyone for a standalone type. | `made_by` already has those kinds (`change-set.schema.json:11`). The checkers already enforce package namespaces and ownership (`evolution.rs:249-340`). |
| Q7 | Must a type revision re-put every pinned capsule, or may a capsule-type migration re-pin them? | Re-put first. A migration later. | Re-put uses today's checked path. `retype_capsules` exists (`migration.schema.json:22`) but changes a type id, not a version, and nothing applies migrations to capsules yet. |

### 3.2 Build tickets, in order

1. **Type revisions in both checkers.** Files: `capsuleer-schemas/schemas/change-set.schema.json`, `validate.mjs`,
   `crates/capsule-compiler/src/resolve.rs`, `src/incremental.rs`, `capsuleer-schemas/README.md` (change-set
   section), `examples/valid` and `examples/invalid` with `expect.json`, `crates/capsule-types` (regenerated), and
   tests. Done when:
   - `types` entries are checked as in section 2.2.
   - The valid and refused type examples above are in the corpus and both checkers agree on them (the differential).
   - A put pinned to the new version without the revision is refused.
   - The incremental session's result equals the full check's on a type revision.
2. **The store saves type revisions.** Files: `fork/capsule-store/src/lib.rs` and its tests,
   `crates/capsule-compiler/src/checkpoint.rs` (the binding after advance). Done when:
   - A saved type revision rewrites its document row and commits the new binding in the same patch.
   - A restore after the save is accepted.
   - An interrupted save leaves no partial row.
   - `check_only` writes nothing.
3. **Setting-catalogue revisions.** Needs Q3 settled. Files as ticket 1, plus `evolution.rs` (checks against the
   trial's ledger) and the store's catalogue and ledger rows. Done when:
   - `catalogues` entries are checked as in section 2.2, with the migration applied to stored values in the trial.
   - The valid and refused catalogue examples are in the corpus.
   - The store refuses a version its runtime doesn't ship.
4. **Schema adoption.** Needs Q4 settled. Files: both tag tables (`validate.mjs:206-213`, `schema.rs:32-45`) made
   world data, the change-set schema, the store's world row, and the image digest. Done when:
   - An adoption of an installed next version is accepted, and an uninstalled or skipped one is refused.
   - Stored documents are re-checked against the adopted schema.
5. **Re-audit IMP-0022.** Done when its "type, catalogue and schema revisions" clauses
   (`PRD/research/imp-0022-audit.md:25`, `:101`, `:134`) are each met or recorded as deferred by Q2, Q3 or Q4.
