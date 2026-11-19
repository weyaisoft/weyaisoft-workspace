# Start-up and the service

## 1. What the owner sees and does

The overlay runs as one hidden process per Windows session, with no console. He starts, stops and checks it with
`scripts/overlay_service.py start | stop | status`, and can have Windows start it at his logon (`logon-on`, removed with
`logon-off`). A second start finds one already running and leaves it. When it starts, every container a client left is
drawn again (toasts and expired ones gone), his bypass warnings come back, and his docks, the cog and the launcher are
drawn; asks that were waiting are cancelled. When it stops, it hands the lights back, stops the cameras and the services
it started, and closes cleanly.

## 2. Behaviour

### One copy per session

```
pythonw -m synapse_overlay (from .venv), hidden
named mutex Local\SynapseOverlay.Service:
  already held -> log "already running; this copy exits" with its pid, exit 0
  held now -> remove a runtime/service.json a copy that did not stop cleanly left
named event Local\SynapseOverlay.Stop (manual reset): already there -> reset (a stop meant for the last copy)
--runtime DIR (the tests): the mutex and event names end in a 12-hex digest of that folder, so it never meets the real
  one
exit codes: 0 clean stop or already running, 2 config refused, 1 any other failure (logged by kind and message)
```

### Start order

```
log "starting" {pid, port, runtime}
store (runtime/overlay.db) -> monitors (DPI aware) -> the host client (Styles on runtime/styles, FrameStore on the
  layout in use's frames) -> OverlayScreens -> Services -> Hub -> his layouts folder -> Settings (modes, approval modes,
  the settings registry; secrets sealed in runtime/secrets; runtime/services.json and its tokens imported once on the
  first start with the registry, the file left in place, never read again) -> log what the settings import did
  -> LayoutSwitch -> hotkeys -> attention (media in runtime/attention/media) -> AutoHide -> linked hosts -> stack
  monitor -> the tool server (bound now: a port in use fails before anything is drawn) -> screens -> cameras ->
  his io layouts and the Feed -> voice -> lights
then: hub.start() (the store's sweep, then every container left drawn again), settings.start() (each bypass
  warning, the override's warning, the cog, the launcher and docks, the services he enabled), attention, linked hosts,
  monitor, server, screens, audio devices, speech, lights, the foreground watch
runtime/service.json {pid, port} written once the port answers (temp file then replace)
log "started" {port, monitors, skin, mode, containers_dropped, asks_cancelled, grants_lapsed}
each second until the stop event: hub.tick(); the monitors read again, a change drawn again to fit and logged
  ("monitors changed"); a tick failure logged once per distinct reason ("tick failed") and tried again next second
```

### Restart behaviour

```
the store's sweep at start: toasts and containers past their lifetime dropped; pending asks cancelled (told to their
  asker); every grant deleted
every other container drawn again; the overlay's own parts (cog, bell, launcher, docks, monitor) drawn by their modules
the host process (the windows): started on the first part; exits when its last part closes; a part the host lost is
  drawn again at the next tick; a host that dies -> its parts acknowledged as lost, "host stopped" logged with the
  last lines it wrote; a failed start -> controls not offered for 60 s, then tried again
the service itself has no watcher: nothing starts it again after a crash (the logon task starts it at logon only;
  its XML has no restart setting)
```

### Clean stop

```
scripts/overlay_service.py stop -> set the stop event; wait up to 30 s for the process (or, before it wrote its pid,
  for the mutex) to go
the service: log "stopping" {why}; then close in this order (the reverse of how they were registered):
  service.json removed -> foreground watch -> speech -> audio devices -> screens (their tunnels removed) -> lights
  (iCUE has its devices back, Synapse's OpenRGB ends) -> cameras (every stream ends) -> the tool server -> the
  settings panel's kept-item calls -> the services Synapse started (stopped) -> the stack monitor -> each linked
  host's tunnel -> attention -> the services' clients -> the host -> the store
log "stopped"
the same order runs when start-up fails part way
```

### The service script and the logon task

```
start: a copy still stopping -> wait up to 30 s; still running -> "already running: pid N, port P" (exit 0);
  else launch .venv's pythonw -m synapse_overlay detached and hidden (DETACHED_PROCESS | CREATE_NO_WINDOW, the repo
  as its folder, no pipes) and wait up to 30 s for service.json and its port to answer -> "started: pid, port";
  exited -> "did not start (exit N); see runtime/logs/service.log"
status: "running: pid N, port P" (exit 0) or "not running" (exit 1)
a copy this user cannot reach (started elevated) -> "a copy is running that this user cannot reach (was it started
  elevated?)"
logon-on: schtasks /Create "Synapse Overlay" from XML: logon trigger for USERDOMAIN\USERNAME, run as that user,
  InteractiveToken, LeastPrivilege (no elevation), IgnoreNew (one copy), start and keep running on battery, no time
  limit, priority 5, pythonw -m synapse_overlay in the repo folder; always on runtime/
logon-off: schtasks /Delete
schtasks runs hidden (CREATE_NO_WINDOW)
```

### Runtime config

```
runtime/config.json, optional:
  port: a whole number 1-65535 (default 8840)
  allowed_origins: exact browser origins (scheme://lower-case-host[:port], no path, no wildcard, not "null")
  any other key, a repeated key, or a file that is not a JSON object -> log "config refused" with the reason, exit 2
the tool server binds 127.0.0.1:<port> with SO_EXCLUSIVEADDRUSE, so a second server cannot share the port
```

### Pinned downloads

```
nothing is downloaded by the service; scripts fetch into runtime/ and refuse anything that is not the pinned file:
  get_platform_tools.py: Google platform-tools 37.0.1, 8,044,989 bytes, SHA-256 pinned in screens/adb.py; refused
    before unpacking; nothing run; the service picks it up within a minute
  get_scrcpy_server.py: scrcpy-server 5.0.1, 733,930 bytes, SHA-256 pinned in camera/phone.py; pushed to a phone
    only when the owner starts its camera
  get_kokoro.py: Kokoro model-files-v1.1 (voice.md)
  build_screen_app.py: Synapse Screen built without Gradle from pinned Temurin JDK 17.0.21+9, build-tools 34 and
    platform 34 (each URL, size and SHA-256 pinned, refused before unpacking); signing key outside the repo, its
    password DPAPI-sealed and passed only by an environment variable; every tool hidden
```

### The database

```
runtime/overlay.db, SQLite, WAL, foreign keys on, one connection shared under a lock, explicit transactions
  (BEGIN IMMEDIATE; nested use joins the outer one)
MIGRATIONS: forward-only, numbered by schema_version (9 steps: principals, containers, items, events, results,
  asks, grants; asks.asked_by/button; settings_state, approval_modes, modes_hidden; settings_values, settings_meta;
  attention_items, attention_media; screens, screen_alerts; screen_ids; attention_items.seen;
  containers.from_layout); append only, never edit a shipped step
a database at a later version -> StoreError "... is at schema version N; this build knows up to M"; left as it was
  and not held open
bounds: the last 1000 events; long results to 20,000,000 characters in all, oldest first
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16).

- Start-up and stop: `synapse_overlay/main.py:1-41` (contract), `main.py:90-98` (names, port, tick, log size),
  `main.py:115-175` (names, state, running, stopping, request_stop), `main.py:193-214` (config), `main.py:261-265`
  (state file), `main.py:274-313` (run, single copy), `main.py:316-463` (serve: start order, tick, stop).
- Restart: `synapse_overlay/store.py:268-290` (sweep), `synapse_overlay/hub.py:184-191` (start), `hub.py:203-214`
  (tick); host process `synapse_overlay/client.py:1-12`, `client.py:28-31`, `client.py:281-288`, `client.py:334-360`.
- Script and logon task: `scripts/overlay_service.py:1-15`, `overlay_service.py:33-37`, `overlay_service.py:53-109`,
  `overlay_service.py:113-149`.
- Config and port: `main.py:193-214`; `synapse_overlay/service.py:96-129`, `service.py:733-740`.
- Downloads: `scripts/get_platform_tools.py:1-11`, `synapse_overlay/screens/adb.py:32-37`;
  `scripts/get_scrcpy_server.py:1-12`, `synapse_overlay/camera/phone.py:33-36`; `scripts/get_kokoro.py:1-13`;
  `scripts/build_screen_app.py:1-22`, `build_screen_app.py:51-59`, `build_screen_app.py:71-98`.
- Database: `synapse_overlay/store.py:1-24`, `store.py:34-37`, `store.py:40-136`, `store.py:147-197`.
- Settled: archive/PRD/prd.json REQ-0013 rev 2 (every process hidden, the service included).
- Where sources differ: the docstring's stop order (`main.py:28-31`) puts each linked host's tunnel before the
  services Synapse started; the code closes the services Synapse started first (`settings.runner.close` is registered
  after `linked.close`, `main.py:367`, `main.py:373`, and an ExitStack closes in reverse). The code is as stated.

## 4. What the HUD does not have yet

Has:

- One copy per session: mutex `Local\SynapseHUD.Service`, stop event, a digest-named pair for another runtime folder;
  a second start exits 0 (`synapse_hud/lifecycle.py:1-22`; `synapse_hud/__main__.py:44-46`).
- start, stop and status, hidden and detached (`scripts/hud_service.py:1-20`); runtime/service.json once the port answers
  (`__main__.py:94`).
- Restart after an unexpected stop: a watcher starts the HUD again after restart_wait_s, up to restart_limit in
  restart_window_s, and is itself replaced if killed (`synapse_hud/supervisor.py:1-25`;
  `data/seed/config/service.json:18-20`); processes a killed HUD left running are ended at the next start
  (`synapse_hud/children.py:1-12`). The overlay has no such watcher.
- A clean-stop order: services Synapse started, voice, lights, cameras, linked hosts' tunnels, screens, providers, the
  server, services, the store (`__main__.py:100-109`).
- A config record with port (8850), allowed_origins and request limits, checked by its kind
  (`data/seed/config/service.json`; `data/seed/kinds/config.json:13`); a record that cannot be read, or a port that
  cannot be taken, exits 2 with the reason in service.log (`__main__.py:57-62`).
- Pinned downloads: `scripts/get_screen_tools.py` (platform-tools and scrcpy-server at the overlay's pins),
  `scripts/get_kokoro.py`, `scripts/build_screen_app.py`.
- SQLite in WAL, forward-only migrations, a newer database refused (`synapse_hud/core/store.py:1-14`,
  `store.py:51`, `store.py:258`, `store.py:302-313`).
- Docks reopened in place from the store after a restart (`supervisor.py:11-13`).

Lacks:

- Run at logon: built on hud/logon (`scripts/hud_service.py logon-on` and `logon-off`, task "Synapse HUD", running
  the watcher `synapse_hud.supervisor` so a HUD that dies is started again).
- The start and stop lines in service.log: built on hud/logon as "starting: pid, runtime", "started: port",
  "stopping" and "stopped" (`synapse_hud/__main__.py`). Not built: the overlay's counts on "started" (the HUD holds
  asks and grants in memory, so a start always has none) and "tick failed" (the HUD has no single tick).
