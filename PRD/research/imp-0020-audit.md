<!-- trace: ARC-0015 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0020 REQ-0022 REQ-0029 REQ-0034 REQ-0035 REQ-0041 TST-0013 TST-0018 TST-0019 TST-0021 TST-0026 -->
# Text, Help, About and manual audit

Date: 2026-10-29. Main commit: `89a7b04c29c98bc618089afd79458126a7e44cd5`.
The `--impact IMP-0020` result includes IMP-0021, IMP-0027 and the five
acceptance items below. All five are audited, including the indirect dependencies;
their presence in the impact result does not make them direct tests of Help.

## Commands and observed results

Commands run from the repository root unless stated otherwise. Python means
`D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe`.

- **Impact:** `python -B scripts/validate_traceability.py --impact IMP-0020`
  passed with no unreviewed files.
- **App:** `npm test -- --bail 1` in app/ passed 185 tests, with 2 optional
  screenshot captures skipped because `CAPSULEER_CAPTURE` was unset. The first
  attempt could not find Vitest; `npm ci --offline --cache vendor/npm --no-audit
  --no-fund` installed the cached dependencies, then the test command passed.
- **Screen:** `node screen-check.mjs --faults cas-image.json demo-image.json`
  in app/ passed CAS Home, Settings and Support and the demo at 1440 and 375 px.
  The injected faults were caught. Responsiveness recorded 376 frames in the
  271.7–5271.7 ms window, with 50 capsules receiving injected React updates at
  10 Hz, on windows-host (win32 x64), Chrome 156.0.8078.49. The harness HTML
  SHA-256 was `3cfdeae2a46f12c661cf04d462b7df8d7a2fefb1fceab6721f34bcaf26ee2ade`.
- **Manual:** the PowerShell equivalent of the CI generator check below passed,
  printing `PASS manual current`. `cargo test --offline -p capsule-compiler
  --test manual` passed all 3 tests, including catalogue coverage, inherited
  intent/description, deterministic output, stale-byte refusal and missing-title
  refusal without writing output.
- **Scripts:** `cargo test --offline -p capsule-runtime --test scripts` passed
  all 23 tests. These exercise runtime scripts directly, not a test-capsule runner.
- **Repository tests:** `python -B -m unittest discover -s scripts/tests -f`
  passed all 165 tests.
- **Census:** the Python command below counted Help content and manual headings.
  This is content coverage, not an interaction test of every compiled capsule.
- **Source search:** `rg -n -i 'about|brand|fold|transient|protected|confirmation|restore|app.?map'
  app/src --glob '!*.test.*' --glob '!fixtures/**'` found no implementation of
  About, an app map, or the listed persistent lifecycle actions. The incidental
  match was the comment about capsule IDs in forms.tsx. A separate search of
  App.tsx, frame.tsx, forms.tsx, help.tsx, keys.ts and renderers.tsx for
  `cas\.|climate\.|===.*id|id ===|key ===` identified the default-keymap
  special case discussed under TST-0013.

The manual check used the same sorted capsule inputs as
`.github/workflows/traceability.yml:107`:

```powershell
$docs = Get-ChildItem -LiteralPath packages/cas/frame -Filter *.json |
  Where-Object Name -ne 'text.en-GB.json' | Sort-Object Name |
  ForEach-Object { $_.FullName }
cargo run --offline -p capsule-compiler --bin capc -- manual --check --output packages/cas/manual.md @docs
```

## Help census

The authored CAS frame is the set of capsule files under packages/cas/frame/.
The complete app/cas-image.json also contains catalogue and example capsules.
Bars are counted by their compiled `renderer == 'bar'`, including the header
and navigation, rather than by an ID prefix. A resolved Help key means a
nonblank en-GB entry; intent fallback means the panel can show a nonblank intent
when no Help key is declared. An unresolved declared key would be an error,
not a fallback (`app/src/help.tsx:25` and `app/src/help.tsx:30`).

| Scope | Capsules | Resolved Help keys | Intent fallback | Missing Help content |
| --- | ---: | ---: | ---: | ---: |
| Authored CAS frame | 22 | 22 | 0 | 0 |
| Its bars (included above) | 4 | 4 | 0 | 0 |
| Complete compiled CAS image | 430 | 22 | 408 | 0 |
| Its bars (included above) | 5 | 4 | 1 | 0 |

The following command reproduces the census and checks the manual's coverage.
Run it with the validation Python from the repository root:

```powershell
@'
import json
from pathlib import Path
image = json.loads(Path('app/cas-image.json').read_text(encoding='utf-8'))
caps, words = image['capsules'], image['text']['en-GB']
frame = {}
for path in sorted(Path('packages/cas/frame').glob('*.json')):
    item = json.loads(path.read_text(encoding='utf-8'))
    if item.get('schema') == 'capsuleer/capsule@1':
        frame[item['id']] = caps[item['id']]
for scope, items in [('image', caps), ('frame', frame)]:
    for group, selected in [('capsules', items), ('bars', {
            key: value for key, value in items.items() if value['renderer'] == 'bar'})]:
        keyed = sum(bool(words.get(c.get('text', {}).get('help_key'), {}).get('text', '').strip())
                    for c in selected.values())
        intent = sum('help_key' not in c.get('text', {}) and
                     bool(c.get('text', {}).get('intent', '').strip()) for c in selected.values())
        print(scope, group, len(selected), keyed, intent, len(selected) - keyed - intent)
core = json.loads(Path('capsuleer-schemas/catalogue/core.json').read_text(encoding='utf-8'))
manual = Path('packages/cas/manual.md').read_text(encoding='utf-8')
assert all('### ' + t['id'] + '\n' in manual for t in core['types'])
assert all('### ' + key + '\n' in manual for key in frame)
print('manual core types', len(core['types']), 'frame capsules', len(frame))
used = {c['declaration']['type']['id'] for c in caps.values()}
extra = sorted(used - {t['id'] for t in core['types']})
print('package types without manual headings', [t for t in extra if '### ' + t + '\n' not in manual])
'@ | & D:/Projects/Capsuleer/temp/traceability-venv/Scripts/python.exe -B -
```

The manual contains all 25 core type headings and all 22 authored frame capsule
headings. Three package types used elsewhere in the compiled image have no type
heading: acme.heatmap, reviewchecks.script_type and typed.rule. The generator
enumerates the core catalogue's types (`crates/capsule-compiler/src/manual.rs:40`),
not every package type in that broader image.

## IMP-0020: text, Help, About and the manual

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Help capsules for every capsule and bar | The census gives all 22 frame capsules and all 4 frame bars resolved Help keys. `app/src/help.tsx:43` handles the Help action; `app/src/App.tsx:111` opens a shared dialog. App passed `app/help-browser.test.mjs:144` at 1440, 375 and 320 px, with focus return and keyboard/click closing. It exercises a dock tab and binding targets, not every capsule or bar. There is no menu-to-Help demonstration for all of them, as REQ-0034 asks. | Partly met |
| About from the brand | The source search found no About opening path. `packages/cas/frame/header.title.json:5` declares the title as text; `app/src/renderers.tsx:51` renders text without an About action. No pointer or keyboard About test ran. | Not met |
| Manual generated from the catalogue | Manual passed; `crates/capsule-compiler/tests/manual.rs:27` checks every current core type. Package type headings are missing as counted above, and no catalogue-mutation probe was run. | Partly met |
| Manual generated from capsules' intent and description | `crates/capsule-compiler/src/manual.rs:54` reads own or expanded family fields and `crates/capsule-compiler/src/manual.rs:56` writes both. Manual passed `manual_covers_catalogue_capsules_and_family_and_checks_bytes`, including inherited header prose. All 22 frame capsule headings are present. | Met |

IMP-0020 remains accepted. Help content is present, but universal menu access,
About and complete type coverage are not established by this delivery.

## TST-0013: forms, lifecycles and independence from capsule keys

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Each form and lifecycle is shown by a CAS capsule | App passed `app/src/forms.test.tsx:19` and the real-browser forms tests. `app/src/fixtures/forms.ts:3` describes their added fixture capsules. Eight display forms are exercised; every planned lifecycle and pop-out/floating form is not demonstrated by the authored CAS frame. | Partly met |
| Folds persist per person | Source search found no fold persistence; `app/README.md:37` leaves subscription-backed layers for later. No per-person fold/reload test ran. | Not met |
| Protected capsules cannot be hidden or removed | Source search found no protection enforcement or hide/remove action. Static placement does not demonstrate a refused hide/remove operation. | Not met |
| Hidden or removed capsules can be restored from the app map | No app-map restore path or test was found. See TST-0019. | Not met |
| A capsule set to run while hidden keeps running | `app/README.md:5` says the app does not evaluate logic. No browser hidden-running lifecycle test ran. | Not met |
| A transient capsule is removed when it closes | No transient lifecycle handler or test was found. Removing the shared Help dialog on close does not prove this capsule lifecycle. | Not met |
| Confirmation preferences persist per person | Source search found no confirmation persistence; no independent-profile or reload test ran. | Not met |
| Product behaviour does not depend on a capsule key | App passed `app/src/forms.test.tsx:90`, showing form selection follows settings. But `app/src/keys.ts:176` automatically installs the capsule named keymaps.default, and `app/src/keys.ts:179` treats that ID specially. The complete no-key condition is not met. | Not met |

TST-0013 remains accepted; the tested display forms do not establish the lifecycle clauses.

## TST-0018: keyed text, Help, About and manual freshness

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| No text on any CAS screen bypasses a text key | Screen passed and caught injected bare text outside capsules (`app/screen-check.mjs:375`). That is not a check of the origin of every string inside a capsule. `app/src/help.tsx:28` and `app/src/help.tsx:30` still supply literal Help/Intent labels. App tests confirm them; exhaustive key-only text is not established. | Partly met |
| Every capsule has Help | The census finds Help content for all 430 compiled capsules, including all 5 bars. App passed the explicit-key and intent fallback tests (`app/src/help.test.tsx:20` and `app/src/help.test.tsx:24`). Universal opening from each capsule's menu is not demonstrated; the browser cases cover selected rendered targets. | Partly met |
| About opens from the brand by pointer | No About action or pointer test was found; the title is rendered as text (`app/src/renderers.tsx:51`). | Not met |
| About opens from the brand by keyboard | No About action or keyboard test was found. Help's F1 test does not establish About. | Not met |
| Manual lists every capsule type | Manual and the census prove all 25 core types, but the three package types named above lack type headings. | Partly met |
| Manual changes when the catalogue changes | `crates/capsule-compiler/src/manual.rs:15` reads the catalogue on each generation; Manual passed its deterministic and stale-byte tests (`crates/capsule-compiler/tests/manual.rs:35`). No test in this run changed the catalogue itself and checked regenerated output. | Partly met |

TST-0018 remains accepted. The keyed close name and existing Help content do not
close the About, all-text or complete manual-coverage gaps.

## TST-0019: the app map

The source search found no app-map implementation or tests. The renderer registry
(`app/src/renderers.tsx:73`) and the app's rendered root (`app/src/App.tsx:110`)
provide shell views, not the planned map. No map interaction was executed.

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Every compiled capsule and wire appears in the map | No whole-image map or capsule/wire reconciliation is available. | Not met |
| Search finds any capsule by name or ID | No map search or search-coverage test was found. | Not met |
| Locate shows the capsule in the shell | No map locate command or focus/placement test was found. | Not met |
| Restore returns a hidden capsule to its place | No restore action or persistence test was found. | Not met |
| Zoom shows exactly direct children, exposed ports and internal wires | No nested-map zoom or child/port/wire equality test was found. | Not met |
| Every leaving wire has a clickable stub that zooms to its other end | No cross-boundary stub interaction or completeness test was found. | Not met |
| Breadcrumb returns out on nested and cross-boundary examples | No map breadcrumb or corresponding example run was found. | Not met |

TST-0019 remains accepted. Static shell layout and logic-node rendering are not
evidence that these map operations work.

## TST-0021: CAS release acceptance

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Every linked acceptance test passes on the release build | This audit still finds gaps in TST-0013, TST-0018, TST-0019 and TST-0026. The commands above do not constitute every linked acceptance test on a release deployment. | Not met |
| Screen check passes at 1440 and 375 px | Screen passed all three current CAS pages and the demo at both widths, including fault controls. | Met |
| owner uses and accepts the shell, with the tested build recorded | No build-specific user acceptance was demonstrated in this audit. Automated local checks cannot provide it. | Not met |

TST-0021 remains accepted; this is a local audit, not release acceptance.

## TST-0026: effects, traces and test capsules

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| An effect missing from the catalogue is refused | `crates/capsule-runtime/src/script.rs:440` refuses actions outside the shipped set. Scripts passed, but a missing-catalogue-effect case was not isolated in this audit. Exhaustive catalogue refusal is not demonstrated. | Partly met |
| An emit missing from the catalogue is refused | Scripts passed the trigger validation test (`crates/capsule-runtime/tests/scripts.rs:337`) and the emit test (`crates/capsule-runtime/tests/scripts.rs:588`). Neither establishes the uncatalogued-emit refusal in isolation. | Partly met |
| Effects outside handler permissions are refused | `crates/capsule-runtime/src/script.rs:12` hands effects to the host without running a handler. No host permission-enforcement test ran. | Not met |
| Unanswered approval past expiry fails closed | No executed host approval/expiry test; this runtime path hands effects to the host. | Not met |
| Script past its effect volume stops | Scripts passed `more_effects_than_max_effects_end_the_run_with_a_coded_error` (`crates/capsule-runtime/tests/scripts.rs:289`), including the coded refusal and retained earlier effects. | Met |
| A forced failure's trace shows where and why | `crates/capsule-runtime/src/lib.rs:36` lists traces as later work. No forced-failure trace was produced. | Not met |
| Secrets never appear in trace or log | No end-to-end trace/log redaction run was available; runtime traces remain later work. | Not met |
| Every CAS script has a passing test capsule | Scripts runs example scripts directly. No command reconciled every CAS script with a passing test capsule or executed such a runner. | Partly met |
| A test capsule never runs a real effect | Runtime effect steps run no handler (`crates/capsule-runtime/src/script.rs:12`), but no executed test-capsule runner establishes effect stubbing. | Partly met |

TST-0026 remains accepted. Passing runtime script tests do not demonstrate host
approval, traces or a complete test-capsule runner.

## Status and verification boundary

IMP-0020 and all five audited TST items retain their accepted statuses and
existing revisions. Each has an unmet or partly met clause above, so none can
move under the stage rules in PRD/README.md. No implementation.yaml change or
dependent acknowledgement is needed. No product files, examples or tests changed.
The gaps are findings for later work, not new requirements or fixes in this ticket.
Every cited file:line was printed from this checkout and checked against its
claim. The saved census command was also executed directly from this audit.
