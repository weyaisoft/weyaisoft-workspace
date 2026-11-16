# Evidence: the Settings window after main's dock placement, grid and key spacing (final/settings)

Build: `final/settings` at the merge of main c999cbc4 (dock placement, layout grid, key spacing) into review/settings
3644abfb. The merge had no conflicts; the merged code was read for clashes: the settings window is resizable and a
column, so main's key-spacing rules (`.dock[data-orientation=row] > .row`, `.dock.tool`) do not reach its rows, and
its drag (`frame.moves_any_time`) goes through main's new drag and keep-by-thirds code.

Proven in a throwaway Windows VM on linux-host (`synhud-setfinal`, a disk fork of `synhud-win150`: 150% scaling,
text size 110%, 1280x800), removed afterwards with its folder. Nothing ran on the owner's PC. The build was packed with
`tests/vm_host/pack.sh` and put in with a fresh database by `fresh.sh`. Every picture is a QEMU screendump; every
click and drag is hardware input through QMP (`tests/vm_host/host/qclick.py`, run by `../run/cs.sh`). Edit mode was
off throughout. The agent's dock for row 6 was made by `agent:alpha` (`../run/agentjson.py`), its two asks approved
by hardware clicks. The host log of the whole run is `host.log`.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | The Settings key opens the window under the Control dock (Control on the grid, 10 cells wide) | Pass | `00-before.png`, `01-opened-by-key.png`; log `hud.settings: shown at [12, 102, 1244, 620]` (Control at `[494, 18, 768, 66]`) |
| 2 | A second press closes it | Pass | `02-closed-by-key.png`; log `pressed hud.control.settings: done` |
| 3 | Its × closes it | Pass | `03a-reopened.png`, `03-closed-by-x.png`; log `hud.settings: closed by its x` |
| 4 | Its corner grip resizes it outside edit mode, and the layout follows (wide to folding cards) | Pass | `04-resized-by-corner.png`; log `hud.settings: resized to {'width': 569, 'height': 309}` |
| 5 | Its title bar moves it outside edit mode, and it stays | Pass | `05-moved-by-title-bar.png`, `05b-moved-stays.png`; log `moved by -320,174; anchor bottom, offsets now -87,0` (kept by main's thirds rule) |
| 6 | A choice and a toggle redraw the docks: Dock shows → Icons only draws the agent's dock as its icon only; Overlay on off leaves only Control and Settings, on again brings the rest back | Pass | `06a-agent-dock.png`, `06b-look-open.png`, `06c-choice-icons-only.png`, `06d-toggle-overlay-off.png`, `07-spacing-window-open.png`; log `setting.dock_shows set: saved`, `setting.overlay_on set: saved`, `agent.alpha.dock: shown again at [930, 479, 66, 66]` |
| 7 | With the window open, the docks of keys keep main's spacing | Pass | `07-spacing-window-open.png`: Notifications, Control and Programs keys 78 device px apart (grid pitch 32 + 12 + 8 = 52 page px at 150%), Control spread over its 10 cells |
| 8 | After a restart the window is shut; opened, its kept place and size return | Pass | `08a-after-restart-shut.png`, `08b-reopened-kept-place-size.png`; log `hud.settings: shown at [83, 276, 854, 464]` (569 x 309 page px at the moved place) |

## the owner's store, upgraded on a copy

A read-only copy of `runtime/hud.db` (sqlite backup API, `mode=ro`) and `runtime/assets`, loaded with this branch's
seed (`Store.load_seed`), then deleted: `check()` returned `[]`, `kept_whole` was `{}`, and his docks' placement is
unchanged: Control `top_right -662,0` span 10, Programs `top -524,0`, Notifications `top_right -348,0`. The settings
window was added at `top_right -16,68`.

## Not checked, and why

- On the owner's own layout the settings window does not sit under Control: it is placed at a fixed `top_right -16,68`
  (decision D9 in `../README.md`), and his Control sits 662 page px in from the right, so the window opens at the
  right edge rather than lined up under Control (worked out from the records, not seen on his screen). The VM rows use the shipped layout, where Control is in the top-right grid cell.
- Motion of opening and closing: too short for a screendump (as in `../README.md`).
