<!-- trace: BRN-0007 REQ-0007 -->
# TradeSniper-V2 capsules: database module, settings and the owner's recorded requirements

Mined 26 Oct 2026 (review mode, read-only) by a sub-agent, for the Capsuleer schema set. File paths and record ids
refer to the TradeSniper-V2 repository.

## Not covered by the first proposal, or surprising

1. **The module capsule is almost empty, and its ids are revision-scoped.** The `capsule` table holds only `id`,
   `capsule_id`, `revision_key`, `owner` and `revision` (logic_rows.rs:14-23), and its primary key is
   `<program>@<rev>/<capsule>`. A shell capsule key (`CapsuleDef.key`) is a separate identity: there was never one
   canonical id. → *Version 1: one canonical dotted id plus revisions.*
2. **Three id formats clash:**
   - logic ids: `[A-Za-z0-9_-]`, up to 64 characters
   - shell keys: dots and `*` families, at most 40 bytes, hashed beyond that (`nestedKey`)
   - logic nodes `<id>:<capability>` and ports `<capability>.<port>`
3. **The component list is closed and lives in code:** `data_binding`, `logic_rule`, `timer_config`, `cycle_config`
   and `program`. Data sources are a hard-coded list of 18 names (logic_rows.rs:291). Latch, window, speaks, animation
   and bot were designed but have no tables.
4. **Presets can only add.** `apply_capsule_preset` attaches components but never removes them, so a type could not
   decide what is allowed. → *Version 1: type policy on, locked, hidden or off.*
5. **"Capsule type" meant two different things.** In the code it is a bundle of logic components. In the owner's CHG-0041
   and T-0081 it decides which universal settings are editable. Only the code meaning was built.
6. **ui-capsule v3 was never merged.** Padding and gap_before only exist on an unmerged branch.
7. **Limit mismatch:** the module accepts `max_visits`, but the settings kind refuses that field.
8. **Text values were half-built:** `PortType::Text` exists, but strings never convert and there is no speak
   component.
9. **No type-default layer existed.** Values resolved as override, then personal, then shared. → *Version 1 adds
   type default and instance layers.*
10. **Versioning was per settings kind,** with one-off carry-over scripts. → *Version 1: a migration schema and a
    catalogue version.*
11. **A capsule's details were scattered across five stores:**
    - the catalogue
    - ui-placement
    - ui-capsule
    - ui-capsule-names
    - ui-behaviours

    → *Version 1: one record plus one setting catalogue.*
12. **Ids are made at runtime** for tabs, cells and wallet rows. → *Version 1: families with a binding.*
13. **Some capsule-like things are separate tables:** dashboard tiles, speech lines, attention calls and layout claims.
14. **App-level identity is missing.** Only layouts carry `app`.

## Inventory by group

| Finding | Where | Group | Note |
|---|---|---|---|
| Capsule key and id formats | logic_rows.rs:252; model.ts:89; catalogue | Identity | See items 1 and 2 |
| Catalogue id, title_key, purpose | capsule-catalogue.json; DEC-0022 | Identity | Families with `.*` |
| Revision key `<program>@<rev>` | logic_rows.rs:259 | Identity | Immutable revisions; `expected_revision` |
| Owner identity | logic_rows.rs `authorize_owner` | Identity / Access | Owner or module owner writes |
| Label and tooltip | ui_text table; kind tradesniper.ui-text (label up to 160 bytes, tooltip up to 800) | Text | Locale scope; `{placeholders}` |
| Personal heading name | ui-capsule-names | Text | Up to 40 bytes; reset returns the catalogue title |
| Debug label colour | ui-debug | Text / Appearance | 16 colours |
| Brand logo path | ui-shell v3 | Content | App level |
| Static or animated icon per capsule | CHG-0030; CapsuleDef.icon | Content | Not stored per capsule |
| Count badge, follows chip | CapsuleDef | Content | |
| Body, line, compact, plain, toolbar renderers | CapsuleDef | Content | React only; CHG-0041 says allow-listed renderer |
| Capsule shape | ui-theme shape, capsule-shapes | Appearance | Six shapes |
| Children and parent | capsule_child; Entity parent | Structure | Cycles refused; max depth 4 (DEC-0015) |
| Nested UI children | nestedKey; home; settle() | Structure | Detach keeps the binding |
| Program container | program flag; ProgramRow | Structure / Logic | Statuses: draft, component, active |
| Tabs host | CHG-0116; ui-header | Structure | Folder-style tabs |
| Every data cell is a capsule | CHG-0027; DEC-0011 | Structure / Data | Promoted when interacted with |
| Target pane and link | CHG-0004; ui-placement | Placement | key, target, display (full/compact/icon), shown, foldable |
| Bars | ui-bars | Placement | 16 fields; layer, on_top |
| Bar arrangement | ui-bar-layout v4 | Placement | name, position, gap, gap_next, resizable, min/max thickness; space_above/below |
| Page gap | ui-page | Layout | |
| Moves and drag handle | ui-capsule | Placement / Interaction | moves (nowhere/anywhere/only), move_to, drag_with |
| Floating position | ui-capsule | Placement | float_x, float_y, float_width, float_layer |
| Size and spacing | ui-capsule v2; CHG-0129 | Layout | height, width, min/max, resizable, resize_x, gap_after (-1 means the place's gap); v3 padding and gap_before |
| Page layout lock | ui-shell | Layout / Interaction | locked; show_other_cogs |
| Visible share | CHG-0008 | Behaviour / State | "a capsule should always know how much of its content is visable"; not stored |
| Collapse and fold | fold table; Placement.foldable; CapsuleDef.folded | State / Behaviour | Per person |
| Right-click behaviours | ui-behaviours v2 | Interaction | Ordered items plus suggestions; per capsule, type or globally |
| Slash commands | CHG-0115 | Interaction | Not built |
| Hotkeys, keywords, labels | CHG-0013 | Interaction | Not built; voice, coloured edges, gesture, gaze |
| Transitions | ui-theme switch-transition; CHG-0013 | Behaviour / Appearance | Eleven named; 200-5000 ms; direction |
| Appearance tokens | ui-theme | Appearance / Design | About 90 colour tokens, font, text size, corners, density, shadow, tooltip delay, background, wallpaper |
| Opacity and look in every cog | CHG-0145 | Design | Requested |
| Per-part styling | CHG-0041; CHG-0022 | Design | Little exists |
| Hider, notice, animation capsules | ui-hider, ui-notice, ui-animation | Appearance / Behaviour | Sizes, layer, duration |
| Data binding | Binding {source, port_type} | Data | Source must match the declared type |
| Change index | watch; dependency | Data | Only wired rules run |
| Graph display | ui-graph | Data / Content | Metric, lines, range, scale, legend, crosshair, height |
| Pools table | ui-pools v4 | Data / Content | Columns, details, lines, age bands |
| Saved views | ui-view | Data | Registry kind; global and user scope |
| Value types | value.rs | Value types | PortType: Num(unit), Bool, Signal, Text; Known/Unknown/Error with a reason |
| Units | Unit | Value types | UsdCents, Gbp, Ms, Bp, Token, Ratio, Count; never combine except through ratio or Convert |
| Number model | Fixed | Value types | i128 with 9 decimals; refuses over 9 places; checked arithmetic; four rounding modes |
| Validity rules | logic-engine.md §1 | Value types | Not-unknown; all-of / any-of; only a known true passes; disabled lever = bypass |
| Cell value format, thresholds, colour | CHG-0027 | Value types / Appearance | Not built |
| Op vocabulary | plan.rs Op | Logic | 22 ops; fixed ports; required, many and combinational flags |
| Ports | capsule_port | Logic | Typed |
| Wires | wire | Logic | Duplicate, dangling, double-writer and loop checks |
| Plan validation | validate() | Logic | Max nodes, fan-out, fan-in, depth, levels |
| Plan limits | DEC-0015; tradesniper.logic/limits | Logic / Settings | All are settings; writes refused if the setting is missing |
| Verdict and activation | ProgramRow.verdict_node; activate_program | Logic | Boolean output; plan pinned to its revision |
| Evaluation | evaluate, Outcome, NodeState, wake_at | Logic / State | Stateful: timer, latch, sample, peak, window |
| Cycles | CycleSpec | Logic | Anchored at the fill (DEC-0012); end reset or bounce |
| Progress wires | CHG-0095 | Logic / Appearance | Not built |
| Code capability and sandbox | CHG-0042 | Logic / Access | Not built; a sandbox's only output is its log |
| Nothing runnable in the database | CHG-0007 design | Schema rules | "declarative so no code runs from the database" |
| Setting kind structure | seed kinds[] | Setting definition | id, schema-version, mode, merge-strategy, scope-types, visibility, description, max-entries, value-schema |
| Value-schema keywords | seed | Setting definition | type, properties, required, additional_properties, max_properties, items, values, variants, enum_values, minimum, maximum, max_bytes, min/max_items, unique, format |
| Visibility | seed | Setting definition | private or authenticated |
| Scope types | seed | Settings | global only (system), global+user, global+locale, global+chain |
| Scopes | settings.tsx | Settings | Shared and personal rows; personal is only the fields changed |
| Global override | ui-overrides; T-0039 | Settings / Access | Map kind/key/field to {enabled, value}; display kinds only |
| Change request flow | settings_request; settings_sync.py | Settings / Access | Only the sync writes; refusals kept with a reason |
| Revisions | registry revision; expected-revision | Settings / State | Compare-and-swap |
| Settings in the cog | GlobalOverrides.tsx | Settings | "make everything configurable" (REQ-0008) |
| Settings as capsules | CHG-0019 | Settings / Structure | Summon or return a setting; agents group them |
| Permissions | DEC-0008 | Access | No roles; any signed-in person edits shared |
| Execution authority | design README | Access | Separate from settings; missing policy means deny |
| Per-app sign-in and data | CHG-0075 | Access | Apps don't read each other's data unless granted |
| Screen map, effect map | CHG-0008 | State | Coordinates, centres, grid cells, visibility |
| Layout snapshots | ui-layouts; layout_claim | State | Named snapshots, claims, journal |
| Speech state machine | speech_line | State | Queued to ended |
| Capsule type (preset) | capsule_type; preset_component | Capsule type | Name, version, owner; see items 4-5 |
| Refuse unknown fields | deny_unknown_fields; additional_properties false | Schema rules | Refuse, never guess |
| Atomic validation | write_revision | Schema rules | Whole-graph validation before any write |
| Optimistic revision | stale program revision | Schema rules | |
| Payload bounds | RowLimits.payload | Schema rules | Size checks before parsing |
| Catalogue enforcement | T-0056; BUG-0047 check | Schema rules | Only declared ids |

## the owner's stated requirements

- **Capsule anywhere:** "any capsule anywhere! should we add a target field and a linked field" (CHG-0004). Bars on any
  edge, expandable, layered, always on top.
- **Schemas and SDK:**
  - "schemas for all the capsule types or an sdk" (CHG-0007).
  - "capsules could contain logic and context and rules? and stored their relationship and where they are spatialy".
- **Agents operate the shell (CHG-0008):**
  - "it replies bottom right there is this much space there"
  - a hidden grid with "coordinates and center"
  - "a capsule should always know how much of its content is visable"
  - "if you place x there y, z will happen heres the effect map"
- **Drag and drop (CHG-0012):**
  - where a capsule may go: "an allow list ... or nowhere or anywhere"
  - split a capsule in 2
  - declare the space between two capsules
  - resize by dragging
  - "can the whole edge be declared as the drag point?"
  - floating
- **Transitions and input:**
  - a hotkey card stack with "semantic meaning/labels/keywords in a capsule" (CHG-0013)
  - voice commands
  - configurable speed and direction
  - per-app themes (CHG-0075)
- **Settings as capsules:** "if every setting is made a capsule you could bring specific settings capsules up on the
  screen" (CHG-0019).
- **Sweep (CHG-0027):**
  - "sweep all capsules and make sure anything that isnt a capsule becomes one ... settings, buttons, tabs"
  - "every cell of data is a capsule!"
- **Logic:**
  - "every capsule gets typed input and output ports ... stick them in a hidden encompassing program capsule"
  - "each capsule can have its own logo/icon/animated icon"
  - "clicking on it opens its zoomed in node view" (CHG-0030)
  - logic in the Fork's reducers (CHG-0032, DEC-0011)
  - limits: "go with your recommendations" (DEC-0015)
- **Every capsule has every setting:**
  - "what would happen if every capsule had every possible setting /capability and type selection just enabled or
    disabled certain settings" (CHG-0041)
  - "every capsule should have every setting. what changes what settings are allowed is the capsule type" (T-0081)
- **Size, spacing and position:**
  - "every capsule should have the size, spacing, and position settings and all of those should work if the correct
    toggles are on" (CHG-0129)
  - "where are a capsules opacity settings etc? they should be available in a capsules settings" (CHG-0145)
- **Code and sandboxes (CHG-0042):**
  - agent-written code inside capsules, stored in the database
  - "a sandbox could be another capsule type executable and observable but nothing outputs from it except logs"
  - sandboxes within sandboxes
- **Behaviours:**
  - configurable right-click per capsule (CHG-0049)
  - "/commands like open attention-dock" with autocomplete (CHG-0115)
- **Tabs on any capsule:** "can any capsule have tabs? ... capsules that look like a folder" (CHG-0116).
- **Alerts, sounds, assets:**
  - "any capsule that can output or terminate can be attached to the attention bar" (CHG-0096)
  - sound on any event (CHG-0105)
  - an asset store (CHG-0106)
- **Harness:**
  - "the wires could be progress wires they fill upp as tasks complete" (CHG-0095)
  - the harness as capsules (CHG-0072)
- **Search:** "search filtering for capsules" (CHG-0127).
- **Contract:**
  - "make everything configurable" (REQ-0008)
  - "everything is supposed to be a capsule! they are leaving off collapse expands" (DEC-0022)
  - mocks are built in the shell (DEC-0021)
- **No roles:** "we dont need to worry about roles" (DEC-0008).
