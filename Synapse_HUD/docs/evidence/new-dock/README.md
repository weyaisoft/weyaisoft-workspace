# New dock and the empty dock's + key: VM proof (hud/new-dock)

Checked against [docks.md](../../reference/overlay-buttons/docks.md), [dock-menu.md](../../reference/overlay-buttons/dock-menu.md)
and [edit.md](../../reference/overlay-buttons/edit.md). Every step was a real click in one VM; both programs ran there
one at a time.

## How it was taken

- One Windows VM, `synhud-newdock`, forked from the stopped base `synhud-win150` with `tests/vm_host/host/fork.sh`
  (1280x800 at 150%, Windows' text size 110%). Removed afterwards with its folder on linux-host.
- HUD: this branch at `3f9b5fc2`, packed with `git archive`, fresh database, started with `scripts/hud_service.py
  start` after the README's `g.sh run pip` (the base lacked newer packages).
- Overlay: `D:\Projects\Synapse_Overlay` at `885a329`, packed with `git archive` with no change to any file, its own
  `.venv` from its `requirements.txt`, started with its own `scripts/overlay_service.py start` once the HUD was stopped.
- Pictures are QEMU screendumps. Every click and key was hardware input through QEMU's tablet and keyboard
  (`qclick.py`, `qtype.py`), which the HUD counts as the owner's own.
- `host.log` is the HUD's log from the run (no token lines).

## Each step

| # | Step | HUD | Overlay | Pictures |
|---|---|---|---|---|
| 1 | Docks key | Docks menu: New dock (Empty dock, Dock of most used apps, Scripts dock "Scripts run hidden", each Make), then Your docks | The same three lines, each with a + | `raw/hud-01-docks-menu.png`, `raw/ov-01-docks-menu.png` |
| 2 | Empty dock, Make | "Programs 1" made; the menu stayed open and listed it | "Programs 1" made, listed with "No apps" | `raw/hud-02-made-empty.png`, `raw/ov-02-made-empty.png` |
| 3 | Dock of most used apps, Make | "Programs 2" made and filled itself: Snipping Tool, Notepad, Paint (all this fork's record holds) | "Programs 2", the same three apps | `host.log` 02:02:32, `raw/hud-05-docks-made.png`, `raw/ov-04-made-scripts.png` |
| 4 | Scripts dock, Make | "Scripts 1" made | "Scripts 1" made | `raw/hud-04-made-scripts.png`, `raw/ov-04-made-scripts.png` |
| 5 | The docks out of edit mode | Programs 1 and Scripts 1 each one + key; stacked above Programs | Each empty dock one + key; stacked from the top-left corner | `raw/hud-05-docks-made.png`, `raw/ov-05-docks-made.png` |
| 6 | + out of edit mode | Edit mode on (`+ turned edit mode on` in `host.log`), Programs 1's menu open at Add an app; the + reads "Close the app picker" | Edit mode on, its menu open with the app list | `raw/hud-06-plus-out-of-edit.png`, `raw/ov-06-plus-out-of-edit.png` |
| 7 | + while the list is open | The list shut, the menu stayed; the + reads "Add an app" | Not pressable: the list opens in the dock's own window over its +; the menu's Add entry reads "Close the app picker" | `raw/hud-07-plus-closes-picker.png`, `raw/ov-08-plus-in-edit.png` |
| 8 | + in edit mode | Add an app opened at once | Scripts 1's + opened its menu and list | `raw/hud-08-plus-in-edit.png`, `raw/ov-08-plus-in-edit.png` |
| 9 | Pick an app (HUD) | Calculator added; the dock is its key now | | `raw/hud-09-added-calculator.png` |
| 10 | Scripts 1's Browse for a script (HUD) | Windows' dialog "Add a script to the dock", "Scripts (*.ps1;*.bat;*.cmd;*.py)"; `C:\scripts\stamp.ps1` typed and opened: a key with PowerShell's icon | | `raw/hud-10-scripts-menu.png`, `raw/hud-11-browse-dialog.png`, `raw/hud-12-script-added.png` |
| 11 | The script key, out of edit mode (HUD) | It ran hidden: `C:\scripts\ran.txt` written 02:05:33 (VM time), a second after the press at 02:05:32 (`host.log`); no window | | `raw/hud-14-script-pressed.png` |
| 12 | Emptied again (HUD) | Calculator removed from Programs 1: its + is back | | `raw/hud-17-emptied.png` |
| 13 | Locked empty dock | Padlock on, edit off: a blank key, tooltip "Locked and empty: unlock it with the padlock in edit mode to add apps"; a press on it did nothing (no `+` line in `host.log`, edit mode stayed off) | Padlock on Scripts 1, edit off: a blank key with the same tooltip | `raw/hud-20-locked-blank-hover.png`, `raw/ov-10-edit-off.png`, `raw/ov-11-locked-hover.png` |

## Side by side

HUD on the left, the overlay on the right (`tools/pairs.py raw .`):

- The Docks menu: `docks-menu-hud-left-overlay-right.png`
- The three docks made: `three-docks-made-hud-left-overlay-right.png`
- + out of edit mode: `plus-out-of-edit-mode-hud-left-overlay-right.png`
- + in edit mode: `plus-in-edit-mode-hud-left-overlay-right.png`
- A locked empty dock: `locked-empty-dock-hud-left-overlay-right.png`

What differs, and why:

- The HUD's Docks menu is a menu in the menu window (decision theme-picker), its lines ending in a word as its Your
  docks lines do (Open, Close; here Make); the overlay's is a framed panel with a + per line. The Docks key's own
  Button section follows, as before this branch.
- Where new docks go: the HUD puts each above the last one made (Programs for the first), 40 page px apart; the
  overlay stacks the owner's docks from its dock edge setting (top, left by default) one slot (96 px) apart. Both stack.
- The overlay's + has a dashed inner frame; the HUD's is a key in the button style's normal look.
- The overlay's app list opens in the dock's own window and covers its +, so its "close" press could not be made there;
  the HUD's list is in the menu window and the + stays in reach.
- Your docks: the overlay says "No apps" / "3 apps" and "No docks yet: make one above."; the HUD does not (listed as
  not built in docks.md).

## Not exercised here

- An agent's dock_new: asked and made in `tests.test_new_dock.DockNew` (the ask's words, Approve, refusal of a scripts
  dock), not through the VM's tool server.
- The fill's "Loading your most used apps…" note on the new dock's menu: the fill finished before its menu was opened.
- Browse refusing a file that is not a script: the dialog's filter offers only scripts; the refusal is in
  `tests.test_new_dock.MakeLines.test_scripts_dock_makes_a_scripts_dock_whose_browse_takes_a_script`.
- A fourth new dock reaches the top docks: Programs 3 sat under the Control dock, its title bar hidden behind it until
  it was raised (`raw/hud-17-emptied.png`). Listed for triage.
