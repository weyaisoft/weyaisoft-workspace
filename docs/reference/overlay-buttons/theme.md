# Theme (control dock)

## 1. What the owner sees and does

The fourth key on the control dock, tooltip "Theme (Ctrl+Alt+T)". Clicking it, or pressing Ctrl+Alt+T, opens the
Theme menu in its own panel: one switch per theme, only the one in use on. Turning another on switches every part, his
screens and the lights to it, and the old one goes off. Turning the one in use off does nothing. A second press or the
panel's × shuts it.

## 2. Behaviour

### The key

```
KEY theme ON control dock:
  id "theme", label "Theme", icon "theme", hotkey action "themes"
  tooltip = "Theme (" + the owner's key for themes + ")"       # default Ctrl+Alt+T
  left click -> service (settings-cog, "theme", {}) -> open_or_shut_menu("theme")
  hotkey "themes" (host):
    find the control dock's window; none -> error "the settings cog is not shown"
    if everything is hidden: show everything first (as Hide everything's toggle from the key)
    send a click on the control dock, control "theme" -> same as the key (open, or shut if open)
  hover: tooltip. right-click: nothing.
```

Menu panel mechanics (own panel `settings-control-theme`, region settings-panel stepped 3 x 32 px, second press or ×
shuts it, "Not done: …" notice, redraw after each click): as in [docks.md](docks.md), "Menu panel".

### The Theme menu

```
draw Theme menu:
  if themes are not loaded: hint "Themes are not loaded." ; stop
  skins = every skin (built-in and the owner's own; a user file with a built-in's id replaces it), sorted by id,
          up to the list row limit
  box "Themes": per skin a switch row:
    label = skin's label (else its id); value = (skin id == skin in use)
    help "Applies to the overlay, your screens and the lights."  (shared, the page shows it once at the foot)
  no skins: hint "No themes to switch."

click a switch (op set, control "theme.list", field = skin id, value):
  skin id not among those drawn -> refused "that theme has changed; try again"
  value is not true, or skin is already in use -> reply "theme in use" (nothing changes)
  else:
    use skin: state {skin_id} written to <styles root>/state.json (lights follow it; any held lights skin dropped)
    gone since drawn -> refused with the style error
    draw every part again in the new skin (containers, asks, cog, menus, bell, monitor, cameras, feed, voice, docks;
      the launcher's Themes group marks the new one)
    reply "theme changed"
```

### Agents

```
skin_set(skin_id)  (scope styles): use a skin for every part; everything shown is drawn again; kept across restarts
skins_list         (scope styles): skins, themes, the active one, refused files
```

### Stored

```
<styles root>/state.json: {"skin_id": ..., optional "lights_skin"}; default skin Fluent Mica
hotkeys setting: "themes" default "Ctrl+Alt+T"
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:8`; tooltip `synapse_overlay/dock_keys.py:73-77`.
- Hotkey: `synapse_overlay/host/host.py:101`, `host.py:1593-1604`, `host.py:1626-1630`; default
  `schemas/overlay-settings.v1.schema.json:400`.
- Click: `synapse_overlay/cog.py:541-544`, `cog.py:569-580`.
- Menu: `synapse_overlay/control.py:235-246`; click `control.py:388-389`, `control.py:446-458`.
- Skin switch: `synapse_overlay/style.py:256-264` (listing), `style.py:307-315` (set_skin), `style.py:14` (state.json,
  default Fluent Mica); redraw `synapse_overlay/hub.py:312-337`.
- Agents: `synapse_overlay/service.py:344-349`.
- Settled: archive/PRD/prd.json REQ-0047 rev 9 ("Theme (as Ctrl+Alt+T: a switch per theme, the one in use on and only
  that one; turning another on switches to it and the old one goes off, turning the one in use off does nothing, and no
  mark or space is kept beside a name)").
- the owner, 2026-11-12 18:10: "in the theme selector panel when i click a tick to activate a theme its doing fucking
  stupid shit ... it leaves a gap where the tick was surely just togles that can toggle a theme on or off would be best
  and only one toggle can show on at a time obviously but also check the fonts and sizes ... do not change font size".
  (The skin never sets the text size: `style.py:279-281`.)
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees (one switch per skin, off on the active one does nothing, Ctrl+Alt+T shows everything first, skin_set acts at once). It adds that the owner also said on 2026-11-12: "High contrast is fine but do not change font size that should be a setting in the settings cog not in a theme option".

## 4. What the HUD does not have yet

- The HUD's Theme key opens a menu of `setting.change` entries (`hud.control.theme.menu.*`, `hud.control.theme.use.*`);
  not checked here whether those draw as switches with only one on, or whether turning the one in use off is a no-op.
- The lights following the theme (no lighting code found in `synapse_hud/`).
- The Ctrl+Alt+T hotkey that first shows everything if hidden, then presses Theme.
