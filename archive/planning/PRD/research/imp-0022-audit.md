<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 -->
# IMP-0022 and TST-0024 audit

Date: 2026-10-29. Base: c3ab9f744b35ddd3c87f6aab9323a6173dcb84c3. This audit covers the descriptions of IMP-0022 revision 4 and TST-0024 revision 4, against ARC-0018 revision 4 and their linked requirements. TST-0022, TST-0023, TST-0025 and TST-0026 are deferred to a later ticket; the earlier draft's observations about them are not status reviews.
Re-audited 2026-10-30 against `af1020353f5e0e42242ceb81aa8eaf1653434f59`: the seven Partly met rows (IMP-0022's delivery order, change set, renderer contracts, scripting choices and pre-run rules; TST-0024's per-type examples and runtime results) and the `intervals_keep_their_bounds` citation; the other Met rows were not rechecked. The re-audit's file:line citations were rechecked against `a85ce4c5f481102f31bbae7cd1d21c29f572d433` after main merged.

## Commands and observed results

- `node capsuleer-schemas/validate.mjs` exited 0. It reported 22 schemas, 54 valid examples together, expected refusals, canonical comparison and schema-index regressions, and change-set atomic checks.
- `cargo test --offline -p capsule-runtime` exited 0. Its evaluation group passed 40 tests and its scripts group passed 23; the corpus, memory and unit groups passed.
- The earlier draft ran `D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B scripts/validate_traceability.py --impact IMP-0022` against this base. It listed downstream implementation and test items and mapped files; this audit changes no planning item, so no downstream revision acknowledgement is needed.

Re-audit commands, run 2026-10-30 on linux-host at the commit above:

- `node capsuleer-schemas/validate.mjs` exited 0: 22 schemas, 55 valid examples together, and 381 PASS lines including every expected refusal.
- `cargo test --offline -p capsule-runtime --test evaluate` passed 41 tests.
- `grep -rli batch capsuleer-schemas/schemas capsuleer-schemas/catalogue` found nothing; in `validate.mjs` "batch" appears only in change-set regressions and their fixture IDs (`validate.mjs:3085-3125`), not as an approval rule.

## IMP-0022

| Clause | Evidence | Assessment |
| --- | --- | --- |
| First delivery in ARC-0018 order | Re-audit: `memory.yaml:121` (`cas_schema_revision`) still records the landed steps and their tickets, with `status: in_progress` at `memory.yaml:123`; `PRD/architecture.yaml:826` lists the order. | Partly met: the records identify landed steps, but the delivery is still in progress and does not establish all the contracts below. |
| Op, event, effect, error and gesture catalogues | `capsuleer-schemas/catalogue/core.json`; `validate.mjs:877` and `:954`; the validator reported catalogue counts and refusals. | Met for the declared catalogue and checked signatures. |
| Change set and full write vocabulary | Re-audit: `schemas/change-set.schema.json:35` now adds stored setting values (`set`) and `:46` their resets, beside `put`, `delete` and `text`; `validate.mjs:2013` checks them together. `examples/valid/change-set-setting-scopes.json` sets system, shared, personal and override values, and all eleven refused `change-set-setting-*` and `change-set-reset-*` examples passed. The refused `change-set-setting-enabled.json` uses scope personal, so no refused override example exists. | Partly met: scoped setting writes, resets, global overrides and personal state are now change-set fields; type, catalogue and schema revisions still are not. |
| Run rules and errors | `examples/valid/run-rules.json`, `error-handling.json` and refused `run-chain-steps-high.json` passed the schema validator; `schemas/capsule.schema.json:241` declares effect timeouts and compensation. | Met at schema level for these declarations; execution belongs to IMP-0011. |
| Data types, ops and canonical comparison | `schemas/value-types.schema.json`, `examples/valid/data-value-types.json`, `new-type-ops.json`, refused `data-union-wire.json`; `validate.mjs:124` and `:147` compare normalized types. | Met for the declared schema and checked comparisons. |
| Variable lifetime and instance state | `examples/valid/state-and-time.json`, refused `state-variable-no-lifetime.json` and `state-field-lifetime.json`; validator reported lifetime and instance-state checks. | Met at schema level; runtime retention is separate. |
| State-machine type | `examples/valid/state-machines.json`, refused `machine-priority.json` and `machine-unreachable.json`; validator reported state-machine checks. | Met at schema level. |
| Trace, log and test capsules | `examples/valid/observe-review-regressions.json`; validator reported trace snapshot, error-exit and confidentiality checks. | Met at schema level for the checked declarations. |
| Renderer input contracts | `schemas/renderer-contracts.json` and `schemas/renderer-props.schema.json`; `capsuleer-schemas/README.md:990` describes the table. | Partly met: the contracts exist, but `capsuleer-schemas/README.md:1056-1057` still says wiring them into `validate.mjs` is a later ticket, and `validate.mjs` doesn't read `renderer-contracts.json` (re-audit search). |
| Opaque secret type and capsule | `examples/valid/secrets.json`, refused `secret-undeclared-effect.json`; `validate.mjs:531` and `:745` handle opacity and flow. The validator reported secret and confidentiality checks. | Met at schema level for the checked paths. |
| Schema index and canonical comparison | `validate.mjs:124`, `:147` and `:2192`; the validator's canonical-comparison and index regressions passed. | Met. |
| Four scripting choices | Re-audit: `PRD/architecture.yaml:843-844` states the batch rule, per decision scripting_choices: no money-moving effect runs in a loop or parallel branch unless the whole batch is approved at once. Intervals are checked at `validate.mjs:451` and the fixed press gesture at `:628-629`. Approval is checked at `:956` (a money-moving catalogue action must need approval), `:957` (request actions) and `:1400` (an effect step can't drop its action's approval). No schema, catalogue entry or validator check names batch approval (re-audit search). | Partly met: the declarations and the money-moving approval requirement exist. The money-moving batch-approval rule is not checked, and runtime approval expiry is outside this schema audit. |
| Every pre-run rule enforced and every addition has valid and refused examples | The validator passed valid examples and expected refusals, including the examples above. | Partly met (re-audit: the validator passed 55 valid examples and every expected refusal): renderer contract integration is still outstanding, type, catalogue and schema revisions still have no change-set representation, and batch approval for money-moving effects isn't checked. The passing corpus does not prove every addition has both examples. |
| Runtime behavior belongs to IMP-0011 | `crates/capsule-runtime/src/lib.rs:33` separates later runtime work from schema declarations. | Met as a boundary, not a claim that runtime work is finished. |

IMP-0022 remains **accepted**: type, catalogue and schema revision writes, validator integration of renderer contracts and the money-moving batch-approval check are missing. Its mapped artifacts and the passing checks do not satisfy every description clause for an implemented status.

## TST-0024

| Clause | Evidence | Assessment |
| --- | --- | --- |
| Each new value type and op has valid and refused examples | `data-value-types.json`, `new-type-ops.json`, `data-union-wire.json`, `data-interval-best-high.json` and `ops-union_make.json` passed the schema validator (re-audit: still passing). `capsuleer-schemas/README.md:550-552` says each new op has a refused signature in `examples/invalid/ops-*.json`. | Partly met: representative valid and refused examples exist; no check establishes a pair for every individual type and op. |
| Mismatched units refused | Refused `wire-unit-mismatch.json` passed the validator; `units_combine_only_within_one_dimension` passed in `tests/evaluate.rs:253`. | Met for the tested schema and runtime cases. |
| Unlisted ops refused | `validate.mjs:1291` checks the op catalogue; refused `ops-unknown.json` passed the validator. `crates/capsule-runtime/src/ops.rs:444` refuses an op that cannot run. | Met for the checked cases. |
| Reordered value-type keys compare equal | `validate.mjs:124`, `:147` and `:2192`; canonical comparison regression passed. | Met. |
| Interval values outside bounds refused | Refused `data-interval-best-high.json`; `intervals_keep_their_bounds` at `tests/evaluate.rs:553` (re-audit line) passed. | Met for the tested schema and runtime cases. |
| Each new op computes its expected runtime result on fixed inputs | Runtime tests `records_optionals_and_unions`, `intervals_keep_their_bounds`, `dates_and_times`, `format_and_sort` and `components_run_through_use_and_the_list_ops` passed (re-audit: the evaluate group passed 41 tests). | Partly met: `crates/capsule-runtime/src/script.rs:466` still handles only boolean branches, and `:468` refuses any other branch kind as a later stage; `crates/capsule-runtime/src/lib.rs:63-64` lists union and ranges branches as later work, and `:66-67` notes zone rules beyond UTC and fixed Etc/GMT offsets aren't pinned. |

TST-0024 remains **accepted**: runtime union and range branches are not implemented, and this audit cannot establish valid and refused examples for every new type and op. Passing representative tests is not evidence for the universal claim.

## Still open

Re-audited 2026-10-30; most important first.

- IMP-0022: change sets can't write type, catalogue or schema revisions (`schemas/change-set.schema.json` has only put, delete, set, reset and text).
- TST-0024: the runtime refuses union and range branches as a later stage (`crates/capsule-runtime/src/script.rs:468`).
- IMP-0022: renderer input contracts aren't wired into `validate.mjs` (`capsuleer-schemas/README.md:1056-1057`).
- IMP-0022: the rule that no money-moving effect runs in a loop or parallel branch unless the whole batch is approved at once (`PRD/architecture.yaml:843-844`) has no schema field or validator check.
- IMP-0022: no refused change-set example with scope override.
- TST-0024: no check that every new value type and op has both a valid and a refused example.
- TST-0024: zone rules beyond UTC and fixed Etc/GMT offsets aren't pinned (`crates/capsule-runtime/src/lib.rs:66-67`).
- IMP-0022: the ARC-0018 delivery is still in progress (`memory.yaml:123`).

## Re-audit 2026-11-02 (ticket 2478)

Checked on linux-host (16 cores) at main `a1da92f95f9bed986a509220e6a223e57854b16f`, after tickets 1271, 1278, 1546 and
2400 merged. The items are IMP-0022 revision 4 and TST-0024 revision 4 in `PRD/implementation.yaml`; each description
is split at "and", commas and full stops. The sections above are kept as they were.

Commands run, with what they printed:

- `node capsuleer-schemas/validate.mjs` exited 0: `PASS schemas (22), catalogue (132 settings), core (17 renderers,
  29 types, 65 ops, 10 events, 5 effect actions), units (8), 60 valid examples together`, and 396 `PASS refused` lines,
  one for every refused example (`examples/invalid` holds 396 examples beside `expect.json`).
- `node --test` in `capsuleer-schemas/`: 180 tests, 180 pass, 0 fail. `node --test renderer-props.test.mjs` alone: 1
  pass.
- `cargo test -p capsule-runtime --offline` exited 0: 13 groups, 372 passed, 0 failed (`evaluate` 41, `scripts` 167).
- `cargo test -p capsule-compiler --offline` exited 0: 27 groups, 303 passed, 0 failed, 2 ignored.
- `cargo test -p capsule-runtime --offline --test scripts _branch_`: 7 passed, among them the four `branch_arms` union
  and ranges tests (`crates/capsule-runtime/tests/scripts.rs:3482-3513`).
- `cargo test -p capsule-runtime --offline --test evaluate dates_and_times`: 1 passed.
- A one-off `node -e` probe (not committed) over `capsuleer-schemas/examples`: for each of the 9 new value types
  (optional, union, object, list, map, interval, date, time_of_day, zone) and the 20 new ops (record_get, record_make,
  map, filter, reduce, sort, group, optional_make, optional_read, union_make, union_read, interval_make, interval_read,
  interval_math, interval_contains, date_add, time_add, time_at, time_parts, format) it counted valid examples that use
  it and refused examples that name it. It printed `9 types 20 ops 0 without both`. Every op has its own refused
  `examples/invalid/ops-<op>.json`, and every type has refused `data-<type>-*.json` files (`data-record-*` for object,
  `data-time-*` for time_of_day, `data-zone-shape.json` for zone).
- `grep` searches named in the tables, run at this commit.

### IMP-0022

| Clause | File and command | What it printed | Verdict |
| --- | --- | --- | --- |
| First delivery | `memory.yaml:143-145`; `grep -n cas_schema_revision -A6 memory.yaml` | `status: in_progress` | missing: the delivery isn't finished while the clauses marked missing below stay open |
| Add to capsuleer-schemas in ARC-0018's order | `memory.yaml:148-149` (steps 1A and 1B by ticket) | The record lists landed steps by ticket; no command can show the order they landed in | unverified |
| the catalogues | `capsuleer-schemas/catalogue/core.json`; `node -e` over its `errors` and `events`; `validate.mjs` | 65 ops, 10 events (including the gestures `gesture.press`, `gesture.drag`, `gesture.long_press`, `gesture.resize`), 5 effect actions, 15 error codes; `PASS refused ops-unknown.json` | holds |
| the change-set document | `schemas/change-set.schema.json`; `validate.mjs` | `PASS change-set atomic checks, stale revisions, dry runs, deletion users and scope-aware setting addresses`; refused `change-set-stale.json`, `change-set-revision-lower.json` passed | holds |
| and its full write vocabulary | `node -e` listing `change-set.schema.json`'s properties | `schema id made_by intent base_world_revision check_only put delete set reset state state_reset text`; `put` holds only `capsule` and `replaces_revision` | missing: no type, catalogue or schema revision write (ARC-0018, REQ-0025) |
| run rules | `validate.mjs` | valid `run-rules.json` passed; `PASS refused run-chain-steps-high.json` | holds |
| errors | `validate.mjs`; `validate.mjs:913` | valid `error-handling.json` passed; `PASS refused error-unknown-code.json` and `error-catch-overlap.json` | holds |
| data types and ops | `validate.mjs`; the probe above | valid `data-value-types.json` and `new-type-ops.json` passed; 83 `PASS refused` lines for `ops-*` and `data-*` | holds |
| variable lifetime | `validate.mjs` | `PASS lifetime declarations, closed trigger kinds and implicit-script state/timer checks`; `PASS refused state-variable-no-lifetime.json` | holds |
| the state machine type | `validate.mjs` | `PASS state machines decide through one node per machine`; refused `machine-priority.json` and `machine-unreachable.json` passed | holds |
| trace, log and test capsules | `validate.mjs` | valid `observability.json`, `trace-record.json` and `script-tests.json` passed; refused `observe-log-key.json`, `observe-log-level.json`, `observe-trace-*.json` and `observe-test-*.json` passed | holds |
| renderer input contracts | `schemas/renderer-contracts.json`, `schemas/renderer-props.schema.json`; `node --test renderer-props.test.mjs` | 1 pass; `cargo test -p capsule-compiler` group `renderer_props` 4 passed | holds (the contracts exist; their enforcement is the validate.mjs row below) |
| and the opaque secret type with the secret capsule | `schemas/value-types.schema.json:128-132`, `catalogue/core.json:2428`; `validate.mjs` | valid `secrets.json` passed; `PASS secrets: ...`; refused `secret-*.json` and `observe-secret-*.json` passed | holds |
| with the schema index | `validate.mjs` | `PASS canonical comparisons, const, enum, uniqueItems, list unique and schema index regressions`; refused `schema-index-entry-unknown-field.json` passed | holds |
| canonical comparison of value types | `validate.mjs:127`, `:137`, `:150` | the same canonical-comparison PASS line; valid `value-types-canonical.json` passed | holds |
| and owner's answers to the four scripting choices | `PRD/architecture.yaml:841-844`; `validate.mjs:988`, `:1444-1447`; in `capsuleer-schemas/`, `grep -nE "(loop\|parallel\|for_each\|each).*moves_money\|moves_money.*(loop\|parallel\|each)" validate.mjs` and `grep -rniE "batch" schemas catalogue` | intervals, fixed gestures and money-moving approval are checked (refused `effect-money-unapproved.json`, `effect-lowers-money.json` passed; `approval_expired` is an error code at `validate.mjs:913`); both greps found nothing | missing: no schema field or check for "no money-moving effect runs in a loop or parallel branch unless the whole batch is approved at once" |
| validate.mjs enforces every rule that can be checked before a run | `capsuleer-schemas/README.md:1122-1123`; `grep -n renderer-contracts capsuleer-schemas/validate.mjs` | README: "Wiring the contracts into validate.mjs is a later ticket"; grep found nothing; plus the batch-approval row above | missing |
| and each addition has a valid and a refused example | `grep -lE '"scope" *: *"override"' capsuleer-schemas/examples/invalid/*.json` and the same over `examples/valid` | invalid: nothing; valid: `change-set-setting-scopes.json`, `value-override-opacity.json`. Type, catalogue and schema revision writes have neither. | missing |
| behaviour during a run belongs to the runtime (IMP-0011) | `PRD/implementation.yaml:518-524` | IMP-0011's description takes run-time evaluation of REQ-0039's types and ops, scripts, snapshots, queues and budgets | holds: the handover is written down in PRD/implementation.yaml |

IMP-0022 stays **accepted**, and nothing is added to it.

### TST-0024

| Clause | File and command | What it printed | Verdict |
| --- | --- | --- | --- |
| Each new value type and op has valid and refused examples | the probe above; `node capsuleer-schemas/validate.mjs` | `9 types 20 ops 0 without both`; every one of those refused examples printed `PASS refused` | holds (shown by a one-off probe; no committed test keeps it true) |
| arithmetic on mismatched units is refused | `validate.mjs`; `crates/capsule-runtime/tests/evaluate.rs:253` | `PASS refused wire-unit-mismatch.json: ... joins {"kind":"decimal","unit":"ms"} to {"kind":"decimal","unit":"percent"}`; `evaluate` 41 passed, including `units_combine_only_within_one_dimension` | holds |
| and unlisted ops are refused | `validate.mjs` | `PASS refused ops-unknown.json` | holds |
| value types with reordered keys compare equal | `validate.mjs:127-150` | the canonical-comparison PASS line; valid `value-types-canonical.json` passed | holds |
| interval values outside their bounds are refused | `validate.mjs`; `evaluate.rs:553` | refused `data-interval-best-high.json`, `data-interval-bound-high.json`, `data-interval-bound-low.json` passed; `intervals_keep_their_bounds` in the 41 passed | holds |
| and each new op computes its expected results at run time on fixed inputs | `evaluate.rs:526`, `:553`, `:592`, `:616`, `:665`; `scripts.rs:3482-3513`; `crates/capsule-runtime/src/time.rs:37-41`; `crates/capsule-runtime/src/lib.rs:75-78` | the runtime groups passed (372); each of the 20 new ops appears in a runtime test; union and ranges branches take their arm (`branch_arms`, 4 passed). `dates_and_times` asserts `time_at` on `Europe/London` gives `refused` ("the image pins no rules for this zone yet", `evaluate.rs:609`); `time.rs` knows only UTC and the fixed Etc/GMT offsets, and `time_at` and `time_parts` read it (`ops.rs:402-415`) | missing: `time_at` and `time_parts` don't compute a result for a named zone such as `Europe/London`, which the zone type accepts (`capsuleer-schemas/README.md:487`) |

TST-0024 stays **accepted**, and nothing is added to it. The union and ranges gap from 2026-10-30 is closed (ticket 1271).

### Still missing

- IMP-0022: a ticket must add type, catalogue and schema revision writes to `change-set.schema.json` and validate.mjs, each with a valid and a refused example.
- IMP-0022: a ticket must wire `schemas/renderer-contracts.json` into validate.mjs so a capsule's `content.props` is checked against its renderer's contract, with a refused example.
- IMP-0022: a ticket must add a schema field and a validate.mjs check refusing a money-moving effect in a loop or parallel branch unless the whole batch is approved at once, with a valid and a refused example.
- IMP-0022: a ticket must add a refused change-set example that writes a setting at scope override.
- IMP-0022: the ARC-0018 delivery (`memory.yaml` `cas_schema_revision`) is finished only once the four lines above are closed; its order can't be re-checked by a command.
- TST-0024: a ticket must pin zone rules in the image and test `time_at` and `time_parts` (`crates/capsule-runtime/src/ops.rs:402-415`, both through `zone_offset`) on a named zone such as `Europe/London`, including a daylight-saving change. `date_add` needs no zone rules (`ops.rs:391`).
- TST-0024 (not a gap in the clause, but nothing keeps it true): a committed test that every new value type and op keeps a valid and a refused example would replace this audit's one-off probe.

## Re-audit 2026-11-08 (the builder, a QA sub-agent on main dbfeefc5)

validate.mjs is gone (ticket 2717, merge 7b2eff92), so "validate.mjs enforces" now reads as capc: ARC-0018 already says
"validate.mjs, then the compiler". Every gap in the 2026-11-02 list is closed:

| Gap | Now | Command | Printed |
| --- | --- | --- | --- |
| Type, catalogue and schema revision writes | `change-set.schema.json` has `types`, `themes`, `catalogues` and `schemas`, with valid examples and pinned refusals (`R_TYPE_CORE`, `R_CATALOGUE_CORE`, `R_SCHEMA_INSTALLED`); the valid schema adoption is a committed test, since the toolchain ships one version of each schema | `cargo run --offline -p capsule-compiler --bin capc -- corpus`; `cargo test --offline -p capsule-compiler --test schema_adoption` | `PASS corpus: 76 valid documents together; 441 refused examples, each with its pinned refusal`; 5 passed |
| Renderer contracts enforced before a run | capc reads `renderer-contracts.json` (`crates/capsule-compiler/src/types.rs`) and checks `content.props`; 6 refused props examples pinned | `cargo test --offline -p capsule-compiler --test renderer_props --test renderer_props_checkers` | 4 and 5 passed |
| Money-moving effects in a loop | `batch_approval` on loops (`capsule.schema.json`), checked in `crates/capsule-compiler/src/logic.rs` (`L_LOOP_MONEY`); scripts have no parallel branches (README) | capc corpus | valid `loop-batch-approval`, `loop-batch-inner`; 5 refused `loop-money-*` |
| A refused change set at scope override | `examples/invalid/change-set-setting-override-locked.json`, pinned `A_VALUE_POLICY` | capc corpus | pass |
| Named zones for `time_at` and `time_parts` | images pin `zone_rules` (tzdata 2026f); `evaluate.rs` asserts Europe/London's 2026-03-29 and 2026-10-25 changes | `cargo test --offline -p capsule-runtime --test evaluate` | 44 passed |
| A committed example-coverage test | `capsuleer-schemas/example-coverage.test.mjs`, now a Traceability workflow step | `node --test capsuleer-schemas/example-coverage.test.mjs` | 4 passed |

IMP-0022 moves to **implemented** and TST-0024 to **verified** (revision 5 each). IMP-0022 isn't verified: none of its
other tests (TST-0022, TST-0023, TST-0025, TST-0026) is verified. One question the audit raised went to the builder:
a `use` with `each: true` of a script that moves money runs it once per item outside any loop, and isn't held to
`batch_approval`; the builder decided it counts as a batch (decision money_loop_batch_approval) and builds the check.
