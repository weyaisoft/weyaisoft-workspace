<!-- trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0032 IMP-0018 TST-0016 -->
# Menus and keys audit (IMP-0018, TST-0016)

Date: 2026-11-02. Main commit: 5e82cdad0a9a5a421810cbb9b5362f159a79d6ee (ticket 2335, run on linux-host).

Clauses are the item descriptions in `PRD/implementation.yaml` (IMP-0018 at line 996, TST-0016 at line 1771), split at "and", commas and full stops.
REQ-0032 (`PRD/prd.yaml:958`) is the requirement both items serve; it names four opening routes: right-click, Shift+F10, the context-menu key and a long press.

Commands, all run for this audit. App commands run in `app/` after `cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline` and `npm ci --offline --ignore-scripts --cache vendor/npm`:

- Unit: `npx vitest run --configLoader runner --bail 0 src/menu.test.tsx src/keys.test.tsx src/keep-focus.test.tsx src/keep-focus-edges.test.tsx src/help.test.tsx src/rename.test.tsx src/place-in.test.tsx src/reorder.test.tsx src/swap.test.tsx src/drag-move.test.tsx src/float-move.test.tsx` printed `Test Files  11 passed (11)`, `Tests  347 passed (347)` (menu 32, keys 37, keep-focus 18, keep-focus-edges 7, help 6, rename 67, place-in 29, reorder 33, swap 56, drag-move 24, float-move 38).
- Browser: `npx vitest run --configLoader runner --bail 0 menu-browser.test.mjs keyboard-reach-browser.test.mjs drag-move-browser.test.mjs float-move-browser.test.mjs help-browser.test.mjs rename-browser.test.mjs place-in-browser.test.mjs stacking-browser.test.mjs` printed `Test Files  8 passed (8)`, `Tests  154 passed | 1 skipped (155)` (menu-browser 62, keyboard-reach 12, stacking 48, help 9 with 1 skipped, float-move 8, place-in 10, drag-move 2, rename 4).
- Screen: `node screen-check.mjs --faults cas-image.json demo-image.json` exited 0. It printed `cas-image.json: 1440px passed` and `375px passed`, a pass for `cas.pages.home`, `cas.pages.settings` and `cas.pages.support` at both widths, every injected fault caught, and `responsiveness: 301 frames`.
- Scripts: `python3 -B -m unittest discover -s scripts/tests` (from the repository root) printed `Ran 438 tests`, `FAILED (failures=4, errors=2, skipped=1)`; with `-f` it stops at `Ran 59 tests`, `FAILED (failures=1)`. All six are outside menus and keys and come from this hosted checkout: `test_ticket_check` (4) needs the `origin/main` ref (`fatal: ambiguous argument 'origin/main'`), and `test_ci_edges` and `test_git_hooks` (the `-f` failure and one more) start a real bash child that this sandbox does not run. Not related to this audit; QA runs the suite where `origin/main` exists.
- Probes: `node -e` over `app/cas-image.json` printed the menu capsules `menus.default, menus.layout, menus.place, menus.tables`; `grep -c '"kind":"long_press"' app/cas-image.json app/demo-image.json` printed `0` for both; `grep -n context_menu`/`f10` over `capsuleer-schemas/catalogue/core.json` found the two `open_menu` chords at lines 5975 and 5990 of the default keymap.
- A scratch test (a copy of `src/float-move.test.tsx` with one extra case, run and then deleted) held a pointer drag of CAS's floating note, pressed Escape on its grip, and checked that the capsule went back to 200,260 and no change set was saved; it passed (`1 passed | 38 skipped`). It is not a committed test, so it is not evidence below.

## IMP-0018: Build menus and keys

| Clause | File and command result | Verdict |
| --- | --- | --- |
| the actions menu capsules | `app/src/menu.tsx` (`MenuLayer`, line 140) draws the menu capsule an `interaction.menu` resolves to. The CAS image has four menu capsules (`menus.default`, `menus.layout`, `menus.place`, `menus.tables`); the default menu lists settings, move, fold, rename, help and hide (`capsuleer-schemas/catalogue/settings.json`, `content.menu.items`). The unit command passed `src/menu.test.tsx` (32 tests, including the unavailable actions staying disabled with their reason) and the browser command passed `menu-browser.test.mjs` (62 tests). | Holds |
| their opening routes | Right-click: `app/src/menu.tsx:66` listens for `contextmenu`; `menu.test.tsx` and `menu-browser.test.mjs` passed. Context-menu key and Shift+F10: the default keymap binds both to `open_menu` (`capsuleer-schemas/catalogue/core.json:5975` and `:5992`) and `keyboard-reach-browser.test.mjs` passed both at 1440 and 375 px. Long press: REQ-0032 names it, but the default keymap has no `long_press` binding (the grep above printed `0` for both images) and no test opens the menu by long press. | Missing: long press (see "Missing") |
| submenus | `app/src/menu.tsx:294-320` opens a submenu with Right, Enter or Space and leaves it with Left, Escape or the Back entry; `menu.test.tsx` passed the submenu and Back cases and `keyboard-reach-browser.test.mjs` passed "the Move submenu has a Back entry that steps out to Move" at both widths. | Holds |
| keymaps | `app/src/keys.ts` reads keymap capsules and raises their targets; `src/keys.test.tsx` passed 37 tests, and `keymaps.default` carries the menu's `open_menu`, `close` and `help` keys (`core.json:5975`, `:5992`, `:6031`, `:6046`). Placement keys (keyboard moves) are IMP-0017's, which IMP-0018 lists as `depends_on` (`PRD/implementation.yaml:1037`). | Holds |
| Escape handling | Menu: `menu.tsx:319` (Escape leaves a submenu, else closes the menu). Help, Rename and Settings dialogs: native `<dialog>` cancel (`help.tsx:71`, `rename.tsx:94`, `settings-dialog.tsx:90`), checked by `keyboard-reach-browser.test.mjs` "Escape closes the submenu, then the menu, then a dialog it opened" at both widths. Bars: `frame.tsx:243`. Drags: `drag-move.ts:130` and `stacking.tsx:466`. All passed in the unit and browser commands. | Holds |
| focus return | `menu.tsx:69` (`close`) gives focus back to the capsule; `leave` (line 294) focuses the item that opened a submenu; `live-store.ts:207` (`useKeepFocus`) restores focus after a redraw. `src/keep-focus.test.tsx` (18) and `keep-focus-edges.test.tsx` (7) passed, and the keyboard-reach Escape test checks focus after every close. | Holds |

IMP-0018 stays `accepted`: one clause (the long-press route) is missing.

## TST-0016: Every action is reachable by keyboard

| Clause | File and command result | Verdict |
| --- | --- | --- |
| Each menu opening route works | Right-click (`menu-browser.test.mjs`), the context-menu key and Shift+F10 (`keyboard-reach-browser.test.mjs` "the keyboard opens every capsule kind's menu on Home, Settings and Help", 1440 and 375 px) passed. No test opens the menu by long press, and no shipped keymap binds it. | Missing: long press |
| a keyboard-only pass reaches every action on every CAS screen | `keyboard-reach-browser.test.mjs` passed 12 tests with no pointer press reaching the page: for a header tab, a navigation item, a page body capsule and a setting field on Home, Settings and Help it Tabs to the capsule, opens the menu and activates Fold, Help, Rename, Settings and each Move entry. `screen-check.mjs --faults` walked every control by keyboard on `cas.pages.home`, `settings` and `support` at both widths and caught the injected unreachable control. | Holds |
| Escape closes the topmost layer | `keyboard-reach-browser.test.mjs` "Escape closes the submenu, then the menu, then a dialog it opened" passed at both widths, with focus back on the opener each time; `menu.test.tsx` "Escape or a click outside closes the menu and gives focus back to the capsule" and "Right, Enter and Space open a submenu beside it; Left and Escape close only that submenu" passed. | Holds |
| Escape cancels a drag, returning the capsule | Docked capsule, pointer drag: `src/drag-move.test.tsx:223` (Escape, pointercancel, lost capture) passed in jsdom only. Floating capsule, keyboard move: `keyboard-reach-browser.test.mjs` "a keyboard move cancelled with Escape goes back and saves nothing" passed at both widths, and `src/float-move.test.tsx:251` passed. Floating capsule, pointer drag: only the scratch test above shows it works; no committed test. | Unverified for a floating pointer drag; holds for the other two |
| Back steps out of a submenu | `keyboard-reach-browser.test.mjs` "the Move submenu has a Back entry that steps out to Move" passed at both widths; `menu.test.tsx` "every submenu draws Back first" passed. | Holds |
| arrow keys move through it | `keyboard-reach-browser.test.mjs` ArrowDown and ArrowUp with wrapping, Right and Left for the submenu, passed at both widths; `menu.test.tsx` "arrow keys move through every item, disabled ones included, and Home and End jump" passed. | Holds |
| focus returns where it was | `keyboard-reach-browser.test.mjs` checks focus on the opener after each Escape and on the capsule after the last; `src/keep-focus.test.tsx` passed. | Holds |

TST-0016 stays `accepted`: one clause is missing and one is unverified.

Handovers: none of these clauses is handed to another item in `PRD/implementation.yaml`. Keyboard moves, resizing and Place-in belong to IMP-0017, which IMP-0018 depends on; the audit takes them only as far as REQ-0032's Escape clause needs.

## Missing

- Long-press opening route (IMP-0018 "their opening routes"; TST-0016 "Each menu opening route works"): REQ-0032 lists a long press, but neither shipped image binds one. `keys.ts` already supports a `long_press` trigger and `menu.tsx:65` opens on any `open_menu` raise, so a ticket would add a `long_press` to `open_menu` binding to the default keymap (a design choice for the lead: which `ms`, and whether `interaction.long_press_ms` sets it), rebuild the images, and add a browser test that holds the primary button on a capsule and sees its menu at 1440 and 375 px. If the lead drops the route from REQ-0032, the clause goes with it.
- Escape cancelling a floating capsule's pointer drag (TST-0016 "Escape cancels a drag"): add a case to `app/src/float-move.test.tsx` and one to `app/float-move-browser.test.mjs` that press Escape mid-drag and check the capsule is back and no change set was saved; add the same real-browser case for a docked drag to `app/drag-move-browser.test.mjs`, which has no Escape case today.

## Notes

- `app/keyboard-reach-browser.test.mjs` still says in its header that two tests are "expected red on the base commit"; both pass since ticket 2287. A later edit of that file can drop the paragraph.
