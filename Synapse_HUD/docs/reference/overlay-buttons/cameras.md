# Cameras (control dock)

## 1. What the owner sees and does

The seventh key on the control dock, tooltip "Cameras". Clicking it opens the Cameras menu in its own panel: a "Your
cameras" card with Automatic first, then each connected camera with its type, what it is doing, and icon controls to
show it on his screens and to open or close its window; cameras not connected sit in a "Not connected" card, shut
until he opens it. A second press or the panel's × shuts the menu.

## 2. Behaviour

### The key

```
KEY cameras ON control dock:
  id "cameras", label "Cameras", icon "camera", no hotkey; tooltip = label
  left click -> service (settings-cog, "cameras", {}) -> open_or_shut_menu("cameras")
```

Menu panel mechanics (own panel `settings-control-cameras`, region settings-panel stepped 5 x 32 px, second press or ×
shuts it, "Not done: …" notice, redraw after each click, lines named by index and label): as in
[docks.md](docks.md), "Menu panel".

### The Cameras menu

```
listing = cameras module listing(): each camera row {id, name, kind, position, here, window: none|running|stopped,
          on}, pick = setting camera-pick, shown = the camera screens show now
if no cameras listed: hint "No cameras found yet." ; stop

own = pick if pick is a listed camera, else "auto"
what(c) = the camera kind's label + (", <device>" unless the device name is already in the camera's name)

line "Automatic":
  if own == auto: marked current; text "Showing <shown name>" or "No camera connected"
  else: action auto (icon "use", tip "Choose automatically: a phone's back camera first, then its front")

for each camera c:
  if not here and c != own: goes to the Not connected list: label name, text what(c); no actions
  else line: label name, text what(c)
    status parts (joined ", ", first letter capital; state "running" if on else "stopped"):
      not here (it is his own pick): "Waiting for <device or name> to connect"
      c is what screens show: "On your screens" (+ " for now" if he picked another that is away)
      window open: "window open" (+ ", stopped" if the window's camera is stopped)
      camera on: "camera on"
    actions:
      screen  (icon screen, tip "Show <name> on your screens")   unless c == own or not here
      close   (icon cancel, tip "Close <name>'s window")          if its window is open
      open    (icon open,   tip "Open <name> in its own window")  else, if here
    c == own: marked current
box "Your cameras": those lines (Automatic first)
box "Not connected" (only if any): shut by default, summary "<n> camera(s)"

click an action on a line (row index + label must match as drawn):
  act must be one the line offers now, else refused "<act> is not offered on that line now"
  auto / screen: set camera-pick = "auto" / that camera id -> phones, tablets and TVs show it from now on -> "saved"
  open:  open that camera's window (camera turns on) -> "opened"
  close: close its window (camera stops)            -> "closed"
  unknown camera / not here -> refused with the cameras module's reason
the menu redraws whenever the camera list or a window changes
```

### Agents

```
cameras_list (scope scene): each camera, here, window, on, the pick and the camera shown
camera_window(camera_id, act open|start|stop|close): stop and close at once; open and start are an ask (they turn a
  camera on); open refused when the camera is disconnected; already so -> "unchanged"
no tool sets camera-pick
```

### Settings and storage

```
camera-pick  string, readOnly in Settings (only this menu sets it), default "auto", options from the cameras
cameras      list kept by the overlay (id, device, position, kind, available readOnly)
windows      memory only
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:11`; click `synapse_overlay/cog.py:541-544`, `cog.py:569-580`.
- Menu: `synapse_overlay/control.py:270-343`; click `control.py:414-415`, `control.py:421-434`.
- Action icons and tips: `synapse_overlay/panels.json` "control" actions.
- Cameras module: `synapse_overlay/camera/cameras.py:391-400` (listing), `cameras.py:419-443` (window_act),
  `cameras.py:325` (menu redrawn).
- Settings: `schemas/overlay-settings.v1.schema.json:461-462`; readOnly fields `synapse_overlay/settings.py:1049`.
- Agents: `synapse_overlay/agent_tools.py:208-226`.
- Settled: archive/PRD/prd.json REQ-0032, REQ-0033, REQ-0047 rev 9; changelog 2026-11-12 TASK-0066 (Connected /
  Disconnected words).
- the owner, 2026-11-14 (code comment `control.py:28-29`): one card of lines in place of the pick's chips over a second
  list of the same cameras ("a mess"). The owner, 2026-11-14 09:58: "ameras shown on the cameras screen whats that supposed
  to be?"
- the owner, 2026-11-12 18:10: "whats this slop that says Here Now under cameras ... a simple connected/disconnected would
  be better".
- Where sources differ: REQ-0047 says "Cameras (start and stop each)"; the menu offers show on screens and open/close
  the window (start/stop are in the camera window itself). The code is the truth.
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees (Automatic, show on screens, open/close window, Not connected card, camera_window asks for open and start).

## 4. What the HUD does not have yet

Built on feat/cameras (evidence: `docs/evidence/cameras/README.md`): the key, the panel, the list kept from this PC's
USB cameras (webcams through DirectShow, a PS3 Eye on WinUSB), the camera-pick, camera windows with their stream, and
the agent tools `cameras_list` and `camera_window`. Still missing, because what they rest on is not in the HUD yet:

- Phones' and tablets' cameras (the overlay's `finders.android_cameras` and `phone.py`): they come from the Screens
  feature's adb discovery, which the HUD does not have yet.
- Screens showing the pick (a phone's or tablet's Camera tab, a TV's camera panel, `cameras.screen_view`): the
  Screens feature. The pick is kept and said on the panel; nothing else reads it yet.
- A linked host's cameras (`host_agent/link.py`): the HUD has no linked hosts yet.
- The modes' camera gate (`captures_on`): the HUD has no modes; only windows view cameras, and they run whatever the
  mode, as the overlay's do.
- The Settings window's Cameras group rows (each camera's name and Connected/Disconnected words, `row_view`) and the
  launcher's Cameras heading: those belong to Settings and the launcher, not this button.
