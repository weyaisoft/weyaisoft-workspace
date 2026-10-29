<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0025 REQ-0026 REQ-0037 REQ-0038 REQ-0039 REQ-0040 REQ-0041 REQ-0051 ARC-0018 IMP-0022 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 -->
# IMP-0022 audit (incomplete)

The clause-by-clause inventory and status review are not complete. No status change is supported by this draft.

## Commands and observed results

- `node capsuleer-schemas/validate.mjs` exited 0. It reported 22 schemas, 54 valid examples together, and expected refusals. This establishes the checks it ran, not coverage of every clause or every addition.
- `cargo test --offline -p capsule-runtime` passed. Its evaluation group passed 40 tests and its scripts group passed 23 tests; the corpus, memory and unit groups also passed.
- `D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B scripts/validate_traceability.py --impact IMP-0022` exited 0 and listed downstream implementation and test items and mapped files. Each affected acknowledgement still needs review if IMP-0022 changes.

## Evidence checked so far

| Item and clause | Evidence | Assessment |
| --- | --- | --- |
| IMP-0022: canonical value type comparison and schema index | `capsuleer-schemas/validate.mjs:124` and the validator's canonical-comparison and schema-index regression output. | Partly checked; the remaining additions and their valid and refused examples need a clause-by-clause inventory. |
| TST-0022: step and time budgets | `crates/capsule-runtime/tests/scripts.rs:311` and `:322` passed in the runtime suite. | Partly met; `crates/capsule-runtime/src/lib.rs:33` identifies queues, start snapshots, chains, memory and value-size budgets and traces as later work. |
| TST-0023: catch, finally, compensation and waits | `crates/capsule-runtime/src/lib.rs:33` lists these as later work. | Not met at runtime; schema-level examples still need separate review. |
| TST-0024: unit arithmetic | `crates/capsule-runtime/tests/evaluate.rs:253` passed. | Partly checked; every new type and op and its examples still need an inventory. |
| TST-0025: recorded-clock timer | `crates/capsule-runtime/tests/evaluate.rs:837` and `:879` passed. | Partly checked; state-machine actions, waits, debounce, throttle and lifetime boundaries still need separate review. |
| TST-0026: effect volume | `crates/capsule-runtime/tests/scripts.rs:289` passed. | Partly checked; approval expiry, traces, secrecy and CAS test coverage still need separate review. |

Complete the remaining clause inventory, inspect linked requirements and architecture, then decide statuses and review acknowledgements. Run the validator and impact checks after any record changes.
