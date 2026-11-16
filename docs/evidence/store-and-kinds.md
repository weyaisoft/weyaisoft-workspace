# Evidence: record store, kinds and schemas (IMP-0005, TST-0002)

Built and tested on the owner's PC inside the repo only: the repo `.venv`, temp databases under the system temp folder
(removed by each test), never `runtime/hud.db`. No process, window or port involved.

## What was built

- `synapse_hud/core/store.py`: one SQLite database (WAL), table `nodes` (envelope columns plus a JSON body of fields,
  settings and permissions, `revision`, `seed_hash`, `seed_body` from migration 2), `seed_removed`, `meta` and `schema_version`. Forward-only
  `MIGRATIONS`; a database at a later version raises `NewerDatabase` and is left as it was. `create`, `update` and
  `delete` check the record in the same transaction; `update` and `delete` take the revision read and raise
  `StaleRevision` with the current record when it moved on. `load_seed` checks the whole shipped set, then adds new
  records, updates changed ones the owner has not touched, merges a shipped change into one he changed key by key (his
  changed keys stay his; a merge its kind refuses leaves his record as it was, named in the report and host.log),
  keeps his deletions, and re-checks every node
  before committing. `add_file` keeps asset bytes under the SHA-256 of their content.
- `synapse_hud/core/kinds.py`: each kind's schema registered as `urn:synapse-hud:kind:<name>`, the node envelope
  (`data/schemas/node.v1.schema.json`) as `urn:synapse-hud:node`; a record is checked for envelope, its kind's
  fields, its settings against the settings the kinds declare (each declared once), and each permission against the
  permission kind. A write to a kind re-checks every node.
- `data/seed/kinds/`: 27 kind records, all in the one kind shape (schema, declares_settings, default_settings,
  sits_under, top_level, holds, default_menu, actions, inputs, outputs, tools, capabilities). The `kind` kind checks
  kind records, itself included, and its `schema` field must pass the JSON Schema 2020-12 metaschema. Button and
  the content and mark kinds share the button's `face` definition. `data/seed/stores/`: kinds, assets, templates,
  and agents and providers.

## Checks run

`.venv/Scripts/python.exe -m unittest tests.test_store -f -v`:

```
test_new_kind_is_only_a_new_record ... ok
test_newer_database_is_refused ... ok
test_record_breaking_its_kind_is_refused ... ok
test_seed_upgrade_keeps_owner_changes ... ok
test_shipped_records_validate ... ok
test_stale_revision_is_refused ... ok
Ran 6 tests in 4.479s
OK
```

`.venv/Scripts/python.exe -m unittest discover -s tests -f`: `Ran 12 tests ... OK` (the store is shared core, so the
project's small set ran too).

A one-off run printed why each bad record in the refusal test is refused, to confirm none passes by accident:

```
fields/label: 5 is not of type 'string'
fields: Unevaluated properties are not allowed ('colour' was unexpected)
kind: unknown kind 'gauge'
settings: Additional properties are not allowed ('glow' was unexpected)
settings/orientation: 'diagonal' is not one of ['row', 'column']
permissions/0/answer: 'maybe' is not one of ['allow', 'ask', 'deny']
parent_id: no node 'dock.nowhere'
fields/schema/type: 5 is not one of ['array', 'boolean', 'integer', 'null', 'number', 'object', 'string']
```

## Not covered here

- Placement rules (sits_under, holds, top_level), loops, cascade and permission answers are stored in the kinds but
  enforced by the tree engine (IMP-0006, TST-0003).
- The theme and skin kinds and their store come with IMP-0008; the other stores of REQ-0011 (layouts, programs,
  services, voices, lighting, text, modes, secrets) arrive with the kinds that fill them.
- Validation uses the pinned `jsonschema` (ARC-0002); ARC-0004's text was corrected from Ajv in review (revision 3).
