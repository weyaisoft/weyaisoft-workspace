# Platform limits survey (for BRN-0161)

Read-only survey of every limit, cap, budget, maximum and fixed size in Capsuleer at `origin/main` 71687f37
(17 Nov 2026). Areas covered: `capsuleer-schemas/schemas`, `capsuleer-schemas/catalogue` (core.json, settings.json
release 14), `crates/capsule-compiler`, `crates/capsule-runtime`, `crates/capsule-store`, `app/convex`, `app/src`,
`scripts/agent-tool`, and `scripts/dev_store.py` where it picks Convex numbers.

Left out: pure format rules (patterns, enums, the 64-character Token pattern), calendar facts in the app image's zone
rules (month 1–12, day 1–31, weekday 0–6, offsets under a day, years 0000–9999), and Convex's own limits except where
our code picks the number. Test-suite time budgets (issues 620, 953) are not platform limits.

**Columns.** *Changeable*: **Setting** = a catalogue setting with a range, set per app (`system`), per capsule
(`shared`) or per person (`personal`); **Declared** = each capsule declares its own value under a fixed ceiling;
**Fixed (schema/catalogue/code)** = changes only by a schema, core or code change. *Evidence*: what is recorded for
**the value itself**. "none found" means I searched the PRD records, READMEs, the failure log
(`packages/cas/failures.yaml`), commit messages and PRs (`git log -S` to the commit that added it) and found no
reason for the number. "mirrors X" means it copies another limit, so its evidence is X's. Tests that prove a limit
*is enforced* are not evidence for its *value*.

**Where they came from.** 52 of the 69 numeric or sized catalogue settings and most schema caps arrived in one
commit: b461a677 (26 Oct, "bring the v1 schema set into the repo"). The run budgets came in f7dd6d4f (27 Oct,
ticket #44, "Schema revision 3: run rules and budgets"), whose message and PR 31 say each has "a default and a
ceiling" but not why those numbers. Neither records a source for any value.

---

## 1. Data sizes

| # | Limit | Where | Value | What it bounds | When reached | Changeable | Evidence for the value | Stopped work |
|---|---|---|---|---|---|---|---|---|
| D1 | List length | `capsuleer-schemas/schemas/value-types.schema.json:431` (ListType `max_items` maximum); checked `crates/capsule-compiler/src/types.rs:972`, README:878 | ≤ 1,024 items | Every list: setting values, ports, variables, an app's data | A type declaring > 1,024 is refused by the schema check; a value over its declared `max_items` is refused by capc and by the runtime when a result is checked (append/put refused) | Declared per type, ceiling fixed (schema) | none found (v1 schema set, b461a677). BRN-0161 records it as unproven | **Yes.** Lifts' 1,025th set refused (IMP-0023, PR 951; worked round by keeping the log by day, full at 1,024 days). Streaks' tick total past 1,024 (IMP-0021, PR 945, Codex finding) |
| D2 | Map entries | `value-types.schema.json:462` (MapType `max_entries`); `types.rs:1003` | ≤ 1,024 entries | Every map value | "too many map entries" from capc; runtime refuses a put past it | Declared, ceiling fixed (schema) | none found (b461a677) | |
| D3 | Record fields | `value-types.schema.json:481` (ObjectType `fields` maxProperties) | ≤ 64 fields | Every record type | Schema refusal | Fixed (schema) | none found (b461a677) | |
| D4 | Text value size | `value-types.schema.json:273` (TextType `max_bytes` maximum); `types.rs:876`, `crates/capsule-runtime/src/value.rs:609` | ≤ 16,384 UTF-8 bytes | Every text setting, port and value | "text exceeds byte limit" (capc), "text exceeds its byte limit" (runtime) | Declared, ceiling fixed (schema) | none found (b461a677) | **Yes**, through the change ports in D17 (issue 964) |
| D5 | Choice values | `value-types.schema.json:300` | ≤ 64 choices | Every choice type | Schema refusal | Fixed (schema) | none found (b461a677) | |
| D6 | Int special values | `value-types.schema.json:214` | ≤ 8 | Meanings outside an int's range (e.g. -1 = auto) | Schema refusal | Fixed (schema) | none found | |
| D7 | Decimal size | `crates/capsule-runtime/src/value.rs:15-17,158`; `app/src/entries.ts:7` | 9 decimal places, ≤ 27 whole digits (scaled limit 10^36) | Exact decimals (money, measurements) | Error `overflow` | Fixed (code) | 9 places is stated as a rule in value-types' description; none found for 27 digits | |
| D8 | Integer range | `value.rs:57` (`MAX_SAFE`), `crates/capsule-types/src/lib.rs:23`, `crates/capsule-runtime-wasm/src/lib.rs:29`, `test.schema.json` Timestamp | ±(2^53 − 1) | Ints, revisions, timestamps crossing to the host | Error `overflow` or refusal of the host value | Fixed (code) | Standard: JavaScript's largest safe integer (PR 162, "safe-integer limits on prebuilt host values") | |
| D9 | A capsule's text entry | `capsuleer-schemas/schemas/text.schema.json:18` (maxLength) and `:16` (maxProperties) | ≤ 2,000 characters an entry; ≤ 20,000 entries a document | Every label, help text and agent skill body | Schema refusal "violates maxLength" (no length in the message, issue 871) | Fixed (schema) | none found (4433f63e, 26 Oct) | **Yes.** FAIL-0107: the builder skill was 1,977 characters, so the agent could add one line to its own skill and the next was refused; led to decision agent-skill-growth (skills split into several text capsules). Issue 871 |
| D10 | Capsule intent and description | `capsule.schema.json:55-56` | intent 10–160 chars, one line; description 20–1,000 chars | Every capsule's own text | Schema refusal; the Map canvas and agent tool **cut silently** to fit (`app/src/map-canvas.tsx:702,946`, `scripts/agent-tool/logic.ts:150-252` `.slice(0,160)` / `.slice(0,1000)`) | Fixed (schema) | none found (4433f63e) | |
| D11 | Identifier lengths | `capsule.schema.json:16` and 15 other id fields (160); `value-types.schema.json:16` DottedId (128); setting ids (96, `setting-definition.schema.json:24`); type ids (64, `capsule-type.schema.json:11`); person/agent ids (128); `app-image.schema.json:101` held id (338 = derived) | capsule id ≤ 160, dotted id ≤ 128, setting ≤ 96, type ≤ 64, maker id ≤ 128 | Names of everything | Schema refusal | Fixed (schema) | none found (b461a677) | Issue 851: `create`'s id port takes 128 bytes, a capsule id is 160 |
| D12 | Error reason text | `value-types.schema.json:554,577`; `crates/capsule-runtime/src/files.rs:211`; `app/src/file-effects.tsx:324,351` | ≤ 200 bytes | A failed run's reason; csv_read's refused-row reason | Runtime and app **cut silently** at 200 | Fixed (schema + code) | none found | |
| D13 | File content | `crates/capsule-runtime/src/files.rs:13` (`MAX_BYTES`); `app/convex/store.ts:180` (`MAX_FILE_BYTES`); `app/src/file-effects.tsx:29`; core.json file size ports (`file.opened`, `save_file`, `save_to_folder`, `csv_read`, `csv_write`: int max 1,048,576) | 1 MiB (1,048,576 bytes) | A file opened, read from a folder or saved; a CSV written | csv_write: error `value_size` "the CSV would be more than … bytes"; store `put_file` throws "A file holds at most …"; a bigger file is `file_unavailable` | Fixed (code + catalogue) | none found. The code says "the handle's size type allows no more", but that size port is itself set to 1 MiB in the same commit (56a8731f, 14 Nov, goal 28e) | |
| D14 | csv_read rows | `files.rs:200` (rows ≤ the target list's `max_items`, so ≤ 1,024); `files.rs:15` (`MAX_REFUSED`); core.json csv_read refused list max_items 1,000 | ≤ 1,024 rows read; ≤ 1,000 refused rows listed | Importing a CSV | Row 1,025 is refused "the list holds at most … items"; past 1,000 bad rows the whole read is refused | Fixed (code) | rows mirror D1; none found for 1,000 | |
| D15 | Folder listing | `app/src/file-effects.tsx:101` (`MAX_FOLDER_FILES`); core.json `folder.listed` max_items 1,000 | ≤ 1,000 files | Listing a granted folder | **Silent**: the first 1,000 by name are listed | Fixed (code + catalogue) | none found (13ce30c7, BRN-0141) | |
| D16 | Typed text input | core.json `input.text` event value max_bytes 1,024 (`capsuleer-schemas/catalogue/core.json:7450`); `app/src/entries.ts:42` | ≤ 1,024 UTF-8 bytes | What a person types in a text input | The field refuses it as `too_long` | Fixed (catalogue + code) | none found | Issue 590 (field counted characters, runtime counted bytes) |
| D17 | Change-effect text ports | core.json effects `create`, `rename`, `set_text`, `add_script`, `add_rule`, `add_variable`, `change_variable`, `set_setting`, `set_value`… (max_bytes 64 / 128 / 640 / 4,000 / 8,000 / 16,384) | value and JSON inputs ≤ 16,384 bytes; bodies 4,000–8,000; ids 128 | What an agent's tool scripts can pass to a change | Run refused "text exceeds its byte limit" before reaching the store | Fixed (catalogue) | none found | **Yes.** Issue 964: `change_variable` can't set Lifts' ~700 KB starting log though the store and runtime hold 1 MiB values; seeded through apply_change_set instead (PR 951). Issue 851 |
| D18 | Record key text | core.json `records_find`/`records_remove` key, `table.row_selected` key, `bind`, `read_folder_file` name (max_bytes 256) | ≤ 256 bytes | Finding a record by its key | Key input refuses it | Fixed (catalogue) | none found | Issue 604: a record with a longer key can be added but never found or removed |
| D19 | Renderer contract props | `capsuleer-schemas/schemas/renderer-contracts.json:13-31` | field names 64 bytes; text keys 128–160; chart `y` ≤ 50 series; label/tone maps ≤ 64; choices ≤ 64 | What a table, chart, control or input can be told | capc refuses the prop | Fixed (contract) | none found (13adb6ae, ba0de985) | |
| D20 | Test capsule files | `capsuleer-schemas/schemas/test.schema.json:36-37` | ≤ 16 files, each ≤ 1,048,576 chars | A test capsule's recorded file inputs | Schema refusal | Fixed (schema) | mirrors D13 | |
| D21 | Agent result kept by hash | `scripts/agent-tool/capsules.ts:50` (`MOST`); core.json `tree.read`, `positions.read`, `screenshot.taken`, `types.listed` size ports (int max 16,777,216) | ≤ 16 MiB | What the agent's read operations hand back | Refused | Fixed (code + catalogue) | Partly measured: `capsuleer-schemas/README.md:567` sets it "above the 11.5 MB CAS image a tree is drawn from" (tools/worldgen measurements) | |
| D22 | Agent screenshot size | `scripts/agent-tool/sight.ts:44` | 320×240 to 3,840×2,160 px | The agent's screenshot and positions picture | Refused with the range | Fixed (code) | none found (3d68c3ff) | |

## 2. Run budgets

| # | Limit | Where | Value | What it bounds | When reached | Changeable | Evidence for the value | Stopped work |
|---|---|---|---|---|---|---|---|---|
| R1 | `logic.step_budget` | `capsuleer-schemas/catalogue/settings.json:78`; capc `crates/capsule-compiler/src/logic.rs:1445-1453`; runtime `crates/capsule-runtime/src/live.rs:194`, `script.rs:804` | default 10,000; range 1–1,000,000 | Steps one script run takes; nodes one program works out | capc refuses a script whose worst case is over (`L_STEP_BUDGET`); runtime error `step_budget` | Setting (system, shared) | none found (f7dd6d4f, #44). FAIL-0087 is about it not being checked, not its value | **Yes.** Streaks' Board ran over it (IMP-0021, PR 945, Codex finding) |
| R2 | `logic.time_budget_ms` | `settings.json:96`; `live.rs:199`, `script.rs:809` | 1,000 ms; 1–60,000 | A run's time on its recorded clock | Error `time_budget` | Setting (system, shared) | none found (f7dd6d4f) | |
| R3 | `logic.memory_bytes` | `settings.json:114`; `crates/capsule-runtime/src/lib.rs:1262,1283` (ByteBudget) | 16 MiB; 1–256 MiB | Live bytes of every value a run holds | Error `memory_budget` | Setting (system, shared) | none found (f7dd6d4f) | **Yes.** Issue 962: a list op's per-item runs keep every node value, so ~1,000 items run out of it (found sizing Lifts, PR 951) |
| R4 | `logic.value_bytes` | `settings.json:132`; `lib.rs:1271` | 1 MiB; 1–16 MiB | Encoded size of any one value | Error `value_size` | Setting (system, shared) | none found (f7dd6d4f) | **Yes.** Bounds Lifts' log: `docs/apps/lifts.md:162-166` sizes it at 12,000 sets (74 bytes a set, measured) to stay under 1 MiB |
| R5 | `logic.queue_length` | `settings.json:60`; hard-checked again `crates/capsule-runtime/src/queue.rs:189` | 64; 0–4,096 | Triggers waiting while a script runs | Error `queue_full`; `logic.queue_policy` drops oldest, newest or refuses | Setting (system, shared); 4,096 also fixed in code | none found (f7dd6d4f) | |
| R6 | `logic.chain_steps` | `settings.json:150`; `queue.rs:53` (`MAX_CHAIN_STEPS` repeats the ceiling) | 100,000; 1–10,000,000 | Steps shared by runs one event chain starts | Error `chain_budget` | Setting (system, shared); ceiling also fixed in code | none found (f7dd6d4f; code constant dc961261) | |
| R7 | `logic.chain_length` | `settings.json:168`; `queue.rs:52` (`MAX_CHAIN_RUNS`) | 64; 1–1,024 | Runs in one causal chain | Error `chain_budget` before the next run's first step | Setting (system, shared); ceiling also fixed in code | none found | |
| R8 | Timeouts: `logic.wait_timeout_ms`, `effect_timeout_ms`, `call_timeout_ms` | `settings.json:6,24,42`; capc `logic.rs:880` (`L_TIMEOUT_LIMIT`) | 10,000 / 30,000 / 30,000 ms; 1–300,000 | A wait, an effect, a script call | Error `timeout`; capc refuses a declared timeout over the effective limit | Setting (system, shared); a step may declare less | none found (6770b96c, #56) | |
| R9 | `logic.min_period_ms` | `settings.json:186` | 10 ms; 1–60,000 | Shortest debounce, throttle, timer and clock period | capc refuses a shorter period | Setting (system only) | none found (f7dd6d4f) | |
| R10 | Events one live run records | `crates/capsule-runtime/src/live.rs:32` (`MAX_EVENTS`), used `:321` | 1,024 | Events a waiting run keeps | **Silent**: later events pass it by and its waits time out | Fixed (code) | none found (4fa1d0db, BRN-0130) | |
| R11 | Effects per run (`max_effects`) | `capsule.schema.json:252,258`; capc `logic.rs:1490` (`L_EFFECT_BUDGET`); runtime `script.rs:192` | declared per script, no platform ceiling | Effects a run may take | capc refuses a worst case over it; run refused at the next emit | Declared (required on every script) | n/a: no platform number | |
| R12 | Effect rate limit | `capsuleer-schemas/schemas/core.schema.json:702-703`; catalogue `notify` 5 per 10,000 ms (core.json effects) | count ≤ 10,000 per ≤ 86,400,000 ms; notify 5 per 10 s | How often an action is taken | Step fails `rate_limited` | Fixed (catalogue; packages can declare their own) | none found (cac95174, BRN-0130 J5) | |
| R13 | Approval request lifetime | core.json effects `request_lifetime_ms` (notify, open_capsule, save_file, save_to_folder) | 3,600,000 ms (1 h) | How long a request waits for a person | Error `approval_expired`, fails closed | Fixed (catalogue) | none found | |
| R14 | `max_parallel` | `capsule.schema.json:260` | 2–16 | Runs of one parallel script at once | Schema refusal of the declaration | Declared, ceiling fixed (schema) | none found (4fa1d0db; research note T5 cites Temporal/Unreal for the behaviour, not the number) | |
| R15 | Loop passes | `capsule.schema.json:280` (`max_iterations`); core.json loop/list `index` port int 0–99,999 | ≤ 100,000 passes; index ≤ 99,999 | A loop | Schema refusal; the loop stops at its declared passes | Declared, ceiling fixed (schema) | none found (4eae7ade, 26 Oct) | |
| R16 | `use each` items | `capsule.schema.json:272`; runtime `lib.rs:1140`; core.json `count` and `list` length out ports int max 1,024 | ≤ 1,024 | Items a component is run over | "each exceeds its declared max_items" | Declared, ceiling fixed | mirrors D1 | Part of issue 962 |
| R17 | Wait with no event | `capsule.schema.json:250` (`duration_ms`) | ≤ 300,000 ms | A plain wait | Schema refusal | Declared, ceiling fixed | mirrors R8's 300,000 ceiling | |
| R18 | Cache age | `capsule.schema.json:264` (`max_age_ms`) | ≤ 86,400,000 ms (1 day) | How long a cached value is given | Schema refusal; older value becomes unknown | Declared, ceiling fixed | none found (a75a95f5) | |
| R19 | State machine steps per event | capc `logic.rs:1948` (`L_MACHINE_CEILING`), `:1976` (`L_MACHINE_BUDGET`) | ≤ step_budget's ceiling; work per event ≤ step_budget | A machine's work for one event | capc refusal | Declared, bounded by R1 | mirrors R1 | |
| R20 | Agent undo reach | `scripts/agent-tool/tools.ts:402` | newest 1,000 history entries | Which of its own changes the agent can undo | **Silent**: older changes can't be found to undo | Fixed (code) | none found (5f65c478) | |

## 3. Structure sizes and depths

| # | Limit | Where | Value | What it bounds | When reached | Changeable | Evidence for the value | Stopped work |
|---|---|---|---|---|---|---|---|---|
| S1 | Children a host holds | `capsuleer-schemas/catalogue/core.json` hosts: app contents `:846` and logic `:860` 1,024; group members `:1001` 1,024; page main `:1080` 512; bar body `:1171` 256; panel `:1464` 256; dock tabs `:1321` 64; table toolbar `:1891` 32, filters `:1901` 64; chart toolbar `:2407` 32. Ceiling `capsule-type.schema.json:46` 1,024 | 32–1,024 by host | How many capsules sit in an app, group, page, bar, panel, dock | **Only the app's Move/Place-in menu checks it** (`app/src/place-in.ts:148`); capc, the store and the agent tool don't, so other paths can exceed it | Fixed (catalogue) | none found (4eae7ade / b461a677) | |
| S2 | Logic nodes in a program, script or machine host | core.json hosts nodes/steps 500 (`:452`, `:2931`, `:3380`) | 500 | Children of a program, script, state machine | Same as S1 (Move menu only) | Fixed (catalogue) | none found | |
| S3 | `logic.max_nodes` | `settings.json:2423`; capc `logic.rs:2081` | 500; 1–5,000 | Executable and port-bearing descendants of a program or script | `L_NODE_LIMIT` | Setting (system only) | none found (b461a677) | |
| S4 | `logic.max_depth` | `settings.json:2440`; `logic.rs:2092` | 4; 1–16 | Nested `use` calls | `L_DEPTH_LIMIT` | Setting (system only) | none found (b461a677) | |
| S5 | `logic.max_fan_in` / `max_fan_out` | `settings.json:2457,2474` | 32; 1–256 each | Wires, flow edges and bindings into or out of one node | capc refusal | Setting (system only) | none found (b461a677) | |
| S6 | Family members | core.json `family.max_members`: tab 64 (`:1717`), setting_field 4,096 (`:2624`), cell 100,000 (`:2700`); ceiling `capsule-type.schema.json:61` 100,000 | 64 / 4,096 / 100,000 | Capsules made one per record, setting or cell | **Not enforced anywhere** I could find (no reader in compiler, runtime or app) | Fixed (catalogue) | none found (b461a677) | |
| S7 | Wires and flow edges | `capsule.schema.json:155,165` | ≤ 4,096 each | One capsule's wires and script flow | Schema refusal | Fixed (schema) | none found (b461a677) | |
| S8 | Ports and bindings | `capsule.schema.json:73,77`; `capsule-type.schema.json:53` | ≤ 64 each | A capsule's or type's ports and bindings | Schema refusal | Fixed (schema) | none found | |
| S9 | Setting values on one capsule | `capsule.schema.json:178` (`values` maxProperties); content props `:69` 128 | ≤ 512 values; ≤ 128 props | A capsule's own settings and renderer props | Schema refusal | Fixed (schema) | none found | |
| S10 | State machine size | `capsule.schema.json:125` (states ≤ 64, entry/exit ≤ 32 each), `:140` (transitions ≤ 256); nesting and regions `crates/capsule-compiler/src/logic.rs:1726-1727`, `crates/capsule-runtime/src/machine.rs:18-19,177,192` | 64 states, 32 actions, 256 transitions, 8 deep, 8 regions | One state machine | Schema refusal; capc and the runtime refuse "nested deeper than 8" / "not 1 to 8 regions" | Fixed (schema + code, twice) | Schema text gives the purpose ("so checking a machine stays bounded"), not the numbers; none found (b461a677; depth/regions 730c008a, BRN-0130) | |
| S11 | Menu depth and size | `crates/capsule-compiler/src/policy.rs:9` (`MENU_DEPTH`), `app/src/menu.tsx:48`; `menu.schema.json:119,185` | 6 levels; ≤ 48 items, ≤ 32 per submenu | Menus | capc `A_MENU_DEPTH`; app stops following links at 6 | Fixed (code ×2 + schema) | none found (164749f4) | |
| S12 | Keymap | `keymap.schema.json:78,16,26,36` | ≤ 128 bindings; ≤ 4 modifiers; chords ≤ 3 steps; long press 200–3,000 ms | Key bindings | Schema refusal | Fixed (schema) | none found (b461a677) | |
| S13 | Named layout | `capsule.schema.json:106,108`; `app/src/layouts.tsx:36` | name ≤ 80 chars; ≤ 4,096 entries | A person's saved layout | Schema refusal; the app checks the name | Fixed (schema; app mirrors) | none found (aa61977b) | |
| S14 | Capsule type shape | `capsule-type.schema.json:23,27,34,39` | ≤ 512 defaults, ≤ 1,024 policy entries, ≤ 96 parts, ≤ 32 hosts | A type | Schema refusal | Fixed (schema) | none found | |
| S15 | Op signature shape | `core.schema.json:182-323` | ≤ 16 params, ≤ 16 ports, ≤ 4 type variables; events ≤ 16 payload/context fields; actions ≤ 16 arguments | The core catalogue's ops, events, actions | Schema refusal | Fixed (schema) | none found | |
| S16 | Catalogue and package sizes | `core.schema.json:57-154` (renderers 256, units 256, types 512, ops 256, events 512, effects 512, actions 512, capsules 256); `package.schema.json:18-27` (settings 512, units 64, types 128, events 128, effects 64, capsules 4,096, themes 32); `setting-catalogue.schema.json:13` 4,096; `setting-ledger.schema.json:14` 20,000; `held-revision.schema.json:15` 4,096; `migration.schema.json:16` 256 steps; `text.schema.json:16` 20,000 | as listed | Size of the core, a package, a catalogue | Schema refusal | Fixed (schema) | none found | |
| S17 | Theme and design | `theme.schema.json:17` (≤ 512 tokens); `design.schema.json:19-50` (px ≤ 400, font 8–72, letter spacing −5–20, opacity 0–100, blur ≤ 40, animation 100–10,000 ms) | as listed | Themes and part styles | Schema refusal | Fixed (schema) | none found | |
| S18 | Setting definition | `setting-definition.schema.json:36`; `value-types.schema.json` (choices 64) | ≤ 8 `depends_on` | A setting's conditions | Schema refusal | Fixed (schema) | none found | |
| S19 | Script op lists | `capsule.schema.json` Op: `files` ≤ 5 (`:261`), csv `columns` ≤ 64, trigger `from` ≤ 64 (`:277`), secret `users`/`effects` ≤ 64 (`:294,297`), select `values` ≤ 256 | as listed | One step's lists | Schema refusal | Fixed (schema) | none found | |
| S20 | JSON nesting | `crates/capsule-compiler/src/lib.rs:291`; `crates/capsule-compiler/src/checkpoint.rs:16,174` | 64 levels (parse); 128 (checkpoint decode) | Any document capc reads | `P_JSON_DEPTH` | Fixed (code) | 64: none found (4e54217e). 128: standard, serde_json's own nesting limit | |
| S21 | Layout relations | `app/src/spatial.ts:20` (`MAX_RELATIONS`); core.json `layout.box` relations max_items 1,024 | 1,024 | Other capsules a spatial capsule hears about | Capped | Fixed (code + catalogue) | mirrors D1 (README:939) | |

## 4. Store and transport

| # | Limit | Where | Value | What it bounds | When reached | Changeable | Evidence for the value | Stopped work |
|---|---|---|---|---|---|---|---|---|
| T1 | Convex backend limits picked for the store | `scripts/dev_store.py:116-126` (`KNOBS`) | call time 20 s; JS heap 256 MiB; array buffers 512 MiB; read 128 MiB / 200,000 rows / 32,768 intervals; write 64 MiB a call and 64 MiB/s; 16 OCC retries | Every store call and job | Convex error; job retried by the queue | Fixed (script; the backend reads them from its environment) | **Measured**: `crates/capsule-store/README.md:107-143`, CAS world on 13 Nov (call times, read/write sizes, wasm memory) | |
| T2 | Stored values not chunked | `app/convex/tables.ts:59-61` (`setting_value`, `stored_person_state`, `stored_lasting` have `big: []`) | one Convex document (1 MiB, per the comment at `tables.ts:77-78`) | Any one saved value or person state | Convex refuses the write | Fixed (code; adding the field to `big` would lift it) | none found for leaving them unchunked. `docs/apps/lifts.md:164` names "the store's row" as a 1 MiB bound | Bounds Lifts' log with R4 (PR 951) |
| T3 | Large text chunking | `app/convex/tables.ts:79-80` | inline ≤ 512 KiB; chunks of 256 K UTF-16 units | Templates, change sets, images, checkpoints | Split into chunk rows (no refusal) | Fixed (code) | Reasoned from Convex's 1 MiB document ("well inside", comment) | |
| T4 | Load batch | `scripts/dev_store.py:134` (`LOAD_BYTES`) | 4 MiB | One `load_world_batch` request | Split into more requests | Fixed (script) | Partly measured: README:141 (under Convex's 16 MiB argument cap; CAS loads 1.31 MB in one) | |
| T5 | Audit batch | `crates/capsule-store/src/lib.rs:1487` (`AUDIT_BATCH_CAPSULES`) | 4,096 capsules | One scheduled audit run | Audit continues in the next run | Fixed (code) | Partly measured: spike S4 on the old host; on Convex about 0.52 s for the CAS world (README:123) | |
| T6 | History page | `app/src/store.ts:305` (`HISTORY_LIMIT`) | 100 newest entries | What History shows | Older entries not shown (kept for rollback) | Fixed (code) | none found (0027c9a9) | |
| T7 | Save retries | `app/src/store.ts:274` (`ATTEMPTS`) | 3 | Re-sends of a save refused because the world moved | The save shows as not kept | Fixed (code) | Reasoned (stops a livelock); none found for 3 | |
| T8 | Keepalive body | `app/src/store.ts:134` (`KEEPALIVE_BYTES`) | 64 KiB | A save sent as the page closes | Sent as a plain call instead | Fixed (code) | Standard: the Fetch standard's inflight keepalive bytes | Issue 949 (the browser's cap is on all keepalive calls together) |
| T9 | Job runner check | `app/convex/store.ts:169` | newest 100 scheduled functions | Whether a run_jobs is already pending | A runner older than the newest 100 is missed and another is scheduled | Fixed (code) | none found | |
| T10 | History procedure limit | `app/src/store.ts:313`; `crates/capsule-store/src/lib.rs:594` | u32 | Entries one history read returns | Refused over 2^32 − 1 | Fixed (code) | Type width, not a choice | |
| T11 | Live store retry | `app/src/live-store.ts:118` | 1 s, backing off to 30 s | Reconnecting to the store | Waits | Fixed (code) | none found | |

## 5. Display, layout and person-facing ranges

All are catalogue settings with ranges unless marked; all from b461a677 (26 Oct) unless a commit is given; none has
recorded evidence for its numbers.

| # | Limit | Where | Value (default; range) | Changeable |
|---|---|---|---|---|
| U1 | `content.table.page_size` | `settings.json:2134` | 25; 10–1,000 rows a page | Setting (shared, personal) |
| U2 | `content.chart.max_lines` | `settings.json:2291` | 10; 1–50 series (renderer contract also caps `y` at 50) | Setting (shared, personal) |
| U3 | `content.chart.height` | `settings.json:2221` | 300; 160–900 px | Setting (shared, personal) |
| U4 | `content.table.columns`, `content.table.sort` | `settings.json:2151,2173` | ≤ 64 columns; ≤ 8 sort keys; names ≤ 40 bytes | Setting, sizes fixed |
| U5 | `state.history_count`, `state.history_span_ms` | `settings.json:2671,2681` (0e364e14) | 100 entries / 1 day; up to 2^53 − 1 | Setting (shared, personal) |
| U6 | `placement.order` | `settings.json:304` | 0–1,023 | Setting (shared, personal) |
| U7 | `placement.map_position` | `settings.json:494` (d7b3fe6d); `app/src/map-canvas.tsx:48` mirrors it | x, y 0–10,000 px | Setting (shared) |
| U8 | `placement.float_x/y`, `float_width`, `pop_out_width`, `float_layer` | `settings.json` placement group; `app/src/float-resize.ts:14` falls back to 4,000 | 0–10,000 px; 200–2,000 px; layer 1–99 | Setting (shared, personal) |
| U9 | `layout.*` sizes | `settings.json` layout group | width/height 40–4,000 px; padding/gaps 0–200; space 0–400; thickness 8–1,200; columns 1–12; weight 0–100 (4e0d1cfa); collapse order 0–99 (e835d6c0); edge order 1–9; layer 1–99 | Setting (shared, personal) |
| U10 | Timing settings | `settings.json` | transition 0–5,000 ms; long press 200–2,000 ms; loading after 0–10,000 ms; refresh 0–1 h; stale after 1 s–1 day; attention repeat 5–3,600 s | Setting (shared, personal) |
| U11 | Sized list settings | `settings.json:223,240,356,1735,1806,1960` | name ≤ 40 bytes; keywords ≤ 16; move_to ≤ 40; theme rules ≤ 32 (0710b470); design parts ≤ 96; sounds ≤ 32 | Setting, sizes fixed |
| U12 | Capsule label in other capsules | `app/src/rename.tsx:23,55` (4df4f764) | 40 characters (label cut), 40 bytes (Rename refuses) | Fixed (code) |
| U13 | Map canvas zoom floor | `app/src/app-map.tsx:621` | 0.8 | Fixed (code) |

---

## Summary

| Group | Rows | No recorded evidence for the value |
|---|---:|---:|
| 1. Data sizes | 22 | 19 (+1 mirrors one with none; D8 standard, D21 partly measured) |
| 2. Run budgets | 20 | 16 (+3 mirror one with none; R11 has no platform number) |
| 3. Structure sizes and depths | 21 | 19 (+1 mirror; S20 is half standard) |
| 4. Store and transport | 11 | 5: T2, T6, T7, T9, T11 (T1 measured; T4, T5 partly measured; T3 reasoned; T8 standard; T10 type width) |
| 5. Display and layout ranges | 13 | 13 |
| **Total** | **87** | **72** (77 counting mirrors) |

Measured: T1 (Convex knobs), R4's use in Lifts (12,000 sets), D21 (16 MiB, against the 11.5 MB CAS image), T4 and T5
in part. Standard: D8, S20 (128), T8. Everything else, including every run budget value and every schema maximum,
has no recorded reason.

Silent cuts or drops (nothing tells the person or app): D10, D12, D15, R10, R20, S6 (cap never checked), and S1/S2
are checked only on the app's Move path.

### The five that most limit what apps can do

1. **D1 list ≤ 1,024 items** (and D2 maps). Every collection an app keeps is a list, so this caps any log, history or
   set of records. It has already stopped Lifts and Streaks, and it is fixed in the schema with no evidence.
2. **R3 `logic.memory_bytes` 16 MiB, with issue 962.** A list op over ~1,000 items runs out because per-item values
   aren't released, so even lists within D1 can't be worked on whole. The setting can be raised to 256 MiB, but the
   fault makes the budget grow with the square of the list.
3. **R4 `logic.value_bytes` 1 MiB, with T2 (unchunked stored values).** No one value an app keeps can pass 1 MiB:
   Lifts' log is capped at 12,000 sets by it. Raising the setting (to 16 MiB) wouldn't help on its own, because the
   store keeps each value in one Convex document.
4. **D4/D17 text ≤ 16,384 bytes, and the change ports.** An agent building an app can't hand a starting value larger
   than 16 KB through its tools (issue 964), and a key over 256 bytes can't be found (issue 604); free text inside
   apps is capped at 16 KB.
5. **R1 `logic.step_budget` 10,000.** capc refuses any script whose worst case could exceed it, and the worst case
   multiplies loop passes and `each` items, so a script over a list near 1,024 items hits it at compile time
   (Streaks' Board did). It is a setting (to 1,000,000), but agents meet it as a refusal first.

Close behind: D9 (2,000-character text entries, which limited the agent's own skills, FAIL-0107) and D13 (1 MiB
files, which caps CSV import and export).

### Where the same number lives in more than one place

- 1,024: D1, D2, R7's ceiling, R16, S1's ceiling, S21, `placement.order` (1,023), `count`/`list` output ports.
- Machine depth and regions 8: capc `logic.rs:1726` and runtime `machine.rs:18`.
- Menu depth 6: `policy.rs:9` and `app/src/menu.tsx:48`.
- File size 1 MiB: runtime `files.rs:13`, `app/convex/store.ts:180`, `app/src/file-effects.tsx:29` and five
  catalogue ports.
- Chain ceilings: `settings.json` ranges and `queue.rs:52-53`; queue ceiling: `settings.json` and `queue.rs:189`.
