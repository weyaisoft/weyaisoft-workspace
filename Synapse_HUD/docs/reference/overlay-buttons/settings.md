# Settings, the cog (control dock)

## 1. What the owner sees and does

The last key on the control dock, a cog with the tooltip "Settings". Clicking it opens the Settings window below the
control dock (above it when the dock is in a bottom corner); clicking it again, or the window's ×, shuts it. Settings
holds how things look and behave: Find, the Modes, Approvals and Kept items groups, then one group per settings group
(Look, Hotkeys, Motion, Placement, Spacing, Sizes, Attention, Services, Linked hosts, Monitor, Screens, Cameras,
Lighting, Input and output, Voice). Wide enough (720 px or more), it shows the groups down its side and the chosen one
beside them; narrower, one column of cards. The menus and Settings show together, each in its own place. The Services
group's list (add, edit and remove a service, its sealed token) is in [settings-services.md](settings-services.md).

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

## 5. The detailed pseudocode (feat/settings)


What the overlay's Settings button and its window do, read from the overlay's own code at commit 0c97d44
(`Synapse_Overlay`, read only). Every step names its source as `file:line`; paths are under
`synapse_overlay/` unless they start with `schemas/`, `archive/` or `PRD/`. The owner's own words are quoted with the
overlay session transcript they come from (`9f8e7d6c` is `C:\Users\owner\.claude\projects\D--Projects-Synapse-Overlay\
9f8e7d6c-5a4b-4c3d-9e8f-0a1b2c3d4e5f.jsonl`; times are UK, GMT in November), unless marked (paraphrased): a few quotes
were heated in the original and are given here as a neutral paraphrase that keeps the request or complaint.

Sources not available: the overlay's project memory (`FLEET_MEMORY_PROJECT=synapse-overlay memory.py search` returned
"Nothing found" for "settings window", "cog settings panel" and "slop settings"); the overlay's own build thread had
not written its Settings pseudocode when this was written (see the last section).

### Where it came from (the owner)

- 9 Nov 14:14: "The overlay should have a global settings cog icon that appears on its own at the top right of the
  screen which opens the global settings menu where settings are categorised smartly in collapse epands. Make sure
  everything has schemas to make changing locations, sizes all of that stuff isnt code where it doesnt need to"; on
  the menus: "it must be smooth and responsive we could have setting for adjusting speed, direction, transition type"
  (the Motion group) (`9f8e7d6c`).
- 9 Nov 17:33: "configure everything in the cog" (`9f8e7d6c`; archive/decisions.json DEC-0005).
- 9 Nov: "yes to all but remember this all needs to be schema driven so easy changes can be made" (archive/
  decisions.json DEC-0004; decisions.json 2026-11-09 "Schema driven wherever it fits ... owner configures everything
  in the settings cog").
- 11 Nov 08:27: "the settings cog is for changing settings its not supposed to be the control where everything is
  done thats not how a settings menu works is it?" (`9f8e7d6c`): the controls moved to the control dock's own menus
  and their settings became readOnly in the cog (cog.py:22-26, REQ-0047).
- 12 Nov 19:22 (paraphrased): there is loose text under Screens in the settings cog that should not be there
  (`9f8e7d6c`): a group's note is drawn inside its card (cog.py:228-231, panel.html:2987-2991).
- 12 Nov (paraphrased): check all text on all panels for slop; and 14 Nov 10:04: there was a lot of slop in the
  settings cog in every menu (`9f8e7d6c`; archive/changelog.json entry 78; commit d048d37 "Plain, short words in the
  settings cog").
- 13 Nov: the settings window mocks REQ-0004 and REQ-0005 approved: "nothing looks hideous"; build it from schemas
  and templates so it follows the themes (PRD/prd.json REQ-0004, REQ-0005 mockup approval).
- 13 Nov: each control dock button opens its own menu panel and "leaves Settings and the other menus open"
  (archive/changelog.json entry 83; cog.py:546 "Its own panel: the menus open stay (owner, 2026-11-12)").
- 14 Nov 03:53 (to an agent that would not change settings, paraphrased): yes, agents can change the settings — that
  is the whole point of this thing (`9f8e7d6c`). In the overlay this is about agents acting for him; the cog's own
  values still change only through his clicks (cog.py:21).

### What the owner sees

1. The control dock: one row of small icon keys, Settings (the cog) last (dock_keys.json:14 `{"id": "open",
   "label": "Settings", "icon": "cog"}`; cog.py:180-189). The dock is never closed: no x, a lost one is drawn again
   (cog.py:7-8, 508-512, 700-711).
2. Click the cog: the Settings window opens below the control dock (above it when the dock sits in a bottom corner)
   (cog.py:11-12, 545-552).
3. In a window at least 720 px wide (always, at the shipped 1100 x 800) it is "Settings as a window" (panel.html:
   2997-3007, `SW_MIN = 720`):
   - Title bar along the top: "Settings" on the left (panels.json:4-5 title; panel.html:4041-4047 moves the header
     into the bar), a trail "› Group › Section" after it (panel.html:3042-3043, 3081-3088), the Find field in the bar
     (panel.html:3015-3019, CSS 664-665 `#bar .bfind`), then the padlock, ⋯ and × (panel.html:826-828; CSS 388-417).
   - Left column: every group by its icon and name, in registry order (panel.html:3024-3033; CSS 634-646); the chosen
     one marked with an accent tint and edge (CSS 642-644); hovering a group shows its status as a tooltip
     (panel.html:3031); a footer "Changes save as you click" with a green dot (panel.html:3036; CSS 647-649).
   - Right: the chosen group's name (heading type) and description (caption) at the top (panel.html:3063-3074;
     CSS 654, 713-714), then its rows; it scrolls on its own (CSS 650).
   - Warnings sit above every group in the right column (panel.html:3021).
4. Narrower than 720 px (the owner sized it so, or another monitor's scale), it is one column: a "Find a setting" field,
   then one card per group with its name and a status chip, folded; clicking a card's head opens it (panel.html:
   2901-2911, 2994; CSS 272-290).
5. Rows, one per setting (an object setting one per field; a list one block): label on the left, control on the
   right, one line of help under it where the registry gives one (panel.html:2010-2054; CSS 285-290).

### Step by step

#### The cog button

```
on click of control dock key "open" (cog.py:528-552):
    if the click carries values: refuse "no button open"                       # cog.py:541-542
    open := not open; notice := None                                           # cog.py:545
    if open:
        run each on_open hook (kept items fetched again)                       # cog.py:546-548
        draw PANEL                                                             # cog.py:549, 514-520
    else:
        close PANEL (the host hides its window)                                # cog.py:551, 522-525
    return {status: "open" | "closed"}                                         # cog.py:552
# The other control dock menus stay as they are: Settings and the menus each open and shut on their own
# (cog.py:546, 569-580; archive/changelog.json entry 83).
```

Second click: the same handler, `open` flips back to false and the window closes (cog.py:545, 551). Closing with the
window's own ×: the host sends `closed`, the hub calls `cog.dismiss(PANEL, "owner")`, `open := false`; it stays shut
until the cog opens it again (host/host.py:1276-1278, hub.py:664-668, cog.py:700-707).

#### Drawing the window (`Drawing._panel`, cog.py:196-243)

```
blocks := [header "Settings"]                                                  # cog.py:198, panels.json:4-5
if the registry file was refused: warning "Settings file not valid; using the last good copy: <reasons>"  # 199-201
if the layout / panels / docks file was refused: the same warning for each      # 202-210
if stored values fell back (registry.bad): warning
    "Reset to default (saved value no longer valid): <title> (<why>); ..."      # 211-215
if notice (the last change refused): warning <notice>                          # 216-217
blocks += find "Find a setting"                                                # 218
for each group in registry order (schema x-groups, schemas/overlay-settings.v1.schema.json:14-33):
    rows := for each setting with x-group = group and not readOnly, and each show of the group:
                its rows (_rows), sorted by x-order, each tagged with its x-section    # 220-227
    if rows: blocks += settings_group {group_id, label, icon, description,
                                       summary := "Label: value · ..." (≤300 chars),
                                       status := group_status(rows), rows, sections, note, open?}  # 232-239
place := panels.placement("settings")  -> region "settings-window"             # cog.py:192-193, panels.py:96-100
```

A group with no drawable rows is left out (cog.py:232). A readOnly setting (set from the control dock: layout,
camera-pick, the lighting switches) is never a row (cog.py:224) and a click naming it is refused "<title> is changed
on the control dock" (cog.py:614-615).

Group status chip (cog.py:821-855): the current item of an items list; one switch as "<name> on/off" ("Overlay on"
reads "Overlay off", cog.py:832); several as "n of m on"; list rows as "n lines"; else one choice "Label: value", or
a tally of choices, else "n settings"; at most 40 characters.

#### Row kinds (cog.py:257-287, 412-466; panel.html:2010-2054)

| Kind | Registry shape (cog.py:734-749) | Control | Sends |
|---|---|---|---|
| toggle | `type: boolean` | a switch (panel.html:1889-1898, 2027-2028) | `{op: set, value: !value}` |
| slider | `type: integer/number` with minimum, maximum, multipleOf, x-unit | a range and its value with the unit, "%" and "×" written as such (panel.html:1917-1934, 2029-2030); a value change is sent on release (`change`, 1929) | `{op: set, value}` |
| segmented slider | slider with x-labels | named steps (cog.py:436-439; panel.html:2390) | `{op: set, value}` |
| choice | string `enum` with x-labels, or x-options-from / x-choices | segmented buttons (panel.html:1899-1916, 2031-2033); an option no longer offered shows "<value> (disconnected)" (cog.py:445-448); none to choose from shows "No options" (cog.py:454-455) | `{op: set, value: id}` |
| value | plain string with pattern | a text field, committed on blur, Enter or Tab, Escape puts back what it had (panel.html:2036-2039, 1771-1786) | `{op: set, value: text}` if changed |
| hotkey | x-hotkey | a keycap; click, press the new keys; Esc cancels (panel.html:1953-2009) | `{op: set, value: "Ctrl+Alt+K"}` |
| object | `$ref` to an object $def | one row per field, labelled "<Setting>: <Field>" unless the group already says the setting's name (cog.py:263-267) | `{op: set, field, value}` |
| list | array of `$ref` rows labelled by x-row-label | the label, then each row's name, its values as one muted line, an edit icon and a remove icon; "None yet" when empty; an add icon (panel.html:2119-2155) | add / edit / remove |
| secret | x-secret | "Set" or "Not set", a clear icon when set, a masked field (panel.html:2040-2051) | `{op: secret, value}` / `{op: clear}` |
| items / widgets | shows and x-widget (summary, cards, table, weights, picker, try, readout...) | panel.html:2013-2018, 2582-2855 | open / copy / run |

Help: a setting's description, cut to HELP_MAX, under its row (cog.py:417-418, panel.html:2052); help that several
rows of a group share is said once at the group's foot (panel.html:2949-2986).

#### A change (cog.py:528-566, 611-671; settings.py:2445-2504)

```
page: change(control_id, values) -> post {ta: "click", control_id, values}     # panel.html:1864-1869
host -> hub.click -> cog.click(PANEL, key, values)                             # hub.py:599-605
    _op_check: op must be one of set, secret, add, edit, remove, clear, run, reset, open, copy,
               each carrying only its own keys, else "set takes field, value, not <x>"   # cog.py:55-59, 722-731
    notice := None
    try status := _apply(key, values)                                          # cog.py:611-671
        set:   registry.set(key, value, field)                                 # settings.py:2478-2495
               refuse a list or secret ("is changed row by row" / "by replacing it"), an object without field
               or a scalar with one, an unknown field, a choice not among its options now
               value := field ? {...current, field: value} : value
               _store(key, value):
                   _check: problem := schema check of the value (settings.py:2303-2309, 1572-1604)
                           -> "<title>: <where>: <schema message>"
                           why := dry-run draw of every part with the new value (cog.py:138-159)
                           -> "<title>: the overlay could not be drawn with it (<why>)"
                   write settings_values[key] = value; settings_meta.version += 1    # settings.py:2463-2467
                   on_change(key)                                                    # settings.py:2472-2476
    except SettingsError e:
        notice := "Not saved: <e>"   ("Not done: ..." for run and lead groups)     # cog.py:562-563
        draw PANEL (the notice shows at the top as a warning)                     # cog.py:564, 216-217
        return {status: "refused", reason}
    return {status: status or "saved"}

on_change(key) (cog.py:713-720):
    if key in UI or LOOK: hub.redraw_all()      # every part drawn again with the new value (hub.py:312-330)
    else: redraw the cog, the panel and each open control menu
```

UI keys, the values the docks and panels draw with (settings.py:1007-1013): dock-opacity, dock-shows, motion-reduce,
motion-menus, motion-panels, dock-edge, dock-align, menu-gap, menu-padding, panel-padding, row-padding,
tile-min-width, menu-min-width, cog-size, text-size, hotkeys. LOOK keys (every part's show rule): layout,
overlay-on (settings.py:1008). The page turns the UI values into CSS (panel.html:999-1000 `UI_PX`: --menu-gap,
--menu-pad, --panel-pad, --row-pad, --tile-min, --menu-min, --cog) and the motion settings into durations, easing and
a from-transform (panel.html:997-1032); text-size scales every type role (archive/changelog.json entry 86).

The notice stays at the top until the next change or the next time the cog opens it (cog.py:545, 558).

#### Find (panel.html:3092-3108, 2870-2900)

```
typing in Find:  q := text, trimmed, lower case
for each group:
    for each row: shown := q ? row text (group name + label + help + item words) contains q
                             : row is in the group's chosen section (or has none)
    group shown := some row shown  (in the window, without q: only the chosen group)   # panel.html:2894
    group open  := chosen or (q and some row shown)
in the window while q is set: the left marks nothing, the heading hides, each group with a match shows its
    name over its rows (.finding), the trail reads "› Find: <q>"               # panel.html:3063-3091; CSS 657-658
picking a group clears Find and scrolls the right column to the top           # panel.html:3055-3062
```

Find is the page's own: nothing is sent or stored.

#### Reset

- A setting back to its default: op `reset` (cog.py:57, 638-639; settings.py:2498-2504). Refused for a list or a
  secret ("has no default to go back to"). It goes through `_store`, so the same checks and the same redraw.
- On the panel the only Reset control is the hotkeys group's foot: "Back to the default keys" with a restart icon that
  asks once ("Reset the hotkeys? Click again to confirm") (panel.html:2971-2981, 2055-2065).
- A stored value that no longer fits falls back to its default on load and is listed in the warning "Reset to
  default (saved value no longer valid): ..." (settings.py:2282-2300, cog.py:211-215).

#### Lists: add, edit, remove (panel.html:2066-2155; settings.py:2581-2680)

```
add icon -> a form of every field (toggle, range, segmented, text; secret empty) with Add and Cancel icons
edit icon on row n -> the same form filled from row n
Add/Save -> {op: add | edit, row: n, label: shown label, f.<field>: value ...}   # panel.html:2101-2110
            (an emptied field on an edit is sent as "" so it is cleared)
remove icon -> asks once on itself ("Remove X? Click again to confirm") -> {op: remove, row: n, label}
registry:
    _rows(key, (n, label)): row n must still be labelled label, else
        "<title>: row n is not <label> now (the list changed since the panel was drawn); nothing changed"
    _row: unknown field refused; a readOnly field refused ("is changed only by its own controls");
          a choice not offered refused; a secret field left empty keeps what it holds
    rows checked whole (_check: schema, two rows with one name refused, dry-run draw), then the code's own row and
    list checks; secret fields sealed under <list>/<label>/<field>, moved on a rename, deleted with the row
    _store -> version += 1 -> redraw
```

#### Secrets (panel.html:2040-2051; settings.py:1306-1351, 1353-1359, 2506-2545)

```
shown: "Set" or "Not set" only; the page is never given the secret
set:   type into the masked field (dots while set) -> on commit {op: secret, value}; the field empties
       refused: not 1 to SECRET_MAX characters, or a line break / control character (never quoting it)
       sealed with Windows DPAPI for this user in runtime/secrets/<key>
clear: the clear icon asks once -> {op: clear} -> the sealed file deleted; clearing one not set is not refused
```

### States

| State | What shows |
|---|---|
| Closed | Only the control dock; the cog key at rest (cog.py:496-501) |
| Open, wide | Window as above; the first group chosen, or the one drawn open (focus), else the last chosen (panel.html:3045-3054) |
| Open, narrow | One column of folded cards (panel.html:2901-2996) |
| Finding | Matches across groups; trail "Find: q" (panel.html:3063-3091) |
| Refused change | Warning at the top "Not saved: <title>: <reason>" (cog.py:216-217, 563) |
| Registry refused | Warning "Settings file not valid; using the last good copy: ..." (cog.py:199-201) |
| Values fell back | Warning "Reset to default (saved value no longer valid): ..." (cog.py:211-215) |
| Hide everything / overlay off | The window stays reachable: KEEP_ON keeps settings-cog, settings-panel and settings-window shown when the overlay is off (layout.py:29) |
| Edit mode | Window keeps its title bar; drags by the bar and resizes by the corner at any time unless locked (CSS 388-406; host/host.py:271-276) |

### Where the window goes and how big (layouts/desk.json:5-16; layout.py:363-387; hub.py:1084-1112)

```
group "cog": corner := cog-corner setting (default top_right), inset := cog-offset (default 12)
cell := cog-size (default 32) + frame 12 = 44 (layout.py:345-346); gap := 8; step := cell + gap = 52
settings-window: at 0, row 1  ->  dx := inset + 0*step = 12 ; dy := inset + 1*step = 64 ; width 1100 ; height 800
rect: from the corner, inset dx and dy, in logical px scaled by the monitor's DPI, kept inside the work area
      (a corner on the right counts dx from the right edge; a bottom corner counts dy from the bottom: above the dock)
the window keeps that height whatever group is chosen (panel.html:3790-3792); a size the owner gives it is kept (sized)
```

It opens with the panels' motion (motion-panels: default glide, auto direction, 200 ms, smooth; reduce-motion makes
it a fade of at most 100 ms) and closes with it at 70% of that time (panel.html:1009-1031, 166-170;
schemas/overlay-settings.v1.schema.json:402-404).

### What is stored where

- Definitions: `schemas/overlay-settings.v1.schema.json` (groups in x-groups, settings in properties, row shapes in
  $defs); a copy that passed is kept as `runtime/.../registry.last.json`; a refused file uses the last good copy
  (settings.py:2235-2263).
- Values: SQLite `settings_values(key, value JSON, changed_at)`, one row per setting that differs from its default,
  and `settings_meta.version`, raised on each change (store.py:83-89; settings.py:2458-2467). A key with no row has
  its default (settings.py:2324-2329).
- Secrets: DPAPI-sealed files in `runtime/secrets/`, never in the database and never returned (settings.py:1306-1351).
- Agents read values with `settings_get` (read only, never secrets, can wait for the version to pass one they have)
  (settings.py:2336-2358). The cog module has no tool (cog.py:18-21), but three agent tools do write: `voice_set` and
  `lights_set` set their own keys directly (agent_tools.py:112-129), and `overlay_on_request` sets overlay-on only on
  the owner's Approve (agent_tools.py:299-305).
- `settings_open(group)` opens Settings with that group drawn open, running the on_open hooks if it was shut, and
  stores nothing; an unknown group is refused "no settings group <id>" (agent_tools.py:182-186, cog.py:689-698). The
  stack monitor's Connect calls the same open_at("monitor"). No tool closes Settings.

### Failures and what the owner is told

| Case | Told | Source |
|---|---|---|
| Value outside its schema (a number past its maximum, text not matching) | "Not saved: <title>: <schema reason>" at the top | settings.py:2450-2453; cog.py:563 |
| A value the overlay could not draw with | "Not saved: <title>: the overlay could not be drawn with it (<why>)" | settings.py:2454-2456 |
| A choice no longer offered | "Not saved: <field>: <value> is not one of its options now" | settings.py:2493-2494 |
| List changed since drawn | "Not saved: <title>: row n is not <label> now ...; nothing changed" | settings.py:2594-2596 |
| Two rows with one name | "Not saved: <title>: two rows are named <x>" | settings.py:1599-1602 |
| Secret empty, too long or with control characters | "Not saved: <title>: a secret is 1 to N characters" / "... has no line breaks or control characters" | settings.py:1353-1359 |
| Secret could not be saved or cleared | "the secret could not be saved (<error type>)" | settings.py:2537-2545 |
| A readOnly setting named by a click | "<title> is changed on the control dock" | cog.py:614-615 |
| A malformed click | HubError, no notice (the page has no button to show it on) | cog.py:722-731 |
| Registry file refused | warning; last good copy used; with no good copy the overlay cannot start | settings.py:2241-2249; cog.py:199-201 |
| Stored value no longer fits | it falls back to its default and is listed | settings.py:2282-2300; cog.py:211-215 |

### The overlay's own build thread

Its write-up arrived after this file was first committed: `docs/reference/overlay-buttons-by-overlay-thread.md`
(Synapse_Overlay master eccb6d3), Part 0 (what every dock key shares) and Part 1 (Settings). Each Part 1 step was
checked against the code here: cog.py:196-243, 538-566, 608-618, 686-720, agent_tools.py:178-188, settings_panel.py:
176-182, host.py:500-506 and client.py:393-399 all match it. What it adds to the account above:

- The window's title bar has the padlock, ⋯ and × (Part 0: the control dock alone never has an ×).
- After Find come the lead sections Modes and captures, Approvals and Kept items (cog.py:240-242, settings_panel.py:
  179); they draw only in the overlay, whose features they belong to.
- `settings_open(group)` (above), and the writes by `voice_set`, `lights_set` and `overlay_on_request`.
- A click carrying values on the Settings key is refused "settings-cog: no button open" (cog.py:541-542); the key
  then shows the failed state, red border and "Settings: Failed: <reason>" as its tooltip (client.py:445-446,
  panel.html:4161-4167).
- If the page cannot draw the window, the host reports "the page could not draw the panel", the part is treated as
  lost and the owner sees no window and no message (host.py:503-505, client.py:393-399).
- No hotkey opens Settings; the schema's "Opens this panel" text for Ctrl+Alt+T is stale (it opens Theme).

No step it gives differs from the code.
