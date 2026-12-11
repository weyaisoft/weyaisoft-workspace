# A dock's ⋯ menu and toolbar (the owner's docks)

## 1. What the owner sees and does

Out of edit mode one of his docks is its keys only. In edit mode it shows a toolbar above the keys, one box with them:
the dock's name, a padlock (the dock's Lock), ⋯ and ×. The ⋯ opens the dock's menu: a Dock section (Add an app, Rename,
Fill with most used, Remove this dock, Close this dock) and a Window section (Opacity slider, Clicks pass through
switch, Reset). The × closes the dock, as Close this dock does; it stays closed across restarts until Open on the
control dock's Docks menu. An empty dock is a single + key that turns edit mode on and opens Add an app.

## 2. Behaviour

### Toolbar and ⋯

```
toolbar shown only in edit mode (Edit key or Ctrl+Alt+Enter); out of edit mode no bar, ⋯, ×, grip or resize corner
toolbar: title = dock name (label, else "Programs n" / "Scripts n"); padlock; ⋯ (tooltip "<name> menu");
  × (tooltip "Close this dock"); the window grows up by the bar so the keys stay put; dragged by the bar; no resize
  corner (its size is what its keys make)
padlock click -> dock op lock / unlock:
  lock: shut the picker if open; locked = true; the dock's frame is held (no move, no resize, no Reset); no Add, Fill,
        Remove, reordering or removing slots; a slot's menu offers only Start (and the open-program entries)
  unlock: locked = false
  tooltip "Lock: no moving, adding, reordering or removing"; icon lock / unlock by state
  a new dock starts unlocked
⋯ click: if a slot's menu is showing in it -> switch to the dock's own menu; else open or shut the menu
menu placement: drawn by the page, then shown in the host's menu window under the ⋯ by its right edge (above it when
  no room below), in the dock's look; a menu showing a text field (Rename, the app picker's search) stays inside the
  dock's own window instead (the menu window never takes the keyboard). It shuts on a press elsewhere or Escape.
entries drawn from menus.json: menu kind "dock" = sections [dock, window] with "locked" and "move" left out:
  Dock:   add_app, rename, fill, remove_dock, close
  Window: opacity, click_through, reset
each entry shows only when offered now:
  Add an app: when the dock is not locked and not full (60 blocks - 1 = 59 apps)
  Rename: always (also on a locked dock)
  Fill with most used: unlocked and not full
  Remove this dock: unlocked
  Close this dock: always
  Opacity, Clicks pass through: always
  Reset: when the dock is not locked
actions sit as icons on one line, named by tooltips; the slider and the switch are labelled lines
the dock's note (e.g. "Loading your most used apps…", errors) shows under the Dock section until his next click there,
  and only while the ⋯ menu is open
a refused dock-tools click (control "dock") is NOT shown to the owner: the service sets a failed state on button "dock",
  the page has no such button, the host only logs "no button dock in this panel" (an overlay flaw; do not copy)
```

### Add an app

```
entry "Add an app" (icon add): click -> dock op add
  (while the picker is open the same entry reads "Close the app picker" and sends op close)
service op add: picker = (this dock, loading); dock redrawn with "Loading Start menu apps…"; reply "picking"
  off the lock: list Start's apps (shell:AppsFolder) that start without a shell: packaged apps by AUMID, shortcuts to
    an existing GUI .exe (console programs, web links, documents, .bat, .msc, folders left out)
    none -> text "No apps found in the Start menu: use Browse"; error -> "The Start menu could not be read (<e>): use
    Browse"
  picker drawn under the menu: search field (placeholder "Search apps", 60 chars, filters names containing the text,
    case-insensitive), a Browse icon ("Browse for a program or shortcut"), the matching apps as buttons;
    nothing matches -> "No app matches: try Browse"
click an app -> op pick {app: id}: the id must be one the open picker listed, else refused "that app is not in the
  open picker"; reply "adding"; off the lock: read its icon; make the slot; picker shuts; add at the end
Browse -> op browse: reply "browsing"; Windows' open-file dialog "Add a program to the dock" for *.exe;*.lnk
  (a scripts dock: "Add a script to the dock" for *.ps1;*.bat;*.cmd;*.py); cancelled -> nothing;
  a bad pick -> note "Browse: <reason>" ("pick a .ps1, .bat, .cmd or .py script" on a scripts dock)
adding: locked meanwhile -> note "The dock was locked before the apps could be added"; full -> note "The dock is full
  (59 apps)"; app not usable -> note "That app cannot be added to a dock"; adding never starts it
empty dock's + key (unlocked): out of edit mode turns edit mode on, then opens Add an app; in edit mode opens it; while
  the picker is open it closes it. A locked empty dock shows a blank key with tooltip "Locked and empty: unlock it with
  the padlock in edit mode to add apps"
shutting the menu by any means also closes the picker
```

### Rename

```
entry "Rename" (icon rename): click -> the entry becomes a text field on its own line (max 40, placeholder "No label",
  current label in it, focused); the menu moves back into the dock's own window while the field shows
Enter, Tab or leaving the field (Escape puts the old text back): if the trimmed text differs from the label -> op rename {label}
  service: label must be text of at most 200, cleaned (control characters removed, trimmed, cut to 40); "" removes it
  stored; the dock's name everywhere becomes the label (toolbar title, ⋯ tooltip, Docks menu); empty -> "Programs n"
```

### Fill with most used

```
entry "Fill with most used" (icon star): op fill: note "Loading your most used apps…"; reply "filling"; off the lock:
  read Windows' UserAssist record (per user, no admin): apps ranked by time in focus, one per app however Windows named
    it, only apps that still exist and are on Start (or an existing .exe outside the Windows folder); top 10
  read fails -> note "Your most used apps could not be read (<e>)"
  none -> note "Windows has no record of the apps you use"
  drop those the dock already holds (same AUMID, or same exe and args); none left -> note "Your most used apps are all
    on this dock already"
  add the rest at the end (as many as fit), clearing the loading note
```

### Remove this dock

```
entry "Remove this dock" (icon remove): first click -> the icon turns to a warning look, tooltip "Click again to
  remove it"; any other entry, or the menu shutting, cancels it
second click -> op remove: locked -> refused "the dock is locked: unlock it first"; else the dock and its slots are
  removed from the docks file, its picker and notes dropped, its window closed; reply "removed"
```

### Close this dock (and the ×)

```
entry "Close this dock" (icon cancel), or the toolbar's ×: the menu shuts; page posts close
host: tells the service "closed", closes the window
service docks.dismiss(by owner): closed = true kept in the docks file (if the file cannot be written: closed for this
  run only, and the dock says why when opened again); the layout in use is told (a saved layout keeps docks_open)
it stays closed across restarts until Open on the control dock's Docks menu
a window the host lost (not the owner's ×) is drawn again at the next tick
```

### Opacity

```
entry "Opacity" (icon opacity, slider): 20 to 100, step 5, unit %, value = frame opacity x 100
let go (change) -> frame opacity = value / 100 -> page fades the dock's backing only (text and keys stay solid);
  a theme's acrylic blur is dropped while opacity is below 100%
host: frame updated, click-through applied, backdrop updated, then "framed" (look only) to the service
service: kept in the layout in use's frames file under "<screen key>/<dock key>" with the time (overlay-frames.v1)
```

### Clicks pass through

```
entry "Clicks pass through" (icon pointer, switch) -> frame click_through = not click_through
on: the window lets mouse clicks fall through to what is under it (layered + transparent window), except in edit mode
  (edit mode turns it off so the dock can be clicked and moved); a part set to hide under the pointer hides while the
  pointer is over it only while click-through is on
kept like Opacity (framed -> frames file)
```

### Reset

```
entry "Reset" (icon reset), tooltip "Reset: undo your changes to this window"; not offered on a locked dock
click -> host tells the service "reset" -> if the part is held (a locked dock) nothing changes; else the owner's frame for
  it (place, size, opacity, lock, click-through) is forgotten in the layout in use's frames file and the dock is drawn
  again at its layout place
```

### Agents

```
dock_edit(dock, op rename|lock|unlock|remove, label?) (scope control): an ask; on Approve the same docks.edit;
  rename with the same label, lock when locked, unlock when unlocked -> "unchanged"; remove a locked dock -> refused
dock_add(dock, app_id): an app from dock_apps (never a path), on Approve; locked -> refused; already held -> unchanged
dock_new(kind empty|most_used): on Approve
frame_reset / frame_set exist for agents' own containers only; nothing changes a dock's opacity, click-through or
  Reset for an agent; no tool closes a dock or fills one
```

### Stored

```
runtime/settings/docks.json (overlay-docks.v1): label, locked, closed, slots (and number, kind)
runtime/frames/<layout id>.json: the dock's place, opacity, lock, click-through per monitor
picker, notes, Remove's first click: memory only (page and service)
```

## 3. Sources

- Toolbar and ⋯: `synapse_overlay/host/panel.html:3984-4012`, CSS `panel.html:189-190`; growth
  `synapse_overlay/host/host.py:607-654`; ⋯ click `panel.html:4247-4250`; padlock `panel.html:3658-3677`,
  `panel.html:3710-3714`; lock op `synapse_overlay/docks.py:661-665`, held `synapse_overlay/hub.py:1158-1162`,
  `hub.py:1352-1358`, `hub.py:1394-1396`.
- Menu data: `synapse_overlay/menus.json:4-24`, `menus.json:102-140`, `menus.json:142-176`, `menus.json:198-208`;
  `synapse_overlay/menus.py:23-31`, `menus.py:65-106`; tools block `docks.py:346-363`.
- Drawing and offered: `panel.html:3373-3443`, `panel.html:3234-3249`, `panel.html:3263-3283`; menu window copy
  `panel.html:3457-3491`, `panel.html:3500-3533`, `host.py:1696-1743`.
- Add an app: `docks.py:714-736`, `docks.py:942-957`, `docks.py:959-976`, `docks.py:997-1029`; picker
  `panel.html:1473-1512`; + key `panel.html:1513-1548`; start apps `synapse_overlay/apps.py:2-10`, browse
  `apps.py:489-497`.
- Rename: `panel.html:3348-3368`, `docks.py:649-660`, `menus.json:9-14`.
- Fill: `docks.py:737-740`, `docks.py:978-995`, `docks.py:88`; `apps.py:39`, `apps.py:388-392`.
- Remove: `panel.html:3263-3280`, `menus.json:20-25`, `docks.py:666-678`.
- Close: `panel.html:3276`, `panel.html:4246`, `host.py:1276-1278`, `docks.py:501-525`, `docks.py:545-548`.
- Opacity, click-through: `panel.html:3386-3420`, `panel.html:3444-3456`; `host.py:863-882`, `host.py:538-547`,
  `host.py:466-482`; kept `synapse_overlay/client.py:405-407`, `client.py:452-461`, `hub.py:1352-1392`.
- Reset: `panel.html:3275`, `host.py:1305-1306`, `hub.py:1394-1402`, `synapse_overlay/style.py:618-630`.
- Agents: `synapse_overlay/agent_tools.py:237-284`.
- Settled: archive/PRD/prd.json REQ-0048 rev 5 ("Its ⋯ menu (REQ-0052) opens inside the window under the bar: Add an
  app (the picker inside it), Rename, Fill with most used, Remove this dock (two presses), Close this dock, then
  Opacity, Clicks pass through and Reset"), REQ-0052 rev 1; changelog 2026-11-12 TASK-0061, 2026-11-13 TASK-0068.
- the owner, 2026-11-11 09:54: "should be able to lock and unlock the docks + we also need to be able to rename/label a
  dock. there could be an auto populate based on windows most used applications? top 5-10 maybe?"
- the owner, 2026-11-12 (code comment `menus.py:5`): "make sure it has a schema and it's the same across anything with a ⋯
  menu".
- the owner, 2026-11-12 12:18 (paraphrased): the x had not been moved into the ... as he asked; 12:41 (the toolbar shown
  or hidden by Edit).
- Where sources differ: REQ-0052 says "Every menu opens inside its part"; since TASK-0068 (2026-11-13) the code shows
  every ⋯ menu in the host's menu window, except one showing a text field. The code is the truth.
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees. Added from it, checked: a refusal on the dock's own controls (control id "dock") never reaches the owner: the service tries to show it on a button called "dock", the page has none, and the host only logs "no button dock in this panel" (`synapse_overlay/client.py:442-446`, `synapse_overlay/host/panel.html:4149`, `synapse_overlay/host/host.py:1007-1008`); do not copy this. The dock's notes (progress, errors, the Restart timeout) show only while its ⋯ menu is open (`panel.html:3439-3441`). Rename also commits on Tab, and Escape undoes (`panel.html:1782-1785`). The picker lists at most 400 apps and leaves out console programs (`synapse_overlay/apps.py:41`, `apps.py:46`). Remove this dock leaves its frames and docks_open entries behind (`docks.py:666-678` touches neither).

## 4. What the HUD does not have yet

Built on hud/dock-menus ([dock-menus.md](dock-menus.md) has the entry-by-entry table): Add an app with its search and
Browse, Rename, Fill with most used, Remove this dock (two presses), Close this dock and the menu's note line. The
lock holding the frame and limiting the menus was built before (decision dock-controls). Still not in the HUD:

Built on hud/rightclick: Rename as the overlay's, a line that the owner's own click opens into its field, which
commits on Enter, Tab or leaving it and puts the old text back on Escape (the owner, 19 November 2026: Rename alone
commits on Enter, Tab or blur; the menu entry's `key_commit`, checked by the host in `open_field`; every other field
and entry still needs his click). Also the "full" limit (the dock kind's `keys_max` setting, 59: Add an app, Browse
and Fill are not offered on a full dock, and every way a key is added keeps to it: Add an app and Browse are refused,
Fill adds only what fits, Move to dock and an agent's create and move are refused, each in the dock kind's
`full_note` words, "The dock is full (59 apps)"; Tree.room) and a script slot's menu leaving out Bring to front,
Behaviour and Layout.

Built on hud/new-dock ([docks.md](docks.md) has the table): scripts docks with their Browse for scripts, and the empty
dock's + key. The + key, line by line from `synapse_overlay/host/panel.html:1513-1548` and `panel.html:3687-3688`:

```
drawn only when the dock holds no slot:
  t.add (unlocked and not full):
    picking = the picker is open AND edit mode is on         # panel.html:1517: out of edit mode it never reads Close
    key "it add-big", icon add, title and aria-label "Close the app picker" if picking else "Add an app",
      aria-expanded picking
    click: picking -> op close (the picker shuts; the ⋯ menu stays)
           edit mode on and the toolbar drawn -> openPicker(): shut a slot's menu, open the dock's ⋯ menu if shut,
             op add if the picker is not open
           else -> remember pick = true; post edit (the host turns edit mode on for every part)
  else (locked): a blank key "it vacant", title "Locked and empty: unlock it with the padlock in edit mode to add apps",
    no click
edit(on) (panel.html:3687-3688): once edit mode is on and the toolbar drawn, a remembered pick opens the picker
  (openPicker) and is forgotten; edit mode turning off forgets it
```
