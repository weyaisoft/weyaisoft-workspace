# Settings, the cog (control dock)

## 1. What the owner sees and does

The last key on the control dock, a cog with the tooltip "Settings". Clicking it opens the Settings window below the
control dock (above it when the dock is in a bottom corner); clicking it again, or the window's ×, shuts it. Settings
holds how things look and behave: Find, the Modes, Approvals and Kept items groups, then one group per settings group
(Look, Hotkeys, Motion, Placement, Spacing, Sizes, Attention, Services, Linked hosts, Monitor, Screens, Cameras,
Lighting, Input and output, Voice). Wide enough (720 px or more), it shows the groups down its side and the chosen one
beside them; narrower, one column of cards. The menus and Settings show together, each in its own place.

## 2. Behaviour

### The key

```
KEY open ON control dock:
  id "open", label "Settings", icon "cog", no hotkey; tooltip = label
  left click -> service (settings-cog, "open", values {}):
    values not {} -> refused "no button open"
    OPEN = not OPEN; clear the panel's notice line
    OPEN:  run the on-open hooks (the kept items are fetched again); draw the Settings panel
    shut:  close it
    reply "open" | "closed"
  the menus already open stay open
  hover: tooltip. right-click: nothing.
```

### The Settings window

```
placement: panels.json "settings" -> layout region settings-window
  (Desk: cog group corner, column 0, row 1, width 1100, height 800; a layout saved without settings-window uses
   settings-panel's region)
  a framed window: title bar, padlock, ⋯, ×; drag by the bar and resize by the corner at any time; a size the owner gives
  it is kept
content, in order:
  header "Settings"
  warnings, each only when true:
    "Settings file not valid; using the last good copy: …"
    "Layout file not valid; using the last good copy: …"
    "Panels file not valid; using the last good copy: …"
    "Docks file not valid; using the last good copy: …"
    "Reset to default (saved value no longer valid): <setting> (<why>); …"
    the last refused change: "Not saved: <reason>" or "Not done: <reason>"
  Find a setting (a search field)
  the lead groups: Modes and captures, Approvals, Kept items
  one group per settings group in registry order, each with its icon, description, a one-line summary and a status
    chip (what is in use: the current line, how many switches are on, how many lines), and its sections as tabs
  a setting marked readOnly is left out (layout, layout-auto, camera-pick, lighting switches, what each screen shows,
    a service's enabled): those are set on the control dock's menus
layout of the page: at least 720 px wide and more than one group -> groups down the side, chosen group beside them;
  else one column of cards

a change in the window (op set | secret | clear | add | edit | remove | reset | open | copy | run, each with only its
  own keys):
  goes to the settings registry, which checks and stores it; refused -> notice at the top, window drawn again
  a readOnly setting named -> refused "<title> is changed on the control dock"
  a change to a look/UI setting draws every part again; any other redraws the cog, Settings and open menus
the window's ×: OPEN = false; shut until the cog opens it again; one the host lost: the same
OPEN is memory only: shut after a service restart
the page cannot draw it: the host reports "the page could not draw the panel", the service treats it as lost; the owner
  sees no panel and no message
```

### Agents

```
settings_open(group) (scope control): open Settings with that group drawn open once, as the cog's key does; an
  unknown group id -> refused "no settings group <id>"
settings_get (scope settings): read the values
no agent tool changes a setting through Settings
```

### Stored

```
values: the settings registry (schemas/overlay-settings.v1.schema.json), secrets kept apart
OPEN, the opened summary row, the group drawn open: memory only
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:14`; click `synapse_overlay/cog.py:541-552`; on-open hooks `cog.py:477`.
- Window placement: below the dock, above it in a bottom corner `synapse_overlay/cog.py:9-14`; `cog.py:191-193`; `synapse_overlay/panels.json` "settings" (region
  settings-window); Desk region `synapse_overlay/layouts/desk.json` part settings-window; alias
  `synapse_overlay/layout.py:35`, `layout.py:358-360`.
- Content: `cog.py:196-243`; lead groups `synapse_overlay/settings_panel.py:2-20`; readOnly left out `cog.py:222-224`,
  refused `cog.py:614-615`; group status `cog.py:821-855`.
- Two-column window: `synapse_overlay/host/panel.html:2997-3008`, `panel.html:3971`.
- Changes: `cog.py:553-566`, `cog.py:611-671`, `cog.py:55-59` (OP_KEYS), `cog.py:722-731`; redraw `cog.py:713-719`.
- × and lost: `cog.py:700-711`. open_at for agents: `cog.py:689-698`, `synapse_overlay/agent_tools.py:182-186`.
- Settled: archive/PRD/prd.json REQ-0047 rev 9 ("the cog as one button that opens settings"; "The cog keeps how things
  look and behave ...; doing things moves to the control dock"), REQ-0042, REQ-0050.
- the owner, 2026-11-11 08:27: "the settings cog is for changing settings its not supposed to be the control where
  everything is done thats not how a settings menu works is it?"; 08:30: "there should be a control dock. that lets you
  do the things that we need it to do".
- the owner, 2026-11-09 14:14: "The overlay should have a global settings cog icon ... which opens the global settings
  menu where settings are categorised smartly in collapse epands."
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees. Added from it, checked: if the page cannot draw a part, the host sends "the page could not draw the panel" and the service treats the part as lost, so the owner sees no panel and no message (`synapse_overlay/host/host.py:504-507`, `synapse_overlay/client.py:394-399`); the hotkeys schema still titles the themes key "Settings and themes" (`schemas/overlay-settings.v1.schema.json:221`), which is stale: Ctrl+Alt+T opens Theme, not Settings.

## 4. What the HUD does not have yet

- The Settings key's behaviour (`hud.control.settings.press` is `feature.not_built`).
- The Settings window itself: groups from a settings schema, Find, warnings, the Modes/Approvals/Kept items groups.
