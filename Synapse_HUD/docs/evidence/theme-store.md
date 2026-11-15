# Evidence: theme store with all 21 themes (IMP-0008, TST-0005)

Built and tested on the owner's PC inside the repo only: the repo `.venv`, temp databases under the system temp folder
(removed by each test), never `runtime/hud.db`. Synapse_Overlay was only read; nothing of it was run or changed. No
process, window or port involved.

## What was built

- `scripts/import_themes.py`: reads the old overlay's 21 theme files, 21 skin files and its `overlay-theme.v2`,
  `overlay-theme.v1` and `overlay-skin.v1` schemas, checks every source file against its own schema, and writes 45 seed
  files: the `theme` and `skin` kind records, `store.themes`, 21 `theme.*` records and 21 `skin.*` records. Run again it
  writes the same bytes; `--check` writes nothing and lists every difference between `data/seed` and the source.
- `data/seed/kinds/theme.json`: the kind's field schema is the overlay's v2 schema carried over whole (palette of 12,
  categories, material, shape, depth, type, controls, density, effects, and the optional lighting, scale, space and
  components groups, with their `$defs`). Only the record's id (`theme_id`), its label and the format version (`2`) move
  to the envelope and the kind. One field is added, `source`: the file, its format version and its SHA-256.
- Thirteen source files are overlay-theme.v2 and are imported as they are. Eight (aurora, contrast, daylight, frost,
  graphite, midnight, paper, terminal) are overlay-theme.v1 files (colours, font, radius, edge). They are imported the
  way the overlay itself reads them (`style.as_v2`): a solid theme with every v2 group filled from the v1 values. The
  one v1 colour v2 has no group for, `code`, is kept in `source.unmapped`.
- `data/seed/kinds/skin.json` and 21 skins: a skin points at its theme (`fields.theme`) and keeps its per-part changes
  (`parts`) where the source has them (aurora, daylight, frost, graphite, midnight, paper, terminal).
- `synapse_hud/core/themes.py`: the theme in use is the `theme` setting on the `store.themes` record (declared by the
  theme kind, default `theme.fluent-mica`, the theme of the overlay's default skin). `use_theme` changes that one record;
  `theme_in_use` reads it.

## Checks run

`.venv/Scripts/python.exe scripts/import_themes.py --check` after the import:

```
source: 21 themes (13 v2, 8 v1 read as v2), 21 skins; seed files differing: 0 of 45
```

`.venv/Scripts/python.exe -m unittest tests.test_themes -f`: `Ran 5 tests in 6.785s`, `OK`:

- all 21 load and validate, each has every group and the 12 palette colours, and each has a skin pointing at it;
- a theme missing any one of the 9 groups is refused (create and update), as are a bad colour, a missing palette colour,
  an unknown material and an unknown font;
- a new theme is a new record, and can be put in use;
- switching through all 21 themes changes only the `store.themes` record (every other node keeps its revision), a skin
  or a missing id is refused, and the setting's own schema refuses a non-theme id;
- the seed equals what the source files produce (21 theme files, 21 skin files counted at the source).

`.venv/Scripts/python.exe -m unittest discover -s tests -f`: `Ran 17 tests ... OK`. One existing test was corrected:
`tests/test_store.py` pinned the exact set of shipped kinds and its own comment said theme and skin arrive with
IMP-0008, so the two names were added.

`validate_records.py`: `Decisions, pitfalls, adoption and planning records passed`.

## Not covered here

- Drawing from the tokens (the token to CSS mapping in the ticket's text) and the render tool are IMP-0009; nothing
  here draws. TST-0013 (the owner picks each of the 21 themes on the control dock) needs that and the control dock.
- Placement rules (what may sit under `store.themes`) and the cascade that resolves `theme` for a dock are the tree
  engine's (IMP-0006); today the setting is read from the store record.
- The comparison with the old overlay's files runs only where `D:/Projects/Synapse_Overlay` exists.
