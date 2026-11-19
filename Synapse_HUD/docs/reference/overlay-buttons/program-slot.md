# A program slot on one of the owner's docks

## 1. What the owner sees and does

Each app on one of his docks is a square key the size of a control dock key, showing only the app's icon (its first
letter when it has none), its name as the tooltip. Clicking it starts the program; while the program runs with a
window he can see, the key is shaded "open" and a click brings its window to the front instead of starting a second
copy. Right-clicking it out of edit mode opens a small run menu in its own window under the key: Start, or while open
Bring to front, Close and Restart. Close first shows a close warning. In edit mode, right-clicking opens the slot's full
menu in the dock's ⋯ menu: Start, Bring to front, Close, Restart, Move left, Move right, Remove from the dock,
Behaviour and Layout.

## 2. Behaviour

### Drawing the key

```
slot block per app, in dock order:
  control id = slot id ("s-" + 10 hex), label = app name (60 chars max), runs = "Starts <name> (<AUMID>)" or the
    program line
  image = the app's PNG icon as a data URI (all icons on one dock together capped at 600,000 characters; past it,
    first letters)
  menu ops offered:
    locked dock:   start
    unlocked dock: start, remove, left (not first), right (not last)
    plus show (not for a script), ask_close, restart   # offered by the page only while the program is open
    plus, unlocked and not a script: front, background, layout-off, layout-start, layout-front
  behaviour = "front" | "background" (default background); layout = "off" | "start" | "front" (default off)
key look: same size, spacing and border as the control dock's keys (the page lays the row out from the control
  dock's box: its width, height and key count, scaled to the monitor's DPI); the dock's window is exactly the control
  dock's height and never grows out of edit mode
key states (from the service): open (shaded with the accent, tooltip "<name>: open"), failed (alert border, tooltip
  "<name>: Failed: <reason>"), done (ok border), idle (back to plain)
hover: system tooltip = name (+ state). An image that fails to load hides (black, no broken icon).
```

### Left click

```
page: if the key is not disabled -> click (slot id, {op: "start"})
service docks.click -> slot(op "start"):
  values must hold only op, and op one of the slot ops, else refused
  if not a script and (the scan sees it running, or the overlay started it and it still runs):
    pids = the scan's pids for it, else the one the overlay started
    no pids yet (started, window not up)  -> reply "starting", nothing more
    else -> reply "front"; off the lock bring its frontmost window to the front (attach input to the foreground
            thread for a moment, restore if minimised; waits up to 10 s for a window; no keys sent)
  if a script and the overlay's process for it still runs -> the close warning (below), reply "confirm_close"
  else start:
    already starting -> refused "already running"
    check the slot again (AUMID well formed; exe/cwd valid, program runnable) -> failed with the reason on the key
    mark running; reply "running"; off the lock:
      packaged app: activate by AppUserModelID
      script: run hidden through its interpreter in its folder, own process group
              (.ps1: powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File;
               .bat/.cmd: cmd /d /c; .py: this venv's python.exe)
      program: start the exe with its args and cwd, no shell, no console window
      start failed -> key "failed" with "<Error>: <message>"; event "program" state failed
      started -> key "open" "started (pid N)"; event state started with pid
      behaviour "front": bring its window to the front once it shows
      wait for it to end -> key "done" (exit 0) or "failed" ("ended with exit code N"); event ended with exit code;
        a packaged app the overlay cannot watch -> "done", "ended"
the scan (every 2 s, off the lock):
  a slot is open while any process runs its exe (a packaged app: any exe in that package's WindowsApps folder) AND
    has a window the owner can see; whoever started it. Scripts are never matched by the scan (only the process the dock
    started counts)
  key sent "open" "Running" when it becomes open; "idle" when it stops (unless the overlay is still running it)
  a slot with Layout "When it starts": its layout used when its program starts, the previous one back when it ends
    (only with Auto-switch layouts on)
a new draw of the dock (any redraw) loses the keys' states on the page; the next scan sends open again
```

### When the key changes (no scan in between)

```
press on a slot that is not running (docks.py:872-883, 885-911):
  mark (dock, slot) running                                      # docks.py:882
  off the lock: start the process
  started -> _report "open": shown_open += slot; the page gets one per-key message
             state(slot, "open") at once                         # docks.py:900, 927, 932; client.py:148-150
             the page changes that key only (data-state, title)  # panel.html:4150-4167
  code = proc.wait()                                             # docks.py:906: blocks on the process it started
  ended -> _report "done" (exit 0) or "failed" (other code), finished:
             running -= slot, procs -= slot, shown_open -= slot  # docks.py:923-926
             the page gets state(slot, "done"|"failed") at once  # docks.py:910, 932
             (its key loses the open shade the moment the process ends; no process scan, no redraw of the dock)
  a packaged app it cannot watch (code None) -> "done", "ended"  # docks.py:907-909
the 2 s scan (docks.py:410-446) never waits on a press or an end: it only catches programs started or closed
  outside the dock, and sends "idle" for one it had marked open (shown_open) that is no longer running
```

Measured (docs/evidence/overlay-better/README.md, item 6): open look 136 ms after the press; open look gone 124 ms
after the program's own close box.

### Right click

```
contextmenu on a key (page):
  not one of the owner's docks -> nothing
  out of edit mode -> run menu (quick menu):
    right-click the same key again while its menu shows -> shut it
    else: mark the key selected; ask the host to show the menu window with:
      title = app name
      items = the slot section's entries that are run entries (Start, Bring to front, Close, Restart) and offered now:
        Start only when not open; Bring to front, Close, Restart only when open (state open or running); Bring to front
        never for a script
      placed under the dock at the key's left edge, 4 px gap; above the dock when there is no room below; kept on screen
      in the dock's look (its skin's colours, font, edges)
  in edit mode (toolbar showing) -> the slot's menu inside the dock's ⋯ menu:
    right-click the same key with its menu showing -> shut the menu
    else select the slot (marked) and open/redraw the ⋯ menu showing the slot's menu:
      heading = app name; entries in order, each only when offered:
        Start · Bring to front · Close · Restart · Move left · Move right · Remove from the dock   (icons on one line)
        Behaviour: radio Start in the background | Bring to the front (current one marked)
        Layout:    radio Off | When it starts | When it's in front (current one marked)

the menu window (host):
  one hidden window made with the first dock; never takes focus; not part of the scene
  shuts when: a mouse button is pressed off it and off its dock, or Escape (the host watches every 20 ms), another
    part's menu takes the window, a pick is done, edit mode turns on, or the dock is hidden
  a button already down when it opened (the right-click itself) counts only once released and pressed again
  a press on the dock itself, off the key whose menu is open, shuts it (the page does that)

picking an entry:
  Start   -> slot op start (as a left click)
  Bring to front -> op show:
    not running -> refused "<name> is not running" (a script: "a script has no window")
  Close   -> op ask_close -> the close warning (below); the menu window is kept for it
  Restart -> op restart (below)
  Move left / Move right -> op left / right: swap with its neighbour; at the end -> refused "the slot is already at the
    start|end"; locked dock -> refused
  Remove from the dock -> op remove: the slot is removed from the dock (no confirmation); locked dock -> refused
  Behaviour option -> op front | background: kept on the slot (background removes the field); locked -> refused
  Layout option -> op layout-off | layout-start | layout-front: off removes layout_when and layout; the others store
    layout_when = start|front and layout = the layout in use now; locked -> refused
  each change rewrites the docks file and redraws the dock
```

### Close warning

```
ask_close on a slot (or a left click on a running script):
  no pids -> refused "<name> is not running"
  the service draws the dock once with confirm {slot, name, n (a running number), script?}; reply "confirm_close"
  the page shows it once per n:
    out of edit mode: in the menu window under the key; in edit mode: inside the dock's ⋯ menu
    title "Close <name>?"
    words: program "Unsaved work will still ask before it closes."
           script  "It is asked to end, and ended only if it cannot be asked."
    buttons "Close" (primary) and "Cancel"
  Close  -> op close:
    program: ask each visible top-level window of its processes (and a launcher stub's children) to close, as their
             own close button would (WM_CLOSE). Never ends a process. reply "closing"
    script:  ask its process tree to end (taskkill /T without /F); if that fails, end it (/F). reply "closing"
    not running -> refused "<name> is not running"
  Cancel / press elsewhere / Escape -> nothing is sent
```

### Restart

```
op restart:
  no pids -> refused "<name> is not running"
  reply "restarting"; off the lock:
    close it (program: WM_CLOSE to its windows; script: end its tree as above)
    every 0.5 s check whether any of those pids still runs that program
    once none run and the dock is not still starting it: start it again (if the slot still exists)
    not closed after 30 s -> note on the dock "<name> did not close, so it was not started again"; it is left running
```

### Agents

```
dock_slot_start(dock, slot) (scopes control and programs): no ask (nothing stored); NOT the same as a click:
  it goes straight to start, refused "already running" only while the overlay itself runs the program; a program
  the owner opened himself is started a second time, never brought to the front
docks_list: each slot's name, kind (app | program) and whether it runs
no tool closes, restarts, moves or removes a slot
```

### Stored

```
runtime/settings/docks.json (overlay-docks.v1), per slot: id, name, exe+args+cwd | aumid | script, icon, behaviour,
  layout_when, layout
key states, pids, the close warning: memory only
an event "program" per start/fail/end to the overlay's own principal (store events)
```

## 3. Sources

- Slot blocks: `synapse_overlay/docks.py:346-379`; ops `docks.py:89-93`; icons cap `docks.py:87`; dock row as the
  control dock's `synapse_overlay/host/host.py:298-306`, `host.py:601-606`, `synapse_overlay/host/panel.html:1549-1590`.
- Key drawing and states: `panel.html:1291-1324` (slotTile), `panel.html:4150-4167` (states), CSS `panel.html:120`,
  `panel.html:534`.
- Left click: `panel.html:1306`; `docks.py:697-712`, `docks.py:743-786`, `docks.py:820-829`; start `docks.py:872-911`;
  scripts `docks.py:187-197`; `synapse_overlay/actions.py:358-363`; front `synapse_overlay/foreground.py:151-157`,
  `foreground.py:21`.
- Scan: `docks.py:390-446`, `docks.py:200-211`, `foreground.py:119-123`; open state lost on redraw `docks.py:474-486`.
- Right click: `panel.html:1307-1321`; run menu `panel.html:1325-1363`, `panel.html:3229-3249`; menu window
  `host.py:1679-1817`, gap `host.py:1675`; shut on press `panel.html:1398-1404`, `host.py:1769-1794`; picks
  `panel.html:1375-1397`, `host.py:1750-1762`.
- Edit-mode slot menu: `panel.html:3373-3443`, `panel.html:3250-3262`, `panel.html:3320-3347`; entries and words
  `synapse_overlay/menus.json:26-100`, sections `menus.json:152-165`, slot menu `menus.json:241-247`.
- Slot ops on the service: `docks.py:787-818`.
- Close warning: `docks.py:762-774`, `panel.html:4016-4030`, `panel.html:3289-3302`, `panel.html:1341-1344`,
  `panel.html:1408-1435`; words `menus.json:248-256`; close `docks.py:777-786`, `foreground.py:138-142`,
  `docks.py:913-916`.
- Restart: `docks.py:94`, `docks.py:831-869`.
- Agents: `synapse_overlay/agent_tools.py:260-262`, `docks.py:636-647`.
- Settled: archive/PRD/prd.json REQ-0035, REQ-0048 rev 5, REQ-0053 rev 1, REQ-0054 rev 1; changelog 2026-11-12 TASK-0061.
- the owner, 2026-11-12 (code comment `docks.py:39-41`): "clicking a program isnt checking if its already launched and is
  instead launching another instead of bringing it to the front".
- the owner, 2026-11-12 18:43: "having a right click menu for programs and stuff such as shut down or and other relevant
  stuff would be good?"
- the owner, 2026-11-12 20:07: "once you right click theres no fucking way to slose the fucking right click menu without
  clicking on one of the fucking options"; 20:43: "why the fuck didn you just make the right click maneu a seperate
  fucking panel".
- the owner, 2026-11-12 (code comment `foreground.py:121`): "why is chrome lit up its not even fucking open".
- Where sources differ: REQ-0048 says "out of edit mode a right-click does nothing"; the code opens the run menu out of
  edit mode (`panel.html:1307-1314`, the owner 2026-11-12). The code is the truth.
- Overlay build thread (item 29239, 2026-11-16 00:15): mostly agrees. Where it differs from the code: (1) it gives the open tooltip as "<name>: Open: Running"; the code sets "<name>: open" (`synapse_overlay/host/panel.html:4166`). (2) It says dock_slot_start answers "already running" for an open program; the code refuses only while the overlay itself is running the program (`synapse_overlay/docks.py:636-647`, `docks.py:872-874`), so for a program the owner opened himself an agent's start launches a second copy. The code is the truth in both.

## 4. What the HUD does not have yet

Built on hud/rightclick (issue 325): a right-click menu on every key (menu.button's `right_click`; the owner's
ruling keeps REQ-0006: every key's menu holds Move to dock, Move left, Move right, Show as and Remove from dock, and an
app key's own Move left, Move right and Remove from the dock show out of edit mode too), the run menu under the key
(style.menu `run_gap`), the edit-mode slot menu where the dock's menu
shows, Behaviour and Layout as radios (Layout reads Off when unset), a script's key without Bring to front,
Behaviour or Layout and with the script's close words, Bring to front that never starts a program, the refusals in
the behaviour records' words, and the menu shutting on a press off it, Escape (style.menu `watch_ms`), another
dock's menu, edit mode turning on or its dock hiding. Still different:

- The key right-clicked is not marked as selected while its menu shows.
- A script's close asks each process of its tree to end (taskkill by pid, never /T) and ends what is left after
  `program.end_wait_s`, where the overlay runs taskkill /T and then /F only if that fails (programs.py: /T follows
  parent pids alone, which Windows reuses).
- A refusal shows on the key's menu note line, read when the menu is open; the overlay marks the key failed.
