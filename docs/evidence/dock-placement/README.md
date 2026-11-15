# Evidence: docks placed and moved as Synapse_Overlay does (fix/dock-placement)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-place`, a disk fork of `synhud-win150`: Windows Server
2022, 1280x800, 150% with Windows' text size 110%), deleted afterwards. Nothing ran on the owner's PC and Synapse_Overlay
was only read. Every picture is a QEMU screendump. Drags and clicks are hardware input through QEMU's USB tablet
(`tests/vm_host/host/qclick.py`); window rects are device pixels from `tests/vm_host/rects.py`. The nine drags ran
with `tests/vm_host/host/placement.sh` (`placement-run.log`); the last run's host log is `host-last-run.log`.

## The four differences

O is `D:\Projects\Synapse_Overlay` at 0c97d44, H is this repo at eb2fbc53 (before the fix).

| # | What | Overlay | HUD before | HUD now |
|---|---|---|---|---|
| 1 | Moving between screens | `synapse_overlay/host/host.py:914-916` (drag: `_inside(..., _work_area(cx, cy))`), `:256-261` (`_work_area`: `MonitorFromPoint`, nearest) | `synapse_hud/host/host.py:888,900` (bounds: the placement's screen, fixed at the press) | `place.monitor_at`; `host.drag` bounds each step by the screen under the cursor (`win32.cursor` at the press plus his own movement) |
| 2 | Where a moved dock is kept | `synapse_overlay/style.py:694-717` (`frame_region`: outer third, else the middle), `:741-746` (`on_screen`), `:568-616` (`FrameStore.key`/`save`, per screen), `:420-436` (`switch`, per layout); `hub.py:1377` (saved on its own screen's area) | `synapse_hud/host/place.py:144-163` (`dropped`: anchor changes only when flush against an edge) | `place.dropped`: thirds on its own screen's work area; the share is the dock kind's `keep.edge_parts` setting (3) |
| 3 | Edit-mode title bar | `synapse_overlay/host/host.py:608-654` (`fit`: the window grows up by the bar; `down = ny - bar < top` moves the row down when there is no room; wider bar grows away from the anchored side), `host/panel.html:461-479` (bar above the row; `at-bottom` menu above the bar) | `synapse_hud/pages/draw.js:82-97` (bar inside the dock), `host/host.py:692-694` (dock size includes the bar, placed by its anchor) | `place.with_bar`; `host.fit` places the row as without the bar; `hud.js` draws the bar on whole device px and reports `bar` and `row_width`; `draw.css` `.dock.tool` keeps the row's side |
| 4 | Control and Notifications placement | `synapse_overlay/layouts/desk.json:5-14` (cell cog-size, frame 12, gap 8, cog group at cog-corner inset cog-offset; settings-cog at 0 span 10, attention-bell at 10 span 3), `layout.py:363-387` (`region`), `hub.py:1084-1100` (`region_rect`), `schemas/overlay-settings.v1.schema.json:407-408,417` (defaults 32, top_right, 12) | `data/seed/scene/hud.control.json` (top_right -16, 16), `hud.notifications.json` (beside Control, gap 8) | dock kind setting `grid` {cell 32, frame 12, gap 8, corner top_right, inset 12}; `placement.grid` {at 0, span 10} on Control, {at 10, span 3} on Notifications (`place.on_grid`) |

## Results

| # | Check | Result | Matches overlay | Evidence |
|---|---|---|---|---|
| 1 | Drag bounded by the screen under the cursor | Pass (unit test only: the Cua guest has one display) | `host/host.py:914-916`, `:256-261` | `tests/test_host.py` `test_a_move_is_bounded_by_the_screen_under_the_cursor`, `test_a_drag_follows_the_cursor_onto_another_screen_and_is_kept_on_its_own` (the window goes to x 1400 on DISPLAY2; before, it stopped at 1080) |
| 2a | Programs let go in each of the nine thirds takes that anchor | Pass: top_left 47,134; top -21,134; top_right -89,134; right -47,49; centre 21,49; left 47,49; bottom 19,-55; bottom_right -89,-55; bottom_left 89,-55 (page px) | `style.py:694-717` | `03`-`11` `*-let-go.png`, `placement-run.log` |
| 2b | After a restart each sits where it was let go | Pass: every row rect after restart equals the one at edit off (for example right 973,411; bottom_left 134,592) | `style.py:720-738` (`frame_rect`) | `03`-`11` `*-after-restart.png`, `placement-run.log` |
| 3a | Edit mode on a top-anchored dock: the row does not move | Pass: top_left, top and top_right rows stay at y 201, the bar above at 153 | `host/host.py:643-654` | `03`-`05` `*-after-restart.png` against `*-edit-on.png` |
| 3b | Edit mode on a bottom-anchored dock: the row does not move | Pass: bottom rows stay at y 592 (bar at 544); Programs as shipped stays at 638 (bar at 590) | `host/host.py:643-654` | `09`-`11`, `01` against `02` |
| 3c | No room above (Control and Notifications 18 px from the top): the row moves down by the bar | Pass, as the overlay's code does (`down = ny - bar < top`) | `host/host.py:645-647` | `02` |
| 3d | A wider bar grows away from the anchored side | Pass: Notifications keeps its right edge (482) and its keys on the right; Programs at top_right keeps its row's right edge | `host/host.py:647`, `panel.html` `--rowx` | `02`, `05-top_right-edit-on.png` |
| 3e | Bottom-edge dock: its menu opens above the title bar, the dock stays flush | Pass: Programs let go past the bottom is kept as bottom 0,0; its menu opens above the bar | `panel.html:479` (`at-bottom #menu`) | `12`, `13` |
| 4a | Control and Notifications on the grid at 150% | Pass: Control's right edge 1262 (12 page px in), the bell's 482 (532 = 12 + 10 x 52), both 18 device px down | `desk.json`, `hub.py:1084-1100` | `01` |
| 4b | After a live scaling change | Pass: 125%: 1265 and 615, 15 down; 100%: 1268 and 748, 12 down | as 4a | `15`, `16`, `host-last-run.log` |
| 4c | Reset puts a moved dock back | Pass: Programs back at 521,638 after Reset | `style.py` `FrameStore.reset` | `14`, `host-last-run.log` |

## What differs from the overlay, and choices for the owner

- The overlay's control dock and bell are exactly their spans wide (bare parts keep their region's width, `host.py`
  `fit`; keys fill the cells). The HUD's docks fit their 34 px keys, so on the overlay's grid Control is 386 page px
  wide against a 512 px span, and the bell sits 134 page px left of it instead of 8 (`01`).
- In the overlay, a dock let go on another screen stays there only until it is next drawn, then goes back to the
  nearest edge of its own screen (its place is saved on its own screen's work area, `hub.py:1377`, `style.py:702`).
  The HUD places it from its record at once, so it goes back on release.
- The HUD has no layouts yet (the Layout button says it is not built), so a kept place is per dock, on the screen its
  placement names; per-layout keeping waits for layouts.
- Control and Notifications 12 page px from the top have no room for the bar above them, so in edit mode their rows
  move down by the bar, as in the overlay.
