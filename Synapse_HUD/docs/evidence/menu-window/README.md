# Clicks pressed just after a menu opens

Issue 190: the tooltip got a window of its own (`docs/evidence/click-under-tooltip`), but a menu was still drawn in its
dock's window and grew it. Where the menu reaches past the dock's left or top edge, the window's origin changes in
two steps: the page shifts the dock in its window at once, and the host moves the window when the page's `drawn`
message reaches it. A second click in between could land on nothing. This measures it on main and on the fix.

## Method

- VM `synhud-menuwin`, a disk fork of `synhud-win150` on linux-host (Windows Server 2022, 1280x800 at 150%, text size
  110%), made with `tests/vm_host/host/fork.sh`. Each build packed with `git archive` (no VM-only test docks) and put
  in with `fresh.sh` on a fresh database. Main is `1f823f0d`; the fix is `e969fae8` for the sweeps and rects (the
  head, `e6280a06`, changes only which model a choice is checked against; see "Fix" below).
- In this VM's layout Control runs along the top (Docks is its leftmost key, at 526, 50), Notifications sits to its
  left, and Programs sits at the bottom (Paint at 678, 670).
- Hardware input only, through QMP on the VM's USB tablet. `tools/qpair.py` sends both clicks from one process so the
  gap is exact: the pointer comes onto the key and rests 0.3 s, a right press opens the key's menu (released 80 ms
  later), and a left press on the same spot follows GAP seconds after the right press (released 80 ms later). Before
  each pair the pointer rests on the desktop 1.2 s.
- `tools/menusweep.sh` runs the pairs, gaps interleaved round by round. The second press acted when the HUD's
  `host.log` gained a `pressed <key>` line. A Paint press that acted is undone by closing Paint in the guest; then a
  hardware click on the desktop shuts the menu before the next pair. The `ignored` column counts the log's
  `ignored` lines (a click the host refused as not the owner's).
- `tools/menurects.sh` logs every HUD window's rect and cloak state every 2 ms in the guest (`rectwatch.py` from
  click-under-tooltip) while each menu opens by hardware input, takes a QEMU screendump while it shows, and shuts it
  with a hardware click on the desktop.
- linux-host was shared with another lane's VM (`t3-9a590638-1`, not touched): its load average is on every line.

## Does a menu move its dock's window? (main)

`data/main-rects.log`, main: the dock's window for each menu.

| Menu | Opened by | Dock's window, closed | With the menu open |
|---|---|---|---|
| Docks | left press on Docks | Control `[494, 18, 768, 66]` | `[494, 18, 768, 477]`: grows down, origin kept |
| Edit's | right-click | Control | `[494, 18, 768, 340]`: grows down |
| Settings' | right-click | Control | `[494, 18, 780, 340]`: grows down and 12 px right |
| Eye's | right-click | Notifications `[260, 18, 222, 66]` | `[260, 18, 404, 340]`: grows down and right |
| Paint's | right-click | Programs `[490, 638, 300, 66]` | `[490, 330, 560, 374]`: **origin moves up 308 px** |

The Docks menu opens under its key and does not move Control's window in this layout (the issue's guess that it
overhangs was not borne out here). Every menu of a dock at the bottom of the screen opens above it, so Programs' menus
move its window's origin.

## Counts

Second press on the same key, GAP after the right press that opened its menu. 10 rounds per gap.

| Build | Key (menu) | 0.09 s | 0.10 s | 0.11 s | 0.12 s | 0.13 s | 0.15 s | 0.60 s | Acted | Lost |
|---|---|---|---|---|---|---|---|---|---|---|
| main `1f823f0d` | Paint (opens above Programs: origin moves) | 0/10 | 3/10 | 10/10 | 10/10 | 9/10 | 10/10 | 10/10 | 52 | 18 |
| main `1f823f0d` | Docks (opens below Control: origin kept) | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 70 | 0 |
| fix `e969fae8` | Paint | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 70 | 0 |
| fix `e969fae8` | Docks | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 10/10 | 70 | 0 |

No `ignored` line in any run: the lost presses sent the host nothing. Load average: main Paint 0.97 to 2.83, main
Docks 1.23 to 4.63, fix Paint 2.12 to 6.46, fix Docks 1.73 to 5.11 (the fix ran on a busier host and lost none).

A first two-round try on main (`data/try-main-paint.txt`) lost 1 of 2 at 0.10 s and none at 0.13 to 0.60 s.

## Cause

The same fault as the tooltip's case 2: the menu was part of the dock's drawing, so opening one above the dock made
the box the dock's window is cut to start 308 px higher. `hud.js` `redraw` translated the page at once so the box's
top left sat at the window's top left, and the host moved the window only when the page's `drawn` message reached it
(`Host.fit` → `place.from_page` → `win32.place`). In between, the window still sat where the dock had been but showed
the top of the new box (empty space above the menu), so a press on Paint's place hit nothing. Docks' menu, which
grows Control's window down and keeps its origin, lost nothing at the same gaps, which rules out the right-click
itself, the menu's motion or the redraw as the cause.

## Fix

A dock's open menu is drawn in one window of its own, as Synapse_Overlay's right-click menu is (its `Popup`, a
window the overlay's host makes once and shows under the key), and as the tooltip already is here.

- `host.py`: the host makes the menu window (`MENU_DOCK`, `pages/menu.html`) once at start: capture-excluded,
  `WS_EX_NOACTIVATE`, topmost, not click-through, put away (cloaked and off-screen) while no menu shows. A dock's page
  says which menu is open, its state (picker, warning, armed line, motion) and its element's and dock's boxes in its
  frame (`menu_view`); the host hands the menu window that dock's model with that view and places the window where
  the page put the menu (`place.from_page`), above the docks and below the ask surface. A dock saying none takes
  away only its own menu; a dock put away or closed takes its menu with it. A press on the menu window does not count
  as a press outside the menu.
- `hud.js`: the menu is no longer part of the dock's drawing, so the dock is not drawn again and its window's box
  does not change when a menu opens, changes or shuts. The page still holds the menu's state; the menu window's
  requests (open a picker, show a warning, arm a confirm line, shut it) come back to it through the host
  (`menuState`), only for the menu open now.
- `menu.js`, `menu.html`: the menu window's page draws the menu with `SynapseDraw.menu` and takes its clicks, as the
  dock's page did: a mouse-down (`down`), a choice (`choose`), a slider's value on release, and the state requests.
- `draw.js`: `SynapseDraw.menu` draws a menu alone with the same `menuBox` and `place` (the menu style's edge and gap,
  above the dock when there is no room below, under a tall dock's title bar, scrolling when it fits neither way) and
  the same motion.

### Trusted input

A menu entry acts as the owner only on his real press and release in the menu window, where its page got the click
(`by_owner` on the menu window, as on any dock), and only for the menu that shows, for the dock it shows for. A
`choose` from a dock's own page is now ignored (no entry is drawn there). The host checks the choice against the
model the menu window drew (head `e6280a06`), so a line acts as the words the owner saw.

`data/inject.txt` (`tools/inject.sh`, on `e6280a06`): with the menu of Programs' third key open (on that fresh
database the start-up fill put Snipping Tool there), another program in the guest clicked the menu's first entry,
once with `mouse_event` and once with `SendInput`; each time the HUD logged
`hud.menu: choose ignored: not the owner's own mouse click on this menu` and ran nothing. A hardware click on the same
entry then ran it: `hud.programs: chose hud.programs.snipping-tool.menu.restart for hud.programs.snipping-tool:
running` (its program was still open from an earlier try, so the first entry was Restart).

### Looks and place

`shots/main-menu-*.png` (main) and `shots/menu-*.png` (fix `e969fae8`), QEMU's framebuffer (the windows are
capture-excluded in the guest), for the Docks menu, the right-click menus of Edit, Settings, the eye key and Paint, and
the Theme picker (opened by its key, 21 themes, scrolling). Inside each menu's box, the Docks menu and the Theme
picker match (no pixel differs by more than 24 levels); Edit's and Paint's differ only along the
box's outer edge (one pixel row or column); Settings' and the eye key's menus differ in text anti-aliasing (2725 and
354 pixels), with the best match at no shift: the menu window snaps the menu to whole device pixels where the dock's
window snapped the dock. On main the transparent part of the grown dock window showed as a faint lighter rectangle
beside Paint's menu; with the fix it is gone.

Window rects on the fix (`data/fix-rects.log`): the three docks' windows kept their first rects throughout; only the
menu window changed, shown for each menu and put away (cloaked, off-screen) after it. Its edges match where each
menu ended on main to a device pixel (main's box was rounded up to whole page px):

| Menu | Main: dock window with the menu open | Fix: menu window |
|---|---|---|
| Docks | Control `[494, 18, 768, 477]` (bottom 495) | `[495, 98, 402, 396]` (bottom 494) |
| Edit's | Control `[494, 18, 768, 340]` (bottom 358) | `[573, 98, 404, 261]` (bottom 359) |
| Settings' | Control `[494, 18, 780, 340]` (right 1274) | `[871, 98, 404, 261]` (right 1275) |
| Eye's | Notifications `[260, 18, 404, 340]` (right 664) | `[261, 98, 402, 261]` (right 663) |
| Paint's | Programs `[490, 330, 560, 374]` (top 330, right 1050) | `[647, 330, 404, 294]` (top 330, right 1051) |
| Theme | Control `[494, 18, 768, 716]` (bottom 734, `data/main-theme-rects.log`) | `[729, 98, 404, 636]` (bottom 734) |

Regression tests:
`tests.test_host.AsksAndEdit.test_a_menu_opening_never_draws_its_dock_again_or_changes_its_box` (the page) and
`tests.test_host.AsksAndEdit.test_a_menu_shows_in_its_own_window_and_only_owner_real_click_there_chooses` (the host);
each fails on main's code.

## Not checked

- the owner's PC; this is a 4-vCPU VM with software rendering on a shared host.
- A menu that overhangs its dock's left edge: none does in this VM's layout (a key near the screen's right edge whose
  menu is wider than the room to its right would). The fix does not depend on the side: the dock's window never takes
  the menu's box.
- How long a menu now takes to show after the right-click (one more message to the host and one draw in the menu
  window); not timed.
- A menu's text field entry (`entry_type: field`): no menu in the seed has one, and on main such a field's change was
  not sent either.
- Two monitors at different scales, tooltips inside panels and on the ask surface (issue 190's other items).

## Files

- `data/main-paint.txt`, `data/main-docks.txt`, `data/fix-paint.txt`, `data/fix-docks.txt`: one line per pair (gap,
  round, acted, ignored, qpair's timings, load). `*.host.log`: the HUD's log for each run, with every `pressed` line.
  `data/try-main-paint.txt`: the first two-round try on main.
- `data/main-rects.log`, `data/fix-rects.log`: `rectwatch.py`'s log while each menu opened.
- `data/inject.txt`: `tools/inject.sh`'s output and the HUD's log lines it read.
- `tools/qpair.py`, `tools/menusweep.sh`, `tools/menurects.sh`, `tools/inject.sh`: run on linux-host in a folder
  `tests/vm_host/pack.sh` filled (`g.sh`, `qclick.py`, `qshot.py`, `fresh.sh`), with
  `docs/evidence/click-under-tooltip/tools/rectwatch.py` beside them.
- `shots/`: the screendumps compared above.
