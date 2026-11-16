# Evidence: Lights, Cameras and Screens values read from data (framework fit, issue 168)

Branch `feat/framework-fit` (commit b6098088, the code; this folder and `tests/vm_host/fitprobe.py` are the next
commit). The values issue 168 lists moved out of code into records and settings, with today's values as the shipped
defaults and each range in its kind's schema.

This ran in a throwaway Cua Windows VM on linux-host, `synhud-fit`, a disk fork of `synhud-win150` (150%, 1280x800),
removed afterwards; `synhud-win150` was not started or changed. The build is the branch packed by
`tests/vm_host/pack.sh` and put in with a fresh database by `fresh.sh`. The stand-ins are the earlier proofs': OpenRGB
1.1 (pinned SHA-256 checked) with its "Debug Controllers" detector (a GPU and a keyboard, `lights.sh`), the test webcams
of `vmcamera.py` (`cam.sh`), and the adb stand-ins of `fakeadbd.py` with `screenview.py` as the phone's browser
(`scr.sh`). The pinned platform-tools 37.0.1 and scrcpy-server 5.0.1 were downloaded on linux-host (size and SHA-256
matched the pins) and put in by the HUD's own fetch functions, since the guest's Python has no CA roots. No real light,
camera, phone or adb device was touched.

Pictures are QEMU screendumps; clicks are hardware input through QMP (`qclick.py`), driven by `run/f.sh`. Data changes
went through the HUD's own Store with `tests/vm_host/fitprobe.py` (`run/p.sh`), so each was checked by its kind like any
other write. Colours and processes were read with `lightsprobe.py`.

## A value changed in data takes effect; one out of range is refused

| Area | Value | Shipped | Changed in data | Seen | Out of range |
| --- | --- | --- | --- | --- | --- |
| Lights | `lighting_breathe` | `{period_s 6, low 0.35}`: the GPU's colour sampled over time ran `#4cc1fe` down to `#1b455b` (about 0.35 of `#4cc2ff`) and back | `{period_s 4, low 0}`, then `{period_s 4, low 1}` | low 0: down to `#09161d`; low 1: `#4cc2ff` at every sample | `low 1.5`: `refused: settings/lighting_breathe/low: 1.5 is greater than the maximum of 1`; `period_s 0.5`: `... less than the minimum of 1` |
| Lights | `lighting_openrgb_port` | OpenRGB started with `--server-port 6744` | 6750 | OpenRGB restarted hidden with `--server-port 6750`, route open | 80: `refused: settings/lighting_openrgb_port: 80 is less than the minimum of 1024` |
| Lights | `lighting_fixed_colours` | none of the debug devices listed | `[{"name": "Debug GPU", "colour": "white"}]` | state file: Debug GPU `fixed_colour "white"`, status "On; shows white only"; the keyboard stays null, "On" | (array of names and words; not tried) |
| Cameras | the camera list's `names` | "Galaxy S22+ back", "VM Test Camera" (`08-cameras-open.png`) | `usb`: `{device} on USB`, then the second test camera plugged in | "VM Second Camera on USB" on the panel (`10-cameras-usb-name-scrolled.png`) and its window (`11-camera-window-open.png`, Live) | `usb`: "USB camera" (no `{device}`): `refused: fields/names/usb: 'USB camera' does not match '\{device\}'` |
| Cameras | `camera_timing` | find 5 s, retry 5 s, linger 2 s (read back in the VM) | not changed (no visible effect to picture) | | `find_s 0`: `refused: settings/camera_timing/find_s: 0 is less than the minimum of 1` |
| Screens | screens schema `deck_grid.default` | 3 columns of deck keys (`15-deck-on.png`) | `"4x5"` in `kind.screen_list`, then a HUD restart (kinds are read at start) | 4 columns (`17-deck-4x5-after-restart.png`) | (the default is not range-checked by JSON Schema; see Not checked) |
| Screens | screens schema `text_size.maximum` | A+ steps by 25 | 175 | A+ from 100%: 125, 150, 175 (`18-a-plus-1..3.png`), then a tap on A+ at 175% left it at 175 (`19-a-plus-at-max.png`; the store says 175) | 125: `refused: hud.screens.list: settings/screens/2/text_size: 150 is greater than the maximum of 125` (the tablet's own row) |
| Screens | `screens_timing` | polling 4 s ... connect backoff 600 s (read back in the VM) | not changed | | `polling_s 1`: `refused: settings/screens_timing/polling_s: 1 is less than the minimum of 2` |

The VM has Windows' animation effects off, so with `motion_reduce` at its default (`follow_windows`) breathe stays
static, as designed (state file `reduce_motion true`, pattern static). For the breathe rows the VM's `motion_reduce`
was set to `never`, and the theme in use (Fluent Mica) was given a lighting block `{"effect": "breathe"}` (no shipped
theme breathes). Both changes stayed in the VM.

## Key rows of the earlier proofs, on this branch

| Proof | Row | Result | Evidence |
| --- | --- | --- | --- |
| Lights (`../lights/final`) | 2: the key opens the panel | Pass | `02-lights-open.png`; log `pressed hud.control.lights: done` |
| | 4: three rows from the schema | Pass | `02-lights-open.png` |
| | 7, 11, 12, 14, 15: follow on by a click; OpenRGB hidden on 6744 with the allowed detector; devices listed and painted with the skin | Pass | `03-follow-on.png`; `route openrgb: open`; Debug GPU and Debug Keyboard Direct `#4cc2ff`; `OpenRGB.exe ... visible window False ... --server-port 6744`; keeper hidden |
| | 19: off paints black | Pass | `04-lights-off.png`: both `#000000`; `05-lights-on.png` |
| | 20: follow off closes both routes; OpenRGB and the keeper end | Pass | `06-follow-off.png`; `route icue: closed`, `route openrgb: closed`, devices "Connected, not following the theme"; the probe found no keeper or OpenRGB |
| Cameras (`../cameras`) | 3, 4: Automatic first, each camera with its type and acts | Pass | `08-cameras-open.png` |
| | 5: Open: a Live window | Pass | `11-camera-window-open.png`; log `open VM Second Camera on USB: running` |
| | 9: the window's x closes it | Pass | `12-camera-window-x.png`; log `closed by its x` |
| | 14: plugged in, the panel redraws by itself | Pass | `10-cameras-usb-name-scrolled.png` |
| | 15 (screens): phone and tablet cameras listed | Pass | `08-cameras-open.png`, `10-...`: Galaxy S22+ back and front, Fire Tablet back and front |
| Screens (`../screens`) | 3, 4: each screen found once, a card each | Pass | `14-screens-open.png`; screens.log `found` x3 |
| | 7: a part turned on opens the page once | Pass | `15-deck-on.png`; adbd.log `reverse` then one `am start` |
| | 9: A+ steps by 25 | Pass | `18-a-plus-1..3.png` |
| | 20: after a restart the page reconnects with no second tab | Pass | `17-deck-4x5-after-restart.png`; one `am start` in adbd.log over the whole run |

`runtime/screens.log` had no step failure; the host log had no error line.

## Not checked, and why

- Real lights, iCUE, cameras, phones and TVs: the owner's devices, not to be touched. The iCUE route failed in the VM as
  before ("iCUE did not answer"), so `lighting_zones`' iCUE map was checked by unit test only
  (`test_the_routes_take_their_zone_map_port_leds_and_fixed_colours_from_the_light_list`,
  `test_icue_takes_a_device_only_when_first_painted_and_gives_it_back`).
- `lighting_argb_leds`: the debug devices have no empty linear zone, so no resize happens; unit test only.
- `lighting_timing`, `camera_timing` and `screens_timing` values changed: no on-screen effect to picture; their
  refusals were checked here and the shipped values read back. The unit tests that use them pass.
- `overlay_corner`'s default: corner panels are drawn only by Synapse Screen, which is not built for the HUD, so the TV
  shows none (as in `../screens`).
- A schema's `default` (deck_grid) is not checked against its own enum by JSON Schema, so a bad default is not refused
  when written; a row's `deck_grid` is.
- Whether the last A+ tap at 175% reached the page is not logged; the value stayed 175 and the clamp is unit tested.
