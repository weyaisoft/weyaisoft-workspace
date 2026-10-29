<!-- trace: ARC-0012 ARC-0013 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0011 IMP-0012 REQ-0007 REQ-0008 REQ-0009 REQ-0010 REQ-0015 REQ-0023 REQ-0024 REQ-0036 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 TST-0011 TST-0020 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 TST-0034 TST-0036 -->
# Runtime and renderer audit

Date: 2026-10-29. Main commit: `c3ab9f744b35ddd3c87f6aab9323a6173dcb84c3`.
The two `--impact` commands identified the nine tests directly linked to these
deliveries below; other items in their transitive impact remain in view but are not
asserted to verify either delivery merely because they depend on one.

Commands from the repository root unless noted:

- **Runtime:** `cargo test --offline -p capsule-runtime` passed: 1 library,
  1 corpus, 40 evaluation, 1 memory and 23 script tests, with 0 failures.
- **App:** `npm test -- --bail 1` in app/ passed 185 tests, with 2 skipped.
- **Screen:** `node screen-check.mjs --faults cas-image.json demo-image.json`
  in app/ passed both images at 1440 and 375 px, caught the injected faults,
  and recorded 376 frames in the 230.1–5230.1 ms window on windows-host,
  Chrome 156.0.8078.49. Its harness HTML SHA-256 was
  `acdc15a39deb5e55bfd08662b4184b83e139868f43622ba2c9e853a80361e94c`.

“Met” is limited to the specific evidence cited; “partly met” identifies a
tested slice without asserting the wider planned behavior. An example's
presence alone is not evidence that its test was run.

## IMP-0011: runtime

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Runtime crate built to WebAssembly for browser | `crates/capsule-runtime/Cargo.toml:3` defines the crate; `app/README.md:5` says the app does not evaluate logic. Runtime is a native test, not a WebAssembly/browser build. | Partly met |
| Program evaluation in compiled order, unknown and error values | `crates/capsule-runtime/tests/evaluate.rs:137,184,392`; Runtime passed the corresponding evaluation tests. | Met for tested programs |
| REQ-0039 value types and ops at run time | `crates/capsule-runtime/tests/evaluate.rs:217,502,529,568`; Runtime passed decimal, structured, interval and time tests. Exhaustive coverage of every new op is not established. | Partly met |
| Triggered script flow graphs | `crates/capsule-runtime/tests/scripts.rs:122,337`; Runtime passed branch and invalid-trigger tests. | Met for tested flows |
| Set and effect steps | `crates/capsule-runtime/tests/scripts.rs:181,256`; Runtime passed set and ordered-effect tests. `crates/capsule-runtime/src/script.rs:12` says effects are handed to the host, not executed. | Partly met |
| Bounded loops | `crates/capsule-runtime/tests/scripts.rs:274`; Runtime passed loop-limit test. | Met for tested loop |
| Causal chains | `crates/capsule-runtime/src/lib.rs:33-36` lists causal chains for later stages. | Not met |
| Snapshots | `crates/capsule-runtime/src/lib.rs:21-22,33-35` describes stateful wire snapshots but leaves run-start snapshots for later. | Partly met |
| Queues | `crates/capsule-runtime/src/lib.rs:34-36` leaves run queues to later stages. | Not met |
| Budgets on the recorded clock | `crates/capsule-runtime/tests/scripts.rs:311,322`; Runtime passed step and recorded-time budget tests; `src/lib.rs:35` leaves memory and value-size budgets. | Partly met |
| Variable lifetimes | `crates/capsule-runtime/tests/scripts.rs:134,207` passed shared-session and per-run local tests; all planned lifetime boundaries are not demonstrated. | Partly met |
| Traces | `crates/capsule-runtime/src/lib.rs:35-36` leaves traces to a later stage. | Not met |
| Logs | `crates/capsule-runtime/src/lib.rs:29-36` hands effects to the host; no executed runtime log test establishes the planned logging. | Not met |
| Test capsules with effects stubbed | `crates/capsule-runtime/src/script.rs:12` does not run effect handlers; no executed test-capsule runner is established. | Partly met |
| Variables with one writer | `crates/capsule-runtime/tests/scripts.rs:181,194` passed reads after writes; the compiler's single-writer refusal was not independently run in this audit. | Partly met |
| Choose and fallback | `crates/capsule-runtime/tests/evaluate.rs:195`; Runtime passed `select_and_fallback_choose_around_unknown_and_error`. | Met for tested inputs |
| Pinned and following uses | `crates/capsule-runtime/tests/evaluate.rs:641` passed component use; revision changes and running-app restart behavior were not demonstrated. | Partly met |
| Cache op | `crates/capsule-runtime/tests/evaluate.rs:361-385`; Runtime passed `stateful_ops_keep_state_between_evaluations`, including expiry to unknown. | Met for tested gap |
| Change sets for lasting writes | `crates/capsule-runtime/src/lib.rs:34-35` leaves store writes to a later stage. | Not met |

IMP-0011 remains accepted: browser WebAssembly integration, causal chains, run
snapshots and queues, complete budgets, traces/logs and lasting writes remain.

## IMP-0012: renderer

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| React and Vite app under app/ | `app/package.json` and App suite; browser tests loaded the built app. | Met |
| Build-time registry checked against catalogue | `app/src/registry.test.ts:8-15`; App passed all three registry tests including both build refusals. | Met |
| Draw only app image | `app/src/App.test.tsx:33,174`; App passed compiled subtree and raw-world refusal tests; Screen exercised CAS and demo images. | Met for tested images |
| ID-tagged outer elements | `app/src/App.tsx:166-168` and `app/src/App.test.tsx:33`; App passed tagged-render test. | Met |
| Box map | `app/src/App.test.tsx:147`; App passed measured-box arithmetic; Screen exercised real geometry. | Met for tested images |
| Error boundary per capsule | `app/src/App.test.tsx:82,137`; App passed sibling-isolation tests. | Met for tested errors |
| Subscription reads into local cache | `app/README.md:5,37` says stage one loads once and subscription-backed layers come later. | Not met |
| Whole-field gating | `app/README.md:37-41` says live values are not connected; half-arrived subscription values cannot yet be tested. | Not met |
| Revision-keyed rendering | `app/README.md:5,37`; no live revision-keyed subscription renderer was demonstrated. | Not met |
| Drag and drop | `app/README.md:41` leaves drag and drop for later. Bar resize is a separate implemented interaction. | Not met |
| Resize | `app/frame-browser.test.mjs:145` and App suite: drag and clamp tests passed on four edges. | Met for tested bars |
| Focus and keyboard routing | `app/src/keys.test.tsx` and `app/frame-browser.test.mjs:321,350`; App passed tests; Screen exercised keyboard traversal. | Met for tested bindings |
| Menus | `app/README.md:41` leaves menu mechanics for later. | Not met |
| Pop-outs | `app/README.md:104` leaves opening as a pop-out for later. | Not met |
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
| Half-arrived data never renders | `app/README.md:37-41` describes no subscriptions; no half-arrived live-data path is available. | Not met |
| Loading, empty and stale states each show as stated | `app/src/App.test.tsx:93` tests missing inputs, but all three subscription states were not demonstrated. | Partly met |
| Live values update by subscription, never polling | `app/README.md:5,37` says subscriptions come later. | Not met |
| 50 capsules at 10 updates/s produce 200 frames in 5 s at 1440 with host and build recorded | `app/screen-check.mjs` Screen reports its frame result and host/build; `app/README.md:352-356` identifies injected React updates, not a live subscription. | Met for the injected harness |
| Every screen works at 375 px | Screen exercised three current CAS pages and demo; it does not establish every possible future screen. | Met for current tested screens |

## TST-0022: limits, snapshots, queues and replay

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Refused examples cover every limit | Runtime passed `scripts.rs:311,322,611`; exhaustive refusal coverage for every limit was not demonstrated. | Partly met |
| Step or time overrun ends with code | `scripts.rs:311,322`; Runtime passed both tests. | Met for tested limits |
| Memory or value-size overrun ends with code | `src/lib.rs:35` leaves those budgets for later. | Not met |
| Starting snapshot read; writes apply only at end | `scripts.rs:311,322` checks no shared write on budget failure; `src/lib.rs:34-35` leaves run-start snapshots and store writes. | Partly met |
| Trigger during run follows queue policy, including full queue | `src/lib.rs:34-36` leaves queues for later. | Not met |
| Chain of individually bounded runs stops at chain budget | `src/lib.rs:35` leaves causal chains for later. | Not met |
| Trace replay reproduces result and timeouts | `src/lib.rs:33-36` leaves traces and waits for later. | Not met |

## TST-0023: errors and recovery

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Failing layout switch rolls back | `app/README.md:41` leaves generic interactions for later; no layout-switch rollback was demonstrated. | Not met |
| Every error code has its example | `capsuleer-schemas/examples/invalid/expect.json` lists examples, but this audit did not establish exhaustive code-to-example coverage. | Partly met |
| Caught errors take catch exit | `crates/capsule-runtime/src/lib.rs:33` leaves catch for later. | Not met |
| Uncaught errors end run with code | `crates/capsule-runtime/tests/scripts.rs:450` and Runtime passed failing call tests. | Met for tested failures |
| Wait past timeout fails with timeout code | `src/lib.rs:33-34` leaves waits for later. | Not met |
| Finally paths run on success and failure | `src/lib.rs:33` leaves finally for later. | Not met |
| Compensating effects run after later failure | `src/lib.rs:33` leaves compensation for later. | Not met |
| Effect past timeout fails with code | `src/script.rs:12` hands effect to host; effect timeout execution was not demonstrated. | Not met |

## TST-0024: value types and ops

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Each new value type has valid and refused examples | `crates/capsule-runtime/tests/evaluate.rs:502,529` and Runtime test representative structured and interval values; exhaustive examples were not established. | Partly met |
| Each new op has valid and refused examples | `crates/capsule-runtime/tests/evaluate.rs:1033` and Runtime exercise many ops; exhaustive valid/refused corpus coverage was not established. | Partly met |
| Mismatched units and unlisted ops refused | `crates/capsule-runtime/tests/evaluate.rs:253` tests units; checker-wide refused examples were not run separately. | Partly met |
| Values with reordered keys compare equal | `crates/capsule-runtime/tests/evaluate.rs:417,502` cover structured values; this audit did not identify a specific reordered-key equality assertion. | Partly met |
| Intervals outside bounds refused | `crates/capsule-runtime/tests/evaluate.rs:529`; Runtime passed interval tests. | Met for tested values |
| Each new op computes expected fixed-input results | Runtime passed the fixed-input evaluation tests; exhaustive coverage of every declared new op was not established. | Partly met |

## TST-0025: machines and time

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| CAS drag, bar, pop-out and layout switch run as state machines | `app/README.md:41` leaves drag/drop and pop-outs for later; no end-to-end machine execution was demonstrated. | Not met |
| Transitions follow priority with entry and exit actions | `crates/capsule-runtime/src/lib.rs:719` says state machines run through use; the described transition execution was not demonstrated. | Not met |
| Self-triggering script refused | `capsuleer-schemas/examples/invalid/expect.json` lists relevant refusals; this audit did not run the checker corpus independently. | Partly met |
| Unguarded transition cycle refused | `capsuleer-schemas/examples/invalid/expect.json:65` lists machine-cycle; no independent refusal execution here. | Partly met |
| Recorded-clock waits time out | `crates/capsule-runtime/src/lib.rs:33` leaves waits for later. | Not met |
| Debounce and throttle pass stated events | `crates/capsule-runtime/tests/evaluate.rs:837` demonstrates timers; no debounce/throttle run was established. | Partly met |
| Cancelled timers never fire | `crates/capsule-runtime/tests/evaluate.rs:860`; Runtime passed the recorded-clock timer stop test. | Met for tested timer |
| Each variable lifetime survives exactly its boundaries | `crates/capsule-runtime/tests/scripts.rs:134,207` cover session and run-local cases; every boundary was not established. | Partly met |

## TST-0026: effect safety and tests

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Effect missing from catalogue refused | `crates/capsule-runtime/src/script.rs:440` refuses non-shipped actions; no targeted execution in this audit demonstrates every missing action. | Partly met |
| Emit missing from catalogue refused | `crates/capsule-runtime/tests/scripts.rs:337,588` passed trigger validation and emit tests; uncatalogued emit refusal was not isolated. | Partly met |
| Effect outside handler permissions refused | `src/script.rs:12` hands effects to host; handler permission enforcement was not demonstrated. | Not met |
| Unanswered approval past expiry fails closed | No executed host approval/expiry test; `src/script.rs:12` hands effects to host. | Not met |
| Script past effect volume stopped | `crates/capsule-runtime/tests/scripts.rs:289`; Runtime passed max-effects test. | Met for tested script |
| Forced failure trace shows where and why | `src/lib.rs:35` leaves traces for later. | Not met |
| Secret never appears in trace or log | `src/lib.rs:35` leaves traces; no end-to-end log redaction was demonstrated. | Not met |
| Every CAS script has passing test capsule | Runtime passed corpus execution, but this audit did not establish a test capsule for every CAS script. | Partly met |
| Test capsule never runs a real effect | `src/script.rs:12` hands effects to the host; no test-capsule runner was demonstrated. | Partly met |

## TST-0034: writers, uses and cache

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Two variable writers refused | Compiler corpus refusal was not run independently in this audit. | Partly met |
| One write is read everywhere | `crates/capsule-runtime/tests/scripts.rs:194,221`; Runtime passed propagation to bound readers and callers. | Met for tested readers |
| Choose and fallback first available or missing | `crates/capsule-runtime/tests/evaluate.rs:195`; Runtime passed select/fallback tests. | Met for tested values |
| Pinned use keeps revision after component changes | `crates/capsule-runtime/tests/evaluate.rs:641` covers uses, not the revision-change scenario. | Partly met |
| Following use picks up revision at next compile | No change/recompile demonstration was executed. | Not met |
| Running app keeps revisions until restart | `app/README.md:5` says the app loads an image once; no revision-change/restart test was executed. | Partly met |
| Cache retains through a gap to max age, then unknown | `crates/capsule-runtime/tests/evaluate.rs:361-385`; Runtime passed stateful cache expiry test. | Met for tested gap |
| Type default change reaches every capsule without own value | `crates/capsule-runtime/tests/evaluate.rs:770` covers ordered settings; an all-capsule default-change test was not demonstrated. | Partly met |

## TST-0036: secret handling

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Every secret leak path has a refused example | `capsuleer-schemas/examples/invalid/expect.json:7-10,40-43` lists examples; this audit did not execute and reconcile every path. | Partly met |
| Secret wired to declaring effect is valid | Runtime passed `crates/capsule-runtime/tests/evaluate.rs:713` for secret handles; the declaring-effect wire was not independently exercised. | Partly met |
| Run trace and token show only handle and revision | `crates/capsule-runtime/tests/evaluate.rs:737` checks a handle/revision value; `src/lib.rs:35` leaves traces for later. | Partly met |

TST-0020, TST-0022 through TST-0026, TST-0034 and TST-0036 remain
accepted because their tables contain gaps. No statuses or product code were
changed; the unfinished clauses above are findings, not new requirements.
