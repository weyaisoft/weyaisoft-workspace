# Cameras key: VM evidence

The control dock's Cameras key, ported from Synapse_Overlay on `feat/cameras` (pseudocode:
`docs/reference/overlay-buttons/cameras.md`). Every picture is a QEMU screendump of a Cua Windows fork of
`synhud-win150` (fork `synhud-cameras`), taken after a hardware click made with `qclick.py`. The HUD ran from the branch
packed with `DIR=synhud-cameras bash tests/vm_host/pack.sh`.

The VM has no camera, so `tests/vm_host/cameras/vmcamera.py` (loaded in the fork's venv only, through `vmcamera.pth`)
gives it two test webcams, "VM Test Camera" and "VM Second Camera". Each is listed by the HUD's own finder while
`C:/hud/vmcam/<n>.on` exists, and opens through the HUD's own `WebcamReader` and PyAV, reading FFmpeg's `testsrc2`
pattern in place of DirectShow. `cam.sh on N` and `off N` plug them in and out. Everything above the finder and the
reader is the shipped code: the list, the pick, the windows, the MJPEG stream, the panel and the agent tools.

Overlay paths below are in `D:\Projects\Synapse_Overlay`, which was read but never run.

## Steps

| # | Step (pseudocode) | Overlay source | Result | Picture |
|---|---|---|---|---|
| 1 | The key's tip says what it does; one press opens the Cameras panel under the control dock | `dock_keys.json:11`, `cog.py:541-544` | Pass | [12](12-opened.png) |
| 2 | HUD start: panel shut, no window | `cameras.py:23` (windows not reopened) | Pass | [11](11-start.png) |
| 3 | "Your cameras" card: Automatic first, marked current, "Showing VM Test Camera" | `control.py:278`, `control.py:310-312` | Pass | [12](12-opened.png) |
| 4 | Each camera: name, "Webcam", Show on screens and Open icons, tips with its name | `control.py:305-308`, `control.py:330-334`, `panels.json:15-18` | Pass | [12](12-opened.png), [03](03-open-window.png) |
| 5 | Open: a live window at the bottom right; the line says "On your screens, window open, camera on"; Close offered | `control.py:323-327`, `control.py:432`, `cameras.py:275`, `cameras.py:300` | Pass | [13](13-window-open.png), [14](14-window.png) |
| 6 | The window's Stop: "Stopped.", Start offered; the line says "window open, stopped" | `cameras.py:295`, `control.py:325`, `panels.json:58-59` | Pass | [23](23-stopped.png) |
| 7 | The window's Start: back to "Live" | `cameras.py:300`, `cameras.py:419-443` | Pass | [24](24-started.png) |
| 8 | Close from the panel's line: window gone, Open offered again | `control.py:331-334`, `control.py:432` | Pass | [25](25-closed-from-panel.png) |
| 9 | Open again, then the window's x closes it | `cameras.py:23`, `panels.json:60` | Pass | [26](26-reopened.png), [27](27-closed-by-x.png) |
| 10 | Show on screens on the second camera: it is marked current and on the screens; Automatic gains its act | `control.py:311-312`, `control.py:322-323`, `control.py:428-430` | Pass | [28](28-second-on-screens.png) |
| 11 | The pick unplugged: its line says "Waiting for VM Second Camera to connect"; the other says "On your screens for now" | `control.py:320-323` | Pass | [29](29-pick-away.png) |
| 12 | Automatic with a camera away: it moves to a "Not connected" card, shut, "1 camera", nothing offered | `control.py:281-282`, `control.py:314-316` | Pass | [30](30-automatic-not-connected.png) |
| 13 | The Not connected card opens on a click | `control.py:28` | Pass | [31](31-not-connected-open.png) |
| 14 | Plugged back in: the panel redraws by itself and the camera is back in Your cameras | `cameras.py:325` | Pass | [32](32-plugged-back.png) |
| 15 | A second key press shuts the panel; reopened; its x shuts it | `cog.py:569-580` | Pass | [33](33-second-press-shuts.png), [34](34-reopened.png), [35](35-x-shuts.png) |
| 16 | Agent `cameras_list`: both cameras, here, window, on, the pick (auto) and the camera shown; 200 | `agent_tools.py:80-81`, `cameras.py:391-400` | Pass | (HTTP reply) |
| 17 | Agent `camera_window open`: an ask on the surface, "Open VM Second Camera in its own window? Its camera comes on."; Approve by hardware click opens it; a repeat answers unchanged | `agent_tools.py:208-226` | Pass | [36](36-agent-open-asks.png), [38](38-agent-window-open.png) |
| 18 | Agent `stop` acts at once; `start` asks with its own words ("Start ... again?"), refused here; `close` acts at once; an unknown camera is refused (404) | `agent_tools.py:212-224` | Pass | [39](39-agent-stopped.png), [40](40-agent-closed.png) |
| 19 | No agent tool sets the pick | `cameras.md` "Agents" | Pass | (tool list: only `cameras_list`, `camera_window`) |
| 20 | Restart: no window reopens, panel shut, both cameras still listed | `cameras.py:23` | Pass | [42](42-after-restart.png), [43](43-after-restart-panel.png) |
| 21 | A moved window reopens where it was moved (place kept per camera) | `cameras.py:19-20` | Pass | [45](45-moved.png), [48](48-reopened-same-place.png) |
| 22 | Settings: camera-pick is not a row the owner can change | `settings.py:1049` | Pass | [49](49-settings.png) |
| 23 | A refused click ("Not done: ... is not offered on that line now") | `control.py:426-427` | Unit test only | `PanelClickTests` (needs a click racing a list change) |
| 24 | ", <device>" after the type when the camera is named apart from its device | `control.py:301-304` (`what`) | Unit test only | `test_a_camera_named_apart_from_its_device_says_its_device` |
| 25 | Agent `open` on a disconnected camera refused | `agent_tools.py:221-222` | Unit test only | `test_agents_list_cameras_stop_and_close_at_once_and_open_asks` |

`runtime/cameras.log` in the VM stayed empty through all of these.

## Bugs found in the VM and fixed

- The camera window's picture sat offset and was clipped (see the window in [03](03-open-window.png)): a dock that is
  not resizable is laid out as a button dock. The template is now resizable and the picture fills `frame.size`, as the
  overlay's window does. Commit `eadfdde9`.
- The window's Stop click was dropped as "not the owner's own mouse click": a press on the title bar started a window move
  first, which used up the trusted press. The title bar now leaves `[data-act]` controls alone. Commit `af5a46dd`.

## Store upgrade (read-only copy of the owner's `runtime/hud.db`)

Copied with the sqlite backup API (`mode=ro`) into scratch, upgraded with the branch's seed, then deleted:
`check()` returned no problems and `kept_whole` was empty. Updated: `hud.control.cameras`, `hud.control.cameras.press`,
`store.permissions`. Kept as the owner has it: `hud.programs.fill`. 21 records added, 359 unchanged. The docks and the
Settings, Services and Stack monitor panels were unchanged.

## Not exercised

- Real DirectShow webcams and a PS3 Eye on WinUSB: they need real hardware on a real PC. The finder's and reader's own
  logic is unit-tested (`ListTests`, and `WebcamReaderTests` runs the real `WebcamReader` on `testsrc2`).
- Phones' and tablets' cameras and the screens that show the pick: they need the Screens feature, which the HUD does
  not have yet (`cameras.md` section 4).
