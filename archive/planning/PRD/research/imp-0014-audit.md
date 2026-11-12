<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0028 REQ-0029 ARC-0015 IMP-0014 TST-0012 TST-0013 -->
# CAS frame audit

Date: 2026-10-29. Base: `65ea8eaea05673fd9771872ab4fe3af19972a6e7`. IMP-0014 and TST-0012 are directly linked; TST-0013 is in the transitive impact and is also audited at the ticket's request. Its direct dependencies are IMP-0015 and IMP-0021, not IMP-0014. The other transitive impact items are not treated as direct frame tests merely because they depend on it.

Re-audited 2026-10-30 against `79338f8` (origin/main at `eea38d4`): all 13 rows marked Missing, Not met, Not met as written or Partly met.

Commands run from the repository root unless noted:

- `npm test -- --bail 1` in `app/` passed 185 tests; 2 capture tests were skipped.
- `node screen-check.mjs --faults cas-image.json demo-image.json` in `app/` exited 0: both images passed at 1440 and 375 px and the injected faults were caught.
- `node capsuleer-schemas/validate.mjs` exited 0: 22 schemas, 54 valid examples together and the expected refused examples passed.
- `cargo run --offline -p capsule-compiler --bin capc -- emit --output temp/imp-0014-cas.json` with all sorted `packages/cas/frame/*.json` files exited 0. The original Windows comparison found equal parsed JSON but different bytes because of checkout line endings. QA re-emitted the same 23 sorted frame files and found the result byte-identical to `app/cas-image.json` (both SHA-256 hashes began `05fed3a3`). The screen check used the committed image.

Re-audit commands, run 2026-10-30 at `79338f8` from the repository root unless noted:

- `npm test -- --bail 1` in `app/` passed 13 test files: 209 tests, 3 skipped.
- `node screen-check.mjs --faults cas-image.json demo-image.json` in `app/` exited 0: both images passed at 1440 and 375 px with every page and the keyboard-only pass, injected faults were caught, and the responsiveness gate printed 376 frames.
- `node capsuleer-schemas/validate.mjs` exited 0: 55 valid and 361 refused examples.
- `cargo run --offline -p capsule-compiler --bin capc -- emit` with all sorted 23 `packages/cas/frame/*.json` files exited 0 and matched `app/cas-image.json` as parsed JSON.

“Met” is limited to the cited evidence. “Partly met” records the missing part of a wider claim; an example existing alone is not proof of behavior.

## IMP-0014

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| First CAS piece built through the fail-fast pipeline | `packages/cas/emit.mjs:10` still specifies offline `capc emit`; the 2026-10-30 re-emission of all 23 sorted frame files exited 0 and matched `app/cas-image.json` as parsed JSON. This run still does not establish the historical order of delivery or that the entire pipeline was run when each piece was built. | Partly met |
| App, header, navigation, pages, bars and docks as capsules under packages/cas | `packages/cas/frame/app.json:3`, `header.json`, `navigation.json`, `pages.home.json`, `pages.settings.json`, `pages.support.json`, `bar.right.json`, `bar.bottom.json`, and `dock.json`; fresh emission and the CAS screen check passed. | Met |
| Required catalogue types and renderers | `app/src/registry.test.ts` passed in the app suite; the schema validator passed the catalogue and valid examples. The fresh CAS emission exercised the frame's declarations. | Met for the emitted frame |
| Each addition has examples | The CAS frame's 23 documents compile and render; the validator's 55 valid and 361 refused examples cover the catalogue and schemas, but none is a refused example of a CAS frame document. A valid and refused example for every added type or renderer is still not established. | Partly met |
| Each addition has a failure-log entry | `packages/cas/failures.yaml:5` still has `failures: []`; it does not contain per-addition entries. | Not met as written |

IMP-0014 remains **accepted**: the per-addition example and failure-log claims are not established. A passing compiler and screen check do not prove the historical fail-fast process.

## TST-0012

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Header, navigation, three pages, bars on each edge and dock compile and pass the screen check | The committed CAS image itself has bars on all four edges: `packages/cas/frame/header.json:24` (top), `app/src/frame.tsx:90` (navigation defaults to left), `packages/cas/frame/bar.right.json:25` (right) and `packages/cas/frame/bar.bottom.json:25` (bottom), with the three pages and the dock. The 2026-10-30 emission matched the committed image as parsed JSON, and `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0 with every page and the keyboard-only pass at 1440 and 375 px. | Met |
| Every bar show, open, close, push and phone setting changes the screen as stated | `app/src/frame.test.tsx:67`, `:102`, `:124`, `:198` and `:209` exercise show, opens, closed, push and phone settings. `app/frame-browser.test.mjs:57` runs a hover bar closed to hidden, rail or strip on each of the four edges in a real browser, `:164` runs push and float at 1440 and 375 px, `:208` moves CAS's navigation to the bottom at 375 px, and `:350` works CAS's bottom bar with Enter and Space. The app suite passed 209 tests (3 skipped) on 2026-10-30. | Met |
| Dock shows exactly one child and selection switches it | `app/src/frame.test.tsx:234` passed in the app suite using the frame fixture. | Met for the tested fixture |

TST-0012 remains **accepted**: the 2026-10-30 re-audit found its clauses met above. `app/src/frame.test.tsx` still exercises the frame fixture rather than the committed image, with `app/frame-browser.test.mjs` and the screen check covering the committed image directly.

## TST-0013

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Each form and lifecycle shown by a CAS capsule | `app/src/forms-browser.test.mjs:271` draws all eight forms at 1440 px, but on synthetic `forms.*` capsules: `:20` passes `cas-image.json` through `formsImage` (`app/src/fixtures/forms.ts`), which adds a `forms.app`, and `:279` renders that app. The committed CAS image has no `forms.*` capsule. The fold lifecycle does show on a CAS capsule: `:165` folds CAS's navigation bar by the fold action and its control at 1440 and 375 px, and `:108`, `:151`, `:193`, `:211`, `:237` and `:253` cover the heading control, routed action, non-foldable guards, session survival, resolved defaults and the locale's text table. Bar and dock lifecycles are covered under TST-0012. The other lifecycles (rows below) and the eight forms on authored CAS capsules aren't shown. | Partly met |
| Folds persist per person | `app/README.md:351` says fold state lasts for the session only; keeping it per person is `state.fold_kept`, which needs the store, and the app doesn't read the store yet. | Not met |
| Protected capsule cannot be hidden or removed | `app/README.md:5` says the app does not read a raw world, evaluate logic or connect to the store; no protection enforcement was demonstrated by the cited tests. | Not met |
| Hidden or removed capsule restored from app map | `app/README.md:5` says the app does not connect to the store; no app-map restoration was demonstrated. | Not met |
| Capsule set to run while hidden keeps running | `app/README.md:5` says the app does not evaluate logic. | Not met |
| Transient capsule removed on close | No runtime/store removal check was established; the app does not connect to the store (`app/README.md:5`). | Not met |
| Confirmation preferences kept per person | Personal layers are deferred (`app/README.md:37`); no persisted confirmation preference was demonstrated. | Not met |
| Product code search finds no key deciding behavior | `app/src/forms.test.tsx:105` tests that the form follows the resolved setting rather than a capsule id. This is one behavior, not a complete product-code proof. | Partly met |

TST-0013 remains **accepted**: the fold lifecycle is now shown on a CAS capsule, but the eight forms are shown only on synthetic fixture capsules, and per-person persistence, protection, restore, run-while-hidden, transient removal and per-person confirmation are not.

## Still open

Re-audited 2026-10-30; most important first.

- REQ-0029: a protected capsule can't be hidden or removed — no enforcement; the app does not read the store (`app/README.md:5`).
- REQ-0029: a hidden or removed capsule is restored from the app map — not demonstrated (`app/README.md:5`).
- REQ-0029: a capsule set to run while hidden keeps running — the app evaluates no logic (`app/README.md:5`).
- REQ-0029: a transient capsule is removed when it closes — not demonstrated (`app/README.md:5`).
- REQ-0029: folds persist per person — session-only today (`app/README.md:351`).
- REQ-0029: confirmation preferences are kept per person — personal layers are deferred (`app/README.md:37`).
- TST-0013: each form shown by an authored CAS capsule — the eight-form test uses synthetic `forms.*` capsules (`app/src/forms-browser.test.mjs:20`, `:271`).
- IMP-0014: per-addition failure-log entries — `packages/cas/failures.yaml:5` is empty.
- IMP-0014: a valid and refused example for every CAS addition — none names a CAS frame document.
- IMP-0014: evidence that each CAS piece was built through the fail-fast pipeline in delivery order — today's re-emission can't show the history (`packages/cas/emit.mjs:10`).
- TST-0013: a product-code search proving no capsule key decides behaviour — one behavior so far (`app/src/forms.test.tsx:105`).

## Re-audit 2026-11-02 (ticket 2390)

Date: 2026-11-02. Main commit: `394647e2746890c74ca925eb27e0e4d6162930db`, run on linux-host. This section re-checks IMP-0014 and TST-0012 only; TST-0013 and the sections above are left as they were.
Clauses are the item descriptions in `PRD/implementation.yaml` (IMP-0014 at line 749, TST-0012 at line 1527), split at "and", commas and full stops. REQ-0028 (`PRD/prd.yaml:831`) is the requirement both serve.

Commands, all run for this re-audit from the repository root unless noted. App commands run in `app/` after `cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline` and `npm ci --offline --ignore-scripts --cache vendor/npm`:

- Emit: `cargo run --offline -p capsule-compiler --bin capc -- emit --output target/imp-0014-cas.json` with the 28 sorted `packages/cas/frame/*.json` files (the list `packages/cas/emit.mjs` builds) exited 0. `cmp` found the output byte-identical to `app/cas-image.json`; both SHA-256 hashes are `229653ddcdcee18ec36a5614dace7a6306f975e41e62f4e2cae6ba86467bf6f1`.
- Pipeline: `python -B scripts/cas_pipeline.py` printed `cas_pipeline: capc accepted 28 CAS documents` and exited 0. `python -B scripts/failure_log.py` printed `failure_log: 0 entries, 0 closed, each closed one naming an existing test`.
- History: `git log --reverse --diff-filter=A -- packages/cas` lists `46bf9083a` (2026-10-28 20:26, ticket 584, "Fail-fast pipeline: capc over CAS in the hooks and CI, and the failure log") first and `d29dd651c` (2026-10-28 22:33, ticket 641, "CAS frame, part 1: the frame as capsules in packages/cas/") second. `git merge-base --is-ancestor 46bf9083a d29dd651c` succeeded. `packages/cas/frame` is the only directory under `packages/cas/`.
- Schemas: `node capsuleer-schemas/validate.mjs` exited 0. It printed `schemas (22), catalogue (131 settings), core (17 renderers, 29 types, 65 ops, 10 events, 5 effect actions), units (8), 59 valid examples together` and 392 `PASS refused` lines.
- Examples per frame type: a `node -e` walk over every `capsuleer-schemas/examples/valid/*.json` and `invalid/*.json` file. It counts the files in which some object has an `id` and a `type.id` naming the type of a `packages/cas/frame/*.json` document. It printed app valid 1 / refused 1, bar 2 / 3, dock 0 / 0, page 1 / 0, setting_field 2 / 0, tab 2 / 1, text 0 / 0.
- Image probe: `node -e` over `app/cas-image.json` printed the bars' resolved `layout.edge`: `cas.header` top, `cas.bar.right` right and `cas.bar.bottom` bottom. `cas.navigation` has no edge entry, so it takes the catalogue default, left. It also printed the pages `cas.pages.home cas.pages.settings cas.pages.support` (plus the shared example `rooms`) and the dock `cas.dock` with the children `cas.dock.activity cas.dock.notes cas.dock.reference`. The catalogue's bar settings are `behaviour.show` (always, slide, hover), `behaviour.opens` (selection, manual), `behaviour.closed` (rail, strip, hidden), `behaviour.push` (push, float) and `placement.phone` (keep, hide, bottom, top).
- App tests: `npx vitest run --configLoader runner --bail 0 src/frame.test.tsx src/registry.test.ts src/floating.test.tsx capsule-machines.test.mjs capsule-machine-edges.test.mjs frame-browser.test.mjs floating-browser.test.mjs capsule-machines-browser.test.mjs bar-icon-browser.test.mjs` printed `Test Files  9 passed (9)`, `Tests  162 passed | 1 skipped (163)` (frame 28, registry 3, floating 20, capsule-machines 8, capsule-machine-edges 12, frame-browser 37 with 1 skipped, floating-browser 26, capsule-machines-browser 9, bar-icon-browser 20). The skipped test is `frame-browser.test.mjs:344`, which captures screenshots only when `CAPSULEER_CAPTURE=1`.
- Screen: `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0. It printed `cas-image.json: 1440px passed` and `375px passed` and the same for `demo-image.json`. It caught every injected fault, including `unreachable dock tab cas.dock.notes` at 1440 px and `cas.dock.activity` at 375 px, and printed `responsiveness: 301 frames`.
- Scripts: `python -B -m unittest discover -s scripts/tests -f` stopped at `Ran 59 tests`, `FAILED (failures=1)`, in `test_ci_edges` (its bash child printed only `ci: push against base-ref ... 3 steps`). Without `-f` it printed `Ran 438 tests`, `FAILED (failures=4, errors=2, skipped=1)`. Every failure is in `test_ci_edges` (2 failures), `test_ticket_check` (2 failures, 2 errors; this checkout has no `origin/main` or trusted Git store) or `test_git_hooks` (1 failure, which re-runs the suite in a linked worktree). None of them touches the frame; QA runs the suite where `origin/main` exists.

### IMP-0014: Build CAS's frame

| Clause | File and command result | Verdict |
| --- | --- | --- |
| First CAS piece | The history command lists the frame (`d29dd651c`, ticket 641) as the first CAS addition after the pipeline itself, and `packages/cas/frame` is still the only CAS directory. | Holds |
| built fail fast through the pipeline | `scripts/cas_pipeline.py` predates the frame (`46bf9083a` is an ancestor of `d29dd651c`). It runs in CI (`.github/workflows/traceability.yml:97`) and pre-push (`scripts/git_hooks.py:156`), and today it accepted all 28 CAS documents. The re-emission is byte-identical to the committed image. | Holds |
| Add the capsules under packages/cas/ | 28 documents under `packages/cas/frame/`: `app.json`, `header.json` with its tabs, `navigation.json` with its tabs, `pages.home.json`, `pages.settings.json` and `pages.support.json` with their contents, `bar.right.json`, `bar.bottom.json`, `dock.json` with its three children, and `floating.json`. The pipeline accepted them and the screen check passed the image. | Holds |
| any catalogue types or renderers the frame needs | `src/registry.test.ts` "the real registry covers the catalogue and contracts exactly" passed (3 tests). The schema command checked the catalogue and core (17 renderers, 29 types). The emit compiled every frame document's type. | Holds |
| each with its examples | The examples command found no valid or refused example of `dock` or `text`, and no refused example of `page` or `setting_field`. `app`, `bar` and `tab` have both. | Missing (see "Still missing") |
| and failure-log entry | `packages/cas/failures.yaml:5` is still `failures: []` and the failure-log check printed `0 entries`. `PRD/README.md:205` adds an entry only "when building CAS turns up a schema gap or a compiler fault", so the clause as written (an entry for each addition) and the README disagree, and nothing records which it is. | Missing (see "Still missing") |

IMP-0014 stays `accepted`: two clauses are missing.

### TST-0012: The frame is built from capsules alone

| Clause | File and command result | Verdict |
| --- | --- | --- |
| A shell with a header, navigation, three pages, a bar on each edge and a dock compiles | The emit command compiled the 28 frame documents byte-identically to `app/cas-image.json`. The image probe shows a header (top), navigation (left), three CAS pages, the right and bottom bars and a three-child dock. | Holds |
| and passes the screen check | `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0 with `cas.pages.home`, `cas.pages.settings` and `cas.pages.support` passing at 1440 and 375 px, and every injected fault caught. | Holds |
| every bar show setting changes the screen as stated | `src/frame.test.tsx:82` covers always, slide and hover (open and closed state, form, pointer and window blur). `frame-browser.test.mjs:123` runs a hover bar on each of the four edges and `:356` slide and hover bars closed to nothing, both on synthetic images in the real browser. All passed. | Holds |
| open setting | `src/frame.test.tsx:117` covers manual and selection, and `frame-browser.test.mjs:413` works CAS's bottom bar, a slide bar that opens by hand, with Enter and Space. Both passed. | Holds |
| close setting | `src/frame.test.tsx:139` covers rail (min thickness, compact children), strip (8 px bare edge) and hidden (an edge zone that opens it). `frame-browser.test.mjs:38` sets CAS's bottom bar closed to hidden, rail or strip and checks its normal form at 1440 and 375 px, and `:123` closes hover bars to each form. All passed. | Holds |
| push setting | `src/frame.test.tsx:213` (push beside the page, float over it) and `frame-browser.test.mjs:228` (push takes page width while float overlays it, at 1440 and 375 px) passed. | Holds |
| and phone setting | `src/frame.test.tsx:224` covers keep, hide, top and bottom below 700 px, and their undoing on widening. `frame-browser.test.mjs:202` runs each of the four rules and `:271` CAS's navigation moved to the bottom at 375 px. All passed. | Holds |
| a dock shows exactly one child at a time | `src/frame.test.tsx:249` passed: one child is `full` and the others `compact` (tabs), or `icon` with `behaviour.tabs` off, as REQ-0028 puts it ("one child at a time with the others as tabs or icons"). It runs on `src/fixtures/frame.ts`, a frame image in CAS's shape with the same `cas.dock.notes`, `.activity` and `.reference` children the image probe found in CAS. The description doesn't require CAS's own image for this clause, as for the bar clauses. | Holds |
| and choosing another shows that one instead | The same test passed: a click on `cas.dock.activity` and Enter on `cas.dock.reference` each make that child the `full` one, with `data-selected`, by tabs and by icons. | Holds |

Every TST-0012 clause holds, so TST-0012 is set to `verified` (revision 6), with evidence for `app/src/frame.test.tsx`, `app/frame-browser.test.mjs` and `app/screen-check.mjs`. No clause relies on a handover to another item.

### Still missing

- IMP-0014 "each with its examples": add a valid and a refused example of a `dock` and of a `text` capsule under `capsuleer-schemas/examples/`, and a refused example of a `page` and of a `setting_field` (listed in `examples/invalid/expect.json`), so `node capsuleer-schemas/validate.mjs` checks each type the frame added.
- IMP-0014 "and failure-log entry": the lead decides whether the clause means an entry for each failure found (then the ticket records the schema gaps and compiler faults found while building the frame, such as later frame tickets' compiler and catalogue fixes, in `packages/cas/failures.yaml`) or should be reworded to match `PRD/README.md:205`. Either way, `python -B scripts/failure_log.py` must then pass.
