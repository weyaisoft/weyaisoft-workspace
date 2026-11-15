# Evidence: docks cut off and real clicks ignored at 150% (fix/hud-dpi)

Reproduced and proven in a throwaway Cua Windows VM on linux-host (`synhud-dpi`: Windows Server 2022, 1280x800,
WebView2 runtime 157.0.4341.60, pywebview 6.2.1), deleted afterwards. Nothing ran on the owner's PC except read-only
queries of its display settings. Every picture here is a QEMU screendump (ground truth: the HUD's windows are
capture-excluded inside the guest). Input marked "hardware" went through QEMU's USB tablet (`tests/vm_host/host/qclick.py`);
"injected" is `mouse_event` or `SendInput` inside the guest.

## Cause

the owner's PC: one monitor at 144 DPI (150%) and Windows' text size (Settings > Accessibility > Text size) at 110%
(`HKCU\Software\Microsoft\Accessibility\TextScaleFactor` = 110). The VM checks so far had text size 100%.

WebView2 draws a page at the monitor's scale times the text size, so each dock page drew at 1.65 device px per page
px, while the host places, sizes and matches clicks at the window's DPI scale (GetDpiForWindow / 96 = 1.5), as the
render tool also draws. Logged from the page in the VM (probe build, not committed):

| VM setting | page `devicePixelRatio` | window scale |
|---|---|---|
| 150%, text 100% | 1.5 | 1.5 |
| 150%, text 110% | 1.65 | 1.5 |

So every dock was drawn 10% bigger than its window: cut off at the right and bottom (`02`). The page's click point
(clientX/Y) times 1.5 then missed the raw click by up to 10% of its distance from the window's corner. On the old code
at 150% with text 110%, three hardware clicks on drawn control-dock buttons all logged
`hud.control: press ignored: not the owner's own mouse click on this dock`, the line the owner's host.log shows.

## Fix

`synapse_hud/host/host.py`: once each window's WebView2 is up, its controller's `ShouldDetectMonitorScaleChanges`
is turned off and `RasterizationScale` is set to the window's own scale; `fit()` sets it again (on the window's
thread) when the window's scale changes. The page reports its `devicePixelRatio` with each `drawn` message and the
host logs once when it is not the window's scale.

Tried first and dropped: setting the scale once and putting it back from `RasterizationScaleChanged` while WebView2
still tracked the monitor. WebView2 replaced the value (page still at 1.65), and putting it back from the event made
the pages never load.

## After the fix

| Picture | Setting | What it shows |
|---|---|---|
| `01-before-150-text100.png` | old code, 150%, text 100% | baseline: docks whole |
| `02-before-150-text110-cut-off.png` | old code, 150%, text 110% | cog cut off, notifications' right edge and programs' bottom clipped (as on the owner's PC) |
| `03-after-150-text110.png` | fix, 150%, text 110% | docks whole, same places and sizes as `01` |
| `04-after-150-real-click-edit-on.png` | fix, 150%, text 110% | hardware click on Edit counted: edit mode on |
| `05-after-150-real-click-cog.png` | fix, 150%, text 110% | hardware click on the cog counted (`pressed hud.control.settings`) |
| `06-after-150-ask.png` | fix, 150%, text 110% | ask surface whole; injected click on Approve ignored, hardware click approved |
| `07-after-100-text110.png` | fix, 100%, text 110% | docks whole |
| `08-after-125-text110.png`, `09-after-125-edit-mode.png` | fix, 125%, text 110% | docks whole, edit mode whole |
| `10-after-live-125-to-100.png` | fix, scaling changed 125% to 100% while running | the control dock, redrawn, follows to 100% |

Host log lines from those runs (fix, VM):

- 150%: injected `mouse_event` and `SendInput` clicks on a control button and on Edit: `press ignored: not the owner's own
  mouse click on this dock`; hardware clicks: `pressed hud.control.edit: done` (on and off),
  `pressed hud.control.settings: done`, `pressed hud.control.screens: done`; ask: injected click
  `ask: a press that was not the owner's mouse click on the ask was ignored`, then hardware click
  `ask ask-d9280bc2e1fa5420: approved by the owner's click`, and the agent's grant moved the button.
- 100% and 125%: injected clicks ignored, hardware clicks on the cog and Edit (on and off) counted.

Not checked: a second monitor at another scale (the QEMU machine takes one display); a GPU (the VM renders in
software). Docks not redrawn after a live scaling change keep their old window size until their next redraw; that was
so before this fix too.
