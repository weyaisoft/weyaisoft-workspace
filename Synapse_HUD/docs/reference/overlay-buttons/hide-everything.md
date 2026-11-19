# Hide everything (Notifications dock)

## 1. What the owner sees and does

The left key on the Notifications dock, an eye-off icon with the tooltip "Hide everything (Ctrl+Alt+Backspace)" (his
own key if he changed it). Clicking it hides every other overlay part; the Notifications dock stays, and this key now
shows an open eye with the tooltip "Show everything (Ctrl+Alt+Backspace)". Clicking it again shows everything. The
hotkey does the same, except that from the hotkey the Notifications dock hides too (the hotkey is the way back).

## 2. Behaviour

### The key

```
KEY hide ON Notifications dock:
  id "hide", label "Hide everything", icon "hide", hotkey action "hide"
  tooltip = label + " (" + the owner's key for hide + ")"           # default Ctrl+Alt+Backspace
  while everything is hidden (the dock is "collapsed"): icon "show", label "Show everything" + the same " (keys)"
  left click: the HOST does it itself (never reaches the service) -> toggle(bell_stays = true)
  hotkey "hide" (host, no-repeat)                                 -> toggle(bell_stays = false)
  hover: tooltip. right-click: nothing.
  over full-screen video when only the bell came back: this key is not drawn (the bell alone)
```

### Hiding and showing

```
toggle(bell_stays) = hide(None, by_agent=false, bell_stays)

hide(hidden, by_agent, bell_stays):
  HIDDEN     = not HIDDEN if hidden is None else hidden
  KEEP_ABOVE = by_agent and HIDDEN                   # only an agent's hide keeps asks and standing warnings up
  BELL_STAYS = (bell_stays or by_agent) and HIDDEN
  for every part: re-check whether it shows (below)
    the Notifications dock (if drawn) is drawn again, so its key reads Show everything / Hide everything
  for every marks window (boxes, arrows drawn over apps): hidden while HIDDEN
  tell the service "hidden" or "visible" (it records the state for the scene and logs it)

a part's "why hidden", first match wins:
  not drawn yet / closed
  "held": the overlay is switched off (overlay-on) or nothing needs the owner (a layout's needed part)
  launcher: shows only while its hotkey opened it (it shows even while HIDDEN)
  "hide_hotkey": HIDDEN, unless (it is the Notifications dock or the attention panel and BELL_STAYS)
                 or (KEEP_ABOVE and the part is kept above: an ask or a standing warning)
  "bell_timer", "video", "pin", "hover"/"timer", the layout rule ... (the other rules)
showing a window again: shown cloaked for a few frames then uncloaked (no white flash), keeps its place in the stack

while HIDDEN with the dock kept:
  the dock's edit-mode toolbar is not drawn (a collapsed dock has no toolbar)
  the bell still works and its attention panel opens with it
  the bell's hide timer never hides it while it is the way back
Ctrl+Alt+T while HIDDEN: shows everything first (toggle from the key), then presses Theme
```

### Agents

```
overlay_hide(hidden: bool) (scope control): hide(hidden, by_agent=true): set, not flipped; the Notifications dock and
  kept-above parts (asks, standing warnings) stay. Already in that state -> "unchanged". No host running ->
  refused "nothing is drawn now, so there is nothing to hide or show"
scene_get reports all_hidden; scene_snapshot marks the dock "collapsed"
```

### Stored

```
HIDDEN, KEEP_ABOVE, BELL_STAYS: host memory only. A new host (service restart) starts with everything shown.
hotkey: the hotkeys setting, "hide" default "Ctrl+Alt+Backspace"
```

### Failure cases

```
the hotkey is held by another program: the host keeps the old key, sends "hotkeys taken by another app: …" once and
  tries again every 5 s; Settings' Hotkeys group says "Another program holds <keys>, so <action> is still on <old>.
  Close that program or pick another key."
a service restart: everything shows again (overlay issue #87)
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:17`; drawn `synapse_overlay/attention.py:794-807`; tooltip
  `synapse_overlay/dock_keys.py:73-77`; collapsed label and icon `synapse_overlay/host/panel.html:4065-4071`,
  `synapse_overlay/host/host.py:557-559`; no toolbar when collapsed `panel.html:3584-3587`.
- Done by the host: `host.py:1279-1282`, `host.py:1607-1614`; hotkey `host.py:101`, `host.py:1626-1630`; default
  `schemas/overlay-settings.v1.schema.json:400`.
- Hide: `host.py:1506-1533`; why hidden `host.py:705-734`; show without flash `host.py:750-780`; marks
  `host.py:1113-1130`; Ctrl+Alt+T `host.py:1593-1604`; launcher while hidden `host.py:698-702`.
- Service side: `synapse_overlay/client.py:402-404`; agents `synapse_overlay/agent_tools.py:286-296`,
  `synapse_overlay/client.py:214-218`, `synapse_overlay/service.py:654`.
- Video: `synapse_overlay/attention.py:789-796`, `synapse_overlay/autohide.py:2-13`.
- Settled: archive/PRD/prd.json REQ-0047 rev 9 ("Hide everything ... sits in the bell's dock beside the bell, and
  while everything is hidden the bell's dock alone stays, its key bringing it all back (TASK-0062)"); changelog
  2026-11-12 TASK-0062; 2026-11-13 TASK-0063.
- the owner, 2026-11-12 17:12: "id like to move the hide everything control into its own single dock like the
  bell/notification icon"; 17:16: "id be tempted to stick it in the same dock as the bell"; 17:52: "swap the bell and
  eye round i want the bell on the right".
- the owner, 2026-11-13 19:16: "why the fuck does ctrl + alt + backspace not hide the eye and bell anymore" (so the hotkey
  hides the dock too: `host.py:1507-1509`, `host.py:720`).
- Overlay build thread, 2026-11-15 23:58-23:59 (items 29211, 29216): a service restart undoes Hide everything; the
  thread put it back with the overlay's hide tool after restarting. Agrees with the code (memory only).
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees, including the three different hides (key keeps the dock, hotkey hides it, an agent keeps the dock and asks). Added from it, checked: a hotkey another program holds is also said under Settings' Hotkeys group: "Another program holds <keys>, so <action> is still on <old>. Close that program or pick another key." (`synapse_overlay/hotkeys.py:113-124`); the overlay_hide tool's text says "the control dock stays as the handle" (`synapse_overlay/service.py:654-655`), which is stale: the Notifications dock stays. The thread logged overlay issue #87: a restart forgets Hide everything.

## 4. What the HUD does not have yet

- The Ctrl+Alt+Backspace hotkey: built since ([hotkeys.md](hotkeys.md) section 5; `synapse_hud/core/hotkeys.py`,
  `synapse_hud/host/win32.py`). The HUD holds no key while Synapse_Overlay's service holds its mutex.
- The hotkey path that hides the Notifications dock too: not checked against the HUD's hotkey action since it was built.
- Marks windows hidden with everything (no marks in the HUD).
