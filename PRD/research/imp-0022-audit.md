<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 -->
# IMP-0022 and TST-0024 audit

Date: 2026-10-29. Base: c3ab9f744b35ddd3c87f6aab9323a6173dcb84c3. This audit covers the descriptions of IMP-0022 revision 4 and TST-0024 revision 4, against ARC-0018 revision 4 and their linked requirements. TST-0022, TST-0023, TST-0025 and TST-0026 are deferred to a later ticket; the earlier draft's observations about them are not status reviews.

## Commands and observed results

- `node capsuleer-schemas/validate.mjs` exited 0. It reported 22 schemas, 54 valid examples together, expected refusals, canonical comparison and schema-index regressions, and change-set atomic checks.
- `cargo test --offline -p capsule-runtime` exited 0. Its evaluation group passed 40 tests and its scripts group passed 23; the corpus, memory and unit groups passed.
- The earlier draft ran `D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B scripts/validate_traceability.py --impact IMP-0022` against this base. It listed downstream implementation and test items and mapped files; this audit changes no planning item, so no downstream revision acknowledgement is needed.

## IMP-0022

| Clause | Evidence | Assessment |
| --- | --- | --- |
| First delivery in ARC-0018 order | `memory.yaml` entry `cas_schema_revision` records steps and their tickets; ARC-0018:826 lists the order. | Partly met: the records identify landed steps, but do not establish all the contracts below. |
| Op, event, effect, error and gesture catalogues | `capsuleer-schemas/catalogue/core.json`; `validate.mjs:877` and `:954`; the validator reported catalogue counts and refusals. | Met for the declared catalogue and checked signatures. |
| Change set and full write vocabulary | `schemas/change-set.schema.json:7` allows only capsule `put`, `delete` and locale `text`; `validate.mjs:2013` checks those atomically. | Partly met: scoped setting writes and resets, global overrides, personal state, and type, catalogue and schema revisions are not change-set fields. |
| Run rules and errors | `examples/valid/run-rules.json`, `error-handling.json` and refused `run-chain-steps-high.json` passed the schema validator; `schemas/capsule.schema.json:241` declares effect timeouts and compensation. | Met at schema level for these declarations; execution belongs to IMP-0011. |
| Data types, ops and canonical comparison | `schemas/value-types.schema.json`, `examples/valid/data-value-types.json`, `new-type-ops.json`, refused `data-union-wire.json`; `validate.mjs:124` and `:147` compare normalized types. | Met for the declared schema and checked comparisons. |
| Variable lifetime and instance state | `examples/valid/state-and-time.json`, refused `state-variable-no-lifetime.json` and `state-field-lifetime.json`; validator reported lifetime and instance-state checks. | Met at schema level; runtime retention is separate. |
| State-machine type | `examples/valid/state-machines.json`, refused `machine-priority.json` and `machine-unreachable.json`; validator reported state-machine checks. | Met at schema level. |
| Trace, log and test capsules | `examples/valid/observe-review-regressions.json`; validator reported trace snapshot, error-exit and confidentiality checks. | Met at schema level for the checked declarations. |
| Renderer input contracts | `schemas/renderer-contracts.json` and `schemas/renderer-props.schema.json`; `capsuleer-schemas/README.md:990` describes the table. | Partly met: the contracts exist, but README:1045 says wiring them into `validate.mjs` is later work. |
| Opaque secret type and capsule | `examples/valid/secrets.json`, refused `secret-undeclared-effect.json`; `validate.mjs:531` and `:745` handle opacity and flow. The validator reported secret and confidentiality checks. | Met at schema level for the checked paths. |
| Schema index and canonical comparison | `validate.mjs:124`, `:147` and `:2192`; the validator's canonical-comparison and index regressions passed. | Met. |
| Four scripting choices | ARC-0018:841 names intervals, fixed gestures, approval and batch approval; interval and gesture declarations and approval checks appear in `validate.mjs:451`, `:628` and `:954`. | Partly met: the declarations and approval requirement exist; runtime approval expiry and batch execution are outside this schema audit, and the complete batch rule is not established by the observed checks. |
| Every pre-run rule enforced and every addition has valid and refused examples | The validator passed valid examples and expected refusals, including the examples above. | Partly met: renderer contract integration is explicitly outstanding, and the full write vocabulary has no change-set representation. The passing corpus does not prove every addition has both examples. |
| Runtime behavior belongs to IMP-0011 | `crates/capsule-runtime/src/lib.rs:33` separates later runtime work from schema declarations. | Met as a boundary, not a claim that runtime work is finished. |

IMP-0022 remains **accepted**: the full write vocabulary and validator integration of renderer contracts are missing. Its mapped artifacts and the passing checks do not satisfy every description clause for an implemented status.

## TST-0024

| Clause | Evidence | Assessment |
| --- | --- | --- |
| Each new value type and op has valid and refused examples | `data-value-types.json`, `new-type-ops.json`, `data-union-wire.json`, `data-interval-best-high.json` and `ops-union_make.json` passed the schema validator. | Partly met: representative valid and refused examples exist; this run does not establish a pair for every individual type and op. |
| Mismatched units refused | Refused `wire-unit-mismatch.json` passed the validator; `units_combine_only_within_one_dimension` passed in `tests/evaluate.rs:253`. | Met for the tested schema and runtime cases. |
| Unlisted ops refused | `validate.mjs:1291` checks the op catalogue; refused `ops-unknown.json` passed the validator. `crates/capsule-runtime/src/ops.rs:444` refuses an op that cannot run. | Met for the checked cases. |
| Reordered value-type keys compare equal | `validate.mjs:124`, `:147` and `:2192`; canonical comparison regression passed. | Met. |
| Interval values outside bounds refused | Refused `data-interval-best-high.json`; `intervals_keep_their_bounds` at `tests/evaluate.rs:529` passed. | Met for the tested schema and runtime cases. |
| Each new op computes its expected runtime result on fixed inputs | Runtime tests `records_optionals_and_unions`, `intervals_keep_their_bounds`, `dates_and_times`, `format_and_sort` and `components_run_through_use_and_the_list_ops` passed. | Partly met: `src/script.rs:241` handles boolean branches, while `:242` refuses union and range branches as a later stage; `src/lib.rs:36` also notes zone rules beyond UTC and fixed offsets are not pinned. |

TST-0024 remains **accepted**: runtime union and range branches are not implemented, and this audit cannot establish valid and refused examples for every new type and op. Passing representative tests is not evidence for the universal claim.
