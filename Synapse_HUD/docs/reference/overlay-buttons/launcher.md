# The launcher (Ctrl+Alt+L)

## 1. What the owner sees and does

Ctrl+Alt+L brings up a box in the middle of the screen (on the left in the Wide layout) with a search field that
already has the keyboard: "Type to find a command". Under it are the commands: making a new dock (empty, of his most
used apps, or of his scripts), opening each camera that is here now, switching to each theme (the one in use marked),
and three of the overlay's own: Edit overlays, Attention and Stack monitor. Typing narrows the list by name or group;
the arrow keys move the highlight; Enter runs the highlighted one (the first after each keystroke); a click runs any.
Escape, running a command, or going to another app puts it away and gives the keyboard back to the window he was in.
Ctrl+Alt+L again also puts it away. It opens even while Hide everything has hidden the overlay. (The key itself, and
changing it, are in hotkeys.md.)

## 2. Behaviour

### The part

```
key programs-launcher, part "launcher", layout stack, size normal, layout part "launcher"
  (Desk, Gaming, Quiet: centre, 0.4 of the screen; Wide: left, 0.25)
drawn at service start; a launcher the host lost is drawn again at the next tick
no title bar ⋯ and no x on it; never in edit mode
held back only while the overlay is switched off; otherwise shown exactly while Ctrl+Alt+L has it open, whatever
  Hide everything says ("launcher_shut" when not open)
no tool reaches it; clients cannot use ids starting programs-
```

### What it lists

```
built from the groups other modules give, in this order (each [(heading, [(button, handler)])]):
  Docks (docks.py):
    "New empty dock"            icon ＋  runs "An empty dock"                          -> new dock, empty
    "New dock of most used apps" icon ★  runs "A dock of your 10 most used apps"      -> new dock, most used
    "New scripts dock"          icon ▶  runs "A dock of your scripts, each run hidden" -> new dock, scripts
  Themes (main.py): one per skin, built-in and his own, label = skin label, icon ● for the one in use else ○,
    runs "In use" | "Switches every part to <label>" -> use that skin and draw every part again
  Cameras (camera/cameras.py): one per camera available now, icon ◉, runs "Opens <name> in its own window" -> open it
  a button id already given is dropped; a group that would take the launcher past 60 blocks is left out
  no button at all -> no launcher is drawn
rebuilt when what a group gives changes, when everything is drawn again (a new skin), or when dock-edge or dock-align
  changes
the page adds three of its own, group "Overlay":
  "Edit overlays"  icon ✥  runs "Move, resize and set opacity (<his edit hotkey>)" -> edit mode on or off
  "Attention"      icon 🔔 runs "Open or close the attention panel"                 -> press the bell
  "Stack monitor"  icon ▤  runs "Open or close the stack monitor"                    -> press the control dock's Stack
                                                                                       monitor key
```

### The page

```
headings of the groups are drawn above the search field; the list below is grouped by each entry's group, entries the
  service gave having none and so listed under "Commands", then "Overlay" (groups sorted by name)
search: case-insensitive, matches the label or the group name; no match -> "No command matches"
typing -> highlight back to the first row; Up/Down move it; Enter runs the highlighted row; click runs that row
run(entry):
  Attention or Stack monitor -> tell the host (attention | monitor)
  Edit overlays              -> tell the host edit
  any other                  -> click on programs-launcher with the entry's control id
  then dismiss
Escape -> dismiss
the page loses focus -> the host checks: dismissed only if the launcher had taken the foreground and another app has
  it now
```

### Opening and closing (host)

```
Ctrl+Alt+L -> toggle_launcher():
  no launcher drawn -> error "no launcher is shown (Ctrl+Alt+L)"
  open -> dismiss; else open_launcher
open_launcher: remember the window in front; open; let the window be activated; SetForegroundWindow; focus the page;
  the page clears the search and focuses it; "the launcher could not take the foreground" logged if refused
dismiss: give the foreground back to the window remembered; not activatable again
Attention press: the bell's dock up -> clicked on it (control open); the bell's dock closed -> clicked on the launcher
  with control "attention", which the service turns into the bell's own click (the attention panel opens or shuts with
  no bell on screen)
Stack monitor press: the control dock up -> clicked on its Stack monitor key; else error "the control dock is not
  shown"
```

### Clicks on the service

```
programs.click(programs-launcher, control, values):
  values not empty -> refused "values: a launcher button has no fields"
  control "attention" -> attention.click(attention-bell, "open", {})
  part not drawn -> refused "no part programs-launcher"
  unknown control -> refused "programs-launcher: no button <id>"
  else the module's handler (new dock, use skin, open camera)
dismiss(key, by): drawn cleared; by the owner -> stays closed until the service starts again
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16).

- The part and its groups: `synapse_overlay/programs.py:1-17`, `programs.py:29-31`, `programs.py:79-112`,
  `programs.py:124`, `programs.py:129-189` (show, tick, refresh, dismiss), `programs.py:192-210` (click).
- Groups: Docks `synapse_overlay/docks.py:680-690`; Themes `synapse_overlay/main.py:355`, `programs.py:96-112`;
  Cameras `synapse_overlay/camera/cameras.py:171`, `cameras.py:445-451`.
- Placement: `synapse_overlay/layouts/desk.json:20`, `layouts/wide.json:20`; no rule of its own
  `synapse_overlay/layout.py:28`, `layout.py:107-108`; panels.json parts entry `synapse_overlay/panels.json:82`.
- Page: `synapse_overlay/host/panel.html:3139-3207` (buildLauncher, blur), `panel.html:4011-4012` (no x, no ⋯),
  `panel.html:4056-4059`, `panel.html:4240-4245` (open); button fields passed only when set
  `synapse_overlay/protocol.py:867`.
- Host: `synapse_overlay/host/host.py:34-38` (focus), `host.py:699-713` (shown while open, even when hidden; held
  first), `host.py:783-800`, `host.py:831-861` (open, blur, dismiss), `host.py:1242-1250` (PRESSES),
  `host.py:1322-1331`, `host.py:1582-1590` (toggle_launcher); never in edit mode `panel.html:3680`, `panel.html:3973`.
- Settled: archive/PRD/prd.json REQ-0003 rev 4 (hidden until Ctrl+Alt+L, opens while hidden, takes focus for search,
  runs the first match on Enter, closes on Escape giving focus back).
- Where sources differ: REQ-0003 says the launcher "lists its command buttons by category"; the page draws the group
  headings above the search field and lists every entry the service gave under "Commands" (button blocks carry no
  group; `docks.py:683-690`, `programs.py:108-111`, `cameras.py:448-450`, `panel.html:3141`, `panel.html:3171-3175`).
  The code is as stated.
- UNTRACED: how the owner could close the launcher for good (`programs.py:182-189` keeps a closed one shut until restart),
  since its page hides the x (`panel.html:4011`).

## 4. What the HUD does not have yet

Has:

- A launcher hotkey record that says the launcher is not built: `config.hotkeys.launcher`, message "The launcher is not
  built yet (REQ-0049)." (`data/seed/config/config.hotkeys.launcher.json:2-14`, `data/seed/config/hotkeys.json:28-29`;
  `synapse_hud/host/host.py:104`).

Lacks:

- The launcher itself: no part, dock or record for it anywhere in `synapse_hud/` or `data/seed/`.
- Its search, arrow keys, Enter, Escape and click to run.
- Taking the foreground on the hotkey and giving it back on close.
- Showing while Hide everything has hidden the rest.
- The groups: Docks (new empty, most used, scripts), Themes (one per skin, the one in use marked), Cameras (one per
  camera here now).
- The Overlay entries: Edit overlays, Attention (with the bell's dock closed too), Stack monitor.
