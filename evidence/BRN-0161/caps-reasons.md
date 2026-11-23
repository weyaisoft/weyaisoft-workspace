# Why each document-shape cap stays (REQ-0010 step 7)

The owner's rule for limits is "no limits without proof they are needed" (23 Nov 2026). He added: "I did not say go out
and find that proof", and "there might not be proof but the logic to why the caps were added might be protecting
something". So a cap in REQ-0010 point 5f's 24 document-shape rows stays only when proof is already on file or it
protects a named mechanism, written beside it here; a cap that protects nothing (a taste number) is removed. The
grouping below is the orchestrator's (an agent decision), made after step 7's measurement run was stopped; that run's
store figures count as proof on file (`caps-proof.csv`). Row ids are `limits-survey.md`'s. Every kept cap keeps
today's value. The 6 count rows of point 5g (D22, R20, T6, T7, T9, T11) are not part of this and stay as they are.

## Kept

### Group 1: one capsule must fit one database record

A capsule's whole body is one string field (`app/convex/schema.ts`, `capsule.body`), and Convex refuses a document over
1 MiB (https://docs.convex.dev/production/state/limits). Each of these bounds a part of one capsule, so together they
keep a capsule's body inside one record. No capsule-size check is added: these caps are what bounds it today.

| Row | Cap | Where |
|---|---|---|
| D10 | intent 160 characters, description 1,000 | `capsule.schema.json` `text.intent`, `text.description` |
| S1 | children a host holds, by host (`max_children`), under the capsule-type ceiling of 1,024 | `core.json` types' `hosts`; `capsule-type.schema.json` `hosts[].max_children` maximum |
| S7 | wires 4,096; flow edges 4,096 | `capsule.schema.json` `wires`, `flow` |
| S8 | ports 64, bindings 64, a type's ports 64 | `capsule.schema.json` `ports`, `bindings`; `capsule-type.schema.json` `ports` |
| S9 | values on one capsule 512, content props 128 | `capsule.schema.json` `values`, `content.props` |
| S13 | a named layout's entries 4,096 | `capsule.schema.json` `layout.entries` |
| S19 | a step's files 5, csv columns 64, trigger sources 64, secret users 64 and effects 64, select (member) values 256 | `capsule.schema.json` `$defs/Op` |
| D9 | a text entry's 2,000 characters | `text.schema.json` `$defs/Entries` |

Proof on file: S7, in the stopped run (`caps-proof.csv`): 65,536 wires ran Node out of memory in the store call; 16,384
flow edges took 31.8 s in one store call (1,559 MiB), and 65,536 failed after 245.6 s ("Offset is outside the bounds of
the DataView").

### Group 2: checking cost grows faster than size

| Row | Cap | Where | Mechanism |
|---|---|---|---|
| S10 | states 64, entry and exit actions 32 each, transitions 256, regions 8 | `capsule.schema.json` `machine`; `crates/capsule-compiler/src/logic.rs` and `crates/capsule-runtime/src/machine.rs` `MAX_REGIONS` | The schema's own text: "so checking a machine stays bounded". Parallel regions multiply the state space. |
| R14 | `max_parallel` 16 | `capsule.schema.json` `$defs/Op` | Parallel runs each hold a run's budgets. |

### Group 3: nesting depth

| Row | Cap | Where | Mechanism |
|---|---|---|---|
| S10 | a machine's nesting, 8 | `logic.rs` and `machine.rs` `MAX_DEPTH` | Nested states are walked recursively. |
| S20 | JSON nesting, 64 levels | `crates/capsule-compiler/src/lib.rs` `P_JSON_DEPTH` | Bounds the parser's recursion; matches Convex's own 64-level value nesting (https://docs.convex.dev/database/types). |

### Group 4: whole catalogues load in one store call

A catalogue, core or package loads in one store call, measured at 20 s and 256 MiB at most a call
(`crates/capsule-store/README.md`, Limits). These caps bound what one call carries.

| Row | Cap | Where |
|---|---|---|
| S2 | program nodes, script steps and machine nodes, 500 each | `core.json` hosts |
| D9 | entries in one text document, 20,000 | `text.schema.json` `$defs/Entries` |
| S14 | a type's defaults 512, policy entries 1,024, parts 96, hosts 32 | `capsule-type.schema.json` |
| S15 | an op's params 16, ports 16, type variables 4; an event's payload and context fields 16 each; an action's arguments 16 | `core.schema.json` `$defs/OpSignature`, `$defs/Event`, `$defs/Action` |
| S16 | the core's renderers 256, units 256, types 512, ops 256, events 512, effects 512, actions 512, capsules 256; a package's settings 512, units 64, types 128, events 128, effects 64, capsules 4,096, themes 32; the setting catalogue's 4,096 settings; the ledger's 20,000; held revisions 4,096; migration steps 256 | `core.schema.json`, `package.schema.json`, `setting-catalogue.schema.json`, `setting-ledger.schema.json`, `held-revision.schema.json`, `migration.schema.json` |
| S18 | a setting's conditions, 8 | `setting-definition.schema.json` `depends_on` |

Proof on file:
- S2: issue #1004 and `budget-measurements.md`: opening the image of a 5,000-node program takes 68.8 s, of 8,000
  nodes 234 s.
- D9 entries, S16 (`caps-proof.csv`, one store call each): 320,000 text entries took 23.4 s (1,173 MiB); 65,536
  catalogue settings 23.5 s (778 MiB); 8,192 core actions 24.1 s; 80,000 ledger entries 32.8 s (945 MiB); 65,536
  package capsules failed after 36.4 s ("Offset is outside the bounds of the DataView").

### Not caps

Kept as they are, since each counts a fixed set rather than bounding a size: S12's 4 modifiers (there are four
modifier keys) and S17's opacity 100 (a percentage). Every minimum (a long press's 200 ms, a font's 8 px, letter
spacing's -5, an animation's 100 ms) and every format rule (the 64-character Token pattern among them) stays.

## Removed (group 5: taste numbers)

None of these protects a mechanism, and none had evidence on file. Each went with its refusals and checks.

| Row | Cap | Where it went from |
|---|---|---|
| D3 | record fields 64 | `value-types.schema.json` `ObjectType`, and its copy on `record_with`'s fields (`capsule.schema.json`) |
| D5 | choices 64 | `value-types.schema.json` `ChoiceType` |
| D6 | an int's special values 8 | `value-types.schema.json` `IntType` |
| D11 | every identifier length: capsule id 160 (and its copies in home, family, flow, layout entries, PortRef, the ops, keymap and menu targets, stored setting values and the image's held id, 338), dotted id 128 (and a binding's source ref), setting id 96 (and every setting-id field: definitions, conditions, replacements, stored values, the ledger, migrations, capsule and type values, layout entries, keymap and menu items, the image's settings, a named limit), type id 64 (and hosts' accepted types, migrations, the image's sources), maker id 128 (owner, origin, stored values' person and changer, a secret's users) | `capsule.schema.json`, `value-types.schema.json`, `setting-definition.schema.json`, `capsule-type.schema.json`, `setting-value.schema.json`, `setting-ledger.schema.json`, `migration.schema.json`, `keymap.schema.json`, `menu.schema.json`, `app-image.schema.json` |
| D19 | every renderer-contract prop cap: field names 64 bytes, text keys 128 to 160, chart series 50, label and tone maps 64, choices 64 | `renderer-contracts.json`. A value type must state a size, so each now names the platform limit every text, list and map already meets (`data.text_bytes`, `data.list_items`), not a number of its own |
| S11 | menu depth 6, items 48, submenu items 32 | `menu.schema.json`; capc's `MENU_DEPTH` and `A_MENU_DEPTH` (`policy.rs`); `app/src/menu.tsx` `DEPTH`. Linked menus still end where a link would loop (`A_MENU_CYCLE`; the app follows no link back into an open menu). The depth cap had also bounded the work of menus linked by two paths; capc now walks each linked menu once and the app builds a linked menu only when it is reached (issue 1011) |
| S12 | keymap bindings 128, chord steps 3, held keys 3, long press 3,000 ms | `keymap.schema.json`; the app's three-key history cut (`app/src/keys.ts`; it keeps the keys of the last second) |
| S13 | a named layout's name, 80 characters | `capsule.schema.json` `layout.name`; `app/src/layouts.tsx` and its text `cas.layouts.long` |
| S17 | theme tokens 512, px 400, font size 72 (theme) and 160 (design), letter spacing 20, blur 40, animation 10,000 ms | `theme.schema.json`, `design.schema.json`, `app/src/theme.ts` |
