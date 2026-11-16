# Evidence: Screens on final/screens (review/screens with main's Layout merged in)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-scrfinal`, a disk fork of `synhud-win150`: 150% scaling,
text size 110, 1280x800), removed afterwards with its folder. Nothing ran on the owner's PC and no real phone, tablet or TV
was touched. Build: final/screens at `beb6c344` (review/screens `19ac1194`, the merge of main `780a30dd`, plus the fix
below), packed with `DIR=synhud-scrfinal bash tests/vm_host/pack.sh` and put in with a fresh database by `fresh.sh`;
`g.sh run pip` for the venv. The pinned platform-tools 37.0.1 and scrcpy-server 5.0.1 were fetched on this PC by
`scripts/get_screen_tools.py` (version, size and SHA-256 checked against the pins) into scratch and unzipped into the
guest's `runtime/tools`. The three stand-in screens are `tests/vm_host/screens/` as `../README.md` used them
(`scr.sh install`, `start`, `connect`). Every picture is a QEMU screendump; every click, drag and wheel turn is hardware
input through QMP (`tests/vm_host/host/qclick.py`) via `docs/evidence/layout/run/cs.sh`, wrapped by `run/s.sh`.
`run/pl.sh` read the guest store read-only (`docs/evidence/layout/final/run/places.py`) for the `*-places.txt` files.

## Rows of the earlier run (`../README.md`), on the merged build

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Service start with no platform-tools: off, says how to fetch it, never downloads by itself | Pass | `00-start.png`; screens.log `off: platform-tools is not in runtime/tools` |
| 2 | One press opens the Screens panel; no screens yet: the hint | Pass | `01-empty-panel.png` |
| 3 | adb discovery finds each screen and adds its row once, with its name and kind | Pass | `02-found.png`; screens.log `found` once each for Galaxy S22+ (phone), Living room TV (tv), Fire Tablet (tablet) |
| 4 | One card per screen, switches Deck, Capture, Theme, Approvals, Feed, Camera, Full screen with their help | Pass | `02-found.png`, `03b-tablet-card.png` |
| 5 | A TV's card has no Full screen | Pass | `03-tv-card.png` (Living room TV ends at Camera, Fire Tablet follows) |
| 6 | A card folds and unfolds on its head | Pass | `03-fold.png`, `03c-unfolded.png` |
| 7 | Theme on for the Galaxy: saved; the service opens the page once (adb reverse tcp:8850, `am start -a VIEW` on `/screen?s=…&t=<token>`); the page shows the Theme tab | Pass | `04-theme-on.png`; log `show_theme Galaxy S22+: saved`; adbd.log `reverse:forward:tcp:8850;tcp:8850`, one `am start` |
| 8 | The panel's x shuts it | Pass | `05-x-shut.png`; log `hud.screens: closed by its x` |
| 9 | The page's A+ steps text size 100% to 125% | Pass | `06-a-plus.png` |
| 10 | A theme picked on the page (Aurora) is used everywhere | Pass | `07-theme-picked.png` (page and HUD docks in Aurora) |
| 11 | The key reopens the panel with the saved switches | Pass | `08-reopen.png` (Theme on) |
| 12 | Camera on: the page gains a tab bar (Theme, Camera); no second `am start` | Pass | `08b-scrolled.png` (the switch clicked), `09-camera-on.png` (log `show_camera Galaxy S22+: saved`), `10-key-shut.png` (the page's Theme and Camera tabs); adbd.log has one `am start` |
| 13 | A second key press shuts the panel | Pass | `10-key-shut.png` |
| 14 | The page's Camera tab: "Galaxy S22+ back", off behind the modes' camera gate | Pass | `11-camera-tab.png` (the first tap switched this time) |
| 15 | Phone and tablet cameras in the Cameras panel; the screens' camera "On your screens" | Pass | `12-cameras.png` |
| 16 | Agent `screens_list`: each screen, connected, text size, tilt and what it shows; 200 | Pass | reply below |
| 17 | Agent `screen_show_request` (Galaxy, approvals, on): an ask; Approve by hardware click; the call with the grant answers done, the page gains Approvals; a repeat answers unchanged | Pass | `13-ask.png`, `14-approved.png`, `15-approvals-tab.png`; replies below |
| 18 | `screen_show_request` with `field=full_screen` is refused (400, not in the enum) | Pass | reply below |
| 19 | Full screen on for the Galaxy: saved; Synapse Screen is not built for the HUD, so nothing is installed and the log says why | Pass | `16a-before-full.png` (the switch clicked), `16-full.png` (the panel after the save, scrolled back to the top: see Found below); log `full_screen Galaxy S22+: saved`; screens.log `Synapse Screen not ready … not built for Synapse_HUD` |
| 20 | Restart: screens found again, the tunnel renewed, the page reconnects, no second tab | Pass | `17-after-restart.png` (page clock live at 02:21); screens.log `found` x3 at 02:19:52; adbd.log `killforward` then `forward tcp:8850` at 02:19:55; one `am start` over the whole run |
| 21 | A refused switch shows "Not done: …" | Unit only, as before (`tests/test_screens.py` PanelClickTests) | - |

Agent replies (rows 16 to 18), token and grant not copied:

```
screens_list                      200 {"answer": "allow", "screens": [
  {"name": "Galaxy S22+", "serial": "R5CT22PLUS", "connected": true, "text_size": 125, "tilt": 0,
   "show": {"deck": false, "capture": false, "theme": true, "approvals": false, "feed": false, "camera": true}},
  {"name": "Living room TV", "serial": "TVSTICK001", "connected": true, "text_size": 100, "tilt": 0, "show": {… all false}},
  {"name": "Fire Tablet", "serial": "G0W0FIREHD", "connected": true, "text_size": 150, "tilt": 0, "show": {… all false}}]}
field=full_screen                 400 bad_args: args.field: does not meet the rule enum ["deck", "capture", "theme", "approvals", "feed", "camera"]
field=approvals                   202 {"answer": "ask", "action": "action:screen_show", "node": "hud.screens.list", …}
answer (after Approve)            200 {"answer": "approved", "grant": "<grant>"}
field=approvals with the grant    200 {"status": "done", "screen": "Galaxy S22+", "field": "approvals", "on": true}
the same again                    200 {"status": "unchanged", …}
```

## New rows for the merged build

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 22 | Desk places the Screens panel beside Control, stepped 6 × 32 px, under the Control dock | Pass | `21-desk-screens.png`, `21-desk-places.txt` (`hud.screens` top_right beside hud.control column, -192/192, no auto-hide); log `hud.screens: shown at [314, 384, 660, 356]` |
| 23 | Gaming places it, with the 10 s auto-hide its panels carry | Pass | `22-gaming-screens.png`, `22-gaming-places.txt` (`auto_hide_s 10`) |
| 24 | Quiet places it, with the same 10 s auto-hide | Pass | `23-quiet-screens.png`, `23-quiet-places.txt` |
| 25 | Wide places it, with no auto-hide | Pass | `24-wide-screens.png`, `24-wide-places.txt` |
| 26 | Each layout keeps its own place for it: moved in Wide, Use Desk puts it back at Desk's place, Use Wide brings back the moved place | Pass | `25-screens-moved-in-wide.png` (log `moved by -180,-108`), `26-desk-screens-at-desk-place.png`, `26-desk-places.txt` (Wide's frames hold the moved `hud.screens`), `27-wide-screens-moved-back.png`, `27-wide-places.txt` |
| 27 | Settings, Services, Stack monitor, Cameras and Layout open from their keys with Screens open (after layouts were used) | Pass after the fix below | `28-screens-open-desk.png`, `29-settings-with-screens.png`, `30-services-with-screens.png`, `31-monitor-with-screens.png`, `32-cameras-with-screens.png`, `33-layout-with-screens.png`, `34-all-shut-again.png`; log `pressed hud.control.<key>: done` and `shown at` for each |
| 28 | Phone and tablet cameras still listed in the Cameras panel after a layout is used (Gaming, Quiet, Wide, Desk, Wide, Desk) | Pass | `32-cameras-with-screens.png` (Galaxy S22+ back "On your screens", Galaxy S22+ front, Fire Tablet back and front) |

`auto_hide_s` is recorded, not acted on by the window host (as `docs/evidence/layout/final/README.md` says).

### What failed and was fixed on the way

- Row 27 failed on `19ac1194`: with three screens found, the Screens panel (`frame.max_height` 640) drew 640 page px tall,
  more than the room under the Control dock, and the window host kept it on screen by pushing it up to the top, over
  Control's Layout, Theme, Services and Stack monitor keys. A hardware click on the Services key landed on the Screens
  panel's title bar instead (`fail-before-fix-services-under-screens.png`; the earlier run's `../02-found.png` shows the
  same placement, noted there as the panel sitting at the top of the screen). The host already tells each placed dock
  the room its placement leaves it (`frame.room`, `synapse_hud/host/place.py` `room`); only the Layout panel's renderer
  applied it. Fixed in `beb6c344`: `synapse_hud/pages/hud.js` caps a dock's max height at that room, so the panel stays
  under Control and scrolls (`02-found.png` on the fixed build). Regression test
  `tests/test_host.py` `test_a_panel_is_never_taller_than_the_room_under_the_dock_it_sits_beside` (fails without the
  fix: `'640px' != '237px'`). Every row above ran on the fixed build, from a fresh database.

### Found, not fixed (no row fails on it)

- After a switch further down the Screens panel is saved, the panel redraws scrolled back to its top: `08b-scrolled.png`
  then `09-camera-on.png` (Camera switched on, the panel back at Deck with the pointer over Capture), and
  `16a-before-full.png` then `16-full.png`. A second click at the same spot would hit another switch. Seen only on the
  scrolled panel; not investigated. For triage.

## Tests and checks

- `tests.test_host`: `Ran 56 tests … OK`.
- `tests.test_settings` (also reads `hud.js`): `Ran 15 tests … OK`.
- `scripts/hud_matrix.py --check`: `matrix.md matches the records`.

## Not exercised

- Real phones, tablets and TVs, Synapse Screen, a phone camera's picture and the /24 scan: as `../README.md` says.
- A dock on a second screen: the VM has one display (as `docs/evidence/layout/final/README.md` row 28).
