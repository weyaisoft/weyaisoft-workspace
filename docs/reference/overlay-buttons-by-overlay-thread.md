<!-- Written by Synapse_Overlay's own build thread (Fleet Scout Advisory, 5b8840b2-eccd-409b-a03a-6f5639b29cd4) on 16 November 2026, at Synapse_HUD's request, from Synapse_Overlay master eccb6d3. Copied here word for word as a source for docs/reference/overlay-buttons/. Where it and the code differ, the code wins. -->

# How the overlay's buttons work (Synapse_Overlay at master `eccb6d3`)

For Synapse_HUD. I changed, restarted and ran nothing in Synapse_Overlay for this, and committed nothing. Three read-only sub-agents read the code. I then reopened 10 of their cited ranges and all 10 were correct. The rest of the file:line references are theirs and I have not checked them one by one. Paths are relative to the repo root.

Where I give owner's words, they are verbatim from a code comment, an archived PRD record, project memory or a commit, with the date. "No quote found" means only a paraphrase exists.

---

## Part 0. What every dock key shares

**The two docks**
- **Control dock:** part key `settings-cog`, drawn by `cog.py:180-189`.
  - It is a bare dock showing icons only, named "Control dock".
  - Its keys come from `dock_keys.json:5-14`, in this order: Docks, Edit, Layout, Theme, Services, Stack monitor, Cameras, Screens, Lights, Settings.
- **Notifications dock:** part key `attention-bell`, drawn by `attention.py:772-808`.
  - Its keys come from `dock_keys.json:16-21`, in this order: Hide everything, Mute, bell.
- **Key data:** each key's id, label and icon come from `dock_keys.json`. What a key does stays in code.
  - The file is checked against the `overlay-dock-keys` schema and the HANDLED table (`dock_keys.py:19-52`).
  - A bad file is refused and the last good copy is kept.

**Hover**
- The tooltip is the system tooltip, `btn.title = label` (`panel.html:1246-1249`).
- The label is the key's label, plus ` (<hotkey>)` when the `hotkeys` setting gives it a key (`dock_keys.py:73-77`).

**Left click, step by step**
1. The page posts `{ta:"click", control_id, values:{}}` (`panel.html:1256-1258`).
2. The host checks `_own_button` (`host.py:1607-1614`).
   - The control dock's **Edit** and the bell dock's **Hide** are done inside the host and never reach the service.
   - Every other key is sent on as `clicked {key, control_id, values}` (`host.py:1283-1290`).
3. The client calls `hub.click` on a thread (`client.py:386-388`, `442-450`).
4. The hub routes by key prefix: `settings-` goes to `cog.py`, `attention-` to `attention.py`, `programs-` to `programs.py` (`hub.py:339-350`, `599-605`).

**When a click fails**
- A `HubError` or `SettingsError` puts the key into the "failed" state (`client.py:445-446`):
  - the tooltip becomes `"<label>: Failed: <reason>"` (`panel.html:4161-4167`, words at `847`);
  - the key gets a red border (`panel.html:120`);
  - the failed state survives redraws (`panel.html:4103-4106`).
- Any other exception gives the text "something went wrong".

**Right click:** does nothing on either dock. The page swallows `contextmenu` (`panel.html:4253`). Only slots on owner's own docks have a right-click handler (`panel.html:1310`).

**Placement**
- Region maths is at `layout.py:363-386`:
  - cell = `cog-size` + a 12 px frame (44 by default);
  - step = cell + an 8 px gap (52);
  - `dx = inset + at×step`, `dy = inset + row×step`;
  - a key spanning several cells is `cell + (span−1)×step` wide.
- Values are in logical px, scaled by dpi/96 and clamped to the work area (`hub.py:1084-1100`).
- A place owner saved by moving the part wins over the layout. Frames are kept per layout in `runtime/frames/<layout>.json`.

Desk defaults (`layouts/desk.json:9-23`, settings schema `407,408,415,417`):

| Setting | Default | Range |
|---|---|---|
| `cog-corner` | top_right | top_right, top_left, bottom_right, bottom_left |
| `cog-offset` | 12 | 4–48 |
| `cog-size` | 32 | 24–48 |
| `panel-width` | 420 | 280–520 |

| Part | dx, dy from the cog corner | Size |
|---|---|---|
| Control dock | 12, 12 | 512×44 (span 10) |
| Notifications dock | 532, 12 | 148×44 (span 3; top-right anchor, so it sits left of the control dock) |
| Settings window | 12, 64 | 1100×800 |
| Control-dock menus | 12+32n, 64+32n | panel-width × up to 640 |
| Attention panel | 584, 64 | panel-width × 640 |
| Stack monitor panel | 636, 64 | panel-width × 640 |

- The Gaming and Quiet layouts add `hide_after_s: 10` to the panels (`gaming.json:15-19`, `quiet.json:15-19`). A panel then hides 10 s after the pointer leaves.

**Overlay off** (`overlay-on` = false)
- Every part is held hidden except the slots `settings-cog`, `settings-panel` and `settings-window` (`hub.py:172-174`, `layout.py:29`).
- So the control dock, Settings and the control-dock menus stay. The Notifications dock, the monitor panel and the bars are held hidden.

**Edit mode** (detail in Part 6)
- Both docks get a title bar inside their own border: the name ("Control dock" or "Notifications dock", `menus.py:30`), a padlock and ⋯.
- The ⋯ menu kind is `control` or `bell` (`menus.json:178-197`). It offers Opacity, Clicks pass through and Reset; Locked and Move are left out.
- The control dock **never** has an ×. The Notifications dock has one, named "Close this dock" (`panel.html:3990-3991`, `4011`).

---

## Part 1. Settings (the cog)

The key has id `open`, label "Settings", icon `cog` and no hotkey (`dock_keys.json:14`).

**Left click**
```
host: not an own button → clicked {settings-cog, "open", {}}          host.py:1283-1289
cog.click → values not {} → HubError "settings-cog: no button open"   cog.py:541-542
self.open = not self.open; notice = None                               cog.py:545
open:  run on_open hooks (kept items fetched again)                    cog.py:546-548, settings_panel.py:180
       _draw("settings-panel") → display.show(placement, blocks)       cog.py:549, 514-520
shut:  _close(PANEL)                                                   cog.py:551, 522-525
return {"status": "open"|"closed"}                                     cog.py:552
```
- **Second click:** closes it, because the key is a toggle.
- **Its ×:** `dismiss` sets `open = False` (`cog.py:700-707`).
- **Other panels:** Settings, each menu and every other panel are separate. Opening one never closes or replaces another.
  - owner, 2026-11-12: *"Why are most of the fucking control icons not opening their own fucking panel? instead they change the one thats already open?"* (`control.py:11-12`)
- **Hotkey:** none.
  - Ctrl+Alt+T opens the Theme menu, not Settings (`host.py:1593-1604`).
  - The schema's text "Settings and themes / Opens this panel." (`schema:221`) is stale.
- **Agents:**
  - `settings_open(group)` calls `cog.open_at(group)`: it opens Settings (running the on_open hooks if it was shut), draws that group open and returns `{status: open}` (`agent_tools.py:182-186`, `cog.py:689-698`).
  - The stack monitor's Connect calls `open_at("monitor")` (`monitor.py:1263-1267`).
  - No tool closes Settings.
  - Settings are changed directly only by `voice_set` and `lights_set`. `settings_get` only reads.
- **What opens:** `panels.placement("settings")`, which is region `settings-window`, 1100×800, cog row 1 (`panels.json:4-9`, `panels.py:96-100`).
  - It is framed: title bar "Settings", padlock, ⋯ and ×.
  - When it is at least 720 px wide and has Find and more than one group, groups run down the left and the chosen group shows beside them. Otherwise it is one column of cards (`panel.html:3002-3007`, `3971`).
- **Contents, in order** (`cog.py:196-243`):
  1. The header.
  2. Warning lines:
     - "Settings file not valid; using the last good copy: …"
     - the same line for the Layout, Panels and Docks files
     - "Reset to default (saved value no longer valid): …"
     - the last refused change
  3. "Find a setting".
  4. Modes and captures, Approvals, Kept items.
  5. One group per registry group. Settings marked `readOnly` (the ones set from the control dock's menus) are left out (`cog.py:222-224`).
- **State:** `Cog.open`, `focus` and `notice` live in memory only, so Settings is shut after a service restart.
- **A change in the panel:**
  - It is sent as a click with `op` plus that op's allowed keys (`cog.py:55-59`, `722-731`).
  - The registry writes `INSERT OR REPLACE INTO settings_values (key,value,changed_at)` in `runtime/overlay.db` and bumps `settings_meta.version` (`settings.py:2458-2470`, `store.py:86-87`).
  - A UI or LOOK key redraws every part. Any other key redraws the cog, Settings and the open menus (`cog.py:713-719`, `settings.py:1008-1013`).
- **Failures:**
  - A warning line at the top: "Not saved: <reason>", or "Not done: <reason>" for an op `run` (`cog.py:559-565`).
  - A readOnly key: "<title> is changed on the control dock" (`cog.py:614-615`).
  - If the page cannot draw, the host error "the page could not draw the panel" treats the part as lost and shuts it. owner sees no panel and no message (`host.py:503-505`, `client.py:393-399`).
- **Easy to get wrong:**
  - The cog part itself is never closed. If it is closed it is redrawn at once; if it is lost it is redrawn at the next tick (`cog.py:508-512`, `710-711`).
  - owner, 2026-11-12: *"in the settings cog theres some loose text under screens wtf is that doing there?"* A group's note goes inside its card (`cog.py:229-230`).
  - owner, 2026-11-12: *"i dont understand why you arent fucking conforming to the schemas we have fucking creatred for all this"* (`dock_keys.py:4-5`)

---

## Part 2. The Notifications dock (`attention-bell`)

**Shared by all three keys**
- **When it shows:** while the service is started AND (`bell-dock` is true OR an open item that is not fyi exists) (`attention.py:548-553`).
  - `bell-dock`: boolean, default true, schema line 419.
  - Its × (edit mode only) sets `bell-dock` to false (`attention.py:545-546`).
  - While something needs owner, the dock comes straight back after the × (`attention.py:567-571`). Triage issue #85 covers this.
- **Reopening it:**
  - the Docks menu line "Notifications dock", text "Bell, Mute and Hide everything", Open or Close (`control.py:166-170`, `402-404`);
  - the cog's Attention toggle.
- **After a restart with the dock closed:** the items already open count as chimed, so the next new urgent or needs-you item chimes (`attention.py:179-184`).
- **Placement:** region `attention-bell`, but `layout.bell_at` when an agent's call has moved the bell (`layout.py:428-446`).
- **Over full-screen video:** the dock shrinks to one cell showing only the bell (`attention.py:790-796`, `autohide.py:166-169`).
- **Host hiding rules** (`host.py:705-734`):
  - With `bell-hide-after` > 0 the dock hides on a timer, but never while everything is hidden and never while its panel is open.
  - Over video, only the bell comes back, with `bell_back`.

| Setting | Default | Range | Schema line |
|---|---|---|---|
| `video-hide` | true | | 398 |
| `bell-hide-after` | 0 | 0–240 min | 431 |
| `bell-back-every` | 0 | 0–240 min | 432 |

### 2a. Hide everything

The key has id `hide` and icon `hide`. Its tooltip is "Hide everything (Ctrl+Alt+Backspace)" (`dock_keys.json:17`).

**Left click** (done entirely in the host)
```
_own_button(bell,"hide") → toggle_all(bell_stays=True)             host.py:1612-1613, 1506-1511
_hide: STATE.hidden = !hidden; keep_above = False; bell_stays = True   host.py:1520-1533
  every part hides except the Notifications dock and the attention panel   host.py:721-722
  send {"type":"hidden"|"visible"} → client.hidden, event "panels hidden (the hide hotkey)"   client.py:402-404
```
- **While hidden:** the dock is "collapsed" (`host.py:493`, `557-559`).
  - The hide key's icon becomes `show` and its label "Show everything (<keys>)" (`panel.html:4065-4070`).
  - The dock has no edit bar while collapsed (`panel.html:3584-3587`).
- **Second click:** shows everything again.

**Hotkey Ctrl+Alt+Backspace** (`hotkeys.py:14`, schema line 400)
- It calls `toggle_all()` with `bell_stays=False` (`host.py:1626-1630`), so **the Notifications dock hides too**. Only the key brings it back.
- owner, 2026-11-13: the reason is recorded in `host.py:1506-1509` only as a paraphrase; no quote found.
- The launcher still opens while everything is hidden (`host.py:698-702`).
- Ctrl+Alt+T shows everything first (`host.py:1602-1603`).

**Agent: `overlay_hide(hidden)`**
- Returns `unchanged` when the state is already that (`agent_tools.py:291-292`).
- Sends `{"type":"hide","hidden":bool}` to the host (`client.py:214-218`, `protocol.py:279`).
- The host runs `_hide(by_agent=True)`, which sets `keep_above = bell_stays = hidden` (`host.py:1371-1373`, `1514-1517`). Asks, standing warnings and the Notifications dock all stay visible.
- With no host: "nothing is drawn now, so there is nothing to hide or show".
- The tool's text "the control dock stays as the handle" (`service.py:654`) is stale. The Notifications dock stays, not the control dock.

**State**
- `hidden`, `keep_above` and `bell_stays` live in the host process only.
- A restart shows everything again. I found this today and logged it as issue #87.

**Failures**
- A hotkey another program holds shows a note in the cog's Hotkeys group: "Another program holds {key}, so Show or hide the overlay is still on {old}… Close that program or pick another key." (`hotkeys.py:113-124`)

**owner, 2026-11-12:** *"move the hide everything control into its own single dock like the bell"*; *"id be tempted to stick it in the same dock as the bell"* (commit 4db7e51; archive PRD REQ-0047 r7)

**Easy to get wrong:** there are three ways to hide, and they differ:
- the key keeps the Notifications dock;
- the hotkey hides it too;
- an agent's hide keeps the Notifications dock plus asks and warnings.

### 2b. Mute the voice

The key has id `voice` and kind `voice`. It is drawn from `voice-on` (`attention.py:801-804`):
- voice on: icon `voice`, label "Mute the voice";
- voice off: icon `mute`, label "Unmute the voice".

**Left click**
```
attention.click(BELL,"voice",{})                                       attention.py:447-455
  under hub.lock: on = not voice-on; registry.set("voice-on", on)      → settings_values row
  if muted and speech present: speech.stop(by="the bell's dock")       main.py:413
    stop = interrupt the item playing, drop every queued item (PC and screen pages),
           emit {"voice":"stopped","by","dropped":n}                   voice/speech.py:389-404
  return {"status":"voice on"|"voice muted"}
redraw: registry.on_change → attention._changed → new label and icon   attention.py:567-571
        cog redraws Settings' Speak row                                cog.py:713-719
```
- **Second click:** unmutes. Dropped speech is not replayed.
- **While muted:** new entries are delivered as `skipped`, not queued (`speech.py:225-227`). Screens still show everything.
- **Not affected:** chimes (`bell-sound`) and the lights.
- **Hotkey:** none.
- **Setting:** `voice-on`, title "Speak", default true (schema line 476). It is the same switch as the cog's Speak toggle.
- **Agent:** `voice_set(on, volume)` acts at once. `volume` is 10–150 in steps of 5. `on:false` also stops speech, with by "voice_set by <who>" (`agent_tools.py:122-133`). The key follows the change.
- **Failure:** a refused set shows "Failed: Speak: …" in the tooltip.
- **owner, 2026-11-14:** *"yes you can fucking change the settings thats the fucking whole point of this thing"* (the reason `voice_set` exists).
- **owner's request for the key itself**, to me on 2026-11-14 in that session:
  > "the sound icon must mute and unmute the voice only channel"
  >
  > "Add the sound/mute icon next to the hide all show all icon."

### 2c. The bell (Attention)

The key has id `open` and kind `bell`, and it is the rightmost key.
- **Tooltip:** "Attention: <n> open" or "Attention: nothing open" (`attention.py:798`).
- **Badge:** the count, shown as "99+" above 99 (`panel.html:1263-1270`).
- **Ringing:** when `bell-animation` is on AND (an item is urgent, OR an item needs owner and it is not quiet hours) (`attention.py:782-783`).
- **Chime:** once per new needs-you or urgent item, when `bell-sound` is on and it is not quiet hours (`attention.py:784`).

| Setting | Default | Notes |
|---|---|---|
| `bell-animation` | true | |
| `bell-sound` | false | |
| `quiet-hours` | "" | `HH:MM-HH:MM`, UK local time |

**Left click** (`attention.py:456-471`)
```
values not {} or another id → "attention-bell: no button <id>"
open = !open; notice = None
selected = the agent call's item when opening, else None
agent calls cleared; a moved bell goes home
open → _draw(PANEL) at panels.placement("attention"), monitor = attention-monitor setting or the call's   attention.py:813-823
shut → _close
```
- **The panel:**
  - Header "Attention", sub "<n> open" or "Nothing open".
  - With no items: "No open items."
  - Items are grouped as "Thread: <title>" or "From <poster>", with at most 25 shown, then "<k> more not shown. Answer these to see them."
  - Clicking an item that has closed: "That item is no longer open." (`attention.py:836-857`, `489-492`).
  - Listing an item marks it seen in `attention_items.seen` (`attention.py:724-737`).
- **Second click or the panel's ×:** closes it.
- **Launcher's Attention:** presses the bell. If the dock is closed, the service opens the panel itself (`host.py:1322-1331`, `programs.py:199-202`).
- **Agent:** `attention_show(id, bell, monitor, open)` works only while `agents-call` is on (default true).
  - Refusals include "owner has Agents can bring up the bell off …" and "an fyi notify waits in the bell …" (`attention.py:307-356`).
- **Stored:** the `attention_items` table in `overlay.db`. The panel's open and selected state is in memory only.

---

## Part 3. Services

The key has id `services`, label "Services", icon `service` and no hotkey.

**Left click** (the same for every menu key)
```
cog._menu("services")                                                 cog.py:569-580
  drop the menu's notice
  open → remove from control.open, close "settings-control-services" → {"status":"closed"}
  else → append, draw it → {"status":"open"}
```
- No open or closed state is ever shown on the key itself (`cog.py:187-188`).
- **Menu placement:** region `settings-panel`, offset by `32×n` with n = 4: dx 140, dy 192 (`control.py:47`, `67-68`, `153-156`).
- **Menu window:** framed, with title "Services", padlock, ⋯ (Opacity, Clicks pass through, Reset) and ×.
  - It is draggable and resizable without edit mode; the minimum width is 200 (`host.py:891-934`, `104`).
  - Its height fits the content up to 640.

**Contents** (`control.py:248-268`)
- Group "Services", one line per row.
- A service with no `run_exe`: "Not run by Synapse".
- Otherwise the line comes from `ServiceRunner.row_view` (`services_run.py:193-218`):
  - status text: `Enabled|Disabled, <doing or state>`, then ` (pid N)`, then `: <reason>` or `: to disable it, first stop it where it runs (it has no stop tool)`;
  - states: stopped, starting, running, failed, "running (not started by Synapse)";
  - acts (icons with the tooltip "<Act> <name>"): Enable when disabled; Disable and Restart when enabled and it can be stopped; nothing while it is busy.
  - The text is ASCII only and at most 160 characters.
- With no rows: "No services yet. Add one in Settings, Services."

**Clicking an act**
```
_named: row position + label must match what was drawn, else "the list changed; try again"   control.py:460-465
ServiceRunner.act(index,label,act)                                    services_run.py:114
  not offered now → "<name>: <act> is not offered now"               services_run.py:224-227
  enable → row_field_set(services,name,enabled,True); start on a thread → "enabled"  (NO ask)   services_run.py:229-232
           start: its URL already answers → "elsewhere"; else start_program hidden, CREATE_NEW_PROCESS_GROUP   services_run.py:372-406
  disable/restart → approvals.ask(...) → "asked"                     services_run.py:233-235
     Approval panel (centre, kept above, expires after 600 s):
       "Disable <name>: Synapse stops it (<how>) and no longer starts it when Synapse starts."
       "Restart <name>: Synapse stops it (<how>), waits for it to end, then starts <cmd> again."
     Approve → checked again; disable clears enabled; doing="stopping"; stop
              (its stop tool, else taskkill /T, then /F after 10 s), then start for a restart   services_run.py:251-266, 437-469
```
- **Errors shown on the line:**
  - "could not start: …"
  - "ended with exit code N"
  - "not answering after 60 s"
  - "could not stop it: …"
  - "its process (pid N) did not end"
- **A refused click:** "Not done: <reason>" at the top of the menu, until the next click in it (`cog.py:598-608`).
- **Polling:** a 5 s poll redraws when a service it doesn't hold starts or stops answering (`services_run.py:560-578`).
- **Stored:**
  - The `services` setting (max 40 rows; `enabled` is readOnly), in `settings_values`.
  - The process state is in memory only.
  - At service start every enabled service is started. At a clean stop, the ones Synapse started are stopped (`services_run.py:537-593`).
- **Agents:**
  - `services_list` reads them.
  - `service_request(name, act)` is **always** asked first, enable included. It returns `unchanged` when nothing would change.
  - No tool opens the menu.
- **Easy to get wrong:**
  - Enable from the menu acts at once; Disable and Restart always ask.
  - The cog's Services rows show status only and have no controls.
- **owner, 2026-11-09:** *"is the overlay working in general i shoud be able to add programs i want to launch, services i can enable/disable/restart camera start stop and camera windows"* (archive PRD)

---

## Part 4. Stack monitor

The key has id `monitor`, label "Stack monitor" and no hotkey.

**Left click** (`cog.py:537-540`)
- With no monitor module: "the stack monitor is not available in this service", shown as the Failed state.
- Otherwise `monitor.toggle()` (`monitor.py:1284-1294`):
  - `open = !open`; `thread = None`; `notice = None`;
  - open: draw it, and wake the refresh worker if the tab is logs;
  - shut: close it.
- **Second click or the panel's ×:** closes it (`monitor.py:679-686`).
- **Launcher's Stack monitor:** presses this key. With no control dock, the host logs the error "the control dock is not shown" and owner sees nothing (`host.py:1249`, `1322-1331`).
- **Agents:**
  - `monitor_panel(open)` returns `unchanged` or toggles (`agent_tools.py:228-234`). Its text "as its handle does" (`service.py:685`) is stale.
  - `monitor_get` returns open, tab, at, failed, metrics, services and hosts.

**What opens:** `monitor-panel`, panel-width × 640, at 12, row 1, on the display named by `monitor-panel-monitor` (default primary) (`panels.json:31-46`, `monitor.py:844-847`).
- Header "Stack monitor", sub "Updated <local time>" or "No data yet".
- The tabs `monitor-tabs` allows, with counts.
- With every tab off: "All tabs are off (Settings, Monitor)."
- After a failed refresh: "Refresh failed at <time> (<why>); showing the previous data."

**State:** open, tab and notice are in memory only. The last tab is kept between opening and closing, and starts at Overview after a restart.

**The status bars:** the button does not touch them.
- The bars show whenever their readouts are on (`monitor.py:648-665`). One region, `monitor-bars`, holds them: Desk puts it bottom_right, inset 8, 760 wide, one bar per row.
- A bar owner closes is redrawn at once.
- In the Quiet layout the bars show only while something needs owner.
- Each bar is sized on its own, and Reset puts back only that bar.
  - owner, 2026-11-14: *"why does resizing one resize the other"*

| Setting | Default | Range |
|---|---|---|
| `monitor-refresh` | 5 | 2–60 s |
| `monitor-strip` | all on | |
| `monitor-tabs` | all on | |
| `monitor-panel-monitor` | primary | |
| `monitor-log-level` | info | |

**owner's words:** no quote found for the key itself. Commit df9620c removed the monitor's own little dock; it only paraphrases him.

---

## Part 5. The other control-dock menus (Docks, Layout, Theme, Cameras, Screens, Lights)

All six behave like Services for click, second click, ×, placement and failures.

**Offsets from the cog corner** (top_right)

| Menu | dx | dy |
|---|---|---|
| Docks | 44 | 96 |
| Layout | 76 | 128 |
| Theme | 108 | 160 |
| Cameras | 172 | 224 |
| Screens | 204 | 256 |
| Lights | 236 | 288 |

**Inside every menu**
- Clicks are `{op:"set", value[, field]}` or `{op:"run", row, label, act, text}`. Anything else gets "a menu's click is op set or run" (`cog.py:593-597`).
- A line action is an icon with a tooltip. With no icon, its label shows as a word, for example "Close", "Keep current theme" and "Use <theme>" (issue #60).
- Help shared by several rows is said once, at the foot of the card (`panel.html:2949-2986`).
- **Redraws:**
  - any setting change redraws every open menu;
  - a docks change redraws Docks;
  - a camera or service change redraws every menu.
- **Agents:** no tool clicks any of these. Agents read them through `scene_get` and `part_get`.

### Docks (`control.py:159-183`)

**Contents**
- Group "New dock": "Empty dock"; "Dock of most used apps"; "Scripts dock", with the text "Scripts run hidden". Each has a **Make** action.
- Group "Your docks":
  - first, the Notifications dock line (only when the docks module is loaded; #85);
  - then each dock: its label, or "Programs N" / "Scripts N" (`docks.py:178-180`), with "1 app", "N apps" or "No apps", and **Open** or **Close**.
- With no docks: "No docks yet: make one above."

**Make**
- Calls `docks.new(kind)` and returns "made" (`docks.py:558-578`).
- The new dock is `{id:"d-"+10 hex, label:"", locked:false, slots:[], number: lowest free number for its kind}`. It is saved and drawn at once.
- Most used:
  - note "Loading your most used apps…", then the fill;
  - errors: "Your most used apps could not be read (…)", "Windows has no record of the apps you use", "Your most used apps are all on this dock already".

**Open / Close**
- A dock: `set_shown`, which stores `closed:true` in `docks.json` (removed when opened) and updates `docks_open` in owner's own layout (`docks.py:527-548`, `program_layouts.py:143-155`).
- The Notifications dock: sets `bell-dock`.

**Agents**
- `dock_new` makes only empty or most_used, and asks first: "Make a new empty dock?" or "Make a new dock of your 10 most used apps?" (`agent_tools.py:237-241`).
- No tool opens or closes a dock.

**Stored:** `runtime/settings/docks.json` (schema overlay-docks.v1), with `docks.last.json` beside it.

**owner, 2026-11-12:** *"why is the dock not the same size as the other docks, was the word uniform a foreign word to you"*

### Layout (`control.py:185-233`)

**Contents**
- "Saved layouts": the shipped ones (desk, gaming, quiet, wide), then owner's own.
  - The one in use reads "In use"; the others have **Use**.
- "Save as new layout" with **Save**.
- The toggle "Auto-switch layouts" (`layout-auto`).
- For owner's own layouts only:
  - "Theme: <skin>" or "Keeps the current theme";
  - the actions "Use <active skin>" and "Keep current theme";
  - the toggle "<name>: lights follow the theme".

**Use**
- `registry.set("layout", id)`. An id that is not an option gives "Layout: <id> is not one of its options now".
- Then (`program_layouts.py:87-113`):
  - frames switch to `runtime/frames/<id>.json`;
  - the layout's `docks_open` is applied;
  - its theme is applied;
  - every part is redrawn.

**Save**
- Creates `layout-<n>`, named "Layout <n>": a copy of the layout in use plus `docks_open`, written to `runtime/layouts/<id>.json`. The frames are copied too, and the new layout becomes the one in use (`layout.py:299-320`).

**Settings**
- `layout`: readOnly, default desk.
- `layout-auto`: default true.
- `layout-fallback`: default `_stay`; it is in the cog, not this menu.

**Also switches the layout:** a dock slot's Layout option, when it starts or when it is in front for 0.5 s. Nothing switches while `layout-auto` is off.

**Agents:** no tool sets the layout. `layout_*` tools are for container layouts, a different thing.

### Theme (Ctrl+Alt+T)

**Hotkey** (`open_themes`, `host.py:1593-1604`)
- With no control dock: the host logs "the settings cog is not shown"; nothing shows on screen.
- If everything is hidden, it shows everything first.
- Then it toggles the menu.

**Contents:** one toggle per skin (at most 100), with the help line "Applies to the overlay, your screens and the lights."

**Click** (`control.py:446-458`)
- A skin that has changed: "that theme has changed; try again".
- Turning off the active one does nothing; exactly one theme is always on.
- Otherwise `Styles.set_skin` writes `runtime/styles/state.json`, then every part is redrawn.
  - The lights follow within 0.5 s when `lighting-follow` is on.
  - The screens redraw in the new skin.

**Agents:** `skin_set` acts at once.

**Note:** a theme never changes text size.

**owner, 2026-11-12:**
- *"in the theme selector panel when i click a tick to activate a theme its doing fucking stupid shit ... it leaves a gap where the tick was surely just togles that can toggle a theme on or off would be best and only one toggle can show on at a time obviously"*
- *"High contrast is fine but do not change font size that should be a setting in the settings cog not in a theme option"*

### Cameras (`control.py:270-343`)

**Contents**
- "Automatic": shows "Showing <name>" or "No camera connected". Its tooltip: "Choose automatically: a phone's back camera first, then its front".
- Each camera:
  - its type ("Phone", "Tablet", "TV", "Webcam", "PS3 Eye") plus the device;
  - a status line: "On your screens", "Waiting for <device> to connect", "window open", "camera on";
  - actions: **screen** ("Show <name> on your screens"), and **open** ("Open <name> in its own window") or **close** ("Close <name>'s window").
- Group "Not connected": collapsed, nothing offered.

**Clicks**
- auto or screen: sets `camera-pick` (readOnly, default auto).
- open: a window, with the camera on whatever the mode. Not connected: "camera <id> is not connected".
- close: closes the window.
- The camera window is region `camera-window`: bottom_right, 0.3 of the screen. Windows are not reopened after a restart.

**Agents**
- `camera_window`: open and start ask first ("Open <name> in its own window? Its camera comes on."); stop and close act at once.
- No tool sets `camera-pick`.

**owner, 2026-11-11:** *"if i launch a camera it needs to fucking come on i shouldnt have to fucking go elsewhere to enable it. I FUCKING LAUNCHED IT"*

### Screens (`control.py:345-357`)

**Contents**
- One group per phone, tablet or TV, with toggles:
  - Deck, Capture, Theme, Approvals, Feed, Camera;
  - Full screen, except on a TV, which is always full screen.
- With no screens: "No screens yet. Phones and tablets appear here when adb finds them."

**Click**
- `registry.row_field_set("screens", name, field, value)`, which returns "saved".
- A screen gaining a control has its page opened once by adb, without waking the device.
- A Full screen change is sent when the device is ready (`screens.py:319-386`).

**Agents:** `screen_show_request` asks first ("Show <Title> on <screen>?"), and covers the show_* fields only.

**owner, 2026-11-12:** *"for the fire tablet i want a fullscreen togle actually any screen that could/should be able to be full screen should have a fullscreen togggle in it screens settings"*

### Lights (`control.py:359-364`)

| Setting | Default | Range |
|---|---|---|
| `lighting-follow` | false | Off: iCUE takes the lights back |
| `lighting-off` | false | alerts included |
| `lighting-brightness` | 100 | 5–100, step 5 |

- **Click:** `registry.set`. The lighting worker wakes up (`lights.py:209-216`) and writes `runtime/lighting/state.json`.
- **Agents:** `lights_set` acts at once. The pc-lighting skill's `lights.py` writes the same rows directly in SQLite, which skips the change hook, so an open Lights menu may show old values.
- **owner, 2026-11-11:** *"if i ask you to do something with the lights you fucking do it."*

---

## Part 6. Edit (Ctrl+Alt+Enter)

The tooltip is "Edit: move and resize parts (Ctrl+Alt+Enter)".

**Ways in** (all of them only in the host)
- the Edit key;
- the hotkey;
- a part's ⋯ "Move and resize";
- the launcher's "Edit overlays";
- an empty dock's + key.

A service-side click gets "settings-cog: edit is done by the host itself". There is no agent tool.

```
toggle_edit: STATE.edit = !edit                                       host.py:1572-1579
  every part except toasts and the launcher: click-through off; parts hidden on hover or by a hotkey show   host.py:538-547, 737-748
  (still hidden: closed, held, Hide everything, full-screen video)
  page: dashed accent outline; HUD pieces get a "Drag to move" grip and a corner
  docks (kind dock/control/bell/hud): title bar inside their border = name, padlock, ⋯, × (× not on the control dock)
  the host grows the window upward by the bar so the row stays put (downward at the screen top)   host.py:608-654
  send {"type":"edit","on"} → the service only logs it
```

**Padlock**
- Toggles `frame.locked`.
- On owner's docks it sends the dock's own lock or unlock instead, named "Lock: no moving, adding, reordering or removing".

**Moving and resizing**
- The window follows the cursor and is clamped to the work area.
- The minimum width is 200.
- A redraw that arrives during a drag waits until the button is released (`host.py:571-574`).
  - owner, 2026-11-12: a redraw while resizing *"causes eratic behaviour"*

**Saving**
- `framed {key, rect, moved, opacity, locked, click_through, sized}` goes to `FrameStore.save`.
- File: `runtime/frames/<layout>.json`. Key: `<screen>/<placement>`.
- Entry: `{region{x_from,y_from,dx,dy,width,height,seen_*}, opacity 0.2–1, locked, click_through, saved_at, sized?, size?}`.
- A locked dock of owner's: the move is refused and the dock is redrawn in place.

**Reset:** forgets that one placement's frame for the layout in use and redraws it.

**Easy to get wrong**
- Menus and windows move and resize **without** edit mode.
- The control dock's saved frame keeps its place but not its size.
- Frames are per layout.

**owner, 2026-11-11** (relayed by the lead and confirmed by him at 19:35 GMT as *"yes theyre all fucking obvious"*): one window frame for every panel. Title bar: title, then padlock, ⋯, ×. Always draggable and resizable unless locked, with no edit mode needed. A size owner gives is kept. Reset refits to the content.

**owner, 2026-11-12, on the strip:** *"why doesnt it have a tool bar like the others"*

---

## Part 7. A program-dock slot

**What the service sends** (`docks.py:346-379`) for each slot: `{type:"slot", control_id, label, menu:ops, runs}`.
- **ops:**
  - unlocked dock: `start, remove`, plus `left` unless it is the first slot and `right` unless it is the last;
  - locked dock: `start` only;
  - then every slot gets `show, ask_close, restart`. Scripts get no `show`.
  - On an unlocked dock, a slot that is not a script also gets `front, background, layout-off, layout-start, layout-front`, with `behaviour` (default background) and `layout` (default off).
- **Icon:** the stored icon while the dock's icon total is at most 600,000 characters; otherwise the name's first letter.

**Key states**
- **Open:** the 2 s scan finds a process with a window owner can see whose exe matches the slot (a packaged app matches by its WindowsApps folder) (`docks.py:200-211`, `410-446`).
  - The key shows "open": an accent shade, a 2 px outline, and the tooltip "<name>: Open: Running".
  - A script never shows as open from the scan, only because the overlay started it.
- **Start:** "started (pid N)".
- **Exit:** code 0 gives "done" with a green border; any other code gives "failed" with "ended with exit code N". These states stay on the key until the next run.
- **owner, 2026-11-12:** *"why is chrome lit up its not even fucking open and clicking stop on it does fuck all. closing a program leaves it lit up"*

**Left click**
1. A program (not a script) that is open or running:
   - no pid yet: nothing (status "starting");
   - otherwise bring it to the front: wait up to 10 s for its window, restore it, then `AttachThreadInput`, `BringWindowToTop`, `SetForegroundWindow` (`docks.py:753-757`, `foreground.py:151-177`).
   - owner, 2026-11-12: *"clicking a program isnt checking if its already launched and is instead launching another instead of bringing it to the front"*
2. A running script: the close warning.
3. Otherwise, start it:
   - packaged app: `apps.activate`;
   - exe: `start_program` with `CREATE_NO_WINDOW`, no shell;
   - script: `.ps1` with `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File`, `.bat`/`.cmd` with `cmd /d /c`, `.py` with the venv's python, in the script's folder.
   - Behaviour "front" brings it to the front after starting.
   - Failures shown on the key: "program … does not exist", "cwd … does not exist", the argument-length message, and "<Type>: <msg>".

**Right click out of edit mode: the run menu**
- It shows in the host's menu window: under the dock with a 4 px gap, above it if there is no room, clamped to the work area, shown without taking focus (`host.py:1696-1743`).
- The entries depend on the key's state (`panel.html:3239-3242`):
  - closed: **Start**;
  - open program: **Bring to front, Close, Restart**;
  - open script: **Close, Restart**.
- It closes on a press anywhere off it, on Escape, on a second right-click of the same key, or on entering edit mode.
- owner, 2026-11-12:
  - *"why the fuck didn you just make the right click maneu a seperate fucking panel"*
  - *"theres no fucking way to close the fucking right click menu without clicking on one of the fucking options"*

**Right click in edit mode**
- It picks the slot, and the dock's ⋯ menu shows that slot's own menu instead. The entries, in order:
  - Start, Bring to front, Close, Restart;
  - Move left, Move right, Remove from the dock (no confirmation);
  - Behaviour: "Start in the background" or "Bring to the front";
  - Layout: "Off", "When it starts", "When it's in front". This stores the layout in use at that moment.
- Behaviour and Layout are hidden on locked docks and for scripts.
- On a locked dock every other op gives "the dock is locked: unlock it first".

**Close warning** (`menus.json:248-256`)
- Title "Close {name}?".
- Program: "Unsaved work will still ask before it closes." Script: "It is asked to end, and ended only if it cannot be asked."
- Buttons: Close and Cancel.
- On Close:
  - a program gets WM_CLOSE on each of its visible windows and is never killed;
  - a script gets `taskkill /T`, then `/F` if that fails.

**Restart** (`docks.py:831-869`)
1. Close the program as above.
2. Poll every 0.5 s, for up to 30 s, until the old pids are gone. A pid reused by another program does not count.
3. Start it again.
4. On timeout the note "<name> did not close, so it was not started again" appears, but only inside the dock's ⋯ menu.

**Agents**
- `dock_slot_start` starts a slot without asking, but does **not** bring an open program to the front ("already running").
- `docks_list.running` means "started by the overlay", not "lit", so a program owner opened himself reads false.

---

## Part 8. The dock's ⋯ menu and toolbar

**Toolbar** (edit mode): the name, padlock, ⋯ ("<name> menu") and × ("Close this dock").
- An empty unlocked dock shows a + key, "Add an app". Pressed out of edit mode, it turns on edit mode for **every** part and then opens the picker.

**Where the ⋯ menu shows**
- In the host's menu window, under ⋯ (above it if there is no room).
- While Rename or the picker is open, it moves into the dock's own window, because the menu window never takes the keyboard.

| Entry | Offered when | Does |
|---|---|---|
| Add an app | unlocked and under 59 slots | picker (below) |
| Rename | always, even locked | field: max 40, placeholder "No label"; Enter, Tab or blur saves; Escape undoes; empty falls back to "Programs N" / "Scripts N" |
| Fill with most used | unlocked and not full | adds up to 10 apps from UserAssist that aren't already there, ranked by focus time, then focus count, then runs, then last run (`apps.py:388-448`) |
| Remove this dock | unlocked | the first click arms it (red, "Click again to remove it"); the second deletes it. Its frames and `docks_open` entries are left behind |
| Close this dock | always | stores `closed:true`; reopens only from the Docks menu's Open or a layout's `docks_open`; a dock the host lost comes back at the next tick |
| Opacity | always | 20–100 %, step 5; fades the backing only |
| Clicks pass through | always | `WS_EX_TRANSPARENT` out of edit mode only |
| Reset ("Reset: undo your changes to this window") | unlocked | forgets the frame for this layout and redraws |

**Picker** (only one at a time across all docks)
- Shows "Loading Start menu apps…", then the `shell:AppsFolder` apps: up to 400, sorted, with no console programs.
- A search field, placeholder "Search apps".
- Browse: an open-file dialog.
  - Program docks: "Programs and shortcuts (*.exe;*.lnk)".
  - Scripts docks: `.ps1`, `.bat`, `.cmd`, `.py`.
  - Errors include "<name> is a console program: a dock starts programs hidden, so it would show nothing".
- Picks are **not** de-duplicated. Fill and `dock_add` are.
- Adding never starts the app.

**Lock** (padlock, or `dock_edit`)
- A locked dock refuses add, pick, browse, fill, remove and any move.
- Its slots offer only the run options.

**Placement**
- anchor = `dock-edge` (default top) + `dock-align` (default start).
- `dy = n × 96`, where n counts **every** dock, closed ones too.
- owner's docks use the skin's opacity, not `dock-opacity`.

**owner, 2026-11-11:** *"should be able to lock and unlock the docks + we also need to be able to rename/label a dock. there could be an auto populate based on windows most used applications? top 5-10 maybe? the user can then just right click and remove the ones they dont want."*

**owner, 2026-11-12:** *"put the + in the ... get rid of the text under the program icons scale down the icons add tooltips with the program name its that simple"*

---

## Things to know before copying

- **Refusals on a dock's own controls never reach owner.** The control id `dock` matches no page control, so the host logs "no button dock in this panel" and nothing shows on screen. Refusals on a slot do show, on the key. Don't copy this.
- **Three tool descriptions don't match the code**, and the code is right:
  - `overlay_hide` (`service.py:654`);
  - `monitor_panel` (`service.py:685`);
  - the `themes` hotkey text (schema line 221).
- **Notes about a dock show only inside its open ⋯ menu.** This covers errors, progress and the Restart timeout.
- **Not documented from the code:** the Services Deny and expiry path was not traced. The verbatim quotes listed as "no quote found" above are missing.
- **Not seen on owner's screen yet:** the Notifications dock's edit-mode toolbar and its Mute click. owner answered "Yes, click it" to my overlay question, but everything was hidden when I looked.

Separately, earlier in this turn I merged PR #86, which makes `part_get` describe the Mute key and the ×. It is live, and Hide everything was put back on after the restart. Issue #87 is logged: a restart forgets Hide everything.

Complexity: High · Confidence: 80%. I checked 10 of the references myself and they were all correct. Most of the others I have not checked one by one.

I recommend Synapse_HUD treat Part 0 and the "Things to know before copying" list as the contract first: those are the places a rebuild is most likely to drift. If HUD wants any part traced further (for example the Services Deny path), I can send the sub-agent back to do it.