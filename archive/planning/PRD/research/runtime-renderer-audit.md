<!-- trace: ARC-0012 ARC-0013 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0011 IMP-0012 REQ-0007 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0023 REQ-0024 REQ-0036 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0011 TST-0020 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 TST-0034 TST-0036 -->
# Runtime and renderer audit

Date: 2026-10-29. Main commit: `c3ab9f744b35ddd3c87f6aab9323a6173dcb84c3`.
Re-audited 2026-10-30 against `af1020353f5e0e42242ceb81aa8eaf1653434f59`: the 64 rows that were Partly met or Not met on 2026-10-29, each marked "Re-audit:" below; the other rows still describe the original commit.
The two `--impact` commands identified the nine tests directly linked to these
deliveries below; other items in their transitive impact remain in view but are not
asserted to verify either delivery merely because they depend on one.

Commands on 2026-10-29, from the repository root unless noted:

- **Runtime:** `cargo test --offline -p capsule-runtime` passed: 1 library,
  1 corpus, 40 evaluation, 1 memory and 23 script tests, with 0 failures.
- **App:** `npm test -- --bail 1` in app/ passed 185 tests, with 2 skipped.
- **Screen:** `node screen-check.mjs --faults cas-image.json demo-image.json`
  in app/ passed both images at 1440 and 375 px, caught the injected faults,
  and recorded 376 frames in the 230.1–5230.1 ms window on windows-host,
  Chrome 156.0.8078.49. Its harness HTML SHA-256 was
  `acdc15a39deb5e55bfd08662b4184b83e139868f43622ba2c9e853a80361e94c`.

Re-audit commands, from the repository root on linux-host:

- **Runtime:** `cargo test --offline -p capsule-runtime` passed: 7 library, 24 chain,
  1 corpus, 41 evaluation, 1 memory, 161 script and 61 test-capsule tests, with 0 failures.
- **Schemas:** `node capsuleer-schemas/validate.mjs` exited 0: 22 schemas, core with
  65 ops, 55 valid examples together, and 360 `PASS refused` lines. Refused examples
  named below are from this run.
- **Not rerun:** the app suite and the screen check. The renderer rows below are judged
  from the code and `app/README.md`; none of them depends on a new test result.

“Met” is limited to the specific evidence cited; “partly met” identifies a
tested slice without asserting the wider planned behavior. An example's
presence alone is not evidence that its test was run.

## IMP-0011: runtime

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Runtime crate built to WebAssembly for browser | Re-audit: `crates/capsule-runtime/Cargo.toml:2-12` declares no `crate-type`, unlike `crates/capsule-compiler-wasm/Cargo.toml:10` (`cdylib`); no file under `app/` names `capsule-runtime`, and `app/README.md:4-5` says the app does not evaluate logic. The runtime runs only as native tests. | Partly met |
| Program evaluation in compiled order, unknown and error values | `crates/capsule-runtime/tests/evaluate.rs:137,184,392`; Runtime passed the corresponding evaluation tests. | Met for tested programs |
| REQ-0039 value types and ops at run time | Re-audit: Runtime passed `decimals_are_exact_to_nine_places`, `records_optionals_and_unions`, `intervals_keep_their_bounds`, `dates_and_times`, `format_and_sort` and `structured_values_meet_every_schema_constraint` (`tests/evaluate.rs:217,526,553,592,616,1141`). Union and ranges branches still end with refused (`src/script.rs:467-471`); ticket 1271's change is not on this main. | Partly met |
| Triggered script flow graphs | `crates/capsule-runtime/tests/scripts.rs:122,337`; Runtime passed branch and invalid-trigger tests. | Met for tested flows |
| Set and effect steps | Re-audit: set at `src/script.rs:472-479`, with `tests/scripts.rs:357,404,417` passing. Effects are handed to the host in order (`src/script.rs:13`, `:820-821`; `tests/scripts.rs:479`), and they consume recorded completions with timeouts (`src/script.rs:822-838`). Only core actions run: `src/lib.rs:320` builds the action table from `core["effects"]`, and `src/script.rs:784-788` refuses a package action. | Partly met |
| Bounded loops | `crates/capsule-runtime/tests/scripts.rs:274`; Runtime passed loop-limit test. | Met for tested loop |
| Causal chains | Re-audit: `src/lib.rs:43-46` describes shared `logic.chain_length` and `logic.chain_steps` budgets. Runtime passed `tests/chains.rs:118,144,178,187,224,335,420,424`, covering the limits, sibling discard, replay, write-started runs and self-retriggering loops. | Met for tested chains |
| Snapshots | Re-audit: stateful wired inputs keep a snapshot that is updated when the frame ends (`src/lib.rs:22-23`), and test capsules read pinned binding snapshots (`tests/test_capsules.rs:246`). `src/lib.rs:63-65` still leaves "snapshots taken at a run's start" for later. | Partly met |
| Queues | Re-audit: `src/lib.rs:40-42` admits recorded arrivals into a FIFO queue with overflow reported as `queue_full`; Runtime passed `tests/scripts.rs:123-269` (script and program queues, every policy, zero capacity). `src/lib.rs:66` leaves waking a program when a timer or cycle comes due, "which is the run queue's", for later. | Partly met |
| Budgets on the recorded clock | Re-audit: step and time budgets (`tests/scripts.rs:534,545`), value and memory bytes (`tests/scripts.rs:2428,2453`; `src/lib.rs:47-62`), chain budgets (`tests/chains.rs:118`) and script `max_effects` (`tests/scripts.rs:512`) all passed. `src/lib.rs:65-66` leaves a program's `max_effects` for later. | Partly met |
| Variable lifetimes | Re-audit: `tests/scripts.rs:357` (shared, kept in the session) and `:430` (local, starts over each run) passed. No file in `crates/capsule-runtime/src` reads a variable's `lifetime` field, so device, person and world boundaries are not implemented. | Partly met |
| Traces | Re-audit: `src/lib.rs:65-66` still leaves traces for later; no runtime code writes one. | Not met |
| Logs | Re-audit: the catalogue's `log` op writes to the run trace, but the step match in `src/script.rs:450-519` has no `log` arm, so a log step ends with refused at `:515-518`. Nothing in `src/ops.rs` handles it either; it reaches `:444`. | Not met |
| Test capsules with effects stubbed | Re-audit: `Session::run_test` (`src/lib.rs:69-71`) consumes declared stubs before dispatch (`src/script.rs:810-819`). Runtime passed `tests/test_capsules.rs:101,204,374`. Corpus cases with unrecorded waits, union or ranges branches, or `timer_start` are refused (`tests/test_capsules.rs:439-445`). | Met for supported steps |
| Variables with one writer | Re-audit: Runtime passed reads after writes (`tests/scripts.rs:404,417,444`); the schema validator refused `variable-two-writers.json` ("one script writes a variable"). | Met for the checked example |
| Choose and fallback | `crates/capsule-runtime/tests/evaluate.rs:195`; Runtime passed `select_and_fallback_choose_around_unknown_and_error`. | Met for tested inputs |
| Pinned and following uses | Re-audit: `tests/evaluate.rs:665` passed component use. No runtime or compiler test changes a component's revision and checks a pinned or following use, or an app restart. | Partly met |
| Cache op | `crates/capsule-runtime/tests/evaluate.rs:361-385`; Runtime passed `stateful_ops_keep_state_between_evaluations`, including expiry to unknown. | Met for tested gap |
| Change sets for lasting writes | Re-audit: `src/lib.rs:65` still leaves "the store write of shared variables" for later. In the runtime, `change-set.schema.json` appears only in the schema list at `src/digest.rs:18`; no runtime code builds a change set. | Not met |

IMP-0011 remains accepted. Causal chains, run queues, memory and value-size
budgets and the test-capsule runner have landed since 2026-10-29. Still missing:
a browser WebAssembly build, run-start snapshots, timer and cycle wake-ups, a
program's `max_effects`, traces and logs, package effect actions and lasting writes.

## IMP-0012: renderer

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| React and Vite app under app/ | `app/package.json` and App suite; browser tests loaded the built app. | Met |
| Build-time registry checked against catalogue | `app/src/registry.test.ts:8-15`; App passed all three registry tests including both build refusals. | Met |
| Draw only app image | `app/src/App.test.tsx:33,174`; App passed compiled subtree and raw-world refusal tests; Screen exercised CAS and demo images. | Met for tested images |
| ID-tagged outer elements | `app/src/App.tsx:166-168` and `app/src/App.test.tsx:33`; App passed tagged-render test. | Met |
| Box map | `app/src/App.test.tsx:147`; App passed measured-box arithmetic; Screen exercised real geometry. | Met for tested images |
| Error boundary per capsule | `app/src/App.test.tsx:82,137`; App passed sibling-isolation tests. | Met for tested errors |
| Subscription reads into local cache | Re-audit: `app/README.md:4-5` says stage one loads a complete image once and does not connect to the store; `:36-37` says subscription-backed layers come later. No file in `app/src` mentions a subscription. | Not met |
| Whole-field gating | Re-audit: with no live values (`app/README.md:4-5,36-37`), there is no half-arrived field to gate. | Not met |
| Revision-keyed rendering | Re-audit: the only revision check is at load time, a compiled home's revision against its capsule (`app/src/App.tsx:60-61`); nothing redraws by revision. | Not met |
| Drag and drop | Re-audit: `app/README.md:40-41` still leaves drag and drop for later. The only drag in `app/src/frame.tsx` is the bar-resize grip (`:268`), a separate interaction. | Not met |
| Resize | `app/frame-browser.test.mjs:118` and App suite: drag and clamp tests passed on four edges. | Met for tested bars |
| Focus and keyboard routing | `app/src/keys.test.tsx` and `app/frame-browser.test.mjs:321,350`; App passed tests; Screen exercised keyboard traversal. | Met for tested bindings |
| Menus | Re-audit: `app/README.md:40-41` leaves menus for later. `MenuRenderer` (`app/src/renderers.tsx:80-83`) draws item labels as a static list, with no opening or item actions. | Not met |
| Pop-outs | Re-audit: `app/README.md:104` still says "Opening as a pop-out comes later"; no file in `app/src` mentions a pop-out. | Not met |
| Theme tokens driven by settings | `app/src/theme.test.tsx` and `app/src/forms-browser.test.mjs`; App passed theme and real-browser style tests. | Met for tested theme and forms |

IMP-0012 remains accepted because subscriptions, gating, revision updates,
drag and drop, menus and pop-outs are not delivered in this renderer stage.

## TST-0011: screen check

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Every CAS screen at 1440 and 375 px | `app/screen-check.mjs`: Screen printed passes for Home, Settings and Support at both widths. | Met for current CAS pages |
| Missing renderer fails build | `app/src/registry.test.ts:11`; App passed its production-build test. | Met |
| Extra renderer component fails build | `app/src/registry.test.ts:15`; App passed its production-build test. | Met |
| Outside element caught | Screen printed `caught outside injection` at both widths. | Met |

TST-0011 was already verified; its status is unchanged.

## TST-0020: renderer failure, updates and responsiveness

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Forced failure shows reason while siblings work | `app/src/App.test.tsx:82`; App passed the renderer-exception boundary test. | Met for tested failure |
| Half-arrived data never renders | Re-audit: the app has no subscriptions (`app/README.md:4-5,36-37`), so no half-arrived live-data path exists. | Not met |
| Loading, empty and stale states each show as stated | Re-audit: `app/src/App.test.tsx:93` still covers only missing required inputs; nothing in `app/src` draws a loading, empty or stale subscription state. | Partly met |
| Live values update by subscription, never polling | Re-audit: `app/README.md:4-5,36-37` says subscriptions come later; the frame gate injects React updates instead of using live subscriptions (`app/README.md:377-378`). | Not met |
| 50 capsules at 10 updates/s produce 200 frames in 5 s at 1440 with host and build recorded | `app/screen-check.mjs` Screen reports its frame result and host/build; `app/README.md:352-356` identifies injected React updates, not a live subscription. | Met for the injected harness |
| Every screen works at 375 px | Screen exercised three current CAS pages and demo; it does not establish every possible future screen. | Met for current tested screens |

## TST-0022: limits, snapshots, queues and replay

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Refused examples cover every limit | Re-audit: the validator refused all 29 `run-*` examples, which cover the limits PRD/research/tst-0022-0023-audit.md:22 lists. No invalid example exceeds the schema's own ceilings, `use.max_items` 1024 (`capsuleer-schemas/schemas/capsule.schema.json:231`) or `loop.max_iterations` 100000 (`:237`); this audit searched `examples/invalid` and found none. At run time, `tests/scripts.rs:2520` and `tests/chains.rs:292` refuse malformed byte and chain settings. | Partly met |
| Step or time overrun ends with code | `scripts.rs:311,322`; Runtime passed both tests. | Met for tested limits |
| Memory or value-size overrun ends with code | Re-audit: `src/lib.rs:47-62` defines both byte budgets. Runtime passed `value_bytes_counts_json_quotes_utf8_and_escapes_at_the_boundary`, `memory_bytes_sums_simultaneously_live_values_and_allows_exactly_the_limit` and `caught_value_size_takes_its_catch_exit_without_failing_the_run` (`tests/scripts.rs:2428,2453,2548`). | Met for tested limits |
| Starting snapshot read; writes apply only at end | Re-audit: shared writes reach the Session only when a run ends without an error (`src/lib.rs:28-30`; `tests/scripts.rs:534,545,1573`). A run reads live values mid-run (`tests/scripts.rs:417`), and `src/lib.rs:63-65` still leaves run-start snapshots and the store write. | Partly met |
| Trigger during run follows queue policy, including full queue | Re-audit: `src/lib.rs:40-42`; Runtime passed `tests/scripts.rs:123,128,133,138,143-151` for scripts and `:249-269` for programs, covering FIFO order, all three policies when full, and zero capacity. | Met for tested policies |
| Chain of individually bounded runs stops at chain budget | Re-audit: `src/lib.rs:43-44`; Runtime passed `tests/chains.rs:118,144,158,178,187,196`, covering both limits, the minimum step limit, discarded siblings and fresh chains for independent triggers. | Met for tested chains |
| Trace replay reproduces result and timeouts | Re-audit: replaying the same recorded inputs repeats the result and the timeout (`tests/scripts.rs:1150`), chain failures (`tests/chains.rs:224`) and compensation (`tests/scripts.rs:2141`). No trace is recorded to replay from (`src/lib.rs:65-66`). | Partly met |

## TST-0023: errors and recovery

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Failing layout switch rolls back | Re-audit: the app has no layout switch; `app/README.md:40-41` leaves logic and the remaining interactions for later. PRD/research/tst-0022-0023-audit.md:56 found no declared contract for one. | Not met |
| Every error code has its example | Re-audit: `capsuleer-schemas/catalogue/core.json:5-66` catalogues 15 codes. This audit matched each against `capsuleer-schemas/examples/valid/error-handling.json`, whose 17 `fail` steps name all 15, and the validator accepted that example. | Met at schema level |
| Caught errors take catch exit | Re-audit: Runtime passed `a_coded_failure_takes_the_catch_exit_whose_codes_include_it_and_the_run_succeeds`, `a_catch_exit_without_codes_catches_every_error` and `a_code_no_catch_exit_of_its_step_lists_ends_the_run_with_it_after_finally` (`tests/scripts.rs:1501,1515,1528`), and `timeout_catch_handles_each_kind_and_finally_runs_once_after_recovery` (`:1115`). | Met for tested failures |
| Uncaught errors end run with code | `crates/capsule-runtime/tests/scripts.rs:450` and Runtime passed failing call tests. | Met for tested failures |
| Wait past timeout fails with timeout code | Re-audit: `src/script.rs:744-775` fails a wait with `timeout` once the recording passes its deadline (`:767-768`). Runtime passed `wait_past_explicit_deadline_is_timeout_not_refused` and `an_event_at_the_deadline_wins_but_a_later_event_does_not` (`tests/scripts.rs:991,1086`). | Met for tested waits |
| Finally paths run on success and failure | Re-audit: Runtime passed `finally_runs_when_the_run_completes_and_it_still_succeeds`, `finally_runs_after_an_uncaught_failure_and_the_run_keeps_its_code` and `a_failing_cleanup_ends_the_run_with_its_own_code_once` (`tests/scripts.rs:1537,1544,1554`). | Met for tested runs |
| Compensating effects run after later failure | Re-audit: `src/lib.rs:36-39`; Runtime passed `two_completed_effects_are_undone_in_reverse_order_after_finally`, `a_later_wait_timeout_compensates_completed_effects` and `a_failing_undo_preserves_the_original_failure_and_continues_with_earlier_effects` (`tests/scripts.rs:1996,2049,2101`). | Met for tested runs |
| Effect past timeout fails with code | Re-audit: `src/script.rs:822-838` fails an effect with `timeout` when its recorded completion is late or missing past the deadline. Runtime passed `tests/scripts.rs:1004,1103`. | Met for tested effects |

## TST-0024: value types and ops

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Each new value type has valid and refused examples | Re-audit: Runtime passed `records_optionals_and_unions`, `intervals_keep_their_bounds`, `malformed_structured_values_fail_to_parse_on_both_paths` and `structured_values_meet_every_schema_constraint` (`tests/evaluate.rs:526,553,1012,1141`); the validator refused `data-interval-best-high.json`. No one has paired a valid and a refused example for each type. | Partly met |
| Each new op has valid and refused examples | Re-audit: the validator refused `ops-union_make.json` and `ops-unknown.json`; Runtime passed `no_op_panics_at_the_integer_limits` (`tests/evaluate.rs:1057`). The steps `debounce`, `throttle`, `log`, `state_set`, `timer_start` and `timer_cancel` have no runtime arm (`src/script.rs:515-518`), so they cannot have a valid run-time example. | Partly met |
| Mismatched units and unlisted ops refused | Re-audit: the validator refused `wire-unit-mismatch.json` and `ops-unknown.json`; Runtime passed `units_combine_only_within_one_dimension` (`tests/evaluate.rs:253`), and `src/ops.rs:444` refuses an op it cannot run. | Met for the checked cases |
| Values with reordered keys compare equal | Re-audit: the checker's canonical-comparison regression (`capsuleer-schemas/validate.mjs:2239-2243`) treats two records with reordered keys as the same item, and it printed PASS. Runtime maps and records are `BTreeMap`s (`src/value.rs:286-287`), so key order cannot affect equality, but no runtime test asserts it. | Met for the checker |
| Intervals outside bounds refused | `crates/capsule-runtime/tests/evaluate.rs:529`; Runtime passed interval tests. | Met for tested values |
| Each new op computes expected fixed-input results | Re-audit: Runtime passed `records_optionals_and_unions`, `intervals_keep_their_bounds`, `dates_and_times`, `format_and_sort` and `components_run_through_use_and_the_list_ops` (`tests/evaluate.rs:526,553,592,616,665`). Union and ranges branches (`src/script.rs:467-471`), the six steps above and `state_machine` (`src/lib.rs:1074`) compute nothing at run time. | Partly met |

## TST-0025: machines and time

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| CAS drag, bar, pop-out and layout switch run as state machines | Re-audit: the runtime runs no machine. Evaluated as a value, one gives unknown (`crates/capsule-runtime/src/lib.rs:1074`), and a script's use step refuses anything but a program or script (`src/script.rs:872-873`). CAS's bars are React view state (`app/src/frame.tsx:23`); drag and drop and pop-outs are later work (`app/README.md:40-41,104`). | Not met |
| Transitions follow priority with entry and exit actions | Re-audit: as above, no runtime code runs a transition (`src/lib.rs:1074`; `src/script.rs:872-873`). | Not met |
| Self-triggering script refused | Re-audit: the validator refused `state-variable-self-trigger.json` and `state-event-self-trigger.json` ("script directly re-triggers itself"). At run time, a self-retriggering loop stops at its chain budget (`tests/chains.rs:420,424`). | Met for the checked examples |
| Unguarded transition cycle refused | Re-audit: the validator refused `machine-cycle.json` ("machine has a cycle of unguarded transitions"). The runtime runs no machines (`src/lib.rs:1074`). | Met for the checked example |
| Recorded-clock waits time out | Re-audit: `src/script.rs:744-775`; Runtime passed `tests/scripts.rs:991,1073,1086,1094`, covering an event just inside the deadline, one at it, one after it, and events before entry or of another kind. | Met for tested waits |
| Debounce and throttle pass stated events | Re-audit: both are script steps in the catalogue, but the step match has no arm for them, so they end with refused (`src/script.rs:515-518`); no runtime test runs either. The `timer` op tests (`tests/evaluate.rs:861,903`) are not debounce or throttle. | Not met |
| Cancelled timers never fire | `crates/capsule-runtime/tests/evaluate.rs:860`; Runtime passed the recorded-clock timer stop test. | Met for tested timer |
| Each variable lifetime survives exactly its boundaries | Re-audit: Runtime passed `tests/scripts.rs:357,430`, covering session and run-local cases. No runtime code reads a variable's `lifetime`, so the device, person and world boundaries are untested. | Partly met |

## TST-0026: effect safety and tests

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Effect missing from catalogue refused | Re-audit: the validator refused `effect-unknown-action.json` ("effect names unknown action send_email"). At run time, `crates/capsule-runtime/src/script.rs:784-788` refuses an action outside the core table (`src/lib.rs:320`), but no runtime test asserts that refusal. | Met for the checked example |
| Emit missing from catalogue refused | Re-audit: the validator refused `emit-uncatalogued.json` ("emit names unknown event eu.saved"). The runtime raises whatever event the image names (`src/ops.rs:108-114`) and leaves this check to the checkers. | Met for the checked example |
| Effect outside handler permissions refused | Re-audit: `src/script.rs:784-809` looks up only the action's handler and approval flag; no runtime code checks a handler permission. | Not met |
| Unanswered approval past expiry fails closed | Re-audit: the runtime only marks a request `needs_approval` (`src/script.rs:809,820`). Nothing raises `not_approved` or `approval_expired` except a `fail` step (`tests/scripts.rs:1501-1503`). | Not met |
| Script past effect volume stopped | `crates/capsule-runtime/tests/scripts.rs:289`; Runtime passed max-effects test. | Met for tested script |
| Forced failure trace shows where and why | Re-audit: `src/lib.rs:65-66` still leaves traces for later. | Not met |
| Secret never appears in trace or log | Re-audit: the runtime writes no trace (`src/lib.rs:65-66`) and runs no log step (`src/script.rs:515-518`). The validator's refusals (`secret-log.json`, `observe-secret-direct.json`, `observe-secret-derived.json` and others) cover declared traces only. | Not met |
| Every CAS script has passing test capsule | Re-audit: CAS ships no scripts. `packages/cas/frame/` holds 22 capsules of the app, bar, dock, page, tab and text types. The test-capsule runner exists (`src/lib.rs:69-71`) and Runtime passed `tests/test_capsules.rs`. | Met for current CAS (no scripts) |
| Test capsule never runs a real effect | Re-audit: in a test run, an effect takes its stub's reply and returns before any host request is recorded (`src/script.rs:810-819`). Runtime passed `stubbed_effect_passes_without_exposing_a_host_request`, `missing_reached_stub_fails_naming_the_effect_without_dispatch` and `a_called_program_emit_is_stubbed_and_never_enters_the_host_event_queue` (`tests/test_capsules.rs:101,204,374`). | Met for tested capsules |

## TST-0034: writers, uses and cache

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Two variable writers refused | Re-audit: the validator refused `variable-two-writers.json` ("set by more than one script ... one script writes a variable"). | Met for the checked example |
| One write is read everywhere | `crates/capsule-runtime/tests/scripts.rs:194,221`; Runtime passed propagation to bound readers and callers. | Met for tested readers |
| Choose and fallback first available or missing | `crates/capsule-runtime/tests/evaluate.rs:195`; Runtime passed select/fallback tests. | Met for tested values |
| Pinned use keeps revision after component changes | Re-audit: `crates/capsule-runtime/tests/evaluate.rs:665` covers uses, not a component revision change; no compiler or runtime test changes one. | Partly met |
| Following use picks up revision at next compile | Re-audit: no test recompiles after a component changes and checks a following use. | Not met |
| Running app keeps revisions until restart | Re-audit: `app/README.md:4-5` says the app loads a complete image once, so a running app cannot pick up a new one, but no revision-change or restart test exists. | Partly met |
| Cache retains through a gap to max age, then unknown | `crates/capsule-runtime/tests/evaluate.rs:361-385`; Runtime passed stateful cache expiry test. | Met for tested gap |
| Type default change reaches every capsule without own value | Re-audit: `settings_resolve_through_their_ordered_layers` (`crates/capsule-runtime/tests/evaluate.rs:794-814`) resolves a type default for one capsule; no test changes a type default and checks every capsule of that type. | Partly met |

## TST-0036: secret handling

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Every secret leak path has a refused example | Re-audit: TST-0036 names seven paths (`PRD/implementation.yaml:3469-3470`). The validator refused one example for each: `secret-read.json`, `secret-format.json`, `secret-compare.json`, `secret-convert.json`, `secret-log.json`, `secret-text.json` and `secret-undeclared-effect.json`. | Met |
| Secret wired to declaring effect is valid | Re-audit: in `capsuleer-schemas/examples/valid/secrets.json`, `vault.report.token` names `vault.post_status` among its effects (`:75`) and is wired to that action's declared secret port (`:13,38`); the validator accepted it. The runtime cannot run it, because `vault.post_status` is a package action (`crates/capsule-runtime/src/script.rs:784-788`). | Met for the checked example |
| Run trace and token show only handle and revision | Re-audit: `crates/capsule-runtime/tests/evaluate.rs:761` gives a secret's value as its capsule and revision. The validator's regression (`capsuleer-schemas/validate.mjs:2875-2879`) shows a token names the handle and no field can hold the value. The runtime writes no trace (`src/lib.rs:65-66`). | Partly met |

TST-0020, TST-0022 through TST-0026, TST-0034 and TST-0036 remain
accepted because their tables contain gaps. No statuses or product code were
changed; the unfinished clauses above are findings, not new requirements.

## Still open

Each gap found in the 2026-10-30 re-audit, most important first:

1. Runs write no trace and no log, so forced-failure traces, secret redaction in traces and logs, and replay from a trace can't be checked (IMP-0011, REQ-0041; TST-0022, TST-0026, TST-0036).
2. Shared variables never reach the store: no change set, no lasting write and no run-start snapshot (IMP-0011, REQ-0037; TST-0022).
3. The renderer has no live data: no subscription cache, whole-field gating, revision-keyed redraw, or loading, empty and stale states (IMP-0012, REQ-0036; TST-0020).
4. State machines never run, so transitions, priority and entry and exit actions are untested, and CAS's drag, bar, pop-out and layout switch are not machines (IMP-0011, REQ-0040; TST-0025).
5. Effects aren't enforced at run time: handler permissions are not checked, and approval expiry never fails closed (IMP-0011, REQ-0041; TST-0026).
6. The `debounce`, `throttle`, `timer_start`, `timer_cancel`, `state_set` and `log` steps end with refused (IMP-0011, REQ-0040; TST-0025).
7. Union and ranges branches end with refused on this main; ticket 1271 is in flight (IMP-0011, REQ-0039; TST-0024).
8. Package effect actions are refused at run time, including the valid secret example's `vault.post_status` (IMP-0011, REQ-0041; TST-0036).
9. Drag and drop, menus and pop-outs are not implemented (IMP-0012, ARC-0012).
10. A layout switch that fails part way has no contract and no rollback (REQ-0038; TST-0023).
11. A timer or cycle coming due does not wake a program through the run queue (IMP-0011, REQ-0040).
12. A program's `max_effects` is not enforced (IMP-0011, REQ-0037).
13. The runtime is not built to WebAssembly for the browser (IMP-0011, ARC-0013).
14. Variable lifetimes beyond session and run (device, person, world) are not implemented (IMP-0011, REQ-0040; TST-0025).
15. No test covers a pinned or following use across a component revision change, or an app keeping its revisions until restart (REQ-0010; TST-0034).
16. No test changes a type default and checks every capsule of that type without its own value (TST-0034).
17. No refused example reaches the `use.max_items` or `loop.max_iterations` schema ceiling (REQ-0037; TST-0022).
18. No one has paired a valid and a refused example for every new value type and op (REQ-0039; TST-0024).
19. No runtime test covers refusing a non-catalogue effect action, or equality of values with reordered keys; both hold in code today (IMP-0011; TST-0026, TST-0024).
