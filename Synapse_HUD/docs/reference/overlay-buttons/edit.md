# Edit (control dock)

## 1. What the owner sees and does

The second key on the control dock, a move icon with the tooltip "Edit: move and resize parts (Ctrl+Alt+Enter)"
(his own key for edit if he changed it). Clicking it, or pressing the key, turns edit mode on for every part at once:
docks and bars show a toolbar (name, padlock, ⋯, and × where the part can close), panels show a move bar and a resize
corner, and parts hidden on hover or behind a hotkey show so he can place them. Clicking it again turns edit mode off.

## 2. Behaviour

### The key

```
KEY edit ON control dock:
  id "edit", label "Edit: move and resize parts", icon "move", hotkey action "edit"
  tooltip = label + " (" + the owner's key for "edit" + ")"         # e.g. "(Ctrl+Alt+Enter)"
  left click: the HOST does it itself; it never reaches the service
    (the service refuses control "edit" on the control dock with "edit is done by the host itself")
    -> toggle_edit()
  hotkey "edit" (default Ctrl+Alt+Enter, registered by the host with no-repeat) -> toggle_edit()
  a panel's ⋯ "Move and resize" entry (plain panels only), the launcher's "Edit overlays" and an empty dock's +
  also post "edit" -> toggle_edit()
  hover: tooltip. right-click: nothing.
```

### toggle_edit

```
toggle_edit():
  EDIT = not EDIT                                       # host memory only; a new host process starts with EDIT off
  for every part except toasts and the launcher, on its own job queue: set_edit(EDIT)
  tell the service {"type": "edit", "on": EDIT}         # the service only logs it

set_edit(on) for one part:
  click-through: off while EDIT is on (the window takes clicks), back to its frame's value when EDIT goes off
  clear its auto-hidden flag; show or hide it again by its rule (in edit mode every part's rule allows it to show,
    except one "held" because the overlay is off or nothing needs the owner)
  page edit(on):
    editing = on (never for a toast or the launcher)
    if turning on: shut any run menu / close warning in the menu window
    draw the edit look: class editing; class "tool" (toolbar) for a dock, the control dock, the Notifications dock
      and the monitor strip (menu kinds dock, control, bell, hud) unless the part is collapsed
    the toolbar shows: the part's name (menu title), padlock, ⋯, and × (the owner's docks and the Notifications dock;
      never the control dock); the padlock is the dock's own Lock on the owner's docks, else the frame's lock
    turning off: a dock's or bare part's open ⋯ menu shuts
    if an empty dock's + was pressed out of edit mode: open its picker now
  refit the window: a dock's window grows UP by the toolbar's height so its row of keys stays where it was; with no
    room above (top of the screen) the row moves down by the toolbar while editing and back after

while EDIT is on:
  hover parts and auto-hide parts stay shown; "hide under pointer" is off
  drag a part by its move bar / toolbar (left button held; the host follows the cursor, never past the screen edge)
  drag the resize corner (panels and bars; docks have none: their size is what their keys make)
  a locked part or a pinned part does not move
  on letting go: the new place (and size) is sent to the service as "framed" and kept in the layout in use's frames
    file, per monitor, until Reset
  a redraw that arrives mid-drag is held and drawn once the button is let go
```

### The place kept after dragging a dock that shows its toolbar

```
fit (edit mode, a dock with its toolbar; host.py:640-654):
  row's own place = (nx, ny), the toolbar bar device px tall
  down = ny - bar < work area top                        # host.py:646: no room for the toolbar above the row
  tool = (ox, oy, rw, rh) with oy = 0 if down else bar   # host.py:647, 654: "the row's place in the window"
  window: top = ny - oy, height = row + bar              # down: the window's top stays at the row's own top, the
                                                         # toolbar is drawn there and the row under it (bar lower)
drag let go dx, dy (host.py:926-932) -> moved_by(dx, dy) (host.py:936-942):
  shape = window rect + (dx, dy)
  kept() = [x + ox, y + oy, rw, rh]                      # host.py:944-955
  framed(moved, seen = kept())                           # host.py:942: the place sent to the service and kept
so with no room above (down): the place kept is the window's top + the drag = the row's own place + the drag; the
  toolbar's push-down is never part of it
  a sideways drag and back (dy 0, 0): the row's own place is unchanged, before and after a restart
  a drag down from the top by d: the row is kept d below its own place; once the toolbar has room above it, the window
    grows up for it and the row is drawn at the kept place (bar higher than where it was let go)
with room above: oy = bar, kept() = the row as drawn = its own place + the drag
```

### Agents

```
no agent tool turns edit mode on or off (the service's tool list has none)
```

### Stored

```
EDIT: host memory only
moves and sizes: runtime/frames/<layout id>.json (overlay-frames.v1): per "<screen key>/<part>" its region,
  opacity, locked, click_through, saved_at
hotkey: the hotkeys setting, default {"edit": "Ctrl+Alt+Enter", ...}
```

### Failure cases

```
the hotkey is held by another program: the host keeps the old key and sends "hotkeys taken by another app: …";
  it tries again every 5 s
a frame that cannot be kept: logged by the service ("frame not kept"); the part stays where it is
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:6`; tooltip with hotkey `synapse_overlay/dock_keys.py:73-77`.
- Done by the host: `synapse_overlay/host/host.py:1279-1282`, `host.py:1607-1614`; refused by the service
  `synapse_overlay/cog.py:535-536`, `synapse_overlay/control.py:66`.
- toggle_edit: `host.py:1572-1579`; set_edit `host.py:884-889`; click-through off in edit `host.py:538-547`; rule in
  edit `host.py:737-748`; hotkeys `host.py:101`, `host.py:1626-1630`, `host.py:2104-2116`; defaults
  `schemas/overlay-settings.v1.schema.json:400`.
- Page: `synapse_overlay/host/panel.html:3678-3690` (edit), `panel.html:3658-3677` (drawEdit, padlock),
  `panel.html:3584-3588` (toolKind), `panel.html:3984-4012` (toolbar title, × hidden on bare parts but the
  Notifications dock), `panel.html:1527-1531` (+ out of edit mode), `panel.html:3274` (Move and resize entry).
- Toolbar growth: `host.py:607-654`. Drag: `panel.html:3691-3709`, `host.py:891-934`, `host.py:936-942`,
  `host.py:971-992`. Kept: `synapse_overlay/client.py:405-407`, `client.py:452-461`, `synapse_overlay/hub.py:1352-1392`.
- Auto-hide in edit: `host.py:1834-1865`. Service logs edit: `client.py:408-409`.
- Settled: archive/PRD/prd.json REQ-0047 rev 9 ("Edit (move and resize parts, as Ctrl+Alt+Enter)"), REQ-0048 rev 5;
  changelog 2026-11-12 TASK-0061 (dock edit-mode toolbar).
- the owner, 2026-11-12 12:41: "what if we gave docks a toolbar like panels have but we can just show or hide it? ...
  have it so the "edit move and resizr icon ahows the toolbar on all docks."
- the owner, 2026-11-12 14:28: "why are the toolbars using a fucking different fucking border to the rest of the dock".
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees. Added from it, checked: the launcher's "Edit overlays" entry is another way in (`synapse_overlay/host/panel.html:3153`). Its claim that the control dock's saved frame keeps its place but not its size was not checked and is left out.

## 4. What the HUD does not have yet

- Edit mode exists in the HUD (`hud.control.edit.press` runs capability `edit`, toggle); not checked here against
  every step above: the toolbar growing up by its height, the held redraw during a drag, and the per-layout frames
  file.
- Frames kept per saved layout (`runtime/frames/<layout id>.json` equivalent).

Built on hud/new-dock: an empty dock's + turning edit mode on and then opening Add an app (line 22's "an empty dock's +
also post edit", and line 47's open-the-picker-once-on). How, from `panel.html:1527-1531` and `panel.html:3687-3688`:

```
+ pressed out of edit mode: the page remembers it (dockUi.pick = true) and posts edit; the host toggles edit mode
  (edit is off, so on) for every part
page edit(on): if on, the toolbar is drawn and a + was remembered -> forget it, open the dock's ⋯ menu and its picker
  if off -> forget it
```

The HUD's + asks the host for edit mode on, never a toggle, so a press that lands as edit mode turns on by another way
cannot turn it off.
