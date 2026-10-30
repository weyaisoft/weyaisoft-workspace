<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0028 REQ-0029 ARC-0015 IMP-0014 TST-0012 TST-0013 -->
# CAS frame audit

Date: 2026-10-29. Base: `65ea8eaea05673fd9771872ab4fe3af19972a6e7`. IMP-0014 and TST-0012 are directly linked; TST-0013 is in the transitive impact and is also audited at the ticket's request. Its direct dependencies are IMP-0015 and IMP-0021, not IMP-0014. The other transitive impact items are not treated as direct frame tests merely because they depend on it.

Commands run from the repository root unless noted:

- `npm test -- --bail 1` in `app/` passed 185 tests; 2 capture tests were skipped.
- `node screen-check.mjs --faults cas-image.json demo-image.json` in `app/` exited 0: both images passed at 1440 and 375 px and the injected faults were caught.
- `node capsuleer-schemas/validate.mjs` exited 0: 22 schemas, 54 valid examples together and the expected refused examples passed.
- `cargo run --offline -p capsule-compiler --bin capc -- emit --output temp/imp-0014-cas.json` with all sorted `packages/cas/frame/*.json` files exited 0. The original Windows comparison found equal parsed JSON but different bytes because of checkout line endings. QA re-emitted the same 23 sorted frame files and found the result byte-identical to `app/cas-image.json` (both SHA-256 hashes began `05fed3a3`). The screen check used the committed image.

“Met” is limited to the cited evidence. “Partly met” records the missing part of a wider claim; an example existing alone is not proof of behavior.

## IMP-0014

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| First CAS piece built through the fail-fast pipeline | `packages/cas/emit.mjs:10` specifies offline `capc emit`; the scratch emission succeeded. This run does not establish the historical order of delivery or that the entire pipeline was run when each piece was built. | Partly met |
| App, header, navigation, pages, bars and docks as capsules under packages/cas | `packages/cas/frame/app.json:3`, `header.json`, `navigation.json`, `pages.home.json`, `pages.settings.json`, `pages.support.json`, `bar.right.json`, `bar.bottom.json`, and `dock.json`; fresh emission and the CAS screen check passed. | Met |
| Required catalogue types and renderers | `app/src/registry.test.ts` passed in the app suite; the schema validator passed the catalogue and valid examples. The fresh CAS emission exercised the frame's declarations. | Met for the emitted frame |
| Each addition has examples | The CAS frame itself emitted and rendered; `app/src/fixtures/frame.ts:3` describes the separate frame fixture, and the app suite passed its tests. This audit has not established a valid and refused example for every added type or renderer. | Partly met |
| Each addition has a failure-log entry | `packages/cas/failures.yaml:5` has `failures: []`; it does not contain per-addition entries. | Not met as written |

IMP-0014 remains **accepted**: the per-addition example and failure-log claims are not established. A passing compiler and screen check do not prove the historical fail-fast process.

## TST-0012

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Header, navigation, three pages, bars on each edge and dock compile and pass the screen check | The fresh CAS emission matched the committed image as parsed JSON; the screen check passed it at both widths. The separately constructed fixture explicitly has four edge bars at `app/src/fixtures/frame.ts:4`. The screen check did not run that fixture as a separately compiled image. | Partly met |
| Every bar show, open, close, push and phone setting changes the screen as stated | `app/src/frame.test.tsx:67`, `:102`, `:124`, `:160` and `:171` exercise those settings; browser tests cover phone rules, hover and push/float on modified CAS copies. The tests establish those cases, not every combination on the committed CAS frame. | Partly met |
| Dock shows exactly one child and selection switches it | `app/src/frame.test.tsx:196` passed in the app suite using the frame fixture. | Met for the tested fixture |

TST-0012 remains **accepted**: the fixture and committed image checks do not establish the complete four-edge compiled fixture or every setting combination.

## TST-0013

| Clause | Evidence and gap | Verdict |
| --- | --- | --- |
| Each form and lifecycle shown by a CAS capsule | `app/src/forms-browser.test.mjs:31` passed all eight forms on a test fixture; `app/README.md:117` identifies that fixture. It does not demonstrate every lifecycle in CAS. | Partly met |
| Folds persist per person | `app/README.md:37` says subscription-backed personal layers come later. No per-person fold persistence was established. | Not met |
| Protected capsule cannot be hidden or removed | `app/README.md:5` says the app does not connect to the store; no protection enforcement was demonstrated by the cited tests. | Not met |
| Hidden or removed capsule restored from app map | `app/README.md:5` says the app does not connect to the store; no app-map restoration was demonstrated. | Not met |
| Capsule set to run while hidden keeps running | `app/README.md:5` says the app does not evaluate logic. | Not met |
| Transient capsule removed on close | No runtime/store removal check was established; the app does not connect to the store (`app/README.md:5`). | Not met |
| Confirmation preferences kept per person | Personal layers are deferred (`app/README.md:37`); no persisted confirmation preference was demonstrated. | Not met |
| Product code search finds no key deciding behavior | `app/src/forms.test.tsx:90` tests that form follows settings rather than a capsule id. This is one behavior, not a complete product-code proof. | Partly met |

TST-0013 remains **accepted**: the fixture demonstrates forms, but persistence and lifecycle behavior are not established.
