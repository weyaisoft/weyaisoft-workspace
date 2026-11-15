# Evidence: docks follow a live display scaling change (fix/follow-scale)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-follow`, a disk fork of `synhud-win150`: Windows Server
2022, 1280x800, 150% with Windows' text size 110%), deleted afterwards. Nothing ran on the owner's PC. Every picture is a
QEMU screendump. Scaling was changed while the HUD ran with the guest step `scale` (`SystemParametersInfo` 0x9F, as
Settings does; `monitor dpi` read back after each change). Window rects are device pixels from `tests/vm_host/rects.py`.
Clicks are hardware clicks through QEMU's USB tablet (`tests/vm_host/host/qclick.py`).

## Cause

the owner changed his resolution and Windows moved his scaling from 150% to 175%; his host.log then said
`hud.programs: the page draws at 1.5 device px per page px, the window's scale is 1.75` and the docks stayed at their
150% size. Each dock page's WebView2 scale is pinned to its window's DPI with WebView2's own tracking off
(`pin_scale`), and it was set again only from `fit()`, which runs only when the page sends a drawn message for another
reason. Nothing reacted to the display changing, and nothing made the page draw again after its scale changed.

## What Synapse_Overlay does

Its service reads the monitors (work area and DPI of each) every tick and, when they differ from the last look, draws
every part again for its monitor's new work area and DPI: `synapse_overlay/main.py` run loop ("A resolution, scaling
or screen change while it runs: drawn again to fit", `hub.monitors_changed(found)`), `synapse_overlay/hub.py`
`Hub.monitors_changed` (`set_monitors`, then `redraw_all`). Its page also lays itself out again on a scale change
(`synapse_overlay/host/panel.html` `window.addEventListener("resize", sizeView)`, "Moved to a monitor of another
scale"). Its WebView2 is not pinned, so it needs nothing more.

## Fix

- `synapse_hud/host/host.py`: `Host.watch_display()` runs every host tick. When the monitors (`win32.monitors()`) or a
  window's DPI (`win32.scale`) changed since the last look, every dock (and the ask surface) is pinned to its window's
  new scale (`Window.rescale` -> `follow_scale`) and handed its model again even if unchanged, so it draws and its
  drawn message places it at the new size. One log line names the change.
- `synapse_hud/pages/hud.js`: the page draws again when its `devicePixelRatio` changes (a `(resolution: Ndppx)` media
  query), so its drawn message carries the new ratio and the dock is placed on whole device pixels at that scale.

## Results

| # | Build | Check | Result | Evidence |
|---|---|---|---|---|
| 1 | fix | Live 150% -> 125% | Pass: redrawn at once, same rects as a fresh start at 125% | `01` -> `02`; `03` fresh |
| 2 | fix | Live 125% -> 100% | Pass: same rects as a fresh start at 100% | `04`; `05` fresh |
| 3 | fix | Live 100% -> 125% | Pass: same rects as `03` | `06` |
| 4 | fix | Hardware click on Edit after the change (on, then off) | Pass: `pressed hud.control.edit: done` twice | `07`, `08` |
| 5 | fix | Ask raised after a live 100% -> 125% change, hardware click on Approve | Pass: drawn whole, `approved by the owner's click`, agent got its grant | `12` |
| 6 | main ce07220e | Live 125% -> 100% | Fault reproduced: docks keep their 125% rects 10 s on | `09` -> `10` |
| 7 | main ce07220e | Hardware click on the control dock after the change | Fault: `press ignored: not the owner's own mouse click on this dock` | `11` |

Device rects (work area, then each dock):

| State | control | notifications | programs | test | test.ct |
|---|---|---|---|---|---|
| fix, fresh 150% | 677, 24, 579, 66 | 485, 24, 180, 66 | 521, 638, 237, 66 | 90, 270, 447, 72 | 90, 570, 447, 87 |
| fix, live 150 -> 125 | 778, 20, 482, 55 | 617, 20, 150, 55 | 541, 665, 198, 55 | 75, 225, 372, 60 | 75, 475, 372, 72 |
| fix, fresh 125% | 778, 20, 482, 55 | 617, 20, 150, 55 | 541, 665, 198, 55 | 75, 225, 372, 60 | 75, 475, 372, 72 |
| fix, live 125 -> 100 | 878, 16, 386, 44 | 750, 16, 120, 44 | 561, 692, 158, 44 | 60, 180, 298, 48 | 60, 380, 298, 59 |
| fix, fresh 100% | 878, 16, 386, 44 | 750, 16, 120, 44 | 561, 692, 158, 44 | 60, 180, 298, 48 | 60, 380, 298, 59 |
| fix, live 100 -> 125 | 778, 20, 482, 55 | 617, 20, 150, 55 | 541, 665, 198, 55 | 75, 225, 372, 60 | 75, 475, 372, 72 |
| main, live 125 -> 100 (10 s on) | 778, 20, 482, 55 | 617, 20, 150, 55 | 541, 665, 198, 55 | 75, 225, 372, 60 | 75, 475, 372, 72 |

Host log lines from the fix at the 150% -> 125% change (guest clock). The work area changes a moment before the
windows' DPI does, so there are two rounds; the ratio lines are the first round's draw, before the windows' DPI moved:

```
13:20:40 display changed (monitors); drawn again at the window's scale: hud.notifications 1.5 -> 1.5, hud.control 1.5 -> 1.5, ...
13:20:40 hud.notifications: the page draws at 1.5 device px per page px, the window's scale is 1.25
...
13:20:41 display changed; drawn again at the window's scale: hud.notifications 1.5 -> 1.25, hud.control 1.5 -> 1.25, hud.programs 1.5 -> 1.25, hud.test 1.5 -> 1.25, hud.test.ct 1.5 -> 1.25
```

`host-last-run.log` is the guest's `runtime/host.log` for run 5 (each fresh start clears `runtime/`); it has no
tracebacks.

Not checked: 175% (this 1280x800 guest offers at most 125% live; 150% only as a system DPI after a reboot), a second
monitor at another scale (the QEMU machine takes one display), a resolution change on its own (covered by the same
monitors check and the unit test, not run in the VM).
