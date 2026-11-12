<!-- trace: ARC-0015 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 IMP-0020 REQ-0022 REQ-0029 REQ-0034 REQ-0035 REQ-0041 TST-0013 TST-0018 TST-0019 TST-0021 TST-0026 -->
# Text, Help, About and manual audit

Date: 2026-10-29. Main commit: `89a7b04c29c98bc618089afd79458126a7e44cd5`.
Re-audited 2026-10-30 against `eea38d4f994f3ce190b2964499d7025d500b9b2b`: every Partly met, Not met and Not met as written row in all six tables, plus the Help census counts; the Met rows were not rechecked.
Re-audited 2026-10-30 against `73737725bc56abba5a514302a4a229b529838713`: the two TST-0026 catalogue-refusal rows and their summary/Still open entries; other rows retain their earlier audit baseline.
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

Re-audit commands, run on linux-host (Linux) against `eea38d4f994f3ce190b2964499d7025d500b9b2b`:

- **Census:** the census script below, run with `/usr/bin/python3 -B`, printed image 431 capsules (22 keyed,
  409 intent, 0 missing), image bars 5 (4, 1, 0), frame 22 (22, 0, 0), frame bars 4 (4, 0, 0), all 25 core type
  and 22 frame capsule headings, and the same three package types without headings. The authored frame's types
  are app, bar, dock, page, tab and text: it declares no script or test capsule.
- **Manual:** `cargo test --offline -p capsule-compiler --test manual`: 3 passed.
- **Test capsules:** `cargo test --offline -p capsule-runtime --test test_capsules`: 61 passed.
- **Scripts:** `cargo test --offline -p capsule-runtime --test scripts -- more_effects_than_max_effects
  an_undeclared_trigger an_emit_in_a_script compensation_keeps_its_own_approval_flag`: 4 passed.
- **Source search:** `rg -n -i 'about|app.?map|protected|transient|confirmation|restore|run_hidden|keep_running|fold_kept'
  app/src --glob '!*.test.*' --glob '!fixtures/**'` matched only `app/src/fold.tsx:13` (fold state is
  session-only; `state.fold_kept` isn't read) and the capsule-ID comment at `app/src/forms.tsx:22`. Still no
  About, app map, protection, transient, hidden-running or confirmation code.
- **Not run:** the app's Vitest and browser tests and the screen check: this checkout has no app/node_modules
  and the seat has no network. Their rows below cite the test source, not a fresh run.

Catalogue-refusal follow-up, run on Windows against `73737725bc56abba5a514302a4a229b529838713`:

- **Compiler:** `cargo test --offline -p capsule-compiler --test differential` passed (1 test, zero
  disagreements). `crates/capsule-compiler/tests/differential.mjs:794` substitutes absent.event and
  `crates/capsule-compiler/tests/differential.mjs:795` substitutes absent.action independently;
  `crates/capsule-compiler/tests/differential.mjs:820` checks each field's R_UNKNOWN_NAME diagnostic.
- **Runtime probe:** `cargo run --offline --manifest-path <run scratch>/runtime-probe/Cargo.toml`
  passed. No repository code or test changed. In the damp-and-loop fixture, replacing
  monitor.damp.minimum with an emit of absent.event, making it monitor.damp's only ordered node, clearing
  the program's wires/verdict and supplying when = true produced absent.event after Image::load accepted
  the image. In the default compiler image, replacing alerts.on_alert.tell's declaration and execution
  action with absent.action, then running alerts.on_alert.start with who = ["ann"] and message =
  "notice.alert", with alerts.count's value supplied as "10" to reach the effect branch, returned refused
  with no host effect. Both mutations preserved matching declaration
  and execution ops. This establishes runtime effect refusal and a remaining runtime emit gap, separately
  from the compiler's passing catalogue checks.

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

Counts as of the re-audit commit (the original audit counted 430 compiled capsules, 408 by intent fallback):

| Scope | Capsules | Resolved Help keys | Intent fallback | Missing Help content |
| --- | ---: | ---: | ---: | ---: |
| Authored CAS frame | 22 | 22 | 0 | 0 |
| Its bars (included above) | 4 | 4 | 0 | 0 |
| Complete compiled CAS image | 431 | 22 | 409 | 0 |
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
| Help capsules for every capsule and bar | Re-audit: the census still gives all 22 frame capsules and all 4 frame bars resolved Help keys. `app/src/help.tsx:43` handles the Help action; `app/src/App.tsx:113` opens the shared dialog. `app/help-browser.test.mjs:144` covers F1 on a dock tab at 1440, 375 and 320 px (source read, not rerun). Menus still aren't drawn (`app/README.md:338`), so there is no menu-to-Help path for every capsule or bar, as REQ-0034 asks. | Partly met |
| About from the brand | Re-audit: the source search still finds no About path. `packages/cas/frame/header.title.json:5` declares the title as type text; `app/src/renderers.tsx:65` renders text as a heading with no About action. No About test exists. | Not met |
| Manual generated from the catalogue | Re-audit: Manual passed (3 tests); `crates/capsule-compiler/tests/manual.rs:27` checks every core type. The three package types above still lack headings, because `crates/capsule-compiler/src/manual.rs:40` enumerates core types only. No catalogue-mutation probe exists. | Partly met |
| Manual generated from capsules' intent and description | `crates/capsule-compiler/src/manual.rs:54` reads own or expanded family fields and `crates/capsule-compiler/src/manual.rs:56` writes both. Manual passed `manual_covers_catalogue_capsules_and_family_and_checks_bytes`, including inherited header prose. All 22 frame capsule headings are present. | Met |

IMP-0020 remains accepted. Help content is present, but universal menu access,
About and complete type coverage are still not established at the re-audit commit.

## TST-0013: forms, lifecycles and independence from capsule keys

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Each form and lifecycle is shown by a CAS capsule | Re-audit: `app/src/forms.test.tsx:34` and `app/src/fixtures/forms.ts:3` still show the eight display forms on fixture capsules. Fold is now shown on a CAS capsule: `app/src/forms-browser.test.mjs:165` folds CAS's navigation bar at 1440 and 375 px (ticket 1158; source read, not rerun). Pop-out/floating, transient, protected and hidden-running lifecycles are still not shown by the authored CAS frame. | Partly met |
| Folds persist per person | Re-audit: folding exists (`app/src/fold.tsx:16`) but its state lasts for the session only (`app/src/fold.tsx:13`); `app/README.md:350` says a reload starts from each folded default and `state.fold_kept` needs the store. `app/src/forms-browser.test.mjs:211` checks survival within a session only. | Not met |
| Protected capsules cannot be hidden or removed | Re-audit: the source search finds no protection enforcement or hide/remove action. | Not met |
| Hidden or removed capsules can be restored from the app map | Re-audit: no app-map restore path or test. See TST-0019. | Not met |
| A capsule set to run while hidden keeps running | Re-audit: `app/README.md:5` still says the app does not evaluate logic; no hidden-running code or test. | Not met |
| A transient capsule is removed when it closes | Re-audit: no transient lifecycle handler or test. | Not met |
| Confirmation preferences persist per person | Re-audit: no confirmation persistence or reload test. | Not met |
| Product behaviour does not depend on a capsule key | Re-audit: `app/src/forms.test.tsx:105` shows form selection follows settings, but `app/src/keys.ts:176` still installs the capsule named keymaps.default and `app/src/keys.ts:179` still treats that ID specially. | Not met |

TST-0013 remains accepted; display forms and the session-only fold do not establish the other lifecycle clauses.

## TST-0018: keyed text, Help, About and manual freshness

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| No text on any CAS screen bypasses a text key | Re-audit: the screen check still catches bare text outside capsules (`app/screen-check.mjs:377`), not the origin of every string inside one. `app/src/help.tsx:28` and `app/src/help.tsx:30` still supply literal Help/Intent labels. The new fold control takes its name from `part.fold_toggle` (`app/src/renderers.tsx:51`), so it adds no bare text. | Partly met |
| Every capsule has Help | Re-audit: the census finds Help content for all 431 compiled capsules, including all 5 bars. `app/src/help.test.tsx:20` and `app/src/help.test.tsx:24` cover the explicit-key and intent fallback. Opening it from each capsule's menu is still not demonstrated; menus aren't drawn (`app/README.md:338`). | Partly met |
| About opens from the brand by pointer | Re-audit: no About action or pointer test; the title renders as text (`app/src/renderers.tsx:65`). | Not met |
| About opens from the brand by keyboard | Re-audit: no About action or keyboard test. Help's F1 test does not establish About. | Not met |
| Manual lists every capsule type | Re-audit: the census proves all 25 core types, but acme.heatmap, reviewchecks.script_type and typed.rule still lack type headings. | Partly met |
| Manual changes when the catalogue changes | Re-audit: `crates/capsule-compiler/src/manual.rs:15` reads the catalogue on each generation; Manual passed its deterministic and stale-byte tests (`crates/capsule-compiler/tests/manual.rs:35`). No test changes the catalogue and checks the regenerated output. | Partly met |

TST-0018 remains accepted. The keyed close and fold names and existing Help content do not
close the About, all-text or complete manual-coverage gaps.

## TST-0019: the app map

The re-audit's source search still finds no app-map implementation or tests. The renderer registry
(`app/src/renderers.tsx:87`) and the app's rendered root (`app/src/App.tsx:112`)
provide shell views, not the planned map. No map interaction was executed.

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Every compiled capsule and wire appears in the map | Re-audit: no whole-image map or capsule/wire reconciliation. | Not met |
| Search finds any capsule by name or ID | Re-audit: no map search or search-coverage test. | Not met |
| Locate shows the capsule in the shell | Re-audit: no map locate command or focus/placement test. | Not met |
| Restore returns a hidden capsule to its place | Re-audit: no restore action or persistence test. | Not met |
| Zoom shows exactly direct children, exposed ports and internal wires | Re-audit: no nested-map zoom or child/port/wire equality test. | Not met |
| Every leaving wire has a clickable stub that zooms to its other end | Re-audit: no cross-boundary stub interaction or completeness test. | Not met |
| Breadcrumb returns out on nested and cross-boundary examples | Re-audit: no map breadcrumb or example run. | Not met |

TST-0019 remains accepted. Static shell layout, logic-node rendering and folding are not
evidence that these map operations work.

## TST-0021: CAS release acceptance

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Every linked acceptance test passes on the release build | Re-audit: gaps remain in TST-0013, TST-0018, TST-0019 and TST-0026, and no release-build run of every linked acceptance test exists. | Not met |
| Screen check passes at 1440 and 375 px | Screen passed all three current CAS pages and the demo at both widths, including fault controls. | Met |
| owner uses and accepts the shell, with the tested build recorded | Re-audit: no build-specific user acceptance is recorded. Automated local checks cannot provide it. | Not met |

TST-0021 remains accepted; this is a local audit, not release acceptance.

## TST-0026: effects, traces and test capsules

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| An effect missing from the catalogue is refused | Follow-up: `crates/capsule-compiler/tests/differential.mjs:795` independently substitutes absent.action; `crates/capsule-compiler/tests/differential.mjs:820` requires its R_UNKNOWN_NAME diagnostic. Differential passed with zero disagreements. The runtime also checks the shipped action set (`crates/capsule-runtime/src/script.rs:784`) and returns refused (`crates/capsule-runtime/src/script.rs:787`); the scratch probe above reached that branch and observed refused with no host effect. Package-action support remains a separate limitation (`crates/capsule-runtime/src/lib.rs:64`). | Met |
| An emit missing from the catalogue is refused | Follow-up: `crates/capsule-compiler/tests/differential.mjs:794` independently substitutes absent.event; `crates/capsule-compiler/tests/differential.mjs:820` requires its R_UNKNOWN_NAME diagnostic. Differential passed with zero disagreements. Runtime dispatch copies the event name without a catalogue lookup (`crates/capsule-runtime/src/ops.rs:111`); the scratch probe above loaded a shape-valid image and observed absent.event being emitted. Compiler refusal is covered; refusal of an uncatalogued emit from a directly loaded image is still missing. | Partly met |
| Effects outside handler permissions are refused | Re-audit: an effect step still runs no handler (`crates/capsule-runtime/src/script.rs:13`); it hands the action to the host. No host permission enforcement or test. | Not met |
| Unanswered approval past expiry fails closed | Re-audit: the runtime marks a request's approval need (`crates/capsule-runtime/src/script.rs:809`; `compensation_keeps_its_own_approval_flag` passed) and effects past their recorded timeout fail with timeout (`crates/capsule-runtime/src/script.rs:279`), but no host approval or approval-expiry path or test exists. | Not met |
| Script past its effect volume stops | Scripts passed `more_effects_than_max_effects_end_the_run_with_a_coded_error` (`crates/capsule-runtime/tests/scripts.rs:512` at the re-audit commit; it passed again), including the coded refusal and retained earlier effects. | Met |
| A forced failure's trace shows where and why | Re-audit: `crates/capsule-runtime/src/lib.rs:66` still lists traces as later work. | Not met |
| Secrets never appear in trace or log | Re-audit: traces are still later work (`crates/capsule-runtime/src/lib.rs:66`); no trace/log redaction run exists. | Not met |
| Every CAS script has a passing test capsule | Re-audit: a test-capsule runner now exists (`Session::run_test`, `crates/capsule-runtime/src/lib.rs:69`; test_capsules passed 61). The authored CAS frame declares no script, but no command reconciles every script in the compiled CAS image with a passing test capsule. | Partly met |
| A test capsule never runs a real effect | Re-audit: the runner consumes declared stubs before dispatch (`crates/capsule-runtime/src/lib.rs:70`). `stubbed_effect_passes_without_exposing_a_host_request` (`crates/capsule-runtime/tests/test_capsules.rs:101`), `missing_reached_stub_fails_naming_the_effect_without_dispatch` (`crates/capsule-runtime/tests/test_capsules.rs:204`) and `a_called_program_emit_is_stubbed_and_never_enters_the_host_event_queue` (`crates/capsule-runtime/tests/test_capsules.rs:374`) passed. | Met |

TST-0026 remains accepted. Compiler catalogue refusals, runtime effect refusal and test-capsule effect
stubbing are covered. Runtime emit refusal, package effect actions, host approval, permissions, traces
and per-script test coverage are still open.

## Status and verification boundary

IMP-0020 and all five audited TST items retain their accepted statuses and
existing revisions. Each still has an unmet or partly met clause above, so none can
move under the stage rules in PRD/README.md. No implementation.yaml change or
dependent acknowledgement is needed. No product files, examples or tests changed.
The gaps are findings for later work, not new requirements or fixes in this ticket.
Every cited file:line was printed from this checkout and checked against its
claim. The saved census command was also executed directly from this audit.

## Still open

Most important first; each line is one gap and the planning ID it belongs to.

1. About doesn't exist: no About action from the brand, by pointer or keyboard (IMP-0020, TST-0018).
2. No app map: no map, search, locate, restore, zoom, wire stubs or breadcrumb (TST-0019).
3. Help can't be opened from every capsule's menu, because menus aren't drawn (IMP-0020, REQ-0034, TST-0018).
4. Capsule lifecycles are missing: protected, transient, hidden-running, and restore from the map (TST-0013).
5. CAS capsules don't demonstrate the forms: the eight display forms are shown only on fixture capsules (`app/src/fixtures/forms.ts:3`, `app/src/forms.test.tsx:34`), and no authored CAS capsule shows the pop-out/floating lifecycle (TST-0013, REQ-0029).
6. Folds and confirmation preferences aren't kept per person, because the app doesn't read the store (TST-0013, REQ-0029).
7. Product behaviour depends on the capsule key keymaps.default (`app/src/keys.ts:176`) (TST-0013).
8. No host effect permissions, approval or approval expiry (TST-0026, REQ-0041).
9. Runtime traces and secret redaction in traces and logs are later work (TST-0026).
10. Text keys aren't exhaustive: Help/Intent labels are literals (`app/src/help.tsx:28`), and no check covers text origin inside capsules (TST-0018).
11. The manual lacks headings for package types (acme.heatmap, reviewchecks.script_type, typed.rule), and no test changes the catalogue and checks the regenerated output (IMP-0020, TST-0018).
12. A directly loaded image can emit an uncatalogued event at run time (`crates/capsule-runtime/src/ops.rs:111`, reproduced above); compiler refusal is already tested for both events and actions (`crates/capsule-compiler/tests/differential.mjs:794`, `crates/capsule-compiler/tests/differential.mjs:795`) (TST-0026, REQ-0041).
13. Package effect actions are still refused at run time (`crates/capsule-runtime/src/lib.rs:64`) (TST-0026).
14. No command checks that every CAS-image script has a passing test capsule (TST-0026).
15. No release-build run of every linked acceptance test and no recorded user acceptance (TST-0021).

## Re-audit of IMP-0020 and TST-0018, 2026-11-02

Main commit: `0f61cebaf45997c74f7232c3ce5498ebda4b5b2e` (ticket 2464, run on linux-host). Only IMP-0020 and TST-0018 are
re-checked here; the sections above, including TST-0013, TST-0019, TST-0021 and TST-0026, are left as they were.
Clauses are the item descriptions in `PRD/implementation.yaml` (IMP-0020 at lines 1118-1119, TST-0018 at lines
1904-1906), split at "and", commas and full stops. Since the last re-audit, tickets 2095 (About from the brand), 2141 (the
brand's accessible name), 2287 (every menu action by keyboard) and 2335 (menus audit) drew menus with Help and added About.

Commands, all run for this re-audit. App commands run in `app/` after `cargo build -p capsule-runtime-wasm --target
wasm32-unknown-unknown --release --offline` (passed) and `npm ci --offline --ignore-scripts --cache vendor/npm` (passed,
0 vulnerabilities):

- **Unit:** `npx vitest run --configLoader runner --bail 0 src/help.test.tsx src/about.test.tsx src/menu.test.tsx` printed
  `Test Files  3 passed (3)`, `Tests  61 passed (61)` (help 6, about 23, menu 32).
- **Browser:** `npx vitest run --configLoader runner --bail 0 help-browser.test.mjs about-browser.test.mjs
  keyboard-reach-browser.test.mjs menu-browser.test.mjs` printed `Test Files  4 passed (4)`,
  `Tests  98 passed | 1 skipped (99)` (keyboard-reach 12, help 9 with the opt-in capture skipped, about 11, menu 67).
- **Screen:** `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0: `cas.pages.home`,
  `cas.pages.settings` and `cas.pages.support` and the demo passed at 1440 and 375 px, every injected fault was caught
  (including `caught bare-text injection` at both widths for both images), and the responsiveness gate printed 301 frames.
- **Manual:** `cargo test -p capsule-compiler --offline --test manual` printed `test result: ok. 3 passed; 0 failed`
  (`manual_covers_catalogue_capsules_and_family_and_checks_bytes`, `committed_manual_is_current`,
  `unknown_title_is_refused_without_writing_output`). `grep -rln manual crates/capsule-compiler/tests/*.rs` printed only
  `crates/capsule-compiler/tests/manual.rs`.
- **Census:** a scratch script (not committed) read `app/cas-image.json`, resolved each capsule's `interaction.menu` and
  its menu's `content.menu.items` as `app/src/image.ts:87` does (an entry the image leaves out takes the catalogue default,
  `menus.default`; `capsuleer-schemas/catalogue/settings.json:1595`), and printed: image `capsules 458 bars 6 without help
  0 ... without a menu offering Help 0 ... menus ['menus.default', 'menus.tables']`; frame `capsules 27 bars 4 without help
  0 ... without a menu offering Help 0`; `all capsules 464 without help []` (menus and keymaps included); `manual core type
  headings 25 of 25`; `manual frame capsule headings 27 of 27`; `package types without manual headings ['acme.heatmap',
  'reviewchecks.script_type', 'statusline.panel', 'typed.rule']`. "Help" means a nonblank en-GB `help_key` entry, or a
  nonblank intent when no key is declared (`app/src/help.tsx:25-30`).
- **Probes:** `grep -n -E ">(Reset|Reset all|Make default)[ <(]|label: '(Help|Intent)'|\?\? '(Help|Close)'"
  app/src/setting-field.tsx app/src/help.tsx` printed `app/src/setting-field.tsx:319` (`>Reset</button>`), `:325`
  (`>Reset all ({own})</button>`), `:329` (`>Make default</button>`), and `app/src/help.tsx:10`, `:27`, `:28`, `:30`, `:31`
  (the `'Help' | 'Intent'` labels), `:73` and `:74` (the `'Help'` and `'Close'` fallbacks).
  `grep -n -E "text key|textKey|data-text-key|literal" app/screen-check.mjs` printed nothing; its only text rule is
  `visible text outside a capsule` (`app/screen-check.mjs:348`). `grep -n -E "types|for .* in" crates/capsule-compiler/src/manual.rs`
  shows the type headings come from `core["types"]` only (`crates/capsule-compiler/src/manual.rs:40`).

### IMP-0020: Build text, Help, About and the manual

| Clause | File and command result | Verdict |
| --- | --- | --- |
| Add Help capsules for every capsule | Each capsule's Help is its `help_key` text or intent, shown in the shared Help panel (`app/src/help.tsx:11`, `:62`). The census: all 464 capsules have Help content, and all 458 drawable ones resolve a menu offering Help. The browser command passed `keyboard-reach-browser.test.mjs` "the keyboard opens every capsule kind's menu on Home, Settings and Help" (every default entry, Help included, at 1440 and 375 px) and "Fold, Help, Rename and Settings work from the capsule menu" (Help opens its panel; Escape returns focus), and `menu-browser.test.mjs` "the keyboard opens the menu, moves through it, and Fold and Help work"; `help-browser.test.mjs` passed F1 on a dock tab at 1440, 375 and 320 px. | Holds |
| and bar | The census: all 6 bars in the image (4 in the frame) have Help and a menu offering it; the Help-from-menu case above is run on `cas.navigation`, a bar. | Holds |
| About from the brand | `app/src/about.test.tsx` passed 23 (a click on the brand opens one About panel; only the header with the brand gets one; the panel's facts; Escape and Close give focus back); `about-browser.test.mjs` passed "click / Enter / Space on the brand opens About, which fits, and Escape gives focus back" at 1440, 375 and 320 px. | Holds |
| the manual generated from the catalogue | `crates/capsule-compiler/src/manual.rs:40` lists `core.json`'s types; the manual command passed `manual_covers_catalogue_capsules_and_family_and_checks_bytes` (every core type has a heading) and `committed_manual_is_current`; the census found all 25 core type headings. Package types aren't in the catalogue, so they belong to TST-0018's "every capsule type", below. | Holds |
| and the capsules' intent | `crates/capsule-compiler/src/manual.rs:54-56` reads each capsule's own or family intent and description; the manual test passed with inherited family prose; the census found all 27 frame capsule headings. | Holds |
| and description | As the row above. | Holds |

Every clause of IMP-0020 holds: it is set to `implemented` (revision 6) with evidence. No clause is handed to another item.

### TST-0018: All text comes from keys and every capsule has help

| Clause | File and command result | Verdict |
| --- | --- | --- |
| The screen check finds no text outside a text key on any CAS screen | The screen check passed every CAS page at both widths, but it only refuses `visible text outside a capsule` (`app/screen-check.mjs:348`; the bare-text injection was caught); nothing checks where text inside a capsule comes from (the grep above printed nothing). Literal words are drawn inside capsules on CAS screens: every setting field on the Settings page draws `Reset`, `Reset all (n)` and `Make default` (`app/src/setting-field.tsx:319`, `:325`, `:329`), and the Help panel's `Help`/`Intent` labels and `Help`/`Close` fallbacks are literals (`app/src/help.tsx:10`, `:27-31`, `:73-74`). | Missing |
| every capsule has Help | The census: all 464 capsules have Help content and all 458 drawable ones resolve a menu offering Help; the keyboard-reach, menu and help browser tests above passed. | Holds |
| About opens from the brand by pointer | `about-browser.test.mjs` "click on the brand opens About" passed at 1440, 375 and 320 px; `app/src/about.test.tsx` "a click on the brand opens one About panel" passed. | Holds |
| and by keyboard | `about-browser.test.mjs` "Enter / Space on the brand opens About" passed at 1440, 375 and 320 px; the brand is a focus stop of its own (`app/src/about.test.tsx` "2141 D3 ... is a focus stop"). | Holds |
| the manual lists every capsule type | All 25 core types have headings, but 4 package types used in the compiled CAS image have none: `acme.heatmap`, `reviewchecks.script_type`, `statusline.panel` and `typed.rule` (census). The generator lists core types only (`crates/capsule-compiler/src/manual.rs:40`). | Missing |
| and changes when the catalogue does | The manual is generated from the catalogue on every run and `committed_manual_is_current` checks the committed bytes, but no test changes the catalogue and checks the regenerated manual (only `crates/capsule-compiler/tests/manual.rs` mentions the manual; its three tests don't). | Missing |

TST-0018 stays `accepted`: three clauses are missing.

### Still missing

- Text keys inside capsules (TST-0018 "no text outside a text key"): a ticket would move the setting field's `Reset`, `Reset all (n)` and `Make default` words and the Help panel's `Help`/`Intent` labels and fallbacks to text keys (with CAS entries), and add a check that fails when a CAS screen draws text inside a capsule that no text key produced, for example a screen-check rule that compares each capsule's visible strings with its image's text table and resolved values.
- Package types in the manual (TST-0018 "the manual lists every capsule type"): a ticket would have `capc manual` list the type of every capsule it is given, package types included (`acme.heatmap`, `reviewchecks.script_type`, `statusline.panel`, `typed.rule` today), or the lead would narrow the clause to the core catalogue's types.
- The manual follows a catalogue change (TST-0018 "changes when the catalogue does"): a ticket would add a compiler test that generates the manual, changes a catalogue type's description in a temporary copy of the catalogue, regenerates, and checks the new text appears and `--check` refuses the old manual.

## Re-audit of TST-0018, 2026-11-03

Main commit: `8a8d0c5e838cef5ab3d86c5429711a529f3ffed1` (ticket 2546, run on linux-host, 16 cores). Only TST-0018 is
re-checked; every section above is left as it was. Its clauses are the description in `PRD/implementation.yaml` (lines
1921-1923, revision 5), split at "and", commas and full stops. Since the 2026-11-02 re-audit, tickets 2484 (bb0d6798:
package types in the manual and two catalogue-change tests), 2497 (f880c08e: the setting field's and Help panel's words
from text keys, and the unkeyed-text screen rule) and 2539 (8a8d0c5e: each capsule judged against its own words, the
foreign-text fault and the Help close name) merged.

Commands, all run for this re-audit. App commands ran in `app/` after `cargo build -p capsule-runtime-wasm --target
wasm32-unknown-unknown --release --offline` (passed) and `npm ci --offline --ignore-scripts --cache vendor/npm` (passed,
0 vulnerabilities):

- **Unit:** `npx vitest run --configLoader runner --bail 0 --dir . src/text-keys.test.tsx src/help.test.tsx
  src/about.test.tsx` printed `Test Files  3 passed (3)`, `Tests  51 passed (51)` (text-keys 22, help 6, about 23).
- **Browser:** `npx vitest run --configLoader runner --bail 0 --dir . text-keys-screen.test.mjs help-browser.test.mjs
  about-browser.test.mjs keyboard-reach-browser.test.mjs` printed `Test Files  4 passed (4)`,
  `Tests  34 passed | 1 skipped (35)` (text-keys-screen 3, help 9 with its opt-in capture skipped, about 11,
  keyboard-reach 12).
- **Screen:** `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0. `cas.pages.home`,
  `cas.pages.settings` and `cas.pages.support` and the demo passed at 1440 and 375 px. At both widths, for both images,
  it printed `caught bare-text injection`, `caught unkeyed-text injection` and `caught foreign-text injection`, among 68
  `caught` lines, and the responsiveness gate printed 301 frames.
- **Manual:** `cargo test -p capsule-compiler --offline --test manual` printed `test result: ok. 8 passed; 0 failed`:
  `manual_covers_catalogue_capsules_and_family_and_checks_bytes`, `committed_manual_is_current`,
  `manual_follows_a_core_catalogue_change`, `manual_follows_a_package_type_change`,
  `manual_lists_package_types_with_version_label_and_purpose`, `manual_types_are_sorted_by_id_and_core_blocks_keep_their_form`,
  `a_package_type_whose_label_key_does_not_resolve_is_refused_without_writing_output` and
  `unknown_title_is_refused_without_writing_output`.
- **Probes:** the 2026-11-02 grep, `grep -n -E ">(Reset|Reset all|Make default)[ <(]|label: '(Help|Intent)'|\?\? '(Help|Close)'"
  app/src/setting-field.tsx app/src/help.tsx`, now prints nothing (exit 1). `grep -n -E "unkeyed text inside a
  capsule|foreign" app/screen-check.mjs` prints the rule at `app/screen-check.mjs:414` and the faults at `:633`, `:653`
  and `:669`.
- **Census:** a scratch script (not committed) read `app/cas-image.json` and resolved each capsule's `interaction.menu`
  and its menu's `content.menu.items` as `app/src/image.ts` does, taking a setting the image leaves out at its default in
  `capsuleer-schemas/catalogue/settings.json`. It printed `capsules 470 without help 0`; `drawable 464 without a menu
  offering Help 0 ... menus menus.default menus.tables bars 6 with Help menu 6`; `core types 25 without heading []`; and
  `types used in the image 28 package types ["acme.heatmap","reviewchecks.script_type","statusline.panel","typed.rule"]
  without heading []` (headings in `packages/cas/manual.md`). "Help" means a nonblank en-GB `help_key` entry, or a
  nonblank intent when no key is declared, as `app/src/help.tsx` reads it.

### TST-0018: All text comes from keys and every capsule has help

| Clause | File and command | What it printed | Verdict |
| --- | --- | --- | --- |
| The screen check finds no text outside a text key on any CAS screen | `app/screen-check.mjs:69-106` builds each capsule's own words (its strings, the table words its `*_key` names and its type's label resolve to, its settings' units and choices, a setting field's shared `cas.setting.*` words), and `:390-415` fails visible lettered text inside a capsule that isn't one of them. The screen command; `app/text-keys-screen.test.mjs`; `app/src/text-keys.test.tsx`; the grep | Every CAS page passed at 1440 and 375 px; `caught unkeyed-text injection` (a literal word) and `caught foreign-text injection` (`Reset`, another capsule's word) at both widths; text-keys-screen 3 passed ("every CAS page passes the screen check at both widths, words from the table included", "--faults injects a literal word inside a capsule at both widths and catches it", "a literal word inside a capsule is refused, naming the word"); text-keys 22 passed (the field's and Help panel's words follow a changed table; a removed key shows the capsule's error); the grep printed nothing | Holds |
| every capsule has Help | `app/src/help.tsx`; the census; `app/keyboard-reach-browser.test.mjs`; `app/help-browser.test.mjs`; `app/src/help.test.tsx` | Census: 470 capsules without help 0, 464 drawable capsules without a menu offering Help 0, all 6 bars with one; keyboard-reach passed "the keyboard opens every capsule kind's menu on Home, Settings and Help" and "Fold, Help, Rename and Settings work from the capsule menu" at 1440 and 375 px; help-browser passed F1 on a dock tab at 1440, 375 and 320 px and both close-name cases; help 6 passed | Holds |
| About opens from the brand by pointer | `app/about-browser.test.mjs`; `app/src/about.test.tsx` | about-browser passed "D4 ... click on the brand opens About, which fits, and Escape gives focus back" at 1440, 375 and 320 px; about 23 passed | Holds |
| and by keyboard | `app/about-browser.test.mjs`; `app/src/about.test.tsx` | about-browser passed "D4 ... Enter on the brand" and "D4 ... Space on the brand opens About" at 1440, 375 and 320 px; about 23 passed | Holds |
| the manual lists every capsule type | `crates/capsule-compiler/tests/manual.rs`; `packages/cas/manual.md`; the census | `manual_lists_package_types_with_version_label_and_purpose` and `manual_covers_catalogue_capsules_and_family_and_checks_bytes` passed; census: 25 core types and 4 package types used in the image (`acme.heatmap`, `reviewchecks.script_type`, `statusline.panel`, `typed.rule`), none without a heading | Holds |
| and changes when the catalogue does | `crates/capsule-compiler/tests/manual.rs` | `manual_follows_a_core_catalogue_change`, `manual_follows_a_package_type_change` and `committed_manual_is_current` passed | Holds |

Every clause of TST-0018 holds: it is set to `verified` (revision 6), with evidence for each clause group in
`PRD/implementation.yaml`. The census above is a scratch script, so the evidence names the committed tests that cover the
same clauses. Nothing is still missing.
