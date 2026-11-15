# Evidence: the framework fixes on a real Windows desktop (integrate/framework-fixes, 94018c63)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-imp10`: Windows Server 2022, 1280x800, WebView2
157.0.4341.60, pywebview 6.2.1), deleted afterwards. Nothing ran on the owner's PC. Display at 150% (LogPixels 144, after
a reboot; `monitor dpi 144 (150%)`) with Windows' text size at 110%, as on the owner's PC. Fresh database. T3 Code's
button starts `C:\Users\owner\AppData\Local\Programs\t3code\T3 Code (Beta).exe`; in the guest that path held a copy
of Windows' Character Map, so the icon Windows gives for it is Character Map's (a lettered cube), not the drawn chat
bubble. Paint, Notepad and WordPad were opened through Win+R first so the fill had apps to add.

Every picture is a QEMU screendump (QEMU's own framebuffer). Every click, hover, right-click and drag is hardware
input through QEMU's USB tablet (`tests/vm_host/host/qclick.py`, with `--move` for a hover and `--right` for a
right-click). Cursor shapes are what Windows reports in the guest (`tests/vm_host/cursor.py`: `GetCursorInfo`,
matched against the shared system cursors). Window rects are device pixels from `tests/vm_host/rects.py`.
`host.log` is the guest's `runtime/host.log` for the whole run (the restart is the second build going in); it has
no tracebacks.

## Results

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Edit mode: the title bar shows the move cursor | Pass | `03-bar-move-cursor.png`; `cursor at (620,615) shape size-all (move) over 'Synapse HUD hud.programs'` |
| 1 | The corner grip shows the diagonal resize cursor | Pass | `04-grip-resize-cursor.png`; `cursor at (781,695) shape size-nwse` |
| 1 | A locked dock's bar shows the normal cursor | Pass | `05-locked-bar-arrow.png` (padlock closed); `cursor at (620,615) shape arrow`, and `arrow` at the corner |
| 2 | Dragging the corner far up-left stops at 200 wide (the bar's minimum) and 40 high | Pass | Dragged from (782,696) to (500,596): rect `[490, 644, 300, 60]` at 150% = 200x40 page px; log `resized to {'width': 200, 'height': 40}`; `06-corner-dragged-to-min.png`: title, padlock, menu and close all readable |
| 3 | T3 Code's button shows the program's own icon from Windows | Pass | `01-start-filled-own-icons.png`, `02-programs-icons-zoom.png` (first button: Character Map's icon); the database holds `hud.programs.t3code \| T3 Code \| icon.app.t3code` |
| 3 | The filled apps show theirs | Pass | Same pictures: Snipping Tool, Paint, Notepad, WordPad; log `hud.programs.fill: done {'added': ['Snipping Tool', 'Paint', 'Notepad', 'WordPad']}` |
| 4 | Move to dock moves a button to another dock | Pass | `09-paint-move-to-dock-list.png`, `10-paint-in-control.png`; log `chose menu.button.move (hud.control) for hud.programs.paint: done` |
| 4 | ...and back | Pass | `11-paint-back-in-programs.png`; log `chose menu.button.move (hud.programs) for hud.programs.paint: done` |
| 4 | Into an emptied, hidden Programs dock | Pass | The other four removed with Remove from dock and T3 Code moved to Control: Programs empty and put away at -32000 (`15-programs-empty-hidden.png`); Control's list still offers Programs (`16-list-offers-hidden-programs.png`); moving T3 Code there shows it again (`17-programs-shown-again.png`; log `hud.programs: shown again at [580, 638, 120, 66]`) |
| 4 | Reset size returns a resized dock to fit | Pass | `07-dock-menu-reset.png`, `08-reset-to-fit.png`: from `[490, 644, 300, 60]` back to `[490, 590, 300, 114]`, the fitted box before the drag; log `chose menu.dock.reset for hud.programs: done` |

Items 1, 2 and Reset size were run on the first build (94018c63) and again, with the same results, on the fixed
build below. The Paint round trip ran on the first build, and the emptied-dock round trip on the fixed build.

## Found and fixed: a dock smaller than its limits was drawn at its own size but placed at the limits

With only T3 Code in Programs, the dock sat off its place: at x 580 rather than 607 (120 placed, 66 drawn) with edit
mode off, and in edit mode at `[490, 590, 213, 114]`, 43 px left of centre, its bar 142 page px wide, under the 200
minimum (`12-before-fix-one-button-edit-off-centre.png`; the drag-toggle evidence has it centred at
`[533, 626, 213, 114]` before 94018c63).

Cause: `Host.fit` placed the dock with `place.size`, which applies `min_width` and, while the bar shows,
`bar_min_width`. The page was not told those limits and drew the dock at its own size, and the window is cut to what
the page draws.

Fix (47891897): the frame the page is given carries the least size (`frame.min`), and `hud.js` draws the dock at
least that big. The dock is then the size it was placed at: `[580, 638, 120, 66]` (80x44 page px, centred) with edit
mode off, and `[490, 590, 300, 114]` (200 wide, centred) in edit mode (`13-after-fix-one-button.png`,
`14-after-fix-one-button-edit.png`). Regression test:
`tests/test_host.py` `test_the_page_draws_a_dock_at_least_its_limits_so_it_sits_where_it_was_placed`.

What this changes on screen: a dock with fewer buttons than its minimum width needs is now drawn at 80 page px
with edit mode off, its buttons from the left, and every dock in edit mode is at least 200 wide
(Notifications grew from 240 to 300 device px).

## Not exercised

- The real T3 Code exe's icon (a stand-in exe was at its path).
- the owner's own database: the T3 Code icon is set by the Programs fill, which runs once, on a database where the fill
  has not yet run.
- The title bar's "⋯" button: a click on it does nothing (the host acts only on lock and close), so menus were
  opened with a right-click, as the owner can. This is older than these fixes and is listed for triage.
