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
