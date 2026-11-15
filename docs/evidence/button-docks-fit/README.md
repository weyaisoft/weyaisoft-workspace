# Evidence: docks of buttons fit their buttons, and app icons are sharp at 150% (vmcheck/button-docks-fit)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-fit`: Windows Server 2022, 1280x800, WebView2
157.0.4341.60, pywebview 6.2.1), deleted afterwards. Nothing ran on the owner's PC. Display at 150% (LogPixels 144, after
a reboot; `monitor dpi 144 (150%)`) with Windows' text size at 110%, as on the owner's PC. Every picture is a QEMU
screendump. Every click, hover, right-click and drag is hardware input through QEMU's USB tablet
(`tests/vm_host/host/qclick.py`); the menu was scrolled with hardware wheel steps sent the same way through QMP. Window
rects are device pixels from `tests/vm_host/rects.py`, cursor shapes from `tests/vm_host/cursor.py`. `host.log` is the
guest's `runtime/host.log` for the whole run (guest clock); it has no tracebacks.

## The database "from before"

One database throughout, as the owner's would be:

1. main (449a9bbb), fresh database. Paint, WordPad and Notepad were opened through Win+R first; the fill added
   Snipping Tool, Paint, WordPad and Notepad after T3 Code (log `hud.programs.fill: done`). Icons taken at 32x32.
   T3 Code's path held a copy of Character Map, so its icon is Character Map's.
2. HUD stopped; Programs given a kept size: `sizing {mode: resizable, size 260x92}`. On main this shows the fault:
   the dock is 390x138 device px with its buttons in the top left and empty space (`01`), and a resize corner in
   edit mode (`02`).
3. The same `runtime/` kept, the build replaced: fix/button-docks-fit (82be8ff6), then this branch's fix (0b4e54c9).
   The new shipped records loaded into the old database (kind.dock's `resizable` default, the `hud.programs.icons`
   behaviour); Programs' kept size stayed in the database until Reset size.

## Results

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | With the kept 260x92, the dock draws exactly around its 5 buttons, edit mode off | Pass | `04`: `hud.programs: [493, 638, 294, 66]`, the same box a fresh database gets on main (`shown at [493, 638, 294, 66]`); on 82be8ff6 too (`03`) |
| 1 | Edit mode on: around its buttons, the title bar 200 wide | Pass | `05`: `[490, 590, 300, 114]` (300 device px = 200 page px, `bar_min_width`; the buttons need 196) |
| 1 | No resize corner | Pass | `05`, `06`: no grip drawn; the cursor at the corner is `arrow`, at the bar `size-all (move)` |
| 1 | A corner drag does nothing | Pass | Dragged (787,701) to (600,640) and to (900,730): rect stays `[490, 590, 300, 114]`, no `resized` line, the setting unchanged. The drag leaves a text selection (`07`): see triage |
| 2 | Icons sharp at 150% | Pass after a fix | `08`: Programs zoomed 3x on main, 82be8ff6 and 0b4e54c9; see below |
| 2 | Icons taken at 64 px, smaller ones taken again at start | Pass | First start of 82be8ff6 on the old database: `hud.programs.icons: done {'icons': 5}`, all five 32x32 -> 64x64; later starts `{'icons': 0}` |
| 3 | Moving the dock in edit mode | Pass | Bar dragged by -200,-200: `[290, 390, 300, 114]` (`09`), log `moved by -200,-200; ... offsets now -133,-157`; edit mode off `[293, 438, 294, 66]` (`10`) |
| 3 | Move to dock, and back | Pass | `11` list, `12` Paint in Control (Programs refits to 4: `[321, 438, 237, 66]`), `13`, `14` back: `[293, 438, 294, 66]`; log `chose menu.button.move (hud.control) ... done`, then `(hud.programs) ... done` |
| 3 | Reset size | Pass | `15`, `16`: log `chose menu.dock.reset for hud.programs: done`; the kept `sizing` is gone from the database; the dock stays `[293, 438, 294, 66]` off and `[290, 390, 300, 114]` in edit mode |

## Found and fixed: the icons were blurred by a half-pixel shift, not by their size

On 82be8ff6 the 64 px icons looked no sharper than main's 32 px ones (`08`, first two rows). The 64 px files
themselves are sharp (pulled from the guest).

Measured on Paint's icon (27x27 device px), against the 64 px file shrunk cleanly to 27 px (mean colour difference on
its opaque pixels; detail = mean Laplacian, the clean shrink has 45.9):

| Build | Difference | Detail |
| --- | --- | --- |
| main 449a9bbb (32 px) | 19.1 | 28.0 |
| 82be8ff6 (64 px) | 15.7 | 34.8 |
| 0b4e54c9 (64 px, whole device pixels) | 4.9 | 47.8 |

Cause: the host tells the page where the dock sits in whole page px (`place.frame`). Programs at x 493 device px was
told 329 page px (493.5 device px); the page pads by that and shifts its box back with `translate(-329px)`
(`hud.js`), so every image was drawn half a device pixel off, across two pixels. Vector icons, text and edges look the
same either way, which is why only the app icons were soft. Tested on its own in the VM's headless Edge at 150%
(`17`, rows top to bottom): a 1:1 icon with no shift, padded 329 and shifted -329, padded 329 and shifted by whole
device pixels, padded 328 and shifted -328. Differences from the source: 0.00, 13.25, 0.00, 0.00.

Fix (0b4e54c9): the page is told the dock's exact place (a whole number of device pixels, 328.67 page px here), and
`hud.js` shifts by whole device pixels. Regression test: `tests/test_host.py`
`test_the_page_draws_the_dock_on_whole_device_pixels` (fails without the fix: `(493.5, 637.5) != (493, 638)`).

Tried first and reverted (a6ec8477, reverted by 5f1ebeb3): redrawing each icon in the page at its device-pixel size.
In the VM it gave almost nothing (difference 15.0, detail 36.2), because the shift was the cause. With the shift
fixed the browser's own shrink of the 64 px file is as sharp as a clean shrink, so the redraw is not needed.

Synapse_Overlay was compared by its code only (not installed or run): it takes icons at 32 px (`apps.py` `ICON_PX =
32`) and draws them at `1.6em` (`panel.html` `.it img.sl`, "about 22 CSS px", so near 1:1 at 150%). The HUD draws them
at 18 page px (`style.dock` `d-icon`), 27 device px at 150%, so it shrinks whatever it takes.

## Not exercised

- 100% and 125%: the fix changes where every dock is told it sits at any scale (exact rather than rounded); at 150%
  every dock was checked to sit at the same rects as before. At 125% the old rounding was off by up to 0.6 device px,
  so icons there should be sharper too; not measured.
- the owner's own database and his real T3 Code exe's icon.
- A second monitor.

## Triage

- A drag across a dock's body leaves its title and buttons selected (`07`). The page has no `user-select: none`
  (Synapse_Overlay sets it on its panel, `panel.html:28`, with `user-select: text` on its fields). It is older than
  this change and happens on any dock wherever there is no grip; on this branch the old grip's corner is now dock body.
