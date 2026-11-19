# Synapse_Overlay buttons, as pseudocode

One file per Synapse_Overlay button, for rebuilding each in the HUD. Each file is meant to be enough on its own: what
the owner sees, the whole behaviour as pseudocode, the source line for every step, and what the HUD lacks for it.

Read from `D:\Projects\Synapse_Overlay` at master `eccb6d3` (2026-11-15). Paths in the files are relative to that
repo. Where the overlay's code and its docs or records disagree, the code is taken as the truth and the difference is
noted in the file.

## Files

Control dock (the part keyed `settings-cog`), left to right as `synapse_overlay/dock_keys.json:5-14` orders them:

| Button | File | What it does |
|---|---|---|
| Docks | [docks.md](docks.md) | Opens the Docks menu: make a dock, open or close each dock and the Notifications dock |
| Edit | [edit.md](edit.md) | Turns edit mode on or off for every part (same as Ctrl+Alt+Enter) |
| Layout | [layout.md](layout.md) | Opens the Layout menu: use a saved layout, save a new one, auto-switch, each layout's theme |
| Theme | [theme.md](theme.md) | Opens the Theme menu: one switch per theme, only one on (Ctrl+Alt+T opens it) |
| Services | [services.md](services.md) | Opens the Services menu: each service's state with Enable, Disable, Restart |
| Stack monitor | [stack-monitor.md](stack-monitor.md) | Opens or shuts the stack monitor panel |
| Cameras | [cameras.md](cameras.md) | Opens the Cameras menu: which camera screens show, open or close each camera's window |
| Screens | [screens.md](screens.md) | Opens the Screens menu: what each phone or tablet shows, and Full screen |
| Lights | [lights.md](lights.md) | Opens the Lights menu: follow the theme, lights off, brightness |
| Settings (cog) | [settings.md](settings.md) | Opens or shuts the Settings window |
| Settings, Services group | [settings-services.md](settings-services.md) | Adds, edits and removes a service; its token sealed |

Notifications dock (the part keyed `attention-bell`), left to right as `dock_keys.json:17-20` orders them:

| Button | File | What it does |
|---|---|---|
| Hide everything | [hide-everything.md](hide-everything.md) | Hides every other part, then reads Show everything (same as Ctrl+Alt+Backspace) |
| Mute the voice | [mute-the-voice.md](mute-the-voice.md) | Turns the voice off (stopping what it says) or back on |
| Bell (Attention) | [bell.md](bell.md) | Opens or shuts the attention panel; shows the open count, rings, chimes |

the owner's own docks (parts keyed `programs-dock-<id>`):

| Button | File | What it does |
|---|---|---|
| A program slot | [program-slot.md](program-slot.md) | Click starts or fronts the program; right-click run menu; open state; close warning; restart |
| A dock's ⋯ menu | [dock-menu.md](dock-menu.md) | Add an app, Rename, Fill with most used, Remove this dock, Close this dock, Opacity, Clicks pass through, Reset |
| Every dock's menus | [dock-menus.md](dock-menus.md) | Each part's ⋯ and right-click menus and each key's, entry by entry, with what the HUD has |

Features behind more than one button:

| Feature | File | What it does |
|---|---|---|
| Linked hosts | [linked-hosts.md](linked-hosts.md) | Settings rows with Set up, the SSH tunnel and agent, the monitor's Linked hosts card, a host's cameras |
| Hotkeys | [hotkeys.md](hotkeys.md) | Hide everything, Edit mode, Launcher and Theme keys held anywhere; set, refused and reset in Settings' Hotkeys group |
| Scene capture | [scene-capture.md](scene-capture.md) | scene_capture and scene_snapshot (agent tools), and what the scene and describe never return |
| The voice | [voice.md](voice.md) | Kokoro, the pinned model files, the speech rules, the one speech queue, speakers, Stop, word timing, the Voice page |

Features with no button, read at master `885a329` (2026-11-16):

| Feature | File | What it does |
|---|---|---|
| Approvals and grants | [approvals.md](approvals.md) | The trusted ask window, grants, needs_approval, bypass mode and its standing warning, agents asking before changing his setup |
| Auto-hide | [auto-hide.md](auto-hide.md) | A part hiding after its delay and showing on hover (full-screen video is in video-hide.md) |
| Launcher | [launcher.md](launcher.md) | Ctrl+Alt+L: search, new docks, cameras, themes, Edit, Attention, Stack monitor |
| The Feed | [feed.md](feed.md) | Input and output streams, per-repo grants, routes, the Feed tab and PC panel, screen layouts, long output |
| Agent tools | [agent-tools.md](agent-tools.md) | All 66 tools: scope, inputs, what each does and whether it asks first |
| The service | [service.md](service.md) | One copy per session, run at logon, restart and clean stop, config, pinned downloads, the database |
| Security | [security.md](security.md) | Loopback only, tokens and scopes, origin checks, what logs never hold, reserved ids, no client HTML |
| Logging | [logging.md](logging.md) | The service log: its lines, local time, rotation |
| Window frame and skins | [window-frame.md](window-frame.md) | Title bar, padlock, ⋯, ×, resize and kept size; skins |

Agent tools with no button of their own:

| Tool | File | What it does |
|---|---|---|
| settings_get | [settings-get.md](settings-get.md) | the owner's settings with a version, never a secret; waits for a newer version |

## How a click travels in the overlay (shared by every file)

1. The part's page (`synapse_overlay/host/panel.html`) posts `{ta: "click", control_id, values}` to the host process.
2. The host (`synapse_overlay/host/host.py:1252-1331`) either does the click itself (Edit and Hide everything only,
   `host.py:1607-1614`) or sends `clicked` to the service.
3. The service routes a click on an overlay part by its key prefix (`synapse_overlay/hub.py:339-350`, `hub.py:604-605`):
   `settings-` to the cog (`cog.py`), `attention-` to `attention.py`, `programs-` to `programs.py` (which hands docks to
   `docks.py`, `programs.py:193-196`), `monitor-` to the stack monitor.
4. A refused click (HubError) is shown on that button as a failed state with the reason (`client.py:442-451`).
5. A closed part (its ×) comes back to the service as `closed` and goes to that module's `dismiss(key, "owner")`
   (`hub.py:668`); a window the host lost goes to `dismiss(key, "lost")` (`hub.py:680`).

## Sources checked

- Code: every file's steps carry file:line.
- Records: `archive/PRD/prd.json` (REQ-0046 to REQ-0054), `archive/changelog.json`, `archive/decisions.json`
  (DEC-0009, DEC-0012), `archive/docs/build-plan.md`.
- Project memory: `memory.py search` with `FLEET_MEMORY_PROJECT=synapse-overlay` returned nothing for any query and
  `topics` says no decisions are recorded, so it added nothing.
- the owner's own words: the overlay's session transcripts under
  `C:\Users\owner\.claude\projects\D--Projects-Synapse-Overlay\` (user messages, times as logged, GMT) and the quotes the
  code carries in its comments with their dates.
- The overlay's build thread (Fleet Scout Advisory): its per-button write-up (item 29239, 2026-11-16 00:15) was read
  in full and each of its extra points checked against the code before being folded in; each file's sources say what
  it added and where it differs. It differs from the code in two places, both in program-slot.md (the open key's
  tooltip, and what an agent's dock_slot_start does for a program the owner opened himself); the code is taken as right.
  It also flagged overlay text that is out of date (the overlay_hide and monitor_panel tool descriptions, the hotkeys
  schema's "Settings and themes" title) and logged overlay issue #87 (a restart forgets Hide everything).
- `docs/reference/synapse-overlay.md` and `synapse-overlay-features.md` in this repo were not used as a source; every
  claim here comes from the overlay's code or records.
