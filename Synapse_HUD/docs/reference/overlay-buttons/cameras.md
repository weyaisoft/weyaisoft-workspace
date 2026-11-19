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

- Phones' and tablets' cameras and screens showing the pick: built with the Screens key on feat/screens
  (`docs/evidence/screens/README.md`); a screen's picture waits on the modes' gate below.
- A linked host's cameras (`host_agent/link.py`): built with linked hosts on feat/linked-hosts
  ([linked-hosts.md](linked-hosts.md), `docs/evidence/linked-hosts/README.md`).
- The modes' camera gate (`captures_on`): built on hud/camera-gate. A screen's camera runs only while the active mode
  has the camera capture on (`Modes.allows`, `synapse_hud/core/modes.py`; the capture named by the camera list's
  `camera_capture` setting); a mode that cannot be read allows nothing. Windows view cameras whatever the mode, as the
  overlay's do.
- The Settings window's Cameras group rows (each camera's name and Connected/Disconnected words, `row_view`): built on
  hud/camera-rename, section 5 below. The Cameras group's note "N more cameras found but not listed" and the
  launcher's Cameras heading are still not built.

## 5. Settings, Cameras: each camera's row and its rename (hud/camera-rename)

### Read-back

the owner opens Settings at Cameras and sees one row per camera the HUD keeps, named as the Cameras panel names it, with
"Connected" or "Disconnected" under it (and "window open", "(stopped)", "camera on" when they apply). Edit on a row
opens a form with one field, Name. Save renames that camera: the Cameras panel's line, its window's title, the screens'
camera tab, `cameras_list` and `settings_get` say the new name at once; its id and the camera-pick stay; the next
finding and a HUD restart keep it. Refused, with the words at the window's top: a name another camera has (an exact
match, as the overlay's; one that differs only in case is accepted), an empty name, one over 60 characters, one starting or ending with a space or holding a
control character, any other field sent (id, device, position, type, connected), and a row that is not the one drawn
there now. Agents read names but cannot change one. Built on the Settings window's list rows (the services' and linked
hosts' machinery: `setting` record with target and path, `Registry.extras`, `_row_at`), words and read-only fields in
records.

| Part | Overlay | HUD before | HUD now |
| --- | --- | --- | --- |
| Cameras rows in Settings (name, status) | yes (`cog.py:270-280`, `cameras.py:377-388`) | no: group empty, left out | `setting.cameras` |
| Only the name editable; others read-only | `READ_ONLY` (`settings.py:1049`), refused in `_row` (`:2561`) | read_only only enforced for records lists | enforced for list values too, words in the record |
| Two rows with one name refused | exact match (`settings.py:1601-1603`) | exact match | exact match, unchanged |
| Name limit | 60 (`overlay-settings.v1.schema.json:346`) | 60 (`camera_list` kind, `NAME_MOST`) | 60, unchanged |
| Name pattern (no edge spaces, no controls) | schema `:346` | `camera_list` kind, same | unchanged |
| Row changed since drawn refused | `_rows` (`settings.py:2590-2596`) | `_row_at` | reused |
| Finding keeps a name | `merge` (`camera/cameras.py:92-117`) | `merge` | unchanged; now under the store's lock |
| Windows follow a rename | `_changed` redraws (`cameras.py:225-237`) | title set only on Open | `setting_changed` on the registry's `on_change` |
| Remove on a camera row | works; the next finding lists it again (`settings.py:2672-2680`) | — | same, through the list machinery |
| Add on the Cameras list | drawn; refused by the schema (no id) | — | same |
| Agents | no tool changes settings (`agent_tools.py:1-20`) | no tool on `camera_list` writes | unchanged |
| "Camera shown" (camera-pick) in the group | readOnly, so never a row (`cog.py:224`; seen in the VM) | none | none |
| "N more cameras found but not listed" note | yes, past 8 cameras (`cameras.py:202-207`) | no | no (not in this item) |

Limits kept: the brief noted the overlay's `NAME_MOST` "cameras" 72 against the HUD's `NAME_MOST` 60. They are not the
same limit. The overlay's 72 (`settings.py:2101`) is the longest *option id* the camera-pick choice draws in a dry run
(a camera's id, maxLength 72); a camera's *name* is 60 in the overlay schema (`schemas/overlay-settings.v1.schema.json:346`),
as in the HUD's `camera_list` kind. So the HUD keeps 60 for names and 72 for ids, the overlay's values both.

### What each row shows (cog.py:270-280; settings.py:1038-1054; camera/cameras.py:377-388)

```
group "Cameras" (schema groups :26): its one list setting "cameras" (x-order 1), help "Found automatically. A camera
  that is unplugged stays in the list, marked Disconnected. Open and Close, for its own window, are on the control
  dock's Cameras menu." (schema :461); "Camera shown" (camera-pick, x-order 2) is readOnly, so no row (cog.py:224)
for each row r of the cameras setting (maxItems 8):
  label = shown_label(r.name)                     # cut to 80 with an ellipsis (settings.py:1362-1365)
  text  = "" (every field but name is readOnly, so none is said on the line: _list_fields leaves them out, cog.py:394)
  status (EXTRA_MOST cameras: 80 characters, no controls; cog.py:108) = row_view(r):
     text  = "Connected" if r.available else "Disconnected"
             + ", window open" + (" (stopped)" if the window's camera is stopped) when its window is open
             + ", camera on" when its reader runs
     state = "running" if its window is open and on, else "stopped"
  icons: Edit, Remove (asked once on itself); under the list: Add (panel.html:2117-2152)
form (Edit): one field, Name (the readOnly ones are left out of it, cog.py:390-414), Save and Cancel
```

### What can be changed, and every refusal (settings.py:2445-2456, 2552-2596, 2655-2670; panel.html:2101-2110)

```
Save on row n -> {op: edit, row: n, label: shown label, f.name: text}; an emptied name is sent as ""
registry.row_edit:
  _rows: row n must still be labelled label, else
     "Cameras: row <n+1> is not <label> now (the list changed since the panel was drawn); nothing changed"
  _row: a field the schema lacks -> "Cameras: no field <f>"
        a readOnly field (id, device, position, kind, available) -> "Cameras: <its title> is changed only by its own
        controls"   (a page never sends one; a crafted message is refused)
  _check -> problem -> value_problem: the whole list against the schema:
        name maxLength 60, pattern ^[!-~ -￿]([ -~ -￿]*[!-~ -￿])?$ (no edge spaces, no control or C1 characters,
        not empty) -> "Cameras: <where>: <jsonschema message>"
        two rows with the same name (exact) -> "Cameras: two rows are named <name>"
  _check -> _draw_problem: the overlay drawn with the new list in dry runs, else "Cameras: the overlay could not be
        drawn with it (<why>)"
  _store: written, version + 1, on_change("cameras") -> cameras._changed: each open window drawn again with the new
        name (its title row), the launcher refreshed; the cog redraws
Remove on row n -> row_remove: the row goes; _changed closes the window of a camera no longer listed; the next finding
  (camera still here) adds it again under its device's name
Add -> a form with Name only -> row_add {name} -> the schema refuses ('id' is a required property)
```

### What an agent can and cannot do (agent_tools.py:1-20, 80-81; settings.py:66-68)

```
cameras_list -> each camera's id, name, kind, position, here, window, on; settings_get -> the cameras rows
no tool changes a setting: values change only through the cog's clicks (Registry set/row_* ) and the overlay's own
  rows_set (the finding). An agent cannot rename a camera.
```

### How a rename reaches the rest (camera/cameras.py:92-117, 225-237, 290-300; screens/screens.py:276; control.py:270-343)

```
the finding (every FIND_S): merge keeps each listed camera's name by its id; a new camera gets
  unique_name(device + position words, names taken ignoring case); a name cut to 24 from its device's name is made
  whole (OLD_NAME_MOST)
Cameras menu (control dock): lines read the rows each draw -> the new name at once
camera window: _changed -> _draw -> its title row is the row's name
screens' camera tab and TV panel: screen_view reads the row's name each time
camera-pick: an id -> unchanged by a rename
```

### What the HUD builds (synapse_hud)

```
data/seed/settings/setting.cameras.json: target hud.cameras.list, path cameras, row_label name,
  fields: name (Name, help), id, device, position, kind, available read_only; words (the refusals)
camera_list kind and hud.cameras.list: words connected, disconnected, row_stopped (optional, additive)
Registry._row_op (list values): under the store's lock; read_only fields refused; two rows with one name (exact)
  refused, as before; refusals from the record's words where it has them; apply() then tells on_change
Cameras.row_view: the row's status in the camera list's words; Cameras.setting_changed (on_change): windows of
  cameras no longer listed end, each window's dock takes its camera's name as title and label
Cameras.refresh: read, merge and write under the store's lock (else a finding that read the list before a rename
  could write it back over the rename)
host.py: registry.extras[setting.cameras] = cameras.row_view; registry.on_change += cameras.setting_changed
```

Two names that differ only in case are accepted, as the overlay accepts them (only an exact match is refused; review A
of PR 300 put this back to the overlay's rule under decision scope; the finding still names a new camera apart from
every name ignoring case, `unique_name`). Where the HUD differs from the overlay: the HUD has no dry-run draw; its
store checks the list against the `camera_list` kind's schema. Its refusals, as measured: an empty name "Cameras: 1:
'name' is a required property" (the overlay says the pattern does not match); too long "Cameras: 1.name: '...' is too
long"; a bad character or an edge space "Cameras: 1.name: '...' does not match '<pattern>'"; a name in use "Cameras:
two rows are named HD Webcam C270"; a read-only field "Cameras: Id is changed only by its own controls"; Add "Cameras:
2: 'id' is a required property".
