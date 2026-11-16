# Evidence: Lights on the merged build (final/lights)

The Lights proof in `../README.md` was run again on `final/lights`: `review/lights` (8b9eee0c) with main 3f29aef7
merged in. The merge brought in main's dock, opacity, scroll and tooltip fixes and the rules change. Git merged it
with no conflicts. In each file both sides changed (`hud.js`, `host.py`, `draw.css`, `test_drawing.py`,
`test_host.py`), the merged file is main's with only Lights' own lines added. Main's still-pointer guard, scroll
keeping and panel room cap are all kept in `hud.js`.

This ran in a throwaway Cua Windows VM on linux-host, `synhud-lightsfinal`, a disk fork of `synhud-win150` (150%,
1280x800). The fork was removed afterwards, and `synhud-win150` was not started or changed. The build is this
branch's merge commit, packed as `tests/vm_host/pack.sh` does and put in with a fresh database by `fresh.sh`. The
Lights packages were installed with `g.sh run pip`, since `requirements.txt` gained `cuesdk` and `openrgb-python`
after the base was built. The lighting set-up was the same as in the first run: Microsoft's Visual C++ runtime, then
OpenRGB 1.1's official build checked against the pinned SHA-256
(`E26AE711...8963B1E`), with OpenRGB's "Debug Controllers" detector giving a stand-in GPU and keyboard
(`tests/vm_host/lights/lights.sh`). Every picture is a QEMU screendump. Every click, drag and wheel turn is hardware
input through QMP (`qclick.py`), driven by `../run/cs.sh`. Colours were read back with `lightsprobe.py colours`, and
the state record with `lightsprobe.py state`. Nothing ran on the owner's PC, and nothing talked to his iCUE, OpenRGB or
lights.

## Rows of ../README.md that ran in the VM

Rows 6, 8, 10 and 21 were unit-only in the first run and are not repeated here.

| # | Step | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Key "Lights", light icon, ninth on Control | Pass | `01-start.png` |
| 2 | Left click opens the Lights panel | Pass | `02-key-opens.png`; log `pressed hud.control.lights: done`, `hud.lights: shown at [296, 432, 630, 290]` |
| 3 | Own panel at the stepped place; moved any time; place kept after a restart | Pass | `03-moved-up.png` (log `moved by 0,-358`); after a HUD stop and start, `42-open-after-restart.png` (`shown at [297, 74, 630, 356]`, the place it had before) |
| 4 | Three rows from the schema: follow switch, off switch, Brightness slider, each with its help line | Pass | `03-moved-up.png` |
| 5 | Heading "PC lights" | Pass | `03-moved-up.png` |
| 7 | A click sets the setting at once | Pass | `04-follow-on.png` (`lighting_follow True: done`), `06-brightness-40.png` (`lighting_brightness 40: done`), `07-lights-off.png`, `08-lights-on-again.png` |
| 9 | A second press or the x shuts it | Pass | `09-second-press-shuts.png`, `10-open-again.png`, `11-x-shuts.png` (log `hud.lights: closed by its x`), `12-open-again.png` |
| 11 | Follow on opens the iCUE and OpenRGB routes | Pass | state `route openrgb: open`, then `route icue: failed iCUE: iCUE did not answer: is iCUE running with its SDK on?` (the VM has no iCUE) |
| 12 | OpenRGB started hidden, only the allowed detector, OpenRGB 1.1 | Pass | probe `OpenRGB.exe ... visible window False ... --server --server-port 6744` |
| 13 | iCUE keeper hidden, outlives the HUD, ends when follow goes off | Pass | probe `pythonw.exe ... lighting.keeper ... visible window False`; still running after `svc stop`; none left after follow off (`43-follow-off.png`) |
| 14 | Devices listed into the lighting settings | Pass | settings `Debug GPU` and `Debug Keyboard`, on, available |
| 15 | Each device painted with the skin in use | Pass | `#4cc2ff` on both in Direct mode (Fluent Mica's accent) |
| 16 | A theme switch: the lights follow it | Pass | `30-ember.png`: Ember from the picker, `#661813` (= `#ff3b30` x 0.4); `39-aurora-lights-follow.png`: Aurora, `#265e55` (= `#5eead4` x 0.4) |
| 17 | Or the lights theme a layout kept (Layout's lights switch) | Pass | `26-save-layout1.png`, `27-layout-themes-group.png`, then Layout 1's theme set to Fluent Mica with its switch off (`28-layout1-theme-fluent.png`); Ember (`30-ember.png`), Desk, then Layout 1: Fluent Mica in use and the lights keep Ember (`33-use-layout1-lights-keep-ember.png`, `#661813`, `lights_theme {"theme": "theme.ember", "while": "theme.fluent-mica"}`); Layout 1's switch on: the lights follow Fluent Mica (`34-layout1-lights-on-follow-fluent.png`, `#1e4e66`); switch off, Ember, Desk, Layout 1: Ember kept again (`38-layout1-keeps-ember.png`, `#661813`); Aurora from the picker: the lights follow it (`39-aurora-lights-follow.png`, `#265e55`, kept False) |
| 18 | Brightness scales the colours | Pass | slider to 40: `#1e4e66` (= `#4cc2ff` x 0.4); agent `lights_set` 80 under Aurora: `#4bbbaa` (= `#5eead4` x 0.8) |
| 19 | Off turns every light off | Pass | `07-lights-off.png`: both `#000000`, state `off True`; on again: `#1e4e66` |
| 20 | Follow off: both routes closed, OpenRGB and the keeper end | Pass | `43-follow-off.png`; state `route icue: closed`, `route openrgb: closed`, each device "Connected, not following the theme"; the probe found no keeper or OpenRGB left |
| 22 | The state file records each change | Pass | probe state after each step above; at the HUD's stop, both routes closed and each device "Synapse stopped" |
| 23 | Agent `lights_get` | Pass | in-guest agent: `200 {"answer": "allow", "follow": true, "off": false, "brightness": 40, "devices": [...]}` |
| 24 | Agent `lights_set`: set at once, no ask | Pass | `200 {"answer": "allow", "set": {"brightness": 80, "off": false}, ...}`, no ask; 42 refused `400 bad_args: args.brightness: does not meet the rule multipleOf 5`; the panel shows 80% (`42-open-after-restart.png`) |
| 25 | No Lighting rows in the Settings window | Pass | `13-settings-opens-with-lights.png`: groups Look, Motion, Spacing, Sizes, Monitor, Test |

## Each shipped layout places the Lights panel

The Layout panel's Use was clicked for each layout. Before Quiet, Wide and Desk, the Lights panel was first dragged
to the top of the screen, so each layout had to place it.

| Layout | Result | Evidence |
| --- | --- | --- |
| Gaming | Pass: back at its planned place below Control, stepped (-224/224) | `19-use-gaming.png` |
| Quiet | Pass: same | `20-moved-before-quiet.png`, `21-use-quiet.png` |
| Wide | Pass: same | `22-moved-before-wide.png`, `23-use-wide.png` |
| Desk | Pass: placed by Desk's own record, at the top (offsets -19,49). The first drag in this run was made while Desk was in use, so Desk kept that place as its frame for this screen. The guest's database shows `layout.desk` frames `primary.hud.lights` anchor top -19/49 beside the shipped entry (-224/224). Desk's shipped entry placed the panel at the fresh start (`02-key-opens.png`) | `24-moved-before-desk.png`, `25-use-desk.png` |

## Settings, Services, Stack monitor, Cameras, Layout and Screens with Lights open

With the Lights panel open, each key was pressed, its panel's picture was taken, and the key was pressed again to
shut it.

| Key | Result | Evidence |
| --- | --- | --- |
| Settings | Pass: `hud.settings: shown`; Lights stays open | `13-settings-opens-with-lights.png` |
| Services | Pass | `14-services-opens-with-lights.png` |
| Stack monitor | Pass | `15-monitor-opens-with-lights.png` |
| Cameras | Pass | `16-cameras-opens-with-lights.png` |
| Layout | Pass | `17-layout-opens-with-lights.png` |
| Screens | Pass | `18-screens-opens-with-lights.png` |

Main's fixes could be seen along the way. The Theme picker is solid (`29-theme-picker.png`). The scrolled Layout panel
kept its scroll when a switch redrew it (`28-layout1-theme-fluent.png`). The host log was clean, and no service or
lighting error log was written.

## Store upgrade on the owner's store

A read-only copy of `D:\Projects\Synapse_HUD\runtime\hud.db` (sqlite backup API, `mode=ro`, into scratch) was upgraded
with this branch's seed and then deleted. The results:

- `check()` was clean, `kept_whole` was empty, and nothing was removed.
- 8 records were added (`hud.lights`, `hud.lights.list`, `hud.lights.list.set`, `hud.lights.menu`, `kind.light_list`,
  `style.light_list`, `tool.lights_get`, `tool.lights_set`) and 1 was kept (`hud.programs.fill`).
- 8 were updated: `hud.control.lights` and its press, `kind.theme`, `store.permissions` and the four layouts. Each
  layout only gained a `hud.lights` entry; every other dock entry and every frame stayed as it was.
- His 12 docks were unchanged, as were the Settings, Services, Stack monitor, Cameras, Layout and Screens panels with
  everything under them.
- `lighting_follow` is false, `lighting_off` is false and `lighting_brightness` is 100.

## Tests

`python -m unittest -f -q` on the named tests that cover the files both sides changed: `Ran 10 tests`, `OK`.
`scripts/hud_matrix.py --check`: `matrix.md matches the records`.

## Not checked, and why

- **Real devices, iCUE, and running beside the overlay on the owner's PC**: as in `../README.md`, these need his devices
  and PC.
- **Rows 6, 8, 10 and 21**: unit-only in the first run. Their unit tests did not change in the merge, so they were not
  repeated.
- **A native "Lock size and place" hint** showed by the panel's lock icon in two pictures (`03-moved-up.png`,
  `43-follow-off.png`) while the pointer was elsewhere. It is Windows' hover hint for the button's HTML title, which
  has not changed since the first drawing commit and which the merge did not touch. It is not a row, and its cause in
  these pictures is not established.
