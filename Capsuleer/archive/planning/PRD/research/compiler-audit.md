<!-- trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 IMP-0007 IMP-0008 IMP-0009 REQ-0007 REQ-0010 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 REQ-0026 TST-0007 TST-0008 TST-0009 -->
# Compiler audit

Date: 2026-10-29. Main commit: a4a8e87088d6f36e2ac6ec7cd01c918877542fc1.
Re-audited 2026-10-30 against 7f190f8812f14289223abac234d79b6f09536bd8: the Missing rows in IMP-0008 and TST-0008.

Commands ran from the repository root unless stated otherwise. Python means
`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe`. No network or live Fork was used.
The supervisor commits these records; this seat does not commit or merge branches.

## Commands and observed results

The labels below identify exact commands used by the clause tables.

- **Cargo:** `cargo test --offline` passed. The compiler library passed 59 tests; app-image tests passed 8;
  the differential passed 625 cases with zero disagreements in **34.59 seconds**, including all 53 valid
  and 344 refused corpus entries. It printed `PASS phase cutoffs, complete entry diagnostics, stable codes
  and CLI argument refusals`, `PASS change sets as one unit`, and matching nearest-name lists.
  Two optional timing tests were ignored, not run.
- **Reference:** `node capsuleer-schemas/validate.mjs` exited 0. It printed
  `PASS canonical comparisons, const, enum, uniqueItems, list unique and schema index regressions`,
  `PASS change-set atomic checks, stale revisions, dry runs and deletion users`, and
  `PASS schemas (22), catalogue (127 settings), core (17 renderers, 28 types, 65 ops, 10 events,
  5 effect actions), units (8), 53 valid examples together`, followed by expected refusals.
- **Bindings:** `node crates/capsule-types/generate.mjs --check` exited 0 and printed
  `PASS generated types current: src/generated.rs, ts/capsuleer-types.ts`.
- **Stale bindings:** copied the unchanged generator, schemas and bindings under
  `target/compiler-audit-generator-a4a8e87/`, and appended a comment only to the copied Rust output.
  `node target/compiler-audit-generator-a4a8e87/crates/capsule-types/generate.mjs --check` exited 1,
  printing `generate.mjs: stale generated types: src/generated.rs differ from what the schemas produce`.
  The repository's bindings were not changed. The CI step in `.github/workflows/traceability.yml`
  runs the same generator check; this was a local failure control, not an observed CI run.
- **Check:** `./target/debug/capc.exe check` exited 0 and printed `PASS 58 documents`.
- **Port:** `./target/debug/capc.exe check capsuleer-schemas/examples/invalid/type-op-port-unknown.json`
  exited 1 as expected, with `T_UNKNOWN_PORT`, capsule `tp.check`, its `.ports[0].name` path,
  a nonempty fix, nearest `["out","a","b"]`, and the later phases listed as unchecked.
- **Type:** `./target/debug/capc.exe check capsuleer-schemas/examples/invalid/change-set-bad-capsule.json`
  exited 1 as expected, with `R_UNKNOWN_NAME`, capsule `batch.bad`, its `.put[1].capsule.type.id` path,
  a fix and nearest `["setting_field","step","control"]`; later phases were unchecked.
- **Emit:** `./target/debug/capc.exe emit --output target/compiler-audit-image.json` and
  `./target/debug/capc.exe emit --output target/compiler-audit-image-again.json` each exited 0 silently.
  `Get-FileHash target/compiler-audit-image.json,target/compiler-audit-image-again.json -Algorithm SHA256 | Select-Object Hash`
  returned the same SHA-256 twice:
  `84ee1b39198d766f5fe6f24d639f0327e59d9a2e3e9accd72ffa495d06bb9cf5`.
  Reading the first image with `Get-Content target/compiler-audit-image.json -Raw | ConvertFrom-Json`
  showed `built_against.core = 1`, `setting_catalogue = 1`, and schema dependency fingerprint
  `36776219afad7786727e8024e1dc6ce28b33f96c48e3177cd1eac6b48c359164`.
- **Image schema:** `node capsuleer-schemas/app-image.test.mjs` exited 0, printing
  `PASS app image` for four valid images and 13 refused images, including source-map checks.
- **Store:** in `fork/capsule-store/`, `cargo test --offline -- --test-threads=1` passed 4 tests;
  2 measurement/export tests were ignored. Named passing tests include
  `capsule_and_text_commit_together_and_a_new_capsule_can_be_deleted` and
  `reports_match_capc_and_refusals_dry_runs_and_faults_write_nothing`.
- **Repository scripts:** `python -B -m unittest discover -s scripts/tests -f` passed 164 tests.
- **History:** `rg -n -A 8 'if a rule|^- id: IMP-0022|^- id: ARC-0009' PRD/implementation.yaml PRD/architecture.yaml`
  printed the schema-first/architecture gate and the schema-revision delivery's description. This inspects
  the written process; it does not establish historical compliance.

## IMP-0007

| Clause | File, executed command and result | Verdict |
| --- | --- | --- |
| Rust workspace under crates/ | Cargo compiled the workspace and passed; root Cargo.toml and crates/capsule-compiler/Cargo.toml define it. | Holds |
| capsule-compiler library | Cargo ran 59 passing library tests, including schema, resolve, types, logic, text, policy and confidentiality. | Holds |
| capc command line | Check printed PASS 58 documents; Port and Type returned structured refusals with exit 1. | Holds |
| Port validate.mjs's rules as revised by IMP-0022 into phases | Cargo's differential.rs/differential.mjs compared all corpus entries and supplemental cases: zero disagreements; Reference passed the schema-side regressions. This establishes the tested rules, not a proof for arbitrary future schemas. | Holds for tested rules |
| Refusal stable code | Cargo's differential validates stable-identifier syntax; Port printed T_UNKNOWN_PORT and Type printed R_UNKNOWN_NAME. Diagnostic is defined in crates/capsule-compiler/src/lib.rs. | Holds |
| Refusal capsule ID | Port named tp.check; Type named batch.bad. Cargo checks the diagnostic field across refusals; document-level errors may have an empty capsule field. | Holds |
| Refusal field path | Port named the declared port path; Type named the second put's type path. Cargo requires nonempty paths. | Holds |
| Refusal message | Both direct refusals explained the unknown declaration; Cargo requires nonempty messages. | Holds |
| Refusal suggested fix | Both direct refusals printed a fix; Cargo requires a nonempty fix across the checked refusals. | Holds |
| Refusal nearest names | Port and Type printed the lists recorded above; Cargo compared 15 corpus and 3 supplemental reference suggestion lists. | Holds |
| Generate Rust types | Bindings printed src/generated.rs current. | Holds |
| Generate TypeScript types | Bindings printed ts/capsuleer-types.ts current. | Holds |
| Fail a build check when generated output differs | Stale bindings exited 1 naming src/generated.rs; the CI workflow contains the generator --check step. Live CI was not observed. | Holds for local check and written CI wiring |
| Differential runs both on every valid example | Cargo printed PASS 53 valid corpus entries, with the valid world accepted. | Holds |
| Differential runs both on every refused example | Cargo printed PASS 344 refused corpus entries, refusing each at its expected phase. | Holds |
| Fail on any disagreement | Cargo passed differential_corpus; differential.rs asserts the Node harness succeeds and differential.mjs asserts each phase comparison. The same run passed missing/extra dispatch and refusal controls. | Holds for tested comparisons |
| Fix reference-checker faults in both with regression examples | Reference passed canonical comparisons; Cargo passed canonical/schema/type regressions and the value-types-canonical.json corpus example, exercising key-order independence in both implementations. | Holds for the recorded canonical regression |
| If a rule is loose, fix schemas first | History printed the description and IMP-0022's schema-first ownership. Reference and Cargo show current agreement, but do not establish the historical order of every loose-rule repair. | Unverified |
| Fix the corresponding examples before continuing | History printed the same examples-first gate; Reference passed current examples. Neither result establishes the historical order of each repair. | Unverified |
| Revise architecture before continuing after a loose-rule repair | History printed ARC-0009 and the IMP-0007 gate. No executed check established that every applicable repair followed that historical sequence. | Unverified |

IMP-0007 stays accepted with no new evidence or history: the last three process clauses are not verified.
This is not a finding that the sequence was violated.

## IMP-0008

| Clause | File, executed command and result | Verdict |
| --- | --- | --- |
| Schema-side fixes belong first to IMP-0022 | PRD/implementation.yaml explicitly assigns them to IMP-0022; Reference exercised the current schema-side changes and passed. This is a written handover, not a claim that all IMP-0022 clauses are complete. | Holds as written handover |
| Check change sets as one unit | Cargo printed PASS change sets as one unit, with malformed and sound puts checked together and failed trials leaving the baseline unchanged. | Holds |
| Nearest op names from catalogue | Cargo's schema and differential tests passed misspelt-op controls using schema-allowed catalogue ops (schema.rs). | Holds |
| Nearest event names from catalogue | Cargo's differential resolve probes passed unknown-event suggestion comparisons (differential.mjs). | Holds |
| Nearest effect names from catalogue | Cargo's resolve/effect probes passed; World::need uses the effect table (resolve.rs). | Holds |
| Nearest type names from catalogue | Type printed the current world's suggestions; Cargo passed type probes. | Holds |
| Nearest schema-index names | Cargo passed shipped_valid_documents_satisfy_the_native_schema_subset, including the unknown document-tag suggestion from the installed index. | Holds |
| Agree with validate.mjs on every example | Cargo's differential passed all 53 valid and 344 refused entries. | Holds |
| Retire validate.mjs after agreement | `node capsuleer-schemas/validate.mjs` still exits 0 on current main. `differential.rs:7-11` launches `tests/differential.mjs`, which imports `validate.mjs` at `differential.mjs:19`, and `.github/workflows/traceability.yml:102` still runs the same reference checker. | Missing |
| Move its examples into compiler tests | The compiler's support harness still reads `capsuleer-schemas/examples/valid` (`support/mod.rs:30-36`), while `differential.mjs:22-23` reads `examples/invalid` and its expectations. The examples remain outside the compiler tests. | Missing |

IMP-0008 stays accepted. Retirement and the example move are report-only gaps.

## IMP-0009

| Clause | File, executed command and result | Verdict |
| --- | --- | --- |
| Compiler emit phase | Emit produced two images with exit 0; Cargo passed refused_emission_preserves_output. Implementation: crates/capsule-compiler/src/emit.rs. | Holds |
| ARC-0011 compiled app image | Cargo passed image_schema_sources_graphs_and_families, typed_pins_locks_packages_and_secret_handles and all 8 app_image tests, covering references, families, ordered layers, renderers, program order, script flow, machines and locale text. Capability lists are explicitly assigned to IMP-0026 by its description, via ARC-0022; emit.rs currently writes empty capabilities. That portion is a written handover. | Holds with written capability-list handover |
| Canonical JSON | Emit hashes matched; Cargo's app-image tests checked canonical bytes and canonical unit tests passed. | Holds |
| Source map | Cargo's app-image tests resolved every source against its world; Image schema passed the valid sources and refused source-free parts. | Holds |
| Catalogue versions | Emit's built_against core and setting_catalogue were both 1; Cargo app-image tests compare built_against to the source world. | Holds |
| Schema versions | Emit carried the schema dependency fingerprint recorded above; Cargo passed digest_tracks_declared_value_schemas and the_schema_index_follows_the_schemas_an_image_uses. The image contract identifies schema content by digest rather than a single numeric version. | Holds |
| Image's own schema | Image schema passed four valid and 13 refused images; Cargo passed the schema-field coverage tests. Schema: capsuleer-schemas/schemas/app-image.schema.json. | Holds |

Every clause holds, with the existing capability-list handover left explicit. Record IMP-0009 as implemented.

## TST-0007

| Clause | File, executed command and result | Verdict |
| --- | --- | --- |
| Fail-fast Rust verdict agreement for every valid and refused example | Cargo passed differential_corpus: 53 valid, 344 refused, zero disagreements. The harness uses assertions; Cargo was run without --no-fail-fast. | Holds |
| Every refusal code has a refused example | Cargo passed the corpus and supplemental diagnostics; differential.mjs checks the codes it observes. Source inspection found no exhaustive comparison of all compiler diagnostic codes against refused examples. For example, C_PATTERN_INTERNAL has inline unit coverage, not a demonstrated refused-corpus example. | Unverified |
| Those examples produce the capsule ID | Port and Type demonstrated IDs; Cargo requires a capsule field, but exhaustive per-code example coverage above is not established. | Holds for tested refusals; exhaustive coverage unverified |
| Those examples produce the field path | Port and Type demonstrated paths; Cargo requires nonempty paths on tested refusals. | Holds for tested refusals |
| Those examples produce a fix | Port and Type demonstrated fixes; Cargo requires nonempty fixes. | Holds for tested refusals |
| Unknown port receives nearest names | Port printed out, a, b. | Holds |
| Unknown type receives nearest names | Type printed setting_field, step, control. | Holds |
| Same world twice gives identical image bytes | Emit hashes matched; Cargo's app-image/canonical tests passed. | Holds |
| Regenerated Rust types match committed output | Bindings printed src/generated.rs current. | Holds |
| Regenerated TypeScript types match committed output | Bindings printed ts/capsuleer-types.ts current. | Holds |

TST-0007 stays accepted: exhaustive refusal-code/example coverage is unverified.

## TST-0008

The executed schema inspection (`Get-Content capsuleer-schemas/schemas/change-set.schema.json | Select-Object -First 125`)
found put, delete, set, reset and text mutations. Put and delete entries accept capsule documents, while
set and reset entries accept stored setting values; type, catalogue and schema-index entries remain absent.
Additional properties are refused. Reference and Cargo tested this current vocabulary; they do not establish
all the wider planned entry kinds.

| Clause | File, executed command and result | Verdict |
| --- | --- | --- |
| Experiment script and trigger save as one change set | Cargo and Reference accepted change-set-script.json, whose check_only is false. Store passed other capsule/text saves, but no executed test specifically demonstrated persistence of this script/trigger pair. | Unverified for save |
| One bad item saves nothing | Store passed reports_match_capc_and_refusals_dry_runs_and_faults_write_nothing, comparing the unchanged store after refusals. | Holds in native harness |
| Name every failing item | Type named batch.bad and Cargo passed complete entry diagnostics for independent bad puts. | Holds for tested reachable failures |
| Name items left unchecked behind failed dependency | Port and Type listed later unchecked phases; Cargo passed phase-cutoff and mixed-put controls. This demonstrates phase reporting, not a complete list of individually unchecked items. | Unverified at item granularity |
| Valid capsule entry | Store passed saving accepted capsule puts; Cargo and Reference accepted the change-set corpus. | Holds |
| Refused capsule entry | Type refused the bad capsule at put[1] with its ID; Store passed no-write refusal tests. | Holds |
| Valid deletion entry | Store passed capsule_and_text_commit_together_and_a_new_capsule_can_be_deleted. | Holds |
| Refused deletion entry | Reference refused change-set-delete-used.json; Cargo agreed. | Holds |
| Valid text entry | Store saved the capsule title and its text together; Reference accepted change-set-title.json. | Holds |
| Refused text entry | Cargo's text probes and Reference refused unresolved/malformed text, with unchanged stores on refusal in Store. No store-specific text-refusal example was isolated. | Holds for checker probes; store-specific example unverified |
| Valid and refused scoped setting values | `change-set.schema.json:35-45` now defines `set`; `setting_changes.rs` passed 22 tests on 7f190f8, including `system-replacement`, `shared-new`, `personal-new`, `locale-new`, `wrong-type` and `stale-replacement`. `setting-changes.test.mjs` passed 24 tests. | Holds |
| Valid and refused scoped resets | `change-set.schema.json:46-60` defines `reset`; the same tests passed `reset-existing`, `reset-missing`, `reset-stale`, `reset-missing-person` and `reset-missing-locale` in both checkers. | Holds |
| Valid and refused global overrides | `change-set.schema.json:35-45` carries override values; both checkers accept `override-disabled` (`crates/capsule-compiler/tests/setting-change-cases.json:89`, scope override). The refused `enabled-non-override` case (`setting-change-cases.json:233`) has scope personal (line 240): it shows a non-override can't carry `enabled`, not that an invalid override is refused. The shared fixture has no refused case with scope override. | Valid override holds; refused override unverified |
| Valid and refused personal state | `change-set.schema.json:35-45` accepts personal-scope values; the tests passed `personal-new` and refused `personal-missing-person` in both checkers. | Holds |
| Valid and refused type revisions | `change-set.schema.json:15-60` still has only capsule puts, capsule deletions, setting sets and resets; it has no type-revision mutation. | Missing |
| Valid and refused catalogue revisions | `change-set.schema.json:15-60` still has no catalogue-revision mutation. | Missing |
| Valid and refused schema revisions | `change-set.schema.json:15-60` still has no schema-revision mutation. | Missing |
| Interrupted store save leaves no partial row | Store passed fault injection after successive capsule/text writes and asserted equality with the pre-transaction state. | Holds in native harness |

TST-0008 stays accepted. Missing mutation kinds and the unverified save/item-reporting coverage are report only.

## TST-0009

| Clause | File, executed command and result | Verdict |
| --- | --- | --- |
| Every schema-allowed op has catalogue ports | Reference printed core 65 ops and passed its loop requiring each schema OpName to have a signature and checking every signature's ports; Cargo agreed and passed mirrored_reference_tables. Files: validate.mjs, resolve.rs and types.rs. | Holds |
| Compiler refuses an unlisted port | Port exited 1 with T_UNKNOWN_PORT for result on compare. | Holds |
| Compiler suggests the nearest valid port | Port printed out, a, b; Cargo passed nearest-name comparisons. | Holds |
| Schema index lists every installed schema file | Reference passed schema-index regressions for 22 schema definitions; Cargo passed the valid index and the broken-index missing-file control. Files: schemas/index.json and schema.rs. index.json is the manifest itself, not a schema-definition entry. | Holds |

Record TST-0009 as verified.

## Status and review boundary

Only IMP-0009 and TST-0009 qualify for status changes. The other four items retain their status, history
and evidence. Their link acknowledgements may change where an upstream audited item changes revision.
Impact checks for IMP-0009 and TST-0009 identify direct item acknowledgements in IMP-0011, TST-0007 and
TST-0021; transitive dependants have no direct link to a changed revision. File mappings also need the
new reviewed revisions. Status/evidence changes do not change the product contracts.

Ticket 809's audit was absent at this main commit; this audit does not alter IMP-0028 or TST-0035.

## Round 2 integration, 2026-10-29

Integrated main at `b943706cb8f23c8ef6c8ced1b576902d4d46aaca`, retaining ticket 809's
matrix audit and status records alongside this compiler audit. The combined implementation document
is revision 25. Traceability resolutions retain main's execution-metadata mappings and this audit's
IMP-0009 and TST-0009 review acknowledgements. The earlier tables describe their recorded main commit;
their conclusions and report-only gaps are unchanged. This round's validation results are in the stage handoff.

## Still open, 2026-10-30

- IMP-0008: retire `validate.mjs` once the differential has replaced its remaining role.
- IMP-0008: move the shared checker examples into compiler-owned tests.
- TST-0008: add valid and refused change-set entries for type revisions.
- TST-0008: add valid and refused change-set entries for catalogue revisions.
- TST-0008: add valid and refused change-set entries for schema revisions.
- TST-0008: add a refused global-override case (scope override) to the shared setting-change fixture.
