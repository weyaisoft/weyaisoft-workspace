# Layout (control dock)

## 1. What the owner sees and does

The third key on the control dock, tooltip "Layout". Clicking it opens the Layout menu in its own panel; again (or
its ×) shuts it. The menu lists the saved layouts (Desk, Gaming, Wide, Quiet and his own), the one in use marked "In
use" and the others with Use; a "Save as new layout" line with Save; an "Auto-switch layouts" switch; and, when he has
saved layouts of his own, a "Layout themes" box giving each one's theme and a "lights follow the theme" switch.

## 2. Behaviour

### The key

```
KEY layout ON control dock:
  id "layout", label "Layout", icon "layout", no hotkey; tooltip = label
  left click -> service (settings-cog, "layout", {}) -> open_or_shut_menu("layout")
  hover: tooltip. right-click: nothing.
```

Menu panel mechanics (own panel `settings-control-layout`, placed at region settings-panel stepped 2 x 32 px, second
press or × shuts it, "Not done: …" notice, redraw after each click, lines named by index and label): as in
[docks.md](docks.md), "Menu panel".

### The Layout menu

```
draw Layout menu:
  if no "layout" setting: hint "No saved layouts." ; stop
  box "Saved layouts":
    items row "Saved layouts": one line per option of the layout setting (the shipped layouts, then the owner's own),
      label = layout name; the one equal to setting "layout": text "In use", marked current, no action;
      every other: action Use
    if layout switching is wired: items row "Save as new layout" with one line "Save as new layout", text "", action Save
    if setting "layout-auto" exists: a switch "Auto-switch layouts" (its value; no help line under it)
  box "Layout themes" (only when he has saved layouts of his own and themes are loaded):
    items row "Themes": per own layout:
      label = its name
      text = "Theme: <skin label>" if it names a theme, else "Keeps the current theme";
             + " · lights follow it" when its lights flag is on
      actions: "Use <current skin label>" when its theme is not the skin in use;
               "Keep current theme" when it names a theme
    then per own layout a switch "<name>: lights follow the theme" = its lights flag

click Use on a layout line:
  set setting "layout" = that layout id (through the settings registry, all checks)
  on change, before every part is drawn again:
    the layout file in use switches (an unusable one leaves Desk and says why)
    the frames file switches to runtime/frames/<id>.json (that layout's own moves, sizes, opacity, lock, click-through)
    if the layout keeps docks_open: open or close each dock to match
    if it names a theme that exists and differs from the skin in use: use that skin (lights follow only if its lights
      flag is on); else if its lights flag is on: lights follow the skin in use again
    every part is drawn again
  reply "layout changed"

click Save on "Save as new layout":
  new id "layout-<n>", name "Layout <n>"
  copy the layout in use into runtime/layouts/<id>.json with that id and name, plus docks_open = which of his docks
    are open now
  copy the frames in use into runtime/frames/<id>.json
  set setting "layout" = the new id (it is now in use)
  reply "saved"

click "Use <skin>" on a layout-themes line:  that layout's theme = the skin in use now        -> "saved"
click "Keep current theme":                  that layout's theme removed (keeps whatever is in use) -> "saved"
switch "<name>: lights follow the theme":    value must be true/false else "that switch is only on or off";
                                             set that layout's lights flag; if turned on for the layout in use,
                                             lights follow the skin in use now           -> "saved"
switch "Auto-switch layouts":                set setting layout-auto                     -> "saved"
  off: no program switches the layout (neither one coming to the front nor one starting or ending)

a change to one of the shipped layouts' themes: refused (only his own) -> "Not done: …"
```

### What Auto-switch does (layout-auto on)

```
a dock slot with Layout "When it starts": when its program starts, its layout is used; when it ends, the layout from
  before comes back unless the owner chose another meanwhile
a dock slot with Layout "When it's in front": when its program's window has been in front 0.5 s, its layout is used
  (ignoring the overlay's own windows, the taskbars, Alt+Tab, the desktop, notifications and Start)
a program in front with no Layout: the last layout stays, or the layout-fallback setting's layout after the same 0.5 s
```

### Agents

```
no agent tool sets the overlay layout, saves a layout or changes layout-auto (layouts_list / layout_save /
layout_show are agents' own container layouts, a different thing)
```

### Settings and storage

```
layout        string, readOnly in Settings (only this menu sets it), default "desk", options from the layouts
layout-auto   boolean, readOnly, default true
layout-fallback  string, default "_stay" (set in Settings)
runtime/layouts/layout-<n>.json   his saved layouts (overlay-layout.v1) incl. docks_open, theme, lights
runtime/frames/<layout id>.json   that layout's frames
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:7`; click `synapse_overlay/cog.py:541-544`, `cog.py:569-580`.
- Menu: `synapse_overlay/control.py:185-233`, `_choices` `control.py:91-102`.
- Clicks: `control.py:372-375` (layout-auto), `control.py:376-381` (lights switch), `control.py:392-401` (Use, Save,
  theme), `control.py:436-444` (refusals said).
- Layout change: `synapse_overlay/settings.py:184-190`, `synapse_overlay/main.py:350`,
  `synapse_overlay/program_layouts.py:87-116`; save `program_layouts.py:118-131`; theme and lights
  `program_layouts.py:133-141`; style switch `synapse_overlay/style.py:307-322`.
- Auto-switch: `program_layouts.py:2-33`, `program_layouts.py:158-170`.
- Settings: `schemas/overlay-settings.v1.schema.json:395-397`.
- Settled: archive/PRD/prd.json REQ-0054 rev 1; changelog 2026-11-13 TASK-0010 ("the Layout menu says each thing once").
- the owner, 2026-11-12 13:47: "can we save and associate layouts to programs? ... when i launch a program like t3 code
  it would also load that l;ayout."
- the owner, 2026-11-12 14:24: "lights shouldnt switch until the program is settled and it should be an option "use theme
  colours"".
- the owner, 2026-11-12 22:21: "Save as new layout Save as new layout just thought you would say that twice ... and tyhe
  absoluter fucking slop under Auto-switch layouts." (so: no sentence under Save, no help under the switch,
  `control.py:194`, `control.py:201`).
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees (Use, Save, Auto-switch, own-layout themes, no agent tool). Its wording of the refusal for an id that is no longer an option was not checked and is left out.

## 4. What the HUD does not have yet

Built on feat/layout (`docs/evidence/layout/README.md` checks each step above). Not built:

- Lights following a layout's theme: built on feat/lights (the themes store's `lights_theme`, the overlay's
  `lights_skin`; `docs/evidence/lights/README.md`).
- Gaming's and Quiet's 10 s auto-hide on panels: recorded on those layouts; the window host does not act on
  `frame.auto_hide_s` yet.
- Wide's monitor bars and launcher: the HUD has no such docks.
