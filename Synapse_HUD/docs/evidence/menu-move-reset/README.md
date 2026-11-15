# Evidence: Move to dock and Reset size do what they say (REQ-0006, REQ-0014)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-mmr`: Windows Server 2022, 1280x800 at 150% scaling,
Windows' text size 110% as on the owner's PC, WebView2 157.0.4341.60), deleted afterwards. Nothing ran on the owner's PC.
Every picture is a QEMU screendump. Every entry chosen was chosen by a hardware click through QEMU's USB tablet
(`tests/vm_host/host/qclick.py`); the right-clicks that open a menu came from inside the guest (opening a menu acts
for no one). Fresh database: the Programs dock filled itself with Snipping Tool and Paint after T3 Code. `host.log` is
the guest's runtime/host.log for the whole run.

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| Move to dock shows the dock the button is in, as the approved mockup has it | Pass | `01-paint-menu.png`: "Move to dock  Programs ›" |
| Its list offers every other dock, not the button's own | Pass | `02-move-to-dock-list.png`: Notifications, Control |
| Picking a dock moves the button there | Pass | `03-paint-in-control.png`; `host.log`: `chose menu.button.move (hud.control) for hud.programs.paint: done` |
| The moved button works there | Pass | `04-paint-starts-from-control.png`: pressed in Control, Paint starts (`pressed hud.programs.paint: running`) |
| the owner's case: T3 Code moved into Control leaves Programs empty, and an empty dock hides | Pass | `08-programs-empty-hidden.png` (Snipping Tool removed with Remove from dock first) |
| From Control, the list still offers the empty, hidden Programs dock | Pass | `09-t3code-in-control-menu.png` ("Move to dock  Control ›"), `10-list-offers-hidden-programs.png`: Notifications, Programs |
| Moving T3 Code there shows Programs again | Pass | `11-programs-shown-again.png`; `host.log`: `chose menu.button.move (hud.programs) ...: done`, `hud.programs: shown again` |
| Reset size returns a resized dock to fit | Pass | `13-programs-resized.png` (corner dragged: `resized to {'width': 291, 'height': 76}`), `14-dock-menu-reset.png`, `15-programs-reset-to-fit.png` (the same fitted box as `12-edit-mode-fitted.png`, before the drag) |
| A locked dock keeps its size | Pass | `host.log`: `chose menu.dock.reset for hud.programs: failed Programs is locked: unlock it to reset its size` |
| Remove from dock, Lock size and place | Pass | `host.log` (`menu.button.remove ... done`); `16-show-as-unchanged-and-locked.png` (toggle on, lock in the title bar) |
| Show as (button and dock), Opacity | Not working, before this change too | `16-...png`: Show as still Icon after a real click on Label. The host acts only on toggle and behaviour entries; a choice or slider entry sends nothing it handles (base branch 303b901 the same). Reported for triage, not fixed here. |

## Not exercised

- An agent reaching these behaviours (covered by `tests/test_host.py`: it waits for the owner's Approve).
- the owner's own database and monitors.
