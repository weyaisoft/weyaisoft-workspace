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
