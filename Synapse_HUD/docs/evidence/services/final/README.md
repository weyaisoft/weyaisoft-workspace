# Services after merging main: one opened-panel mechanism (final/services)

Where: a disk fork (`synhud-svcfinal`) of the base VM `synhud-win150` on linux-host: Windows at 150% with text size
110, a fresh database, the build of `final/services` packed by `tests/vm_host/pack.sh` with the VM test services of
`tests/vm_host/services/make.py` (`demo` is a Python one-liner listening on 127.0.0.1:8761 in the fork's venv). Every
click and drag is a hardware click through QEMU's USB tablet (`qclick.py`, so it counts as the owner's own); every picture
is a QEMU screendump (what is really on screen). `host.log` is the HUD's log for the run. The fork and its folder were
removed afterwards.

What changed: Services now uses main's opened-panel mechanism (Settings'): `show.when opened`, the open capability's
`mode toggle`, `frame.moves_any_time` (Services' own `frame.move_any_time` removed) and `picks.unless
"show.when=opened"` (Services' own `picks.except` removed). The panel is placed as Synapse_Overlay's: at the settings
panel's place under the Control dock (`placement.beside` hud.control, direction column, gap 8), stepped 4 x 32 px in
from it (`control.py` STEP; Services is the 4th menu).

| # | Row | Result | Evidence |
|---|---|---|---|
| 1 | The Services key opens the panel | Pass | 01; log `pressed hud.control.services: done`, `hud.services: shown at [425, 206, 645, 534]` |
| 2 | A second press shuts it | Pass | 02 |
| 3 | Its x shuts it | Pass | 03, 04; log `hud.services: closed by its x` |
| 4 | It sits where the overlay's would | Pass | 01: Control's window is [494, 18, 768, 66], right edge 1262; the panel's right edge is 425 + 645 = 1070 = 1262 - 128 x 1.5. Its top would be 84 + 8 x 1.5 + 128 x 1.5 = 288; the panel is 534 tall and the work area ends at 740, so it is pushed up to 206 to fit, as before |
| 5 | Moves by its title bar outside edit mode | Pass | 09 (edit mode off); log `hud.services: moved by -200,-110` |
| 6 | Resizes by its corner outside edit mode | Pass | 10; log `hud.services: resized to {'width': 363, 'height': 255}`; the list scrolls |
| 7 | Enable runs at once | Pass | 11: `demo` Enabled, running (pid 7664); log `enable demo: done` |
| 8 | Disable asks; Refuse does nothing | Pass | 12, 13: still running (pid 7664); log `refused by the owner's click`, `the owner's run cancelled` |
| 9 | Disable, Approve: stopped | Pass | 14: Disabled, stopped; guest process list: 7664 gone |
| 10 | Restart asks; Approve: stopped and started again | Pass | 15, 16, 17: pid 88 then pid 4456; process list: 88 gone, 4456 alive with no window, a child of the HUD |
| 11 | Restart, Refuse: nothing happens | Pass | 18, 19: still pid 4456; log `refused by the owner's click`, `the owner's run cancelled` |
| 12 | Settings still opens under Control | Pass | 05; log `hud.settings: shown at [18, 96, 1244, 626]`: right edge 1262 = Control's, top 96 = Control's bottom 84 + 8 x 1.5 |
| 13 | Both panels open together | Pass | 06: Settings opened, then Services; both shown. Services was shown before, so showing it again keeps its place in the stacking order, under Settings, as Synapse_Overlay's host does (host.py "Stacking": only a first show or a press brings a part to the front) |
| 14 | The Docks list leaves both panels out | Pass | 07: Notifications, Programs and the two VM test docks; no Settings, no Services |
| 15 | Move to dock leaves both panels out | Pass | 08 |

Note on 16 to 17: the Restart ask is taller than the Disable ask, so the click meant as Refuse on the first Restart
ask landed on its Approve; that ask was approved (17). The next Restart ask was refused at its own Refuse (19).
