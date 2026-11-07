<!-- trace: BRN-0002 REQ-0002 -->
# Triage board

Everything that isn't a feature from `PRD/goals.md` or a critical bug lands here, not on a ticket (AGENTS.md, "features
first"): non-blocking review notes, Codex findings below P1, edge cases, flaky tests that don't break main, polish,
audits and records work. One row each, newest at the bottom. Triage happens once the goals' features work; an item
becomes a ticket earlier only if it turns critical (blocks a goal, breaks main, loses data), and its row then names the
ticket.

| Found | Item | Where | Evidence | Kind |
|---|---|---|---|---|
| 2026-11-04, 2653 | After a save, Pop out is missing from the capsule menu until the bar machines restart, so End right after a save lands on Layouts. | app/src/App.tsx:686, app/src/bar-runtime.ts, app/src/menu.tsx:193 | cap-w14's implement result on 2653 | bug |
| 2026-11-04, 2668 | The first-render grip walk restates Surface's fold rule instead of sharing it, and rebuilds the walk per capsule (O(N²) on the first render). | app/src/App.tsx:139, app/src/drag-move.ts:33 | cap-w21's review of 2668 | tidy-up |
| 2026-11-04, 2649 | The store's shipped-version refusal runs before the check_only return, so a dry run of an unshipped catalogue version is refused too. | fork/capsule-store/src/lib.rs | cap-w16's review of 2649 | edge case |
| 2026-11-04, 2642 | IMP-0017's sizing evidence names no command for the refused bar save's rollback (src/bar-size.test.tsx, 14 tests, passes). | PRD/implementation.yaml | cap-w09's review of 2642 | records |
| 2026-11-03, 2580 | The Rename and Save layout dialogs' buttons are unstyled. | app/src (dialogs) | lead's screenshots of 2580 | polish (owner's UI pass) |
| 2026-11-04, 2645 | At 320 px with three strips showing, the floating note sits over the bottom bar's title. | CAS frame, floating note placement | lead's screenshots of 2645 | polish |
| 2026-11-04 | A check that every file with a hashbang, and every byte-compared generated file, has an eol=lf line in .gitattributes (two Windows line-ending misses on 2026-11-03). | .gitattributes, scripts/ | QUEUE.md 06:3x | tooling |
| 2026-11-02 | github-review backlog: a folded full-form capsule's status line (2341), a status rule reading a stored setting (2343), the room a child can't take at its maximum (2360), delayed guard sources before saving the machine frame (1303). | github-review board | Codex findings | Codex below P1 |
| 2026-11-05, 2665 | The check that an adopted schema version is listed in index.json has no test of its own. | crates/capsule-compiler/src | lead's sign-off of 2665 | test gap |
| 2026-11-05, 2682 | Installed Chrome asks for /favicon.ico and gets a 404 (no favicon in app/), which browser tests count as a console error on Windows; GitHub's headless browser never asks. | app/ (public assets) | lead's pre-check of 2682 | polish |
| 2026-11-05, 2682 | frameless-edges-screen.test.mjs strips the Gallery from its fixture, because the floating bottom bar hides the end of tall pages. | app/frameless-edges-screen.test.mjs | cap-w27's review of 2682 | test gap |
| 2026-11-05, 2682 | Header tabs' padding drops from 8 to 4 px at phone width to fit five tabs; a sixth won't fit. | app/src/style.css | cap-w27's review of 2682 | polish |
| 2026-11-05, 2679 | The Theme field offers raw ids ("dark", "light") instead of words. | CAS frame, setting_field choices | cap-w26's review and lead's sign-off of 2679 | polish |
| 2026-11-05, 2679 | On a real store a setting save shows after about 1.3-1.7 s (theme 1.3 s, layout lock 1.7 s). | app/src/store.ts, the live connection | lead's live check of 2679 | performance |
| 2026-11-05 | While the displays sleep, installed Chrome draws headless pages at 30 fps (150 frames in 5 s), under screen-check's 200-frame floor; bundled Chrome holds 60. Local pre-checks report the floor; GitHub enforces it. | app/screen-check.mjs, temp/lead/precheck.sh | lead's pre-checks, 2026-11-05 | tooling |
| 2026-11-05, 2685 | tools/worldgen/test.mjs fails at N=500 on main too: AssertionError "machine" (43 generated capsules; the machine, secret and trace-and-test profiles need more). It isn't in the workflow. | tools/worldgen/test.mjs:39, generate.mjs | cap-w31's review of 2685; lead ran it on main d34976b7 | test gap |
| 2026-11-05, 2697 | Closed by ticket 2737, which removes the hold-back: refresh_cas's hold-back retry (refuse, retry without the held capsules, second refresh does nothing) has no end-to-end test; only `held_back` is unit-tested. | scripts/dev_store.py refresh_cas, scripts/tests/test_dev_store_refresh.py | cap-w43's review of 2697 r2 | test gap |
| 2026-11-05, 2697 | Closed by ticket 2737, which removes HeldBackTests: HeldBackTests sits after the `if __name__ == "__main__"` guard, so running the file directly skips it (discover runs it). | scripts/tests/test_dev_store_refresh.py | cap-w43's review of 2697 r2 | tidy-up |
| 2026-11-05, 2697 | Closed by ticket 2737, which removes held_back: any "unknown type X" refusal is held back as an old-store core type, so a typo in a CAS capsule's type prints as held back instead of refused; a refusal entry that isn't an object raises AttributeError. | scripts/dev_store.py held_back | cap-w43's review of 2697 r2 | edge case |
| 2026-11-05, 2697 | Ticket 2737 (owner's go-ahead): the Map page's tree (cas.pages.map.tree, core type app_map) can't reach a store made before 2707 until that store's core gains the type; refresh holds it back and names it. | scripts/dev_store.py, the store's core | lead's live run on a copy of owner's store | feature gap (owner's call) |
| 2026-11-06, 2745 | shown.ts rebuilds the layout lock's reason instead of calling layoutLockReason; the text and fallback are the same. | app/src/shown.ts | cap-w51's review of 2745 | tidy-up |
| 2026-11-06, 2745 | The Map's module-level `carried` query is cleared only when the Map remounts, so a Restore with no store refresh leaves a stale query for the next visit. | app/src/app-map.tsx | cap-w51's review of 2745 | edge case |
| 2026-11-06, 2745 | Closed by ticket 2755, which protects the Map's tabs and tree: hiding the Map's own tab could remove the only way back to a hidden capsule. | packages/cas/frame | cap-w51's review of 2745 | edge case |
| 2026-11-06, 2748 | Help's setting count (catalogue settings plus the image's settings keys) and emit's capability check (the setting table) are two separate derivations; they agree on today's data. | app/src/help.tsx, crates/capsule-compiler/src/emit.rs | cap-w52's review of 2748 | tidy-up |
| 2026-11-06, 2755 | opacity-screen.test.mjs 'screen check accepts own zero' drew 183 frames in 5 s under a full hosted run (floor 200); it passed alone (10 of 10) and in the lead's full Windows run. | app/opacity-screen.test.mjs | cap-w57's implement result, cap-w60's review of 2755 | flaky test |
| 2026-11-06, 2763 | A wire the zoomed capsule declares between a child and another child's grandchild is drawn neither as a wire nor as a stub, as the ticket's rules say, so the person never sees it. | app/src/app-map.tsx mapZoom | cap-w61's review of 2763 | edge case |
| 2026-11-06, 2763 | One hosted seat's `npm ci --offline` failed with ENOTCACHED yallist-3.1.1; other seats installed from the same cache that night. | linux-host seat checkout, app/vendor/npm | cap-w59's implement result on 2763 | tooling |
| 2026-11-07, 2759 | scripts/dev_store.py's second `republish` (`if not published`) can no longer run, since the first already covers a catalogue or theme step. | scripts/dev_store.py | cap-w62's review of 2759 | tidy-up |
| 2026-11-07, 2759 | The store's history procedure reads and sorts the whole log, every change set's text included, on each call; fine now, grows with the log. | fork/capsule-store/src/lib.rs history | cap-w62's review of 2759 | performance |
| 2026-11-07, 2759 | The core adoption's History entry shows its counts as "No entries". | app/src/history.tsx | lead's live run of 2759 | polish |
| 2026-11-07, 2782 | undo_change_set trusts the profile its caller names, as apply_change_set trusts made_by. | fork/capsule-store/src/module.rs | cap-w68's review of 2782 | edge case |
| 2026-11-07, 2782 | Undoing a reset checks only that the address is empty now, not that nothing wrote it after the reset. | fork/capsule-store/src/lib.rs undo | cap-w68's review of 2782 | edge case |
| 2026-11-07, 2782 | A value a catalogue step rewrote before the undone entry comes back in its pre-migration form. | fork/capsule-store/src/lib.rs undo | cap-w68's review of 2782 | edge case |
| 2026-11-07, 2782 | A store session rebuilt from rows panics on its next reset, plain reset or undo (crates/capsule-compiler/src/incremental.rs:152, before 2782); restarts from the live checkpoint work. | crates/capsule-compiler/src/incremental.rs | cap-w65's implement result on 2782 | bug |
