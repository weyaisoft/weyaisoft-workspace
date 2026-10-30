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
