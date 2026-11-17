# IMP-0017: apps and pages keep a map position (core 31), live

Run on the Ubuntu PC through fleet-server: CAS started with `python3 -B scripts/cas.py --port 3711 --app-port 5711`
from a copy of `fix/imp-0017-app-page-position` (175d8deb, core 31), on a freshly seeded CAS world. Every screenshot is
`app/shots.mjs` at 1440x900, run on the same host against the app at 127.0.0.1:5711.

| Done check | Result | Evidence |
|---|---|---|
| A compiler test accepts placement.map_position on an app and on a page and still refuses placement.order on an app | Pass: `cargo test --offline -p capsule-compiler --test map_settings`, 6 passed, among them `an_app_and_a_page_keep_a_map_position_and_the_rest_of_their_placement_stays_locked` (it also refuses placement.shown on a page). Against core 30's core.json the same test fails with FAIL-0109's refusal, "setting placement.map_position is locked for type app" | `crates/capsule-compiler/tests/map_settings.rs` |
| On the canvas, a page of an app dragged to a new place stays there after a reload | Pass: Map page, Canvas, Tea opened; its Guide page (a page) dragged by 220, 140 px, from where the zoom's layout drew it (left column, below the Tea bar) to the right of it. 15 s later the store was at revision 2. A fresh page load draws Guide at the dropped place | `1-before.png`, `2-dropped.png`, `3-reloaded.png` |
| History lists the move as the person's | Pass: the store's history (its `history` query, newest first) gives revision 2, name `person.set_setting`, made by person owner, "Set Map position of Guide to {"x":260,"y":414}", one capsule put; the History page shows the same row by owner with Undo | `4-history.png` |

In IMP-0012's run on core 30 the same drag was refused with A_SETTING_POLICY and the box put back
(`evidence/IMP-0012/11-page-move-refused.png`).

Not exercised live: an app's own position (the canvas with nothing zoomed draws the store's apps; only the page was
dragged here; the compiler test and `examples/valid/several-apps.json` cover the app), and the agent's
`set_setting` on an app or a page. Seen and not looked into: the canvas toolbar's History button, clicked through
`app/shots.mjs`, left the Map page showing; the History page was opened from the navigation instead.
