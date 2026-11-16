# Evidence: the Settings window opens under the Control dock wherever it is (fix/settings-under-control)

Synapse_Overlay opens its settings panel below the control dock, above it when the dock is in a bottom corner
(`cog.py:9-14`; `layouts/desk.json` settings-window in the cog group's corner, row 1). The HUD's window had a fixed
place, `top_right -16,68`, which is under Control only where Control ships; on the owner's PC Control sits at
`top_right -662,0`, so the window would have opened at the screen's right edge.

Now `hud.settings` ships `placement.beside {dock: hud.control, gap: 8, direction: column}`: below Control, above it
when Control's anchor is at the bottom, lined up with Control's anchored edge (right, left or middle), 8 page px
apart (the layout grid's gap, which puts it at the overlay's 12,64 under the shipped Control). Moved by the owner, the
window leaves Control and keeps his place.

Proven in a throwaway Windows VM on linux-host (`synhud-setunder`, a disk fork of `synhud-win150`: 150% scaling, text
size 110%, 1280x800 with a 740 px high work area), removed afterwards with its folder. Nothing ran on the owner's PC.
Build: this branch at 4388252f, packed with `tests/vm_host/pack.sh` and put in with a fresh database by `fresh.sh`.
Every picture is a QEMU screendump; every click and drag is hardware input through QMP (`qclick.py`, run by
`../run/cs.sh`). Rects are device px from `tests/vm_host/rects.py` and the HUD log (`host.log`, the guest's clock).
At 150% the 8 page px gap is 12 device px.

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Control in its shipped place (top-right grid cell): the Settings key opens the window under it, right edges lined up | Pass | `00-fresh.png`, `01-shipped-open.png`; Control `[494, 18, 768, 66]`, log `hud.settings: shown at [18, 96, 1244, 626]` (right edge 1262 = Control's; top 96 = 18 + 66 + 12) |
| 1b | Resized narrower by its corner, it keeps its right edge on Control's (size is the window's own; place follows Control) | Pass | `02-shipped-narrowed.png`; log `resized to {'width': 536, 'height': 271}`, rect `[458, 96, 804, 406]` (right edge 1262) |
| 2 | Edit on, Control dragged left by its title bar, edit off: the Settings key opens the window under Control's new place | Pass | `04-edit-on.png`, `05-control-dragged-left.png`, `06-edit-off.png`, `07-moved-open.png`; log `hud.control: moved by -420,0; anchor top, offsets now -121,44`, Control row `[74, 66, 768, 66]`, `hud.settings: shown again at [56, 144, 804, 406]`: Control's anchor is now top (the middle third), so the window is centred under it (both centres at x 458), top 144 = 66 + 66 + 12 |
| 3 | Edit on, Control dragged to the bottom-right corner, edit off: the Settings key opens the window above Control | Pass | `09-edit-on.png`, `10-control-to-bottom-right.png`, `11-edit-off.png`, `12-bottom-open.png`; log `moved by 438,608; anchor bottom_right, offsets now 0,0`, Control `[512, 674, 768, 66]`, `hud.settings: shown again at [476, 256, 804, 406]`: bottom 662 = 674 - 12, right edges both 1280 |

## the owner's store, upgraded on a copy

A read-only copy of `runtime/hud.db` (sqlite backup API, `mode=ro`), loaded with this branch's seed
(`Store.load_seed`), then deleted: `check()` returned `[]`, `merged` `[]`, `kept_whole` `{}`. His docks' placement is
unchanged: Control `top_right -662,0`, Notifications `top_right -348,0`, Programs `top -524,0`. His store had no
settings window yet; it was added with `{anchor: top_right, beside: {dock: hud.control, gap: 8, direction: column},
offset_x: 0, offset_y: 0}`.

## Not checked, and why

- the owner's own screen: the window under his Control at `top_right -662,0` is worked out from the records and the
  regression test (`tests/test_settings.py`, Control at that placement), not seen on his PC.
- A Control dropped in a left third (left edges lined up) and a drop of the window itself leaving Control are covered
  by the regression test only, not by a VM row.
- Opening and closing motion: too short for a screendump (as in `../README.md`).
