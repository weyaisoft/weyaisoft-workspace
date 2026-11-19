# Every dock's menus: the dock's own, its title bar's ⋯ and each key's

## Read-back: what this branch builds

The Programs dock (and every dock made from the empty dock template) gets the overlay's Dock section, as records
(menu and menu_entry nodes, shared behaviours, capabilities), with its words in those records:

- **Add an app**: a picker listing the Start menu's apps (loaded when the picker opens, "Loading Start menu apps…"),
  a search field that filters them by name, "No app matches: try Browse" when nothing matches; picking one adds it as
  a program button at the dock's end with its own icon. Not offered on a locked dock.
- **Browse for an app**: Windows' open-file dialog "Add a program to the dock" for an .exe or a shortcut, opened only
  by the owner's click; the file picked is added as Add an app adds; one that cannot be added says why on the menu's
  note line. A line of its own under Add an app (the overlay puts the same button inside the open picker).
- **Rename**: a line the owner's own click opens into a text field (40 characters) holding the dock's name, saved by its
  check icon or by Enter, Tab or leaving it, Escape putting the old text back; once saved it is the line again (the owner,
  19 November 2026: Rename alone commits on Enter, Tab or blur; every other field still saves by its check icon only).
  The name shows on the title bar and in the Docks list. Offered on a locked dock too.
- **Fill with most used**: the 10 apps Windows has recorded the owner using most, less those on the dock, added at its
  end; "Loading your most used apps…" while it runs and Windows' answer ("Windows has no record of the apps you use",
  ...) on the menu's note line, which stays open for it. Not offered on a locked dock.
- **Remove this dock**: two presses ("Click again to remove it"); the dock and everything on it go. Not offered on a
  locked dock.
- **Close this dock**: closes it as its × does; it stays closed until Open on the Docks list.

Also: the menu's note line (a dock's run progress and refusals, under its entries while the menu is open, gone at
the next choice), the menu window taking the keyboard while the pointer is over one of its text fields (as a dock's
window does), and the four panels that still offered Show as in their ⋯ menu (Settings, Stack monitor, Layout,
Speaking) leave it out as the other panels already do. Agents reach none of these entries by a menu (a shared entry
needs the dock its menu was opened for); every run goes through Behaviours.run and so through the permission engine
(decision permission-asks), the owner's included.

Not built: scripts docks' Browse (no scripts dock
in the HUD), the overlay's agent tools dock_edit, dock_add and dock_new (an agent's dock changes go through the
generic tools), the strip's ("hud") and agents' panels' ("panel") Locked in place and Move and resize (see the table).

## 1. Which menus the overlay shows, per part

The overlay draws every ⋯ menu from `synapse_overlay/menus.json` (entries once, sections once, then a menu per kind
of part with an omit list). Which kind a part is (`synapse_overlay/menus.py:78-93`):

```
kind_of(placement, blocks):
  part dock:  first block dock_tools -> "dock"  (one of the owner's docks)
              slot settings-cog      -> "control" (the Control dock)
              slot attention-bell    -> "bell"    (the Notifications dock)
              else                   -> "panel"   (an assistant's dock)
  part hud                           -> "hud"     (the monitor strip)
  part panel, not bare: first block camera -> "camera", else -> "window" (Settings, the attention panel, monitor,
                                                                         each control menu's panel, ...)
  else                               -> "panel"
a dock of the owner's also carries the slot menu ("slot") and the close warning's words (menus.py:96-106)
```

Menus per kind (`menus.json:177-247`), sections in order, entries left out:

| Kind | Sections | Omit | Entries shown |
|---|---|---|---|
| dock | dock, window | locked, move | Add an app, Rename, Fill with most used, Remove this dock, Close this dock; Opacity, Clicks pass through, Reset |
| control | window | locked, move | Opacity, Clicks pass through, Reset |
| bell | window | locked, move | Opacity, Clicks pass through, Reset |
| window | window | locked, move | Opacity, Clicks pass through, Reset |
| camera | window | locked, move | Opacity, Clicks pass through, Reset |
| panel | window | none | Opacity, Locked in place, Clicks pass through, Move and resize, Reset |
| hud | window | none | Opacity, Locked in place, Clicks pass through, Move and resize, Reset |
| slot | slot | none | Start, Bring to front, Close, Restart, Move left, Move right, Remove from the dock, Behaviour, Layout |

Where a menu opens:

```
⋯ on a part's toolbar (edit mode; a framed window's title bar any time) -> that part's menu, in the host's menu window
right-click on a dock's empty space or any part: nothing (panel.html:4253 preventDefault on the document)
right-click on a key of the Control or Notifications dock: nothing (docks.md, edit.md, layout.md, theme.md, ...,
  bell.md, mute-the-voice.md, hide-everything.md each: "right-click: nothing")
right-click on a slot of the owner's dock (panel.html:1307-1321):
  out of edit mode -> its run menu in the menu window: only Start, Bring to front, Close, Restart (RUNS, 3232)
  in edit mode -> the slot menu in place of the dock's ⋯ menu; again on the same slot shuts it
```

## 2. Each entry, as pseudocode

When an entry shows is `offered()` (`panel.html:3234-3249`) over what the service offers now (`docks.py:346-372`);
what a click does is `menuAction()` (`panel.html:3250-3283`) and the service's op (`docks.py:691-741`).

### The dock section (a dock of the owner's)

```
add_app "Add an app" (icon add, kind picker)                                      menus.json:4-8
  shows: tools.add = not locked and not full (60 blocks - 1 = 59 apps)              docks.py:355, panel.html:3244
  click: op add -> picker (this dock, loading); reply "picking"                    docks.py:713-716
    list Start's apps off the lock; none -> "No apps found in the Start menu: use Browse"; error -> "The Start menu
    could not be read (<e>): use Browse"                                           dock-menu.md "Add an app"
    while open the entry reads "Close the app picker" and sends op close           panel.html:3263-3264, 3277
  picker (panel.html:1473-1512): search field "Search apps" (60 chars, filters names containing the text,
    case-insensitive), Browse icon "Browse for a program or shortcut" (icon browse, 906), one button per app;
    "Loading Start menu apps…" while loading; "No app matches: try Browse" when the search hides every app
  pick an app -> op pick {app}: must be one the open picker listed, else "that app is not in the open picker";
    off the lock: its icon, a slot at the end; the picker shuts                    docks.py:722-726, 997-1029
    locked meanwhile -> note "The dock was locked before the apps could be added"; not usable -> note "That app
    cannot be added to a dock"; full -> note "The dock is full (59 apps)"; adding never starts it
  Browse -> op browse: Windows' open-file dialog "Add a program to the dock", *.exe;*.lnk     apps.py:489-504
    cancelled -> nothing; a bad pick -> note "Browse: <reason>" (app_from_file, apps.py:261-281: "<file> is not
    there", "pick a program (.exe) or a shortcut to one (.lnk)", "<name> is a console program: a dock starts programs
    hidden, so it would show nothing", "<name> does not start a program the dock can start without the shell")
    a scripts dock: "Add a script to the dock", *.ps1;*.bat;*.cmd;*.py         docks.py:959-976

rename "Rename" (icon rename = edit, kind field, max_length 40)                  menus.json:9-14
  shows: always (tools.menu holds rename, locked or not)                          docks.py:356
  click: the entry becomes a text field on its own line (placeholder "No label", the label in it, focused)
                                                                                  panel.html:3278, 3348-3368
  Enter, Tab or leaving the field commits (Escape puts the old text back); a changed trimmed text -> op rename
  service: text of at most 200; control characters removed, trimmed, cut to 40; "" removes the label
    (the dock is "Programs n" again); the name shows on the toolbar, the ⋯ tooltip and the Docks menu
                                                                                  docks.py:649-656

fill "Fill with most used" (icon star, kind action)                              menus.json:15-19
  shows: unlocked and not full                                                    docks.py:356
  click: op fill; note "Loading your most used apps…"; reply "filling"; the menu stays open
                                                                                  docks.py:735-738, panel.html:3281
  off the lock: the 10 apps used most (UserAssist), less those on the dock, added at the end
    read fails -> note "Your most used apps could not be read (<e>)"; none -> "Windows has no record of the apps you
    use"; all held -> "Your most used apps are all on this dock already"         docks.py:978-995
  the note shows under the dock section while the ⋯ menu is open, until the next click there   panel.html:3439-3441

remove_dock "Remove this dock" (icon remove, kind action, confirm "Click again to remove it")   menus.json:20-25
  shows: unlocked                                                                 docks.py:356
  first click: the icon turns to the warning look, tooltip "Click again to remove it"; any other entry or the menu
    shutting cancels it                                                           panel.html:3263-3279
  second click: op remove; locked -> "the dock is locked: unlock it first"; else the dock and its slots go, its
    window closes                                                                 docks.py:666-678

close "Close this dock" (icon cancel, kind action)                               menus.json:135-139
  shows: always
  click: the menu shuts; the dock closes as its × does; it stays closed across restarts until Open on the Docks menu
                                                                                  panel.html:3276, docks.py:501-525
```

### The window section (every part)

```
opacity "Opacity" (slider, frame opacity, 20 to 100 step 5, %)                 menus.json:102-111
  shows: always; let go -> frame opacity = value / 100 (the backing fades, text and keys stay solid)
locked "Locked in place" (toggle, frame locked)                                  menus.json:112-117
  shows: only on a "panel" or "hud" part (every other kind omits it)
click_through "Clicks pass through" (toggle, frame click_through)               menus.json:118-123
  shows: always
move "Move and resize" (action)                                                  menus.json:124-128
  shows: only on a "panel" or "hud" part, not a toast, not locked, not a framed window (panel.html:3246)
  click: turns edit mode on (post ta edit); while editing it reads "Done moving and resizing" and turns it off
reset "Reset" (action, tip "Undo your changes to this window")                   menus.json:129-134
  shows: not on a locked dock (panel.html:3247); tooltip "Reset: undo your changes to this window"
  click: the part's place, size, opacity, lock and click-through are forgotten; drawn at its layout place
```

### The slot section (a key on a dock of the owner's)

```
start "Start" / show_app "Bring to front" / close_app "Close" / restart_app "Restart"
  shows: Start while the program is not open; the other three while it is open (OPEN_ONLY, panel.html:3231)
  out of edit mode the run menu offers only these four (RUNS, 3232); a locked dock's slot offers only these too
                                                                                  docks.py:365-366
  Close shows the close warning first: "Close {name}?", "Unsaved work will still ask before it closes." (a script:
    "It is asked to end, and ended only if it cannot be asked."), Close / Cancel  menus.json:248-256
move_left "Move left" / move_right "Move right": edit mode, unlocked, not at that end of the row   docks.py:366-367
remove_slot "Remove from the dock": edit mode, unlocked
behaviour "Behaviour" (choice: "Start in the background" / "Bring to the front"): edit mode, unlocked, not a script
layout "Layout" (choice: Off / When it starts / When it's in front): edit mode, unlocked, not a script
                                                                                  menus.json:61-101, docks.py:370-372
```

## 3. What the HUD has, had and now has

The HUD draws every dock's and key's menu from menu and menu_entry records (decision menu-layering): the dock kind's
default menu `menu.dock` (Show as; Opacity, Clicks pass through, Reset), the button kind's `menu.button` (Move to
dock, Show as, Remove from dock), and each node's own menu adding or leaving out entries. Since hud/rightclick a
right-click opens a menu on every key and nowhere else (the owner's ruling on issue 325, REQ-0006; the overlay's
panel.html:4253 for a dock's empty space); a dock's menu opens from its title bar's ⋯. Lists taken from
`drawing.menu()` over the shipped records, edit mode on.

### A dock's own menu and its ⋯

| Dock (overlay kind) | Overlay entries | HUD before this branch | HUD now |
|---|---|---|---|
| Programs, and docks made from `template.new_dock` (dock) | Add an app, Rename, Fill with most used, Remove this dock, Close this dock; Opacity, Clicks pass through, Reset | Show as; Opacity, Clicks pass through, Reset | Show as, Add an app, Browse for an app, Rename, Fill with most used, Remove this dock, Close this dock; Opacity, Clicks pass through, Reset |
| Control (control) | Opacity, Clicks pass through, Reset | Show as; Opacity, Reset | unchanged: Clicks pass through left out by decision dock-controls (no way back until the hotkeys); Show as kept (REQ-0004, REQ-0014) |
| Notifications (bell) | Opacity, Clicks pass through, Reset | Show as; Opacity, Clicks pass through, Reset | unchanged; Show as kept (REQ-0004, REQ-0014) |
| Attention, Cameras, Lights, Services, Screens (window) | Opacity, Clicks pass through, Reset | Opacity, Clicks pass through, Reset | unchanged |
| Settings, Stack monitor, Layout, Speaking (window) | Opacity, Clicks pass through, Reset | Show as; Opacity, Clicks pass through, Reset | Opacity, Clicks pass through, Reset (Show as left out, as the other panels) |
| A camera window (camera) | Opacity, Clicks pass through, Reset | Opacity, Clicks pass through, Reset | unchanged |
| The strip (hud) | Opacity, Locked in place, Clicks pass through, Move and resize, Reset | no strip in the HUD (stack-monitor.md section 4) | not built: no strip |
| An assistant's dock (panel) | Opacity, Locked in place, Clicks pass through, Move and resize, Reset | an agent's dock gets `menu.dock`: Show as; Opacity, Clicks pass through, Reset | unchanged: Locked in place stays on the title bar only (decision dock-controls); Move and resize not built (the HUD's Edit key and the title bar do it; no record tells an agent's dock from the owner's) |

### Each key's menu

| Key | Overlay | HUD before | HUD now |
|---|---|---|---|
| A program key (slot) | edit mode: Start / Bring to front, Close, Restart, Move left, Move right, Remove from the dock, Behaviour, Layout; out of edit mode Start / Bring to front, Close, Restart | Start / Bring to front, Close (warning), Restart, Move left, Move right, Remove from the dock, Start in the background, Layout; Move to dock, Show as | the overlay's plus every key's right-click menu (the owner's ruling on issue 325, keeping REQ-0006): Move to dock, Move left, Move right, Show as and Remove from dock, from the button kind's menu.button (hud/rightclick): Behaviour and Layout are radios, a script's key leaves out Bring to front, Behaviour and Layout |
| Control keys (Docks, Edit, Layout, Theme, Services, Stack monitor, Cameras, Screens, Lights, Settings) | right-click: nothing | Move to dock, Show as, Remove from dock (Docks adds its docks list, Theme its themes) | every key's right-click menu (the owner's ruling on issue 325, keeping REQ-0006): Move to dock, Move left, Move right, Show as and Remove from dock, from the button kind's menu.button; Docks' and Theme's menus also open on their press |
| Hide everything | right-click: nothing | Move to dock, Show as, Remove from dock | every key's right-click menu (the owner's ruling on issue 325, keeping REQ-0006): Move to dock, Move left, Move right, Show as and Remove from dock, from the button kind's menu.button |
| Mute, the bell | right-click: nothing | nothing (their menus leave out every entry) | unchanged |
| Stop (Speaking panel) | not a key in the overlay | Move to dock, Show as, Remove from dock | every key's right-click menu (the owner's ruling on issue 325, keeping REQ-0006): Move to dock, Move left, Move right, Show as and Remove from dock, from the button kind's menu.button |

### Entry by entry, the Dock section

| Entry | Overlay | HUD now | Record | Differs on purpose |
|---|---|---|---|---|
| Add an app | picker in the menu, search, Browse inside it | picker in the menu window, search field, loading/none/no-match lines | `*.menu.add_app` (picks Start apps, `apps`), `behaviour.add_app` -> `dock.add_app` | Browse is its own line (next row) |
| Browse | icon in the picker | entry "Browse for an app" | `*.menu.browse` (`asks_file`), `behaviour.browse_app` -> `dock.add_app` | its own line |
| Rename | field, Enter/Tab/leaving commits | a line the owner's click opens into its field; Enter, Tab or leaving it commits, Escape puts it back, its check icon saves too | `*.menu.rename` (`fills: label`, `key_commit`), `behaviour.rename_dock` -> `dock.rename` | one of two exceptions to keys acting as nobody (the owner, 19 November 2026: Rename alone commits on Enter, Tab or blur; the other is Enter in the launcher, launcher.md), only in the field his own click opened; an empty name puts back the dock's shipped name (the HUD has no "Programs n" naming, docks.md section 4) |
| Fill with most used | note while loading, menu stays open | same | `*.menu.fill` (`working`, `keeps_open`), `behaviour.fill_dock` -> `dock.fill_most_used` with target | none |
| Remove this dock | two presses | two presses (confirm line) | `*.menu.remove`, `behaviour.remove_node` -> `node.remove` | none |
| Close this dock | as the × | as the × | `*.menu.close`, `behaviour.close_dock` -> `dock.set_shown` close | none |

`*` is `hud.programs.menu` and `template.new_dock.menu` (a new dock is a copy of the empty dock, decision
element-tree, so it carries the same entries).

## 4. Sources

- Overlay at master `885a329` (read 17 November 2026; the README's `eccb6d3` was the first read): `synapse_overlay/menus.json:1-257`,
  `synapse_overlay/menus.py:23-31`, `menus.py:65-106`; `synapse_overlay/host/panel.html:902-907` (icons),
  `panel.html:1307-1321` (slot right-click), `panel.html:1473-1512` (picker), `panel.html:3229-3283` (offered,
  menuAction), `panel.html:3348-3443` (rename field, drawMenu), `panel.html:4253` (no other right-click);
  `synapse_overlay/docks.py:346-372` (what a dock offers), `docks.py:649-678` (rename, lock, remove),
  `docks.py:691-741` (ops), `docks.py:959-1029` (browse, fill, add); `synapse_overlay/apps.py:261-281`
  (app_from_file), `apps.py:489-504` (browse).
- Earlier pages: [dock-menu.md](dock-menu.md) (the ⋯ menu and toolbar, every step with sources),
  [program-slot.md](program-slot.md) (the slot menu), the "right-click: nothing" line of each Control and
  Notifications key's page.
- HUD records: `data/seed/menus/`, `data/seed/scene/*.menu*.json`, `data/seed/templates/*.menu*.json`;
  requirements REQ-0004, REQ-0006, REQ-0014, REQ-0025 (`PRD/prd.json`); decisions dock-controls, hide-everything,
  menu-layering, menu-entry-values, node-move, element-tree, settings-window, permission-asks.
