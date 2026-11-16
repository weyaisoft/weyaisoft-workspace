# Evidence: the Lights key, its panel and the PC's lights, ported from Synapse_Overlay (feat/lights)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-lights`, a disk fork of `synhud-win150`: 150% scaling,
1280x800), removed afterwards. Nothing ran on the owner's PC, and nothing talked to his iCUE, OpenRGB or lights. Build:
this branch at c9c4c4d1, then c9db1a98 (the kept-theme fix) put in over the same database, packed with
`tests/vm_host/pack.sh`. Every picture is a QEMU screendump; every click, drag and wheel turn is hardware input
through QMP (`tests/vm_host/host/qclick.py`), run by `run/cs.sh`.

The lighting route in the VM: OpenRGB 1.1's official Windows build (`OpenRGB_1.1_Windows_64_8e16de2.zip` from its
Codeberg release, the link on openrgb.org/releases.html), its `OpenRGB.exe` checked against the SHA-256 the HUD pins,
put where the HUD looks for a bundled copy (`runtime/tools/OpenRGB_1.1`), with OpenRGB's own "Debug Controllers"
detector giving it two stand-in devices (a GPU and a keyboard that keep the colours they are sent; no hardware).
The detectors setting was set to "Debug Controllers" in the guest's store as test set-up (the Settings window has no
Lighting rows yet). What each device shows was read back through a second OpenRGB SDK client
(`tests/vm_host/lights/lightsprobe.py colours`), and the state record with `lightsprobe.py state`. The Cua image lacks
the Visual C++ runtime OpenRGB.exe and cuesdk's DLL need (OpenRGB exited 0xC0000135); Microsoft's signed
redistributable was installed in the VM (`tests/vm_host/lights/vcredist.ps1`, signature checked). The VM has no iCUE.

The overlay is Synapse_Overlay, read only. Its behaviour is written out in `docs/reference/overlay-buttons/lights.md`;
the table checks each of its steps against the HUD.

## Each pseudocode step against the HUD

| # | Step (lights.md) | Overlay | HUD | Result | Evidence |
| --- | --- | --- | --- | --- | --- |
| 1 | Key "Lights", icon light, no hotkey, ninth on the control dock | `dock_keys.json:13` | `hud.control.lights` (label Lights, `icon.light`, hotkey null, order 8) | Pass | `01-start.png` |
| 2 | Left click opens the Lights menu in its own panel | `cog.py:541-544`, `cog.py:569-580` | `hud.control.lights.press`: capability `open`, mode toggle, target `hud.lights` (show.when opened) | Pass | `02-key-opens.png`; log `pressed hud.control.lights: done`, `hud.lights: shown` |
| 3 | Its own panel, placed at the settings-panel region stepped 7 x 32 px; moved any time | `docks.md` "Menu panel"; `control.py` STEP | `hud.lights` beside Control (column, gap 8), offset -224/224; `frame.moves_any_time` | Pass. On the VM's small screen the stepped panel has 290 px below it and scrolls, as the Layout panel's does; dragged up by its title bar it shows whole and keeps that place | `02-key-opens.png`, `03-moved-up.png`, `05-follow-on-panel.png` (place kept after a restart) |
| 4 | Rows drawn from each setting's schema: Lights follow the theme (switch, help), Lights off (switch, help), Brightness (slider 5 to 100, step 5, %) | `control.py:73`, `control.py:359-364`, `cog.py:412-466` | `lights.page`: each row's kind, range and step from the schema `kind.light_list` declares, title, help and unit from `hud.lights.list` | Pass | `03-moved-up.png`; unit `test_the_card_has_three_rows_from_their_schema_and_none_says_not_set_up` |
| 5 | Box "PC lights" | `control.py:364` | `hud.lights.list` heading | Pass | `03-moved-up.png` |
| 6 | None of them in the registry: hint "The lights are not set up." | `control.py:362-363` | `lights.page` hint | Pass (unit only; a shipped store always declares them) | unit, same test |
| 7 | Click: set through the registry, type and range checked, at once | `control.py:372-375` | `host.py` `lights_act` (the owner's real click only) runs `hud.lights.list.set` (capability `lights.set`), checked by the store against the declared schema | Pass | `04-follow-on.png` (log `lighting_follow True: done`), `06-brightness-50.png` (`lighting_brightness 45: done`), `07-lights-off.png`, `08-lights-on-again.png`; unit `test_only_owner_real_click_acts` |
| 8 | A refusal shows as "Not done: <reason>" | `docs.md` "Menu panel", `control.py:436-444` | `lights_act` notice from the light list's words | Pass (unit only: the panel's own controls cannot send a refused value) | unit `test_a_switch_and_the_slider_apply_at_once_and_a_refusal_is_said` ("Not done: Brightness: 47 is not a multiple of 5", "that switch is only on or off", "that control is no longer in this menu") |
| 9 | Second press or × shuts it | `cog.py:569-580` | the open toggle; the x (`control` close on an opened dock) | Pass | `09-second-press-shuts.png`, `10-open-again.png`, `11-x-shuts.png`; log `hud.lights: closed by its x` |
| 10 | The worker runs on its own thread, never on the service's lock | `lights.py:2-3`, `lights.py:193-195`, `lights.py:218-232` | `Lights.start`: thread `lighting`; the store is read and written in short calls between device calls, never across one; the host never talks to a light | Pass (code; unit tests drive `step()` directly) | `synapse_hud/core/lighting/lights.py` |
| 11 | Follow on: open the iCUE and OpenRGB routes, each on its own thread | `lights.py:266-282`, `lights.py:235-240` | `Lights._find`, `_open` | Pass for OpenRGB (route open). iCUE: the route opened the lighting keeper, which said "iCUE did not answer: is iCUE running with its SDK on?" (no iCUE in the VM), as the overlay's would | state: `route openrgb: open`, `route icue: failed iCUE: iCUE did not answer ...` |
| 12 | OpenRGB started hidden, only the allowed detectors, refused unless OpenRGB 1.1; ends with Synapse | `drivers.py:251-282`, `drivers.py:206-231` | `drivers.OpenRgb.open`, `end_with_us` | Pass | probe `OpenRGB.exe ... visible window False ... --server-port 6744`; unit `test_openrgb_detectors_never_name_corsair_and_its_exe_must_be_openrgb_1_1` |
| 13 | The iCUE route through a hidden keeper that outlives the overlay | `keeper.py` | `synapse_hud/core/lighting/keeper.py` (pipe `SynapseHUD.LightingKeeper.<hash>`, never the overlay's) | Pass: started hidden (`pythonw`, no window), still running after the HUD stopped, ended when follow went off | probe `pythonw.exe ... lighting.keeper ... visible window False`; unit `test_the_keeper_starts_hidden`, `test_the_keeper_has_its_own_pipe_and_refuses_what_is_not_a_request` |
| 14 | List their devices into lighting-devices (a known one keeps its name and on; one not found stays, marked gone) | `lights.py:283-300`, `lights.py:106-124` | `merge`, kept in `lighting_devices` on `hud.lights.list` | Pass | probe settings: `Debug GPU` and `Debug Keyboard`, on, available; unit `test_an_unplugged_device_stays_marked_disconnected` |
| 15 | Paint each device that is on and here with the colours of the skin in use, only when they change | `lights.py:331-362`, `plan.py:40-46`, `style.py:289-304` | `Lights.step`, `plan.frame`, `drawing.palette` (the skin's panel part) | Pass | colours read back `#4cc2ff` on both in Direct mode (Fluent Mica's accent); unit `test_follow_on_lists_the_devices_and_paints_each_with_the_theme_once` |
| 16 | A theme switched: the lights follow it | `style.py:307-315` | the theme in use read each step | Pass | `22-ember.png`: Ember picked, devices `#ff3b30`; `47-aurora-lights-follow.png`: Aurora, `#5eead4` |
| 17 | Or the lights skin a layout kept (Layout's lights switch) | `program_layouts.py:102-114`, `program_layouts.py:137-141`, `style.py:307-322` | `layouts._theme_and_lights`, `layouts.set_lights`, `lights.kept_theme` (the themes store's `lights_theme`) | Pass | `17-layout1-theme-fluent.png` (Layout 1's theme Fluent Mica, switch off), `22-ember.png`, then Desk and Layout 1: `25-use-layout1-lights-keep-ember.png` (Fluent Mica in use, devices stay `#ff3b30`); Layout 1's switch on: `27-layout1-lights-on-follow-fluent.png` (devices `#4cc2ff`); kept again (`44-layout1-keeps-ember.png`, `#ff3b30`), then Aurora from the picker: `47-aurora-lights-follow.png` (`#5eead4`) |
| 18 | Brightness: colours scaled by brightness / 100 | `plan.py:84-100` | `plan.frame` | Pass | slider to 45: `#225773` (= `#4cc2ff` x 0.45); lights_set 80: `#3d9bcc` (x 0.8) |
| 19 | Off: every light Synapse controls turned off | `plan.py:87-88` | `plan.frame` | Pass | `07-lights-off.png`: both `#000000`, state `pattern off`, text "Lights off"; off again: `#225773` |
| 20 | Follow off: close both routes; iCUE takes its devices back | `lights.py:311-316`, `lights.py:258-264`, `keeper.py:370-379` | `Lights.step`, `_close_routes`, `KeptIcue.close` | Pass for what the VM can show: both routes closed, OpenRGB.exe and the keeper ended, each device "Connected, not following the theme". iCUE taking a Corsair device back needs iCUE | `13-follow-off.png`; probe keeper: no process left |
| 21 | A device switched off is let go; one that refuses waits and says why | `lights.py:345-347`, `lights.py:353-362` | `Lights.step`, `_let_go` | Pass (unit only: no Settings row switches a device off yet) | unit `test_a_device_switched_off_is_let_go_and_one_refusing_waits` |
| 22 | runtime/lighting/state.json records what each device shows whenever that changes | `lights.py:390-489`, `schemas/overlay-lighting-state.v1.schema.json` | `Lights._record`, checked by `synapse_hud/core/lighting/state.schema.json` | Pass | probe state after each step above; at the HUD's stop: routes closed, each device "Synapse stopped" |
| 23 | Agents: lights_get (scope scene): follow, off, brightness and each lit device | `agent_tools.py:98-110` | tool `lights_get` (describe on the light list) | Pass | in-guest agent: `200 {"answer": "allow", "follow": true, "off": false, "brightness": 80, "devices": [...]}` |
| 24 | lights_set(off?, brightness?, follow?): set at once, no ask (DEC-0009) | `agent_tools.py:112-119`, archive DEC-0009 | tool `lights_set` (act and `action:lights_set`, which the permission defaults allow) | Pass | in-guest agent: `200 {"answer": "allow", "set": {"brightness": 80, "off": false}, ...}`, no ask; 42 refused `400 bad_args ... multipleOf 5`; the open panel showed 80% (`13-follow-off.png`) |
| 25 | lighting-follow, -off, -brightness readOnly in Settings | `overlay-settings.v1.schema.json:463-465`, `cog.py:224` | no setting record for them in the Settings window's Lighting group | Pass | the Settings window draws no Lighting rows |

### What failed and was fixed on the way

- A theme picked from the Theme key's picker (or any other direct write of the theme setting) left a theme a layout
  had kept for the lights in place, so the lights stayed on the old colours; the overlay lets `lights_skin` go on any
  theme switch. The kept theme now holds only while the theme it was kept for is the one in use (c9db1a98). Row 17's
  last step proves it.
- In the VM, both routes first failed because the image lacks the Visual C++ runtime (VM set-up, not HUD code).

## Not checked, and why

- **Real devices.** iCUE taking a Corsair device (exclusive control on first paint, given back when let go or when
  follow goes off, kept lit by the keeper through a restart) and OpenRGB driving real GPU, motherboard ARGB and mouse
  LEDs need the owner's devices; the VM has no iCUE and only OpenRGB's debug devices. The iCUE driver's take, paint and
  give back are unit tested against a stand-in SDK (`test_icue_takes_a_device_only_when_first_painted_and_gives_it_back`).
- **Running beside the overlay on the owner's PC** (the open question in the hand-back): not run anywhere.
- **The theme's breathe effect and reduce motion**: no shipped theme has a lighting block, so every zone takes the
  accent, static.
- **Lighting alerts** and **the Settings window's Lighting rows**: not built (`lights.md` section 4).
