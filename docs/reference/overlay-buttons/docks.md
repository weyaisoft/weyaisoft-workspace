# Docks (control dock)

## 1. What the owner sees and does

The first key on the control dock, a dock icon whose tooltip is "Docks". Clicking it opens the Docks menu in a panel
of its own beside the control dock; clicking it again (or the panel's ×) shuts that panel only. The menu has a "New
dock" box (Empty dock, Dock of most used apps, Scripts dock, each with Make) and a "Your docks" box listing the
Notifications dock first, then each of his docks by name with how many apps it holds and Open or Close.

## 2. Behaviour

### The key

```
KEY docks ON control dock:
  id "dock", label "Docks", icon "dock", no hotkey              # from the dock keys file, in its order
  drawn as a square icon button; tooltip = label (system tooltip beside the pointer, not drawn over the key)
  hover: tooltip only. right-click: nothing. no keyboard shortcut.
  left click -> service: control dock click (key settings-cog, control "dock", values {})
    values must be {} else refused "no button dock"
    -> open_or_shut_menu("dock")
```

### Menu panel (shared by Docks, Layout, Theme, Services, Cameras, Screens, Lights)

```
open_or_shut_menu(menu):
  clear the menu's notice line
  if menu in OPEN_MENUS: remove it; close its panel; reply "closed"; return
  append menu to OPEN_MENUS (order opened); draw its panel; reply "open"
  # Settings and the other menus stay as they are; each menu has its own panel, key "settings-control-<menu>"

draw menu panel(menu):
  blocks = [header(title = menu's name)]
  if notice for menu: a warning line "Not done: <reason>" under the header
  blocks += the menu's groups (below)
  placement = the "control" panel's placement: layout region "settings-panel"
    (Desk layout: cog group corner, column 0, row 1, width = panel-width setting (default 420, 280-520 px),
     height 640 px)
  shift it right and down by STEP * n px, STEP = 32, n = the menu's place in MENUS order (Docks 1, Layout 2, Theme 3,
    Services 4, Cameras 5, Screens 6, Lights 7), so no menu covers another
  once the owner moves or resizes the panel, his place is kept (frames file of the layout in use)
  it is a framed window: title bar with title, padlock, ⋯ and ×; drag by the title bar, resize by the corner, any time

panel's ×: dismiss -> remove menu from OPEN_MENUS; the panel stays shut until its key is pressed again
host lost the panel: same as × (shut until pressed)
service start: every menu in OPEN_MENUS is drawn again (OPEN_MENUS lives in memory only: a service restart starts empty)

a click inside a menu panel:
  values.op must be "set" or "run", with only that op's keys, else refused
  clear the notice; run the menu's click; on a SettingsError set notice "Not done: <reason>"
  if the menu is still open: draw it again
  reply {status} or {status: "refused", reason}
  a line is named by (row index, label) as last drawn; if that line is no longer there with that label:
    refused "the list changed; try again"
  a control id not drawn in the menu now: refused "that control is no longer in this menu"

any setting change that is not a look/UI setting: the cog, Settings and every open menu are drawn again
a look/UI setting change: every part on screen is drawn again
```

### The Docks menu

```
draw Docks menu:
  if docks are not loaded: one hint line "Docks are not loaded." ; stop
  box "New dock", one items row "New dock":
    line "Empty dock"              text ""                    action Make
    line "Dock of most used apps"  text ""                    action Make
    line "Scripts dock"            text "Scripts run hidden"  action Make
  box "Your docks", one items row "Your docks":
    first, if the bell-dock setting exists:
      line label = bell-dock's title "Notifications dock", text "Bell, Mute and Hide everything",
      action Close if bell-dock is on, else Open
    then each of the owner's docks in file order (up to the list's row limit minus lines used):
      label = dock's label, else "Programs <n>" or "Scripts <n>" (its kind and number)
      text = "<n> app" / "<n> apps", or "No apps"
      action Open if the dock is closed, else Close
  if he has no docks: hint "No docks yet: make one above."

click "Make" on New dock line i:
  kind = empty | most_used | scripts (by the line)
  docks.new(kind):
    new dock {id "d-" + 10 hex, label "", locked false, slots []}; kind "scripts" only for a scripts dock
    number = lowest whole number from 1 not used by a dock of the same kind
    append to the docks file (written whole via a temp file, last good copy beside it); refused -> notice
    most_used: note on the dock "Loading your most used apps…", then off the service's lock read Windows' usage
      record and fill it (see dock-menu.md, Fill with most used)
    draw the new dock (unless it is closed)
  reply "made"; the Docks menu redraws because the docks file changed

click Open / Close on "Notifications dock":  set bell-dock to (Open) -> reply "open" / "closed"
click Open / Close on one of his docks:
  docks.set_shown(dock id, open):
    keep "closed" in the docks file (removed when opened)
    tell the layout in use the dock is open/closed (a saved layout of his keeps docks_open)
    open: draw it; close: shut its picker if open, close its window
  reply "open" / "closed"
  a dock id that no longer exists: refused "no dock d-…"
```

### Agents

```
no agent tool presses this key. Agents reach the same actions directly:
  dock_new(kind empty|most_used)  -> an ask on the trusted surface; on Approve docks.new(kind)  (scripts not offered)
  docks_list                      -> read only
  nothing opens or closes a dock for an agent (set_shown has no tool)
```

### Stored

```
runtime/settings/docks.json (overlay-docks.v1): each dock's id, label, locked, kind, number, closed, slots
bell-dock setting (settings registry, default true)
a saved layout of his: docks_open {dock id: open?} (runtime/layouts/<id>.json)
OPEN_MENUS: memory only
```

### Failure cases

```
docks file cannot be written -> "the docks could not be kept: <reason>" as the menu's notice
docks file refused at start  -> Settings shows "Docks file not valid; using the last good copy: …"
```

## 3. Sources

- Key and order: `synapse_overlay/dock_keys.json:5`; key drawn as an icon button with tooltip
  `synapse_overlay/cog.py:180-189`, `synapse_overlay/dock_keys.py:73-77`; tooltip beside the pointer
  `synapse_overlay/host/panel.html:1242-1261` (changelog 2026-11-11 TASK-0012).
- Click routing: `cog.py:528-544`; open or shut `cog.py:569-580`; menus open in their own panels `control.py:2-12`,
  `cog.py:486-501`.
- Menu panel placement and STEP: `control.py:47`, `control.py:144-157`; `synapse_overlay/panels.json` "control" panel
  (region settings-panel); Desk region `synapse_overlay/layouts/desk.json` part settings-panel; panel-width
  `schemas/overlay-settings.v1.schema.json:415`.
- Menu click handling and notices: `cog.py:593-609`, `control.py:367-419`, `control.py:460-465`; redraw on change
  `cog.py:713-719`; menu × `cog.py:700-711`.
- Docks menu drawing: `control.py:71-72` (NEW_DOCKS), `control.py:159-183`; Notifications dock line `control.py:166-170`.
- Docks menu clicks: `control.py:402-413`; `docks.py:527-548` (set_shown), `docks.py:558-578` (new),
  `docks.py:178-180` (dock_name), `docks.py:296-311` (save, Docks menu redrawn), `docks.py:550-555` (rows).
- Layout keeps docks open: `synapse_overlay/program_layouts.py:143-156`.
- Agents: `synapse_overlay/agent_tools.py:237-241`.
- Settled: archive/PRD/prd.json REQ-0047 rev 9 and REQ-0048 rev 5; changelog 2026-11-13 TASK-0010 ("Each control dock
  button opens its menu in a panel of its own").
- the owner, 2026-11-12 11:16: "when a new dock is created it should be given an icon in the main dock so it can be
  opened and closed from there or a docks icon in the main dock that opens a sub menus where you can show/hide each
  dock that isnt the main dock."
- the owner, 2026-11-12 22:21: "Why are most of the fucking control icons not opening their own fucking panel? instead
  they change the one thats already open?"
- the owner, 2026-11-14 (code comment `control.py:166`): the bell's dock "its x closes it, its line here opens it".
- Where sources differ: `control.py:15` and REQ-0047 name two new-dock lines (Empty, Most used); the code has three,
  with "Scripts dock" (`control.py:71-72`), and the Notifications dock line first. The code is the truth.
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees with the above (Make, Open/Close, the Notifications dock line, dock_new asks first, no tool opens or closes a dock). Its extra points, checked against the code and folded in: a failed key keeps its failed state across redraws (`synapse_overlay/host/panel.html:4105-4108`); Gaming and Quiet give these panels `hide_after_s: 10` (`synapse_overlay/layouts/gaming.json:15-19`); with overlay-on off only the settings-cog, settings-panel and settings-window slots stay shown, so the menus stay (`synapse_overlay/hub.py:172-174`, `synapse_overlay/layout.py:29`).

## 4. What the HUD does not have yet

- A scripts dock kind and its "Scripts dock" Make line (the HUD's `program.start` runs scripts, but no scripts dock
  was found in `data/seed/kinds/`).
- Docks numbered per kind with "Programs n" / "Scripts n" names.
- Each menu in its own framed panel, stepped 32 px per menu, with a "Not done" notice line.
- A saved layout's docks_open record updated when a dock opens or closes.
