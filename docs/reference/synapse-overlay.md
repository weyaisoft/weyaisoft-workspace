# Synapse_Overlay: reference summary

Synapse_HUD is a rewrite from the ground up. `D:\Projects\Synapse_Overlay`
(github.com/weyaisoft/Synapse_Overlay) is a reference only: read it, don't copy it wholesale, and never edit or run it
from here. `D:\Projects\Synapse_Overlay-grant` is not a separate project. It is a second checkout of the same repo
on an older branch (`chore/fleet-gate-update`).

Read on 2026-11-14 at commit `b84ae6e` on branch `feat/bell-dock-uniform`. Figures below come from that checkout; the
"what works" claims are the old repo's own (its README, checked 2026-11-13), not re-tested here.

## What it is

It's an always-on-top overlay for the owner's Windows PC, driven by agents. Agents (T3 Code threads and services such as
Training_Assistant) use its tools to put information, notifications and questions in front of the owner without
interrupting him. He answers on the PC or on another screen (tablet, phone, TV), and the answer goes back to the
agent's thread as its next turn. The agent says what an item is and how urgent it is. The overlay's own logic and
the owner's settings are supposed to decide where and how it reaches him, but that routing was never built.

The overlay grew well beyond that core. It also covers docks and a launcher, themes, a PC stack monitor, PC lighting,
cameras, second screens, capture modes, approvals and grants, a Kokoro voice, and an input/output feed.

It started inside Training_Assistant (TA) and moved out into its own repo (archived decision DEC-0001). The Fleet
fresh start was on 2026-11-09. Pre-Fleet records sit in `archive/` (54 requirements, 41 architecture items, 72
implementation items, 12 decisions).

## Size and stack

- 722 tracked files, 776 commits, 44 test modules (`unittest`).
- The `synapse_overlay/` package is about 41,700 lines, Python plus HTML, JS, CSS and JSON. The largest files are
  `host/panel.html` (4,276 lines), `settings.py` (2,781), `host/host.py` (2,240), `hub.py` (1,508),
  `monitor/monitor.py` (1,318) and `service.py` (1,160).
- Python 3.12 on Windows, with exact pins in `requirements.txt` (about 130 packages). The main ones:
  - pywebview 6.2.1 (WebView2 through pythonnet/WinForms), patched at source by `host/patch.py`
  - utcp and utcp-http for the tool protocol
  - jsonschema, psutil, winrt (media sessions), PyAV and numpy (cameras), pyusb (PS3 Eye)
  - cuesdk (iCUE) and openrgb-python (lighting)
  - kokoro-onnx, onnxruntime, misaki and spaCy (voice), SoundCard (audio)
- An Android app, "Synapse Screen" (`android/screen`, 4 Java files, built without Gradle). It shows the overlay's
  pages on screens that have no browser (Google TV), over an adb reverse tunnel.
- A Linux agent, `host_agent/agent.py` (standard library only). It runs on linked Linux hosts and reports their
  CPU, RAM, disk, GPU, T3 status and cameras over an SSH tunnel.

## How it is built

- **Service** (`main.py`, `service.py`): one hidden process per Windows session (named mutex). An HTTP server on
  127.0.0.1:8840 serves a UTCP manual at `GET /utcp` and tools at `POST /tools/<name>`. Each agent has its own bearer
  token, stored as a SHA-256 hash, and each tool needs a scope. Live state is kept in SQLite (`runtime/overlay.db`).
  `scripts/overlay_service.py start|stop|status` controls it.
- **Agent tools**: 66 tools (manual 1.13.0; the old README's "56, manual 1.11.0" was out of date). Agents reach them through the `synapse-overlay` MCP bridge, which is set
  up for every Claude and Codex session on the PC. Groups:
  - containers and items, which are agents' own panels with buttons, toggles and inputs, plus events
  - attention items (`attention_post`: notify, ask or review, with urgency fyi, needs_you or urgent; `reply_to` sends
    the answer back to a T3 thread)
  - approvals and grants
  - the scene (`scene_get`, `scene_snapshot`), which is what the owner currently sees
  - skins and layouts, settings (read only), monitor, screens, cameras, lights, docks, modes and services
  - the input/output streams
  - Anything that changes the owner's setup asks for his Approve first (archived decision DEC-0012).
- **Host** (`host/host.py`, `panel.html`): a separate process that talks to the service over stdin/stdout in JSON
  lines (`protocol.py`). It draws every part (panel, dock, HUD, toast, launcher) in its own frameless, see-through,
  topmost WebView2 window. These windows never take focus unless the owner clicks or uses a hotkey, and they are
  excluded from screen capture. It also handles:
  - click-through, lock, auto-hide and edit mode (move and resize)
  - pinning a part to another app's window, and see-through marks drawn over other apps
  - stacking rules, and a lot of Win32 detail on focus and stacking order
- **Schema-driven UI**: panels (`panels.json`), menus (`menus.json`), layouts, themes (21 themes,
  `overlay-theme.v2`) and the settings registry are all JSON files checked against JSON Schemas (`schemas/`). The
  settings panel (the "cog") is drawn from the registry. Secrets are sealed in `runtime/secrets`.
- **Second screens** (`screens/`): finds Android devices over adb (bundled platform-tools), opens adb reverse
  tunnels, and serves a screen page at `/screen` with a token per screen. The page has a deck, capture, theme,
  approvals (read only), camera and the Feed. Battery alerts arrive as attention items.
- **Voice** (`voice/`): Kokoro-82M through ONNX on the CPU, with British and American lexicons and speech rules. It
  plays on Windows audio devices with a queue, Stop, interruptions and quiet hours, and highlights words on screen in
  time with the speech ("karaoke").
- **Feed / IO hub** (`io_hub.py`, `io_router.py`, `feed.py`): input and output streams that any repo can post to once
  the owner grants it. Routes send entries to screens' Feed tabs and the PC feed panel, and can read them aloud.
- **Other parts**:
  - stack monitor: T3 health, agents, CPU, RAM, VRAM
  - docks and launcher (programs the owner starts)
  - services the owner enables or restarts
  - cameras found by themselves: webcams, phones through scrcpy, PS3 Eye on WinUSB, Linux hosts
  - PC lighting that follows the theme and flashes alert colours (iCUE plus OpenRGB)
  - capture modes and approval modes
  - auto-hide over full-screen video, and per-program layouts that follow the app in front
  - configurable hotkeys

## State at the time of reading

The old repo's README says these work: agent tools, the bell and attention panel, auto-hide over video, the stack
monitor, docks, themes, lighting, and screens and cameras found by themselves. An answer going back into a T3 thread
was proven once (2026-11-10) and not repeated since.

There are 38 open issues and 2 open pull requests. 11 of those issues are tests failing on `master`. Many more are
triage lists of edge cases from reviews.

The core purpose is the least finished part. Its own gap list (`docs/features-tools.md`) ranks these as the gaps that
matter most:

1. Agents aren't told when to use the overlay or to pass `reply_to` (#5).
2. Nothing reaches the owner off the PC: screens can't show attention items, asks or agent panels, and can't answer
   them (#7).
3. No routing: the overlay knows the app in front, full-screen video and which screens are live, but uses that only
   for auto-hide (#8).
4. No chat with a T3 thread (#9).
5. Agents can't ask for a setting change (#10).

The umbrella issue is #4, "Agent interaction framework". Also open: overlay sessions (#6) and repo plug-ins (#11).

## Lessons it recorded (worth keeping)

- OpenRGB probing Corsair devices breaks the K95 keyboard's keys. Restrict OpenRGB to an explicit detector list and
  drive Corsair devices through iCUE only.
- Android dims click-through overlays. For an opaque overlay use `FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCH_MODAL` with
  alpha 1.
- Don't reopen the page on a browser screen to check it is showing: it steals the screen and stacks tabs. Let the
  page reconnect by itself.
- A script run from a branch with a new database migration moves the live database forward under the running service.
  Run anything that opens `runtime/` only from the checkout the live service runs.
- A safety gate inside a shared tick can be skipped when an earlier step raises. Run gates first, use try/finally,
  and treat a read error as "not allowed".
- Phone cameras through scrcpy: adb 37 answers on stderr, the server deletes its jar after each run, and a camera has
  only one owner at a time.
- A maximised window looks like full-screen video. Count a window as full screen only when it covers the monitor
  exactly.
- On this PC, Windows refuses `SetForegroundWindow` from background processes. To let a click focus a text field,
  clear `WS_EX_NOACTIVATE` while the pointer is over it, then hand focus back afterwards.
- A layered window with a single alpha value made faded panels show white. Per-pixel DWM blending with a black form
  background behaves correctly.

## Observations for the rewrite (mine, not decisions)

- Over-built for its purpose. Most effort went into surfaces (themes, docks, cameras, lighting, voice, monitor),
  while the core loop is still incomplete: post an item, let routing decide where it goes, the owner answers from any
  device, the answer reaches the thread.
- Complexity piled up. Several 1,000-line-plus modules, a 4,276-line single HTML page, a patched pywebview, about 130
  pinned packages, and trace-ID comment headers on every file.
- Its quality gates aren't holding: 11 open "tests fail on master" issues, and features merged with their review
  edge cases parked in triage issues.
- Worth reusing as ideas: the tool contract (scoped tokens, schema-checked inputs, Approve before changing the owner's
  setup), the attention item model (kind plus urgency plus reply_to), the scene read-back for agents, the
  no-focus/no-capture window rules, and the recorded hardware lessons above.
