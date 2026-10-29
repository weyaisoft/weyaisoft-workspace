<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0050 IMP-0028 TST-0035 -->
# Capability matrix audit

Date: 2026-10-29. Main commit: b8518f85fa005586f108cd4bfc5f67f83c8032cf.

## IMP-0028

| Clause | File and command result | Verdict |
| --- | --- | --- |
| Generate the three views from the schemas with the schema checker | `capsuleer-schemas/matrix.mjs` and `capsuleer-schemas/matrix.test.mjs`: `node capsuleer-schemas/matrix.test.mjs` printed `PASS matrix determinism, coverage, event receivers, checker pairings, stale bytes, contract errors and discovery gaps`. Its assertions generate and inspect `types.json`, `contains.json`, and `drives.json` using the checker world. | Holds |
| Generate the dead-end report | `capsuleer-schemas/matrix.mjs` and `capsuleer-schemas/matrix.test.mjs`: the same `node capsuleer-schemas/matrix.test.mjs` command printed the PASS line above; its assertions inspect `report.json` and its discovery gaps. | Holds |
| Check the committed matrix matches the schema output | `capsuleer-schemas/matrix.mjs`: `node capsuleer-schemas/matrix.mjs --check` printed `PASS matrix current; 4 discovery gaps (report.json)`. | Holds |
| Leave action columns to IMP-0026, which fills them from capability lists | `capsuleer-schemas/matrix.mjs` and `PRD/implementation.yaml`: `rg -n 'actions_accepted|actions_status|outputNames' capsuleer-schemas/matrix.mjs` printed `actions_accepted: []` and `Type action columns await capability lists (IMP-0026).`; `rg -n -A 10 '^- id: IMP-0026|^- id: IMP-0021' PRD/implementation.yaml` printed the IMP-0026 handover and its accepted status. | Holds as a written handover |
| Compiler takes over generation with the checker | `crates/capsule-compiler/src/matrix.rs`: `cargo run --offline -p capsule-compiler --bin capc -- matrix --check` printed `PASS matrix current; 4 discovery gaps (report.json)`; `cargo test --offline -p capsule-compiler --test matrix` printed `2 passed; 0 failed`. | Holds |
| The app map shows the matrix (IMP-0021) | `PRD/implementation.yaml` and `app/src`: `rg -n -A 10 '^- id: IMP-0026|^- id: IMP-0021' PRD/implementation.yaml` printed IMP-0021's accepted app-map plan; IMP-0028 names IMP-0021 as the destination. `rg -n 'capability matrix|matrix\.json|contains\.json|drives\.json|capability map' app/src app/README.md` printed nothing and exited 1. The handover is recorded; the display itself has not been demonstrated. | Holds as a written handover |

## TST-0035

`node capsuleer-schemas/matrix.test.mjs` printed `PASS matrix determinism, coverage, event receivers, checker pairings, stale bytes, contract errors and discovery gaps`. The rows below describe the assertions exercised by that command in `capsuleer-schemas/matrix.test.mjs`.

| Clause | File and command result | Verdict |
| --- | --- | --- |
| Matrix regenerates byte for byte from the same schemas | `capsuleer-schemas/matrix.test.mjs`: the command above passed deterministic canonical output and committed-byte comparisons. `node capsuleer-schemas/matrix.mjs --check` printed `PASS matrix current; 4 discovery gaps (report.json)`. | Holds |
| Matrix changes when schemas change | `capsuleer-schemas/matrix.test.mjs`: the command above passed the changed type-form probe. | Holds for the planted schema change |
| Every catalogued type appears | `capsuleer-schemas/matrix.test.mjs`: the command above passed the type-id comparison against the loaded world. | Holds |
| Every catalogued event appears | `capsuleer-schemas/matrix.test.mjs`: the command above passed the event-id comparison against the loaded world. | Holds |
| Every catalogued op appears | `capsuleer-schemas/matrix.test.mjs`: the command above passed the op-name comparison against the loaded world. | Holds |
| Every catalogued effect appears | `capsuleer-schemas/matrix.test.mjs`: the command above passed the effect-id comparison against the loaded world. | Holds |
| Sampled listed pairings pass the checker | `capsuleer-schemas/matrix.test.mjs`: the command above passed wire, containment and event/script probes. | Holds for the tested samples |
| Sampled omitted pairings are refused | `capsuleer-schemas/matrix.test.mjs`: the command above passed the incompatible wire, containment and unknown-event refusal probes. | Holds for the tested samples |
| Each planted contract error fails the build | `capsuleer-schemas/matrix.test.mjs`: the command above passed the missing effect purpose and orphan-event contract-error checks, each requiring `runMatrix --check` to return 1. | Holds for the planted errors |
| Each planted discovery gap is reported without failing it | `capsuleer-schemas/matrix.test.mjs`: the command above passed the unused-event gap assertion and required `runMatrix --check` to return 0. | Holds for the planted gap |
| Action columns are filled once capability lists exist | `capsuleer-schemas/matrix.test.mjs` and `PRD/implementation.yaml`: the command above passed an assertion that action columns are empty; `rg -n -A 10 '^- id: IMP-0026|^- id: IMP-0021' PRD/implementation.yaml` printed that capability lists and filling the columns remain in accepted IMP-0026. The future filled-column behaviour has not been tested. | Unverified |

IMP-0028's delivery clauses hold, including its written handovers. TST-0035 remains accepted because the future filled action columns are not yet verified. The app-map display itself is also not yet demonstrated; it is assigned to IMP-0021. This audit does not add product requirements.

The revision 4 status change could not pass traceability within this ticket's scope: `python -B scripts/validate_traceability.py --base origin/main` reported `IMP-0026: stale review of IMP-0028 (reviewed 3, current 4)`. IMP-0026 is outside the two items this ticket permits changing; its review and any other affected links need to be addressed before the revision can pass the gate.
