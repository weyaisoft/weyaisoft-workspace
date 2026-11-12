<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0007 IMP-0008 IMP-0011 IMP-0012 IMP-0014 IMP-0015 IMP-0016 IMP-0018 IMP-0019 IMP-0021 IMP-0024 IMP-0025 IMP-0026 REQ-0007 REQ-0008 REQ-0009 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0015 REQ-0022 REQ-0023 REQ-0024 REQ-0025 REQ-0026 REQ-0028 REQ-0029 REQ-0031 REQ-0032 REQ-0033 REQ-0035 REQ-0036 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0043 REQ-0044 REQ-0045 REQ-0046 REQ-0047 REQ-0048 REQ-0050 -->
# Goal 27 status audit

Goal 27 (PRD/goals.md) asks that every planning item's status match its code. A first pass on 2026-11-11 at
f9be3be3 compared all 187 items' statuses with their links, the goal records and the mapped files, and listed what
was overclaimed or underclaimed. This record holds the clause-by-clause checks behind each status change it led to,
made by internal reviewer sub-agents reading the code at d16516cb (main 939ccd9f plus records-only commits). Each
row cites the code and the test that exercises it; the commands that ran are in each item's evidence.

## Implementation items

### IMP-0007 Build the capsule compiler's checks (spike S3) - implemented, after rewording

| Clause | Code and test | Verdict |
| --- | --- | --- |
| Rust workspace under crates/ | `Cargo.toml:3-5` (`members = ["crates/*"]`) | Met |
| capsule-compiler library and capc | `crates/capsule-compiler/src/lib.rs:73-86` (phases), `src/bin/capc.rs:32-36` (check, emit, manual, check-batch, matrix, corpus); `tests/corpus.rs:9` | Met |
| Every validate.mjs rule ported into the phases | Proven while validate.mjs existed (compiler-audit.md: 53 valid and 344 refused, no disagreement); since ticket 2717 `capc corpus` (`capc.rs:202-254`, `corpus.rs:79`) checks every refused example against its pin in `examples/expect-capc.json` | Met; the text now says validate.mjs is retired |
| Refusals carry code, capsule id, field path, message, fix and nearest names | `lib.rs:106-114`; nearest names at `types.rs:1056-1062`, `schema.rs:377`, `schema.rs:463`; `tests/nearest_names.rs:29-50` | Met |
| Rust and TypeScript types generated, stale output fails the build | `crates/capsule-types/generate.mjs:398-406` (`--check`); `.github/workflows/traceability.yml:112-114` | Met |
| Differential test and "fixed in both" | Deleted with validate.mjs by ticket 2717; the regression example `examples/invalid/value-types-canonical-differs.json` stays in the corpus (`corpus.rs:40`) | Met in its time; the text now says so |
| Spike S3 order (schemas fixed before the architecture moved) | A claim about past order; ARC-0009 revision 4 records that S3 passed | Not checkable from code |

### IMP-0008 Change sets, catalogue suggestions, retiring validate.mjs - implemented

| Clause | Code and test | Verdict |
| --- | --- | --- |
| The schema side lands first (IMP-0022) | IMP-0022 is implemented | Met |
| Change sets checked as one unit | `src/lib.rs:702-713`, `src/resolve.rs:2100-2110`; `tests/incremental.rs:189`, the pin for `change-set-bad-capsule.json` | Met |
| Nearest names from ops, events, effects, types and the schema index | `schema.rs:354-377`, `schema.rs:463`; `tests/nearest_names.rs:60` with 18 cases | Met |
| validate.mjs retired, its examples checked by the compiler | Deleted at 7b2eff92; capc checks the examples in place (`capc.rs:202-254`) | Met |

### IMP-0011 Build the logic runtime for the browser - stays accepted

Built and tested: the WebAssembly crate (`crates/capsule-runtime-wasm`, `app/runtime-browser.test.mjs`), compiled-order
evaluation with unknown and error values (`tests/evaluate.rs:187`), script flow, set and effect steps, bounded loops,
causal chains, snapshots, bounded run queues, step, time, byte, chain and script effect budgets, variable lifetimes,
script and machine traces, test capsules with stubbed effects, one-writer variables, choose and fallback, pinned and
following uses, the cache op, and lasting writes (reported by the runtime, written by the app as a change set, as
decision variable_lifetimes says). Not built:

- log steps: a log step is refused at `crates/capsule-runtime/src/script.rs:725-729`, and `state_set` has no runtime handling;
- a program's `max_effects` (`capsule.schema.json:234`) is never enforced; only scripts are counted (`script.rs:184-217`);
- a program evaluation writes no trace (`lib.rs:1436`), though ARC-0013 says every run writes one;
- waking a program when a timer or cycle comes due (`lib.rs:82-83`).

### IMP-0012 Build the renderer engine - stays accepted

Built and tested: the React and Vite app, the registry checked against the catalogue (`app/src/registry.test.ts`),
drawing only the image, id-tagged elements and the box map, per-capsule error boundaries, whole-field gating, drag,
resize, focus and keyboard routing, menus, pop-outs, theme tokens and setting-driven mechanics. Not built:

- subscription reads into a local cache: `app/src/live-store.ts:3-7` subscribes only to the world revision and fetches
  the image and values by procedure when it rises;
- revision-keyed rendering per capsule: each capsule redraws on every new read (`App.tsx:889`, `:968`); ARC-0012 asks
  for a redraw only when its own revision or a value it reads changes.

### IMP-0014 Build CAS's frame - implemented, after rewording

| Clause | Code and test | Verdict |
| --- | --- | --- |
| First CAS piece, built fail fast through the pipeline | Frame commit d29dd651c after the pipeline (imp-0014-audit.md); `scripts/git_hooks.py:153`, `:156` | Met |
| Capsules under packages/cas/ | `packages/cas/frame/app.json`, `header.json`, `navigation.json`, `pages.*.json`, `bar.right.json`, `bar.bottom.json`, `dock.json` | Met |
| Catalogue types and renderers, each with examples | `app/src/registry.test.ts:8`; valid `examples/valid/dock-tabs.json`, `text-note.json`, `page-rooms.json`, `setting-field-width.json` and their refused pins in `expect-capc.json` | Met |
| A failure-log entry | No gap or fault was met building the frame (failures.yaml starts 2026-11-07); PRD/README.md asks for an entry only when one is met, and the text now says so | Met after rewording |

### IMP-0015 Build capsule forms and lifecycles - implemented, after rewording

| Clause | Code and test | Verdict |
| --- | --- | --- |
| The forms and a capsule showing each | `packages/cas/frame/pages.showcase.*.json`; `app/gallery-browser.test.mjs:110`, `app/src/forms.test.tsx:34` | Met |
| Fold settings | catalogue `behaviour.foldable`, `folded_default`, `state.fold_kept`; `app/src/fold.tsx:19-20`; `fold-store.test.tsx:96` | Met |
| Lifecycle settings and a capsule for each | catalogue `lifecycle.*`; `app/src/shown.ts:31-91`; `hide-restore-browser.test.mjs:143`, `capsule-machines.test.mjs:443` | Met |
| The protected app map entry and its restore control | `header.map.json:28`, `navigation.map.json:28`; `app-map.tsx:478`; `shown.test.tsx:404`, `:273` | Met |
| Top cog | Decision cog_lists_compiled_fields made the cog the capsule menu's Settings action, not a capsule; the text no longer names it | Removed as stale |

### IMP-0016 Build settings as capsules - implemented, after rewording

| Clause | Code and test | Verdict |
| --- | --- | --- |
| Setting-field capsules and cogs | `app/src/setting-field.tsx:338`, `settings-dialog.tsx:11`, `:17`; `setting-field-edit.test.tsx:423` | Met |
| Six layers and type locks | `app/src/image.ts:130-134`; `crates/capsule-compiler/src/emit.rs:796-798`; `setting-field.test.tsx`, `stored-layers.test.tsx` | Met |
| Reset, reset all, make default | `store.ts:571`, `setting-field.tsx:244`, `store.ts:585`; `setting-field-edit.test.tsx`, `reset-all.test.tsx`, `make-default.test.tsx` | Met |
| Per-field refusal display | `setting-field.tsx:98`, `:354`; `setting-field-edit.test.tsx`, `reset-all.test.tsx` | Met |
| Revision-keyed resolved-value cache | Not built: `image.ts:176` resolves on every read. Decision capsule_caches says the app *may* cache; REQ-0031, ARC-0012 and this item now say values are worked out from the layers and any cache is keyed by revision | Removed as not required |

### IMP-0018 Build menus and keys - implemented

| Clause | Code and test | Verdict |
| --- | --- | --- |
| Actions menu capsules | `app/src/menu.tsx:173`; `menu.test.tsx`, `menu-browser.test.mjs` | Met |
| Opening routes (right-click, Shift+F10, context key, long press) | `menu.tsx:84`, `core.json` `open_menu`, `App.tsx:994`; `capsule-machines-browser.test.mjs:220`, `keyboard-reach-browser.test.mjs:467` | Met |
| Submenus, keymaps, Escape, focus return | `menu.tsx:406-412`, `app/src/keys.ts`, `live-store.ts:297`; `keys.test.tsx`, `keep-focus.test.tsx`, `keyboard-reach-browser.test.mjs:333` | Met |

### IMP-0019 Build appearance - implemented, after rewording

| Clause | Code and test | Verdict |
| --- | --- | --- |
| Themes | Theme documents (`capsuleer-schemas/schemas/theme.schema.json`, `themes/dark.json`, `light.json`) picked through the Theme setting field; the text said "theme capsules" and now says theme documents (ARC-0012 too) | Met after rewording |
| Presets, device following, tokens, backgrounds, shapes, theme rules | `app/src/theme.ts:6`, `:21-28`, `:75-115`, `:174`, `:205`, `:233-235`; `theme.test.tsx` | Met |
| Contrast check | `crates/capsule-compiler/tests/contrast.rs` | Met |
| Reduced motion | `theme.ts:161`; `reduced-motion.test.tsx:39`, `reduced-motion-browser.test.mjs` | Met |

### IMP-0021 Build the app map - implemented

| Clause | Code and test | Verdict |
| --- | --- | --- |
| Structure view and Blueprint-style logic view | `app/src/app-map.tsx:65`, `:272`, `:137-150`, `:619`; `app-map.test.ts`, `map-wires.test.tsx:53` | Met |
| Bindings and settings layers, search, minimap | `app-map.tsx:122`, `:103`, `:555`; `map-layers.test.tsx:60`, `map-minimap.test.tsx:47` | Met |
| Locate and restore, zoom one level, ports, stubs, breadcrumbs | `app-map.tsx:309`, `:478`, `:212`, `:236-248`, `:515`; `map-zoom.test.ts`, `map-zoom-browser.test.mjs:141` | Met |

### IMP-0024 Build spatial awareness - implemented, after rewording

| Clause | Code and test | Verdict |
| --- | --- | --- |
| The spatial setting | `capsuleer-schemas/catalogue/settings.json:1313` (`behaviour.spatial`, off by default), switched on by the CAS showcase capsule `packages/cas/frame/pages.showcase.where.json:49`; no example in the schema example set uses it, and the text now says where it is shown | Met after rewording |
| The layout event, with examples | `catalogue/core.json:5610` (`layout.box`); `examples/valid/spatial-layout-box.json` | Met |
| Point, vector and box records, with examples | `core.json:342` (`px_per_ms`); `capsuleer-schemas/README.md:727-731` (records, not types of their own, as ARC-0020 says); `examples/valid/spatial-records.json`, `examples/invalid/spatial-speed-as-position.json`; the text said "types" and now says records | Met after rewording |
| The renderer raises layout events for capsules that switch it on | `app/src/spatial.ts:36`, `:81`, `:104`, `:117-158`; `App.tsx:451`; `spatial-hook.test.tsx` | Met |
| Relations to connected or named capsules, never all pairs | `spatial.ts:44`, `:64`; `spatial.test.ts` | Met |
| Delivered through the runtime in the next step | `app/src/bar-runtime.ts:40-44`, `runtime.ts:70-72`; `app/spatial-runtime.test.mjs` | Met |

### IMP-0025 Build signals, tokens, histories and selective rollback - implemented, after rewording

| Clause | Code and test | Verdict |
| --- | --- | --- |
| Signal settings and events | catalogue `behaviour.signal_*`, `signal.*` events; `app/src/signals.ts:85`; `signals.test.ts`, `signals-hook.test.tsx` | Met |
| Token and retokenise | `crates/capsule-runtime/src/lib.rs:685`, `core.json:6242`, `app/src/effect-handlers.tsx:35-38`; `crates/capsule-runtime/tests/token.rs` | Met |
| Content-history lookup | `fork/capsule-store/src/lib.rs:570`, `:1095`, `:615`; `tests/history.rs`, `tests/as_of.rs` | Met |
| Opt-in live-state history with retention, as-of queries | `lib.rs:1274`, `:1329`; `app/src/live-history.tsx`; `tests/live_history.rs`, `live-history.test.tsx` | Met |
| Redraw from history | `lib.rs:989` (decision redraw_from_content_history); `app/src/redraw.tsx`; `tests/redraw.rs` | Met |
| Token diffs | Nothing compares tokens; `app/src/history-diff.tsx:102` compares stored setting values at two UK times, as decision history_compare_two_times chose; `history-diff.test.tsx`. The text now says so | Met after rewording |
| Rollback of a selection as one change set | `lib.rs:858`; `app/src/rollback.tsx`; `tests/rollback.rs` | Met |

### IMP-0026 Capability lists, the command language, the command bar and the worldline preview - implemented, after rewording

| Clause | Code and test | Verdict |
| --- | --- | --- |
| Grammar and example set before the parser | `crates/capsule-runtime/src/command.rs:7-16`; `tests/command.rs` `the_tickets_examples_are_the_table`, whose header says it was written with the grammar before the parser. The grammar, parser and examples arrived in one commit (5af12ca4), and no separate review record exists; the text no longer promises one | Met after rewording |
| Capability lists in the schema set and the image | `app-image.schema.json:131`, `:168`; `crates/capsule-compiler/src/emit.rs:819`, test `capabilities_list_the_actions_whose_arguments_have_values` | Met |
| Command parser | `command.rs:133`; `tests/command.rs` | Met |
| Command bar, suggestions and focus | `app/src/command.tsx:20-23`, `:94`; `command-line.test.tsx` | Met |
| Worldline preview and pending markers | `command.tsx:107`, `:28-34`, `:62`; `preview-apart.test.tsx`, `command-line.test.tsx` | Met |
| Commit on Enter through the store | `command.tsx:134-152`, `app/src/store.ts:701`, `fork/capsule-store/src/lib.rs:1858`; `command.test.ts` | Met |
| Matrix action columns from the capability lists | `crates/capsule-compiler/src/matrix.rs:163-177`; `tests/command.rs` `the_actions_a_command_offers_are_its_types_matrix_row` | Met |

Requirement-level gaps the IMP checks noted, outside the items' wording (on PRD/triage.md): REQ-0047's spatial actions
(only set and reset exist); REQ-0045's lookup of the type, theme and catalogue revisions a capsule depended on
(`image_as_of` refuses across them) and its diff of recorded live states (the build diffs stored values).

## Acceptance tests

Checked the same way: each clause of a test item against the durable tests that assert it, read at d16516cb. An item
moves to verified only when every clause is covered, its test files are mapped to it, and the commands in its
evidence pass.

### TST-0013 Every form and lifecycle works and none depends on a key - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Each form and lifecycle is shown by a CAS capsule | `app/src/gallery.test.tsx:29`, `:98`; `app/gallery-browser.test.mjs:110`, `:263` | Covered |
| Folds persist per person | `app/src/fold-store.test.tsx:96`, `:117`; `app/fold-store-browser.test.mjs:54` | Covered |
| A protected capsule can't be hidden or removed | `app/hide-restore-browser.test.mjs:143`; `app/src/shown.test.tsx:404`; `app/src/command.test.ts:215` (Hide is how CAS removes a capsule) | Covered |
| A hidden or removed capsule is restored from the app map | `app/src/shown.test.tsx:273`; `app/hide-restore-browser.test.mjs:64` | Covered |
| A capsule set to run while hidden keeps running | `app/hide-restore-browser.test.mjs:326` | Covered |
| A transient capsule is removed when it closes | `app/src/shown.test.tsx:591`; `app/hide-restore-browser.test.mjs:326` | Covered |
| Confirmation preferences are kept per person | `app/src/shown.test.tsx:170`; `app/hide-restore-browser.test.mjs:187` | Covered |
| No capsule key decides behaviour | `app/src/no-id-keys.test.ts:42` (app/src, where forms and lifecycles are decided) | Covered |

### TST-0015 Setting layers resolve in order and refusals change nothing - stays accepted

Every clause is covered (`app/src/setting-field.test.tsx`, `setting-field-edit.test.tsx`, `setting-field-words.test.tsx`,
`reset-all.test.tsx`, `make-default.test.tsx` and their browser tests) except two. "Setting fields can be placed like
any capsule" is only partly covered: no test moves a setting field and uses it in its new place. "A cached resolved
value is replaced when any revision it came from changes" is stale: the app works values out on every read (decision
capsule_caches allows a cache but doesn't require one), and decision type_revisions_until_restart keeps a newer type
revision until a restart. The wording now follows the decisions; the placement test is on PRD/triage.md.

### TST-0016 Every action is reachable by keyboard - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Right-click, Shift+F10, the context-menu key and a long press open the menu | `app/src/menu.test.tsx:216`, `:241`; `app/keyboard-reach-browser.test.mjs:147`; `app/capsule-machines-browser.test.mjs:220` | Covered |
| A keyboard-only pass reaches every action on every CAS screen | `app/keyboard-reach-browser.test.mjs:467`, `:147`, `:229`, `:284` | Covered |
| Escape closes the topmost layer | `app/keyboard-reach-browser.test.mjs:333`; `app/src/menu.test.tsx:269` | Covered |
| Escape cancels a drag, returning the capsule | `app/drag-move-browser.test.mjs:143`; `app/float-move-browser.test.mjs:236`; `app/keyboard-reach-browser.test.mjs:368` | Covered |
| Back steps out of a submenu; arrows move through it | `app/keyboard-reach-browser.test.mjs:194`; `app/src/menu.test.tsx:328`, `:357`, `:402` | Covered |
| Focus returns where it was | `app/keyboard-reach-browser.test.mjs:147`, `:467`; `app/src/menu.test.tsx:269` | Covered |

### TST-0017 Themes restyle everything, refuse poor contrast and respect reduced motion - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Switching theme restyles every capsule with no reload | `app/theme-browser.test.mjs:190` | Covered |
| Following the device's light or dark setting | `app/src/theme.test.tsx:221`, `:278` | Covered |
| Ordered theme rules apply by time and page; a person's pick wins | `app/src/theme.test.tsx:235`, `:255`, `:290`, `:319` | Covered |
| A theme failing WCAG 2.2 contrast is refused with its failing pair | `crates/capsule-compiler/tests/contrast.rs:16`, `:169`; `tests/themes.rs:130`, `:170` | Covered |
| With reduced motion set, no animation runs | `app/reduced-motion-browser.test.mjs:62`; `app/motion-browser.test.mjs:27` | Covered |

### TST-0019 The app map shows everything and restores hidden capsules - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Every compiled capsule and wire appears | `app/src/app-map.test.ts:53`; `app/map-browser.test.mjs:86`; `app/src/map-zoom.test.ts:120` | Covered |
| Search by name or id; Locate shows it | `app/src/app-map.test.ts:43`; `app/map-browser.test.mjs:106`, `:236` | Covered |
| Restore brings a hidden capsule back to its place | `app/hide-restore-browser.test.mjs:64`; `app/src/shown.test.tsx:273` | Covered |
| Zoom shows exactly the direct children, exposed ports and wires between them | `app/src/map-zoom.test.ts:21`, `:108`; `app/map-zoom-browser.test.mjs:86` | Covered |
| A stub for every wire leaving, zooming to its other end | `app/src/map-zoom.test.ts:66`, `:75`, `:88`; `app/src/map-wires.test.tsx:67`; `app/map-zoom-browser.test.mjs:217` | Covered |
| A breadcrumb back out, on nested and cross-boundary examples | `app/map-zoom-browser.test.mjs:141`; `app/src/map-zoom.test.ts:38`, `:88` | Covered |

### TST-0020 A failing capsule is contained and the shell stays responsive - stays accepted

Containment, half-arrived data, the loading, empty and stale states, subscription rather than polling, and the 375 px
pass are covered (`app/keyboard-pass-browser.test.mjs:489`, `app/src/live-store.test.tsx:305`, `:431`,
`app/src/capsule-state.test.tsx`, `app/screen-check.mjs`). The responsiveness clause is only partly covered: the
screen harness builds its 50 capsules from `demo-image.json`, not the standard CAS fixture world, and redraws a whole
table through React every 100 ms rather than sending values through the live path. On PRD/triage.md.

### TST-0022 Runs stay within their budgets and replay exactly - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Refused examples cover every limit | `crates/capsule-compiler/tests/corpus.rs:79` (all 17 `logic.*` limits plus the item and iteration ceilings) | Covered |
| Over step, time, memory and value-size budgets end with their codes | `crates/capsule-runtime/tests/scripts.rs:557`, `:568`, `:2816`, `:2841`, `:2888` | Covered |
| A run reads its starting snapshot of shared variables | `scripts.rs:416`, `:435`, `:462`; `tests/machines.rs:623` | Covered |
| Writes apply only at the end | `scripts.rs:416`, `:557`, `:568`; `machines.rs:606` | Covered |
| A trigger during a run follows its queue policy, full queue included | `scripts.rs:123`, `:128`, `:133`, `:138`, `:1685` | Covered |
| A chain stops at its chain budget | `tests/chains.rs:123`, `:173`, `:207`, `:463` | Covered |
| Replay gives the same result, time-outs included | `scripts.rs:1476`, `:4306`, `:4327`; `chains.rs:253`, `:267` (replay reads the recording kept beside the trace, decision run_recording_beside_trace) | Covered |

### TST-0023 Errors are caught by code, time out and roll back - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| A layout switch failing part way rolls back | `app/src/layouts.test.tsx:548`, `:559`; `app/src/store.test.ts:48` | Covered |
| Every error code has its example; caught errors take their exit, uncaught ones end the run | `scripts.rs:1791` to `:1859` | Covered |
| A wait past its timeout fails with the timeout code | `scripts.rs:1264`, `:1346` | Covered |
| Finally runs on success and failure | `scripts.rs:1388`, `:1884`, `:1891` | Covered |
| Compensating effects run when a later step fails | `scripts.rs:2384`, `:2409`, `:2419`, `:2437` | Covered |
| An effect past its timeout fails with its code | `scripts.rs:1277`, `:1376` | Covered |

### TST-0025 Events, timers, machines and lifetimes behave as declared - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Drag, bar, pop-out and layout switch run as state machines | `app/capsule-machines.test.mjs:72`, `:92`, `:166`, `:180`; `app/capsule-machines-browser.test.mjs:72`, `:220`; `app/drag-move-browser.test.mjs:64`; `app/layout-switch-browser.test.mjs:125` | Covered |
| Transitions fire in priority order with entry and exit actions | `crates/capsule-runtime/tests/machines.rs:101`, `:337`, `:372` | Covered |
| A self-triggering script and an unguarded cycle are refused | `crates/capsule-compiler/tests/script_loops.rs:41`, `:129`, `:147`; `corpus.rs:79` (`machine-cycle.json`) | Covered |
| Waits time out on a recorded clock; debounce and throttle pass the stated events | `tests/debounce_throttle.rs:86`, `:94`, `:101`, `:146`, `:176` | Covered |
| Cancelled timers never fire | `tests/timer_steps.rs:98`, `:283` | Covered |
| Each lifetime survives exactly its boundaries | `tests/lifetimes.rs:112`, `:228`; `app/src/lasting.test.ts:29`; `fork/capsule-store/tests/lasting.rs:52` | Covered |

### TST-0026 Effects are declared and every run can be traced and tested - stays accepted

Every clause is covered (`corpus.rs:79`, `scripts.rs:535`, `:4054`, `:4079`, `machines.rs:478`,
`cas_script_tests.rs:30`, `test_capsules.rs:101`) except approval expiry: `fork/capsule-store/tests/effect_requests.rs:92`
tries only a deny after expiry, never an approve. On PRD/triage.md.

### TST-0036 Secrets can be passed on but never leak - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Every leak path has a refused example | `corpus.rs:79` (`secret-read`, `-format`, `-compare`, `-convert`, `-log`, `-text`, `-wired-text`, `-bound-text`, `-undeclared-effect`) | Covered |
| A secret wired to an effect that declares it is valid | `corpus.rs:79` (`secrets.json`, `secret-uses.json`) | Covered |
| A trace and a token show only its handle and revision | `scripts.rs:4054`; `crates/capsule-runtime/tests/token.rs:84` | Covered |

### TST-0007 The compiler gives every example its pinned verdict, explains refusals and builds identical images - stays accepted

Pinned verdicts (`corpus.rs:79`, `:87`), nearest type names (`nearest_names.rs:104`, `:105`) and identical image
bytes (`crates/capsule-compiler-wasm/tests/abi.rs:47`) are covered. Three clauses are only partly covered:
`refusal_codes.rs:168` accepts a code that any test merely names, and no pin checks the capsule id or the fix
(`TXT_DUPLICATE_KEY` is issued with an empty capsule id, `src/text.rs:129`); port suggestions are checked only as
non-empty (`src/types.rs:2510`); the generated-types check is a Node gate step, not the Rust test the wording names.

### TST-0008 Change sets save all or nothing - stays accepted

Rollback of a bad item, items left unchecked behind a failed dependency, capsules, deletions, scoped values, overrides,
personal state and revisions are covered (`fork/capsule-store/tests/spike.rs:356`, `:393`,
`crates/capsule-compiler/tests/setting_changes.rs`, `state_changes.rs:138`, `schema_adoption.rs:76`). Not yet proved:
the experiment's script-and-trigger change set is checked but never saved; no test names every failing item of a
change set with several; no change set's own text entry is refused; a save stopped part way is tested only in the
in-memory store.

### TST-0028 Capsules know where they are, correctly and cheaply - stays accepted

The box at 1440 and 375 px and after a resize, relations, and no events with the toggle off are covered
(`app/gallery-browser.test.mjs:110`, `app/src/spatial.test.ts`, `app/src/spatial-hook.test.tsx:107`). The run-budget
stop is shown on a forced chain (`app/spatial-runtime.test.mjs:144`), not on a capsule that moves itself on each
layout event.

### TST-0029 Signals and tokens are right and cheap - stays accepted

Every token clause, first observation, resets, folded, hidden and scrolled out, the chain budget and signals off are
covered (`token.rs`, `app/src/signals.test.ts`, `signals-hook.test.tsx`, `app/spatial-runtime.test.mjs:197`). Signal
flips are tested only in unit tests at 1440 px, not at 375 px or in a real browser.

### TST-0030 Histories answer as-of questions truthfully - stays accepted

As-of reads, box and signal changes, gaps outside the recorded range, diffs, retention and profile privacy are
covered (`fork/capsule-store/tests/as_of.rs:57`, `live_history.rs:35`, `:87`, `:100`, `history.rs:159`,
`app/src/history-diff.test.tsx:98`). `redraw.rs:60` checks chosen capsules' intent but never compares the redraw with a
capture taken at that revision.

### TST-0031 Selective rollback restores exactly what was chosen - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Restores exactly those capsules and nothing else | `fork/capsule-store/tests/rollback.rs:80`; `app/rollback-browser.test.mjs:49`; `app/src/rollback.test.tsx:89` | Covered |
| The screen check passes afterwards | `app/rollback-screen.test.mjs:47`, `:113` | Covered |
| A rollback that breaks a reference is refused or offered with its dependants, never half applied | `rollback.rs:80`, `:111`, `:144`; `rollback.test.tsx:500`, `:525` | Covered |
| It appears in history with its maker | `rollback.rs:80`; `rollback.test.tsx:221` | Covered |
| Values from an older schema revision are migrated forward | `fork/capsule-store/tests/as_of.rs:271`; `rollback.test.tsx:300` | Covered |

### TST-0032 Capability lists and commands are complete and strict - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Every CAS capsule type publishes its capability list | `crates/capsule-runtime/tests/command.rs:321`; `crates/capsule-compiler/tests/matrix_views.rs:71` | Covered |
| The grammar's example set gives its change sets and suggestions | `command.rs:41`, `:239`; `app/src/command.test.ts:28` | Covered |
| Valid commands produce the change sets they describe | `command.test.ts:28`; `app/command-browser.test.mjs:89` | Covered |
| Unknown capsules, actions or values and ambiguous names are refused with the reason and choices | `command.rs:41`, `:107`; `command.test.ts:188` | Covered |

### TST-0033 The preview follows the text and saves nothing until Enter - stays accepted

Suggestions, focus, live updates while typing, nothing saved before Enter, one change set on Enter, moved worlds,
approvals, Escape and latency are covered (`app/src/command-line.test.tsx`, `app/command-browser.test.mjs:220`,
`:257`, `:359`). Not yet proved: the preview after each keystroke and deletion (only chosen whole texts are compared),
tokens after clearing the text (`app/src/preview-apart.test.tsx:45` stubs them), and the rollback offer after an
expired approval.

### TST-0035 The capability matrix is complete, current and agrees with the checker - verified

| Clause | Test | Verdict |
| --- | --- | --- |
| Regenerates byte for byte; changes when the schemas do | `crates/capsule-compiler/tests/matrix_views.rs:71`, `:352`; `tests/matrix.rs:19`, `:26` | Covered |
| Every catalogued type, event, op and effect appears | `matrix_views.rs:71` | Covered |
| Sampled listed pairings pass the checker; sampled omitted ones are refused | `matrix_views.rs:189`, `:260`, `:281` | Covered |
| Planted contract errors fail the build; discovery gaps are reported without failing it | `matrix_views.rs:189`, `:352`, `:367` | Covered |
| Action columns are filled from the capability lists | `matrix_views.rs:71`, `:168` | Covered |

## Status changes

Every status this audit changed, from main to this record. The implementation and test items have their clause checks above; REQ-0002 went back to accepted because the capsuleer-build and capsuleer-review skills have no test cases (PRD/triage.md), ARC-0009 was accepted once spike S3 had passed (PRD/research/compiler-audit.md), and each requirement moved up once every item implementing it was implemented (and, for verified, its acceptance test verified).

| Item | Was | Now |
| --- | --- | --- |
| ARC-0009 | draft | accepted |
| IMP-0007 | accepted | implemented |
| IMP-0008 | accepted | implemented |
| IMP-0014 | accepted | implemented |
| IMP-0015 | accepted | implemented |
| IMP-0016 | accepted | implemented |
| IMP-0018 | accepted | implemented |
| IMP-0019 | accepted | implemented |
| IMP-0021 | accepted | implemented |
| IMP-0024 | accepted | implemented |
| IMP-0025 | accepted | implemented |
| IMP-0026 | accepted | implemented |
| REQ-0002 | implemented | accepted |
| REQ-0004 | implemented | verified |
| REQ-0005 | implemented | verified |
| REQ-0006 | implemented | verified |
| REQ-0007 | accepted | implemented |
| REQ-0011 | accepted | implemented |
| REQ-0012 | accepted | implemented |
| REQ-0014 | accepted | implemented |
| REQ-0026 | accepted | verified |
| REQ-0027 | accepted | verified |
| REQ-0028 | accepted | verified |
| REQ-0029 | accepted | verified |
| REQ-0030 | accepted | verified |
| REQ-0031 | accepted | implemented |
| REQ-0032 | accepted | verified |
| REQ-0033 | accepted | verified |
| REQ-0034 | accepted | verified |
| REQ-0035 | accepted | verified |
| REQ-0043 | accepted | implemented |
| REQ-0044 | accepted | implemented |
| REQ-0046 | accepted | verified |
| REQ-0048 | accepted | implemented |
| REQ-0050 | accepted | verified |
| REQ-0051 | accepted | verified |
| TST-0013 | accepted | verified |
| TST-0016 | accepted | verified |
| TST-0017 | accepted | verified |
| TST-0019 | accepted | verified |
| TST-0022 | accepted | verified |
| TST-0023 | accepted | verified |
| TST-0025 | accepted | verified |
| TST-0031 | accepted | verified |
| TST-0032 | accepted | verified |
| TST-0035 | accepted | verified |
| TST-0036 | accepted | verified |
