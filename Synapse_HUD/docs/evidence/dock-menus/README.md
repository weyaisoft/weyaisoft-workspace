# Dock menus as Synapse_Overlay's: VM proof (hud/dock-menus)

Checked against [dock-menus.md](../../reference/overlay-buttons/dock-menus.md). Every new entry was used with a real
click; both programs' menus were pictured in the same VM, one program running at a time.

## How it was taken

- One Windows VM, `synhud-dockmenus`, forked from the stopped base `synhud-win150` with `tests/vm_host/host/fork.sh`:
  1280x800 at 150% with Windows' text size 110%. Removed afterwards with its folder on linux-host.
- HUD: this branch at `ce827420`, packed with `git archive`, fresh database, started with
  `scripts/hud_service.py start` (the base lacked newer packages, so the README's `g.sh run pip` ran first). It filled
  its Programs dock at the first start (Snipping Tool, Paint, Notepad, as `host.log` shows).
- Overlay: `D:\Projects\Synapse_Overlay` at `885a329`, packed with `git archive` with no change to any file, its own
  `.venv` from its `requirements.txt`, started with its own `scripts/overlay_service.py start`. Its default layout has
  no dock of the owner's, so one was made with its Docks key's "Dock of most used apps" (`raw/ov-02-docks.png`).
- Pictures are QEMU screendumps (both programs keep their windows out of in-guest capture). Every click and key was
  hardware input through QEMU's tablet and keyboard (`qclick.py`), which the HUD counts as the owner's own.
- `host.log` is the HUD's log from the run (no token lines).

## Each entry, used

| # | Entry | What was done | Result | Picture |
|---|---|---|---|---|
| 1 | The dock's ⋯ | Edit on, ⋯ on Programs | Dock section: Show as, Add an app, Browse for an app, Rename, Fill with most used, Remove this dock, Close this dock; then Opacity, Clicks pass through, Reset | `raw/hud-03-programs-menu.png` |
| 2 | Rename | Pointer onto the field, click, Ctrl+A, typed "Work", clicked the check icon | Title bar, menu title and Docks list read "Work"; the keyboard went back to Notepad (`put away with a field; foreground given back True`) | `raw/hud-04-rename-typed.png`, `raw/hud-05-renamed.png`, `raw/hud-17-docks-list.png` |
| 3 | Add an app | Clicked Add an app | The Start menu's apps listed (the same list the overlay shows) | `raw/hud-06-add-list.png` |
| 4 | Its search | Clicked the search field, typed "char" | Only Character Map left; the menu shrank and moved to fit | `raw/hud-07-search.png` |
| 5 | Pick an app | Clicked Character Map | Added at the dock's end with its own icon; not started | `raw/hud-08-added.png` |
| 6 | Browse for an app | Clicked it; typed `C:\Windows\write.exe` in the dialog, Enter | Windows' dialog "Add a program to the dock", "Programs and shortcuts (*.exe;*.lnk)", above the docks; WordPad added at the end | `raw/hud-10-browse-dialog.png`, `raw/hud-11-browsed.png` |
| 7 | Fill with most used | Clicked it | The menu stayed open; its note line read "Your most used apps are all on this dock already" (Windows' record held only apps on the dock) | `raw/hud-13-fill-working.png`, `raw/hud-14-fill-said.png` |
| 8 | Lock | Padlock on, ⋯ | Only Show as, Rename and Close this dock in the Dock section; no Reset | `raw/hud-15-locked-menu.png` |
| 9 | Close this dock | Clicked it on the locked dock | The dock closed; the Docks list showed "Work" with Open, and Open brought it back | `raw/hud-17-docks-list.png` |
| 10 | Remove this dock | Padlock off, first click | The line read "Click again to remove it" in the warning look | `raw/hud-19-remove-armed.png` |
| 11 | Remove this dock | Second click | The dock and its keys were gone | `raw/hud-20-removed.png` |
| 12 | Panels' ⋯ | Settings window's ⋯ | Opacity, Clicks pass through, Reset (Show as left out) | `raw/hud-24-settings-menu.png` |
| 13 | Control and Notifications ⋯ | Each dock's ⋯ | Unchanged: Control has Show as, Opacity, Reset; Notifications Show as, Opacity, Clicks pass through, Reset | `raw/hud-21-control-menu.png`, `raw/hud-22-notifications-menu.png` |

## Side by side

HUD on the left, the overlay on the right, cut at 1:1 from the screendumps (`tools/pairs.py raw .`):

- A dock's ⋯ menu: `dock-menu-hud-left-overlay-right.png`
- Add an app's list: `add-an-app-hud-left-overlay-right.png`
- The Control dock's ⋯: `control-menu-hud-left-overlay-right.png`
- The Settings window's ⋯: `settings-menu-hud-left-overlay-right.png`

What differs, and why:

- The overlay draws a dock's actions as one row of icons named by tooltips; the HUD draws each entry as a labelled
  line, as every HUD menu does (the approved REQ-0014 menu).
- Browse is the overlay's folder icon inside the open app list; in the HUD it is its own line under Add an app.
- Rename in the overlay turns into a field when clicked and saves on Enter, Tab or leaving it; in the HUD the field is
  always shown with a check icon that saves (decision settings-window: keys on a dock act as nobody).
- The HUD's docks keep Show as in their Dock section (REQ-0004, REQ-0014); the Control dock leaves out Clicks pass
  through (decision dock-controls).
- The overlay's Notifications ⋯ was covered by its new Programs 1 dock in this VM, so it was not pictured; its menu is
  `menus.json` "bell" (Opacity, Clicks pass through, Reset), the same as its Control menu.

## Not exercised here

- Fill adding apps: this fork's UserAssist record held only apps already on the dock, so only the "all on this dock
  already" answer showed; adding is covered by `tests.test_apps.DockMenuTests`.
- A file Browse refuses (a console program, a document), and an app gone from the Start menu between listing and
  picking: covered by the same tests, not clicked.
- A dock made from the empty dock template: no way to make one in the HUD yet (the Docks menu has no New dock).
- Agents: the menu entries need the dock their menu was opened for, so an agent's `act` on them fails; not tried.
