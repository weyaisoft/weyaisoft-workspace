# Logging (the service log)

## 1. What the owner sees and does

The overlay keeps one log, runtime/logs/service.log: a line per event in JSON, stamped with his local time. It says
when the service started (with how many asks it cancelled and grants it let lapse) and stopped, every tool call (who,
which path, the status, an error's code), and what went wrong in the host, the frames, the settings, the screens, the
cameras, the lights, the linked hosts and the voice. It never holds a token or a call's inputs. A file over 1 MB rolls
over, three old ones kept. A native crash writes its stacks to runtime/logs/crash.log. The stack monitor's Logs tab
reads service.log as one of its sources (stack-monitor.md).

## 2. Behaviour

### The file

```
open_log(runtime): runtime/logs/service.log (folder made if missing)
  RotatingFileHandler maxBytes 1,000,000, backupCount 3 -> service.log, service.log.1 .. service.log.3; UTF-8
  its own unregistered logger at INFO: nothing else writes through it
emit(payload):
  payload not an object -> {"message": str(payload)}
  line = JSON {"at": local time with its offset, to the millisecond (isoformat timespec milliseconds), **payload}
    ensure_ascii false, anything not JSON written as text
pythonw has no console: a start-up failure shows only here ({"service": "failed", "reason": "<Type>: <message>"} cut
  to 600)
```

### What each line holds

```
service:   "starting" {pid, port, runtime} | "started" {port, monitors, skin, mode, containers_dropped, asks_cancelled,
           grants_lapsed} | "already running; this copy exits" {pid} | "config refused" {reason} | "failed" {reason} |
           "tick failed" {reason} (once per distinct reason) | "stopping" {why: stop event | wait failed (code)} |
           "stopped"
a tool call (one per request, after the reply is built):
           {"overlay_api": the path without its query, 80 chars, "principal": the token's name or null, "status": HTTP
           status, "error": the error's code when status >= 400}
           never a token, a header or the inputs; the HTTP server's own per-request line is switched off
settings:  "services.json imported" {names and whether a token came, never a token} | "registry refused; last good
           copy in use" {reasons} | "values back at their default" {keys} | "docks file refused; last good copy in
           use" {reasons}
overlay:   the host and frames: "host failed to start", "host stopped" {exit, panels_closed, log: the host's last 8
           stderr lines}, "control failed", "frame not kept", "acknowledge failed", "panel refused", "controls
           unavailable", "on_keys failed", "on_shown failed", "listener failed", "edit mode ...", "monitors changed"
           {monitors: area, dpi, primary}, "frames moved to their screen's key" {count}, "frames moved into the layout
           in use", "frames file missing; the last good copy is in use", layout switch and foreground watch failures
io:        "listener failed" {entry, error}
autohide:  "video check failed" {reason} (once per reason)
camera / cameras, lighting, linked_hosts, screens, voice: their own finds, failures and state changes (e.g. screens
           "found", "gone", "battery alert"; voice "Kokoro loaded", "stopped"; linked_hosts "setup")
```

### The crash log

```
open_crash_log(runtime): runtime/logs/crash.log; one line per start "<local time> service started, pid N"; a file
  over 1,000,000 bytes is started afresh; faulthandler writes a native crash and every thread's stack there
  (a crash inside a device library ends the process before any Python log line can run)
```

### The host's own output

```
the host process writes its logs to stderr; the service keeps its last 40 lines in memory and puts the last 8 into
  "host stopped" or a failed start's reason; they are not written to service.log line by line
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16).

- File, rotation, format: `synapse_overlay/main.py:33-37` (contract), `main.py:96` (1 MB, 3 kept), `main.py:217-230`
  (open_log), `main.py:247-258` (crash log), `main.py:274-288` (run).
- Lifecycle lines: `main.py:299`, `main.py:320-322`, `main.py:442-444`, `main.py:453-462`.
- Tool-call line: `synapse_overlay/service.py:16-17`, `service.py:1103-1104`, `service.py:1119-1121`.
- Settings lines: `main.py:233-244`. Host lines: `synapse_overlay/client.py:64`, `client.py:334-360`,
  `client.py:440-476`; frames `synapse_overlay/style.py:15-22`. Other modules' lines: every `emit({"<area>": ...})`
  in `synapse_overlay/` (e.g. `synapse_overlay/io_hub.py:208`, `synapse_overlay/autohide.py:145`,
  `synapse_overlay/screens/discovery.py:141`, `synapse_overlay/voice/engine.py:161`,
  `synapse_overlay/host_agent/link.py:339`).
- Host stderr: `synapse_overlay/host/host.py:8` ("Logs go to stderr"), `client.py:334-335`.
- Read by the stack monitor: `main.py:369`; `synapse_overlay/monitor/monitor.py:344`, `monitor.py:542`.
- Settled: archive/PRD/prd.json REQ-0008 rev 7 (tokens never in logs).

## 4. What the HUD does not have yet

Has:

- runtime/service.log rolling at 1 MB with three old files kept, as the overlay's (`synapse_hud/__main__.py:119-140`),
  holding start-up failures, what a killed HUD left running and the watcher's restarts, give-ups and clean stops
  (`__main__.py:50`, `__main__.py:61`; `synapse_hud/supervisor.py:24`, `supervisor.py:114`, `supervisor.py:168`).
- runtime/crash.log from faulthandler, a line per start (`__main__.py:149-155`).
- Separate rolling logs for the host, providers, cameras, screens, lights, linked hosts and the voice
  (`__main__.py:63`, `__main__.py:77-84`; `__main__.py:13-21`).

Partial:

- Line format: each line is "YYYY-MM-DD HH:MM:SS " plus text (service.log) or plus JSON (the line logs), local time to
  the second with no offset (`__main__.py:139`, `__main__.py:143-146`); the overlay writes one JSON object per line with
  "at" in local time with its offset, to the millisecond.

Lacks:

- A line per tool call: the server builds {path, caller, status, error} (`synapse_hud/service/server.py:243-244`) but
  `build()` is called with no emit, so it is dropped (`synapse_hud/service/__init__.py:10`, `__main__.py:58`).
- The service lifecycle lines: starting, started, stopping and stopped are built on hud/logon (service.md); still
  missing are started's counts and "tick failed" once per reason.
