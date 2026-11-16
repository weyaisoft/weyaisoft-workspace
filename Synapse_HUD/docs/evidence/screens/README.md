# Screens key: VM evidence

The control dock's Screens key and the screens service, ported from Synapse_Overlay on `feat/screens` (pseudocode:
`docs/reference/overlay-buttons/screens.md`). Every picture is a QEMU screendump of a Cua Windows fork of
`synhud-win150` (fork `synhud-screens`), taken after a hardware click made with `qclick.py`. The HUD ran from the branch
packed with `DIR=synhud-screens bash tests/vm_host/pack.sh` and started fresh with `fresh.sh`.

The VM has no phone, tablet or TV, so `tests/vm_host/screens/` gives it three stand-ins (`scr.sh install|start|connect`):
`fakeadbd.py` speaks the adb wire protocol on 127.0.0.1:5555-5557 as a Galaxy S22+ (phone), a Fire Tablet (tablet) and
a Living room TV (a TV with no browser), from `devices.json`, and logs every command it is given. Its `am start -a VIEW`
opens `screenview.py`, a window standing in for the device's browser, on the URL given. The real pinned adb 37.0.1 and
scrcpy-server 5.0.1 were put in the HUD's `runtime/tools` by the HUD's own fetch code (the downloads made on linux-host,
size and SHA-256 checked against the pins, because the guest's Python has no CA roots); `adb connect` to each stand-in
is the owner turning on wireless debugging. Everything above adb is the shipped code: discovery, the list, the panel, the
page and its server, the Cameras panel and the agent tools.

Overlay paths below are in `D:\Projects\Synapse_Overlay\synapse_overlay`, which was read but never run.

## Steps

| # | Step (pseudocode) | Overlay source | Result | Picture |
|---|---|---|---|---|
| 1 | Service start with no platform-tools: off, says how to fetch it, never downloads by itself | `screens/screens.py:224` | Pass (screens.log: `off: platform-tools is not in runtime/tools`) | [00](00-start.png) |
| 2 | The key's tip says what it does; one press opens the Screens panel; no screens yet: the hint | `dock_keys.json:12`, `cog.py:541-544`, `control.py:345-347` | Pass | [01](01-empty-panel.png) |
| 3 | adb discovery finds each screen and adds its row once, with its name and kind | `screens/discovery.py:80`, `screens/screens.py:242`, `screens/screens.py:278` | Pass (screens.log: `found` x3) | [02](02-found.png) |
| 4 | One card per screen, switches Deck, Capture, Theme, Approvals, Feed, Camera, Full screen, labels and help from the setting's schema | `control.py:345-357`, `settings.py:1049-1053` | Pass | [02](02-found.png) |
| 5 | A TV's card has no Full screen | `screens/screens.py:178`, `screens/screens.py:344-347` | Pass | [03](03-tv-card.png) |
| 6 | A card folds and unfolds on its head | `control.py:28` | Pass | [03-fold](03-fold.png) |
| 7 | Theme switched on for the Galaxy: saved; the service opens the page once (adb reverse tcp:8850, `am start -a VIEW` on `/screen?s=…&t=<token>`); the page shows the Theme tab | `control.py:382-387`, `screens/screens.py:404`, `screens/screens.py:420-428` | Pass (adbd.log) | [04](04-theme-on.png) |
| 8 | The panel's x shuts it | `cog.py:569-580` | Pass | [05](05-x-shut.png) |
| 9 | The page's A+ steps the screen's text size by 25 (100% to 125%) | `screens/screens.py:96`, `screens/screens.py:672` | Pass | [06](06-a-plus.png) |
| 10 | A theme picked on the page is used everywhere (the page and the HUD's docks) | `screens/screens.py:659` | Pass (the tap meant for Aurora landed on Acrylic Night after A+ moved the cards; Acrylic Night was applied) | [07](07-theme-picked.png) |
| 11 | A press of the key reopens the panel with the saved switches | `cog.py:541-544` | Pass | [08](08-reopen.png) |
| 12 | Camera switched on: the page gains a tab bar (Theme, Camera); no second `am start` | `control.py:382-387`, `screens/screens.py:404` | Pass | [09](09-camera-on.png) |
| 13 | A second key press shuts the panel | `cog.py:569-580` | Pass | [10](10-key-shut.png) |
| 14 | The page's Camera tab: the camera picked for the screens by name, picture off behind the modes' camera gate | `camera/cameras.py:454` | Pass ("Galaxy S22+ back", "Off: the active mode does not allow the camera."; the first tap did not switch tabs, the second did, see Notes) | [11](11-camera-tab.png) |
| 15 | Phone and tablet cameras listed in the Cameras panel; the screens' camera marked "On your screens" | `camera/cameras.py:184`, `camera/finders.py:242`, `control.py:323` | Pass (Fire Tablet back/front, Galaxy S22+ back/front) | [12](12-cameras.png) |
| 16 | Agent `screens_list`: each screen, connected, text size, tilt and what it shows; 200 | `agent_tools.py:83-93` | Pass (HTTP reply below) | - |
| 17 | Agent `screen_show_request` (Galaxy, approvals, on): an ask "Show Approvals on Galaxy S22+?"; Approve by hardware click; the call with the grant answers done and the page gains Approvals; a repeat answers unchanged without asking | `agent_tools.py:307-321` | Pass | [13](13-ask.png), [15](15-approvals-tab.png) |
| 18 | No tool sets Full screen: `screen_show_request` with `field=full_screen` is refused (400, not in the enum) | `agent_tools.py:307-321`, `screens.md` "Agents" | Pass | - |
| 19 | Full screen switched on for the Galaxy: saved; it goes through Synapse Screen, which is not built for the HUD, so nothing is installed and the log says why | `screens/screens.py:349-357`, `screens/app.py:124-153` | Pass (screens.log: `Synapse Screen not ready … not built for Synapse_HUD`) | [16](16-full.png) |
| 20 | Restart: the screens are found again, the tunnel is renewed, the page reconnects, no second tab | `screens/screens.py:428` | Pass (adbd.log: one `am start` over the whole run) | [17](17-after-restart.png) |
| 21 | A refused switch (the list changed, a field not drawn, not true/false) shows "Not done: …" | `control.py:382-387` | Unit only (`tests/test_screens.py` PanelClickTests): no way to make the panel's own drawn cards stale by a hardware click | - |

`screens_list` reply (step 16):

```
200 {"answer": "allow", "screens": [
  {"name": "Fire Tablet", "serial": "G0W0FIREHD", "connected": true, "text_size": 150, "tilt": 0,
   "show": {"deck": false, "capture": false, "theme": false, "approvals": false, "feed": false, "camera": false}},
  {"name": "Galaxy S22+", "serial": "R5CT22PLUS", "connected": true, "text_size": 125, "tilt": 0,
   "show": {"deck": false, "capture": false, "theme": true, "approvals": false, "feed": false, "camera": true}},
  {"name": "Living room TV", "serial": "TVSTICK001", "connected": true, "text_size": 100, "tilt": 0,
   "show": {"deck": false, "capture": false, "theme": false, "approvals": false, "feed": false, "camera": false}}]}
```

`screen_show_request` replies (step 17, 18): `202 {"answer": "ask", "action": "action:screen_show", "node":
"hud.screens.list", …}`; after Approve, `answer` gave the grant; `200 {"status": "done", "field": "approvals", "on":
true}`; repeated: `200 {"status": "unchanged"}`; `field=full_screen`: `400 bad_args: args.field: does not meet the rule
enum`.

The page's token in the adbd.log `am start` line is not copied here.

## Notes

- Step 14: the first tap on the Camera tab did nothing; the same tap a few seconds later switched. Not investigated. A
  guess, unchecked: the page redraws whole on each minute of its clock (00:58 to 00:59 at that tap), replacing the
  button between press and release. The overlay's page redraws the same way.
- The panel is as tall as the overlay's (640 px). On the VM's small screen it reaches its full height with three cards,
  so it sits at the top of the screen and its last rows are under the taskbar until cards are folded.

## Tests and checks

- `tests.test_screens`: `Ran 17 tests … OK`.
- `tests.test_store`: `Ran 14 tests … OK`.
- `tests.test_drawing tests.test_host`: `Ran 65 tests … OK`.
- `tests.test_service tests.test_settings`: `Ran 28 tests … OK`.
- `tests.test_behaviours tests.test_apps tests.test_monitor tests.test_render tests.test_services_run tests.test_themes
  tests.test_tree tests.test_smoke`: `Ran 78 tests … OK`.
- `tests.test_cameras`: OK.
- `tests.test_service_control tests.test_bridge` (with a throwaway worktree `.venv` and `npm ci --prefix bridge`, both
  removed after): `Ran 22 tests … OK`.
- `scripts/hud_matrix.py --check`: `matrix.md matches the records`.
- the owner's store, a read-only copy (sqlite backup API, `mode=ro`) upgraded with the branch's seed, then deleted:
  `check()` clean, `kept_whole` empty; added 8, updated 2 (`hud.control.screens` and its press, now opening
  `hud.screens`), kept 1, unchanged 381; his docks and the Settings, Services, Stack monitor and Cameras panels
  unchanged.

## Not exercised

- Real phones, tablets and TVs (never touched: Synapse_Overlay drives them); the /24 wireless-debugging scan (the
  stand-ins were connected by hand on loopback).
- Synapse Screen: its install, Full screen, a TV's page and its camera panel over the TV (point 1).
- A phone camera's picture through scrcpy, and a screen's camera picture (shut behind the modes' camera gate while the
  HUD has no modes).
- The battery line and alerts (not ported), and the Settings window's Screens rows (Settings' job).

## Two points reported, not guessed

### 1. Can Synapse_Overlay's Android app (android/screen) be pointed at the HUD without editing Synapse_Overlay?

No, not while the overlay's own copy is on the devices. What I found (read only):

- The app loads nothing but `http://localhost:<Config.PORT>/`: `android/screen/src/com/synapse/screen/Allowed.java:7-26`
  refuses any other port, host or scheme. `Config.PORT` is compiled in by `scripts/build_screen_app.py`
  (`config_java`, line 129); there is no setting or intent extra that changes it.
- The build on the owner's devices is `runtime/tools/synapse-screen.json`: version name `1.0 port 8840 b27b77dc9633`,
  port 8840 (the overlay service's port). The HUD serves on 8850 (`data/seed/config/service.json`), so that build
  refuses every HUD page.
- One package name, `com.synapse.screen` (`AndroidManifest.xml:7`), so one copy per device. Its version name carries
  the port (`version_name`, line 120). The overlay's `ScreenApp.ready()` (`screens/app.py:124-153`) reinstalls its own
  build whenever the version on the device differs, and uninstalls a copy signed with another key
  (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`); the key is per PC (`%LOCALAPPDATA%\Synapse_Overlay\screen-app`, line 18 of the
  build script). A HUD build of the same sources for port 8850 would be reinstalled over by the overlay on its next
  step, and the HUD's would do the same back: the two would take turns replacing each other's app.
- `OverlayService` takes panel commands only from a caller holding DUMP (adb's shell), so both PCs' services could
  drive it, and it draws only URLs on its own port: the HUD's TV camera panel URL (`localhost:8850/camera/panel`) would
  be refused by the overlay's build.

What the HUD needs to serve it, built here and waiting on this point: `/screen`, `/screen/state`, `/screen/act`,
`/camera/panel`, `/camera/state` and screens' camera streams on the tool server's port
(`synapse_hud/core/screens/pages.py`, `synapse_hud/core/cameras/stream.py`), and `ScreenApp` installing
`runtime/tools/synapse-screen.apk` only when its record names the HUD's port (`synapse_hud/core/screens/app.py`).

Ways forward (each needs a ruling; none is built):
- (a) The HUD gets its own app: a copy of the app's sources in Synapse_HUD under its own package name (say
  `com.synapse.hud.screen`) and its own build script for port 8850. Both apps can then live on a device; the overlay's
  is untouched.
- (b) The HUD takes over port 8840 once Synapse_Overlay is retired, and reuses the overlay's build as it is.
- (c) An edit to Synapse_Overlay (a port extra the app accepts): out of bounds for this lane.

### 2. How does the HUD's screens service avoid fighting the overlay's over the same devices?

As built, it does not fight on the owner's PC because it finds nothing there: the service runs adb only once the pinned
platform-tools is in the HUD's own `runtime/tools` (`Screens._need_adb`, the overlay's rule: it never downloads by
itself), and the owner's HUD runtime has none. Both running against the same devices would collide here:

- **The adb server.** One adb server per Windows user on tcp:5037 serves every client; Synapse_Overlay uses the default
  port (no ANDROID_ADB_SERVER_PORT in its code) with platform-tools 37.0.1 (its `runtime/tools/platform-tools/
  source.properties`). A client of another version stops that server and starts its own, dropping every connection,
  tunnel and camera stream the overlay holds. The HUD pins the same 37.0.1, so it would share the server. A second
  server on another port is not a way out: a USB device can be claimed by one adb server only.
- **Shared server state.** Discovery's `adb connect` is harmless, but its `adb disconnect <offline transport>` and
  `adb -s <usb> reconnect` for a device waiting to be allowed act on transports the overlay is using (both programs
  would do the same thing twice). Port forwards: the HUD's `adb reverse tcp:8850` and its removal touch only 8850, not
  the overlay's 8840; scrcpy's `adb forward tcp:0 localabstract:scrcpy_<random>` names are random per run.
- **The devices.** The HUD's `am start -a VIEW` opens a second browser tab beside the overlay's page; the app (point 1)
  would be reinstalled back and forth; the HUD's sweep (`hide_all` on a screen first seen with the app running) would
  remove the overlay's TV camera panel; a phone camera can be opened by one client at a time, and both push scrcpy to
  the same `/data/local/tmp/synapse-scrcpy-server.jar`.

Ways forward (each needs a ruling; none is built):
- (a) One owner per device at a time: the HUD's screens service stays off on the owner's PC (no platform-tools in its
  runtime/tools) until Synapse_Overlay's screens service is turned off, then takes over.
- (b) The HUD reads only while the overlay runs: devices, features, power (discovery and the panel), and leaves
  connect/disconnect/reconnect, tunnels, `am`, installs and scrcpy to the overlay. Its pages and Full screen would not
  reach the devices in that mode.
- (c) A split by device (the HUD drives some screens, the overlay the rest), named in a setting.
