# Program buttons: parity with Synapse_Overlay (fix/program-buttons)

Proof run on 15 November 2026 in a disk fork of `synhud-win150` (`synhud-progbtn`: Windows Server 2022 at 150%
scaling, text size 110) on linux-host, build 3f7b6006 (rows 1 to 11 on eff54dd1, which differs only in program.close's
input schema). Every click is a hardware click on QEMU's USB tablet (`tests/vm_host/host/qclick.py`); every picture
is a QEMU screendump (ground truth). The Programs dock was filled at first start by the Most used fill from
`template.program_button` (Snipping Tool, Paint, Notepad after T3 Code), so these are the buttons the owner's fill makes.
T3 Code is not installed in the VM, so its button stays idle. The fork was removed afterwards (`cua sb rm -f`).

Overlay source read: Synapse_Overlay `synapse_overlay/menus.json`, `docks.py`, `foreground.py`, `host/panel.html`.

## The overlay's slot menu, and what the HUD now does

| Entry (overlay order, menus.json:152-165) | Idle | Open or starting | Out of edit mode | Locked dock | Overlay code | HUD record |
|---|---|---|---|---|---|---|
| Start | shown | hidden | shown | shown | panel.html:3240-3242 (Start only while not open), docks.py:366 | `menu.run`: `states: [idle]` |
| Bring to front | hidden | shown | shown | shown | panel.html:3231, 3242; docks.py:368 | `menu.front`: `states: [open]` |
| Close (close warning) | hidden | shown | shown | shown | panel.html:3231, 3242; menus.json:248-255 | `menu.close`: `states: [open]`, `confirm` warning |
| Restart | hidden | shown | shown | shown | panel.html:3231, 3242; docks.py:368 | `menu.restart`: `states: [open]` |
| Move left | shown | shown | hidden | hidden | panel.html:1314, 3232, 3235; docks.py:366-367 (not first) | `menu.left`: `edit_only`, `unlocked_only`, `not_at: first` |
| Move right | shown | shown | hidden | hidden | as Move left (not last) | `menu.right`: `edit_only`, `unlocked_only`, `not_at: last` |
| Remove from the dock | shown | shown | hidden | hidden | panel.html:3232, 3235; docks.py:366 | `menu.remove` (new): `edit_only`, `unlocked_only` |
| Behaviour | shown | shown | hidden | hidden | panel.html:3232-3237; docks.py:370-374 | `menu.start` (a toggle, see below): `edit_only`, `unlocked_only` |
| Layout | shown | shown | hidden | hidden | panel.html:3236; docks.py:370-374 | not ported (see below) |

"Starting" counts as open in the overlay (panel.html:3240: `open` or `running`); the HUD shows the button open while
program.start is still running the program it started (`programs.py` `Programs.states`).

Open state (docks.py:410-441, `SCAN_S` 2 s at docks.py:95; foreground.py:119 `windowed`): open while a process runs
the program with a window the owner sees, however it was started; idle once that ends. HUD: `Programs.states`
(programs.py:330) from one look at the processes and windows; the host looks every `program.scan_s` (2 s, the
behaviour kind's default) and at once after a press or menu entry runs (host.py:463-495).

Click on an open program (docks.py:753-757, foreground.py:151): brought to the front, not started again. HUD:
program.start's existing open check.

Close (docks.py:777-786, foreground.py:138): WM_CLOSE to the program's windows, never a kill; Cancel sends nothing
(panel.html:3297-3298). HUD: the warning comes from the entry's `confirm` record (draw.js:287, hud.js:117), Close runs
program.close.

## Rows

| # | Row | Result | Picture |
|---|---|---|---|
| 1 | A program opened outside the HUD shows open; others idle | pass: Notepad (started by the fork's set-up script) has the open ring and tint; Snipping Tool, Paint and T3 Code are plain | 01-open-however-started.png |
| 2 | Right-click, idle, out of edit mode | pass: Paint offers Start only, then the HUD's Move to dock and Show as | 02-menu-idle.png |
| 3 | Right-click, open, out of edit mode | pass: Notepad offers Bring to front, Close, Restart, with the Open chip | 03-menu-open.png |
| 4 | Right-click, idle, edit mode | pass: Paint: Start, Move left, Move right, Remove from the dock, Start in the background | 04-edit-menu-idle.png |
| 5 | Right-click, open, edit mode | pass: Notepad (last on the dock): Bring to front, Close, Restart, Move left (no Move right), Remove from the dock, Start in the background | 05-edit-menu-open.png |
| 6 | Right-click, idle, locked dock (edit mode) | pass: Paint: Start only (then Show as) | 06-locked-menu-idle.png |
| 7 | Right-click, open, locked dock (edit mode) | pass: Notepad: Bring to front, Close, Restart (then Show as) | 07-locked-menu-open.png |
| 8 | A program idle, then started from its button and shown open | pass: Paint idle and not running; one click starts it and its button shows open ("Paint, open") | 08-paint-idle.png, 09-paint-started-open.png |
| 9 | Clicking an open program brings it to the front | pass: Notepad put in front of Paint; a click on Paint's button brings Paint to the front, run `done` (brought forward), no second Paint started | 10-notepad-in-front.png, 11-paint-brought-to-front.png |
| 10 | Close shows the close warning | pass: "Close Notepad?", "Unsaved work will still ask before it closes.", Close and Cancel; nothing runs yet | 12-close-warning.png |
| 11 | Cancel runs nothing | pass: menu shut, Notepad still running (1 process) | 13-cancel-runs-nothing.png |
| 12 | Close closes the program and the button goes idle | pass: Notepad gone (0 processes), its button idle | 14-closed-and-idle.png |
| 13 | Close asks, never kills | pass: Notepad started from its button, text typed, Close: Notepad's own "save changes?" prompt shows and the process stays | 15-unsaved-work-asks.png |

Row 12 first failed on eff54dd1: program.close refused the fill-made button's inputs (the fill writes the program's
folder and arguments into every behaviour). Fixed in 3f7b6006; rows 10 to 13 were run again on it from a fresh
database.

## Not shown here

- The menu while a program is still starting: Paint's window was up before the first screendump. Covered by
  `tests/test_behaviours.py` (`test_a_program_is_open_while_it_has_a_window_however_started_and_while_it_is_starting`).
- A script's close words (menus.json:252) and a script's Bring to front being left out (docks.py:368): the HUD has no
  scripts dock yet.
