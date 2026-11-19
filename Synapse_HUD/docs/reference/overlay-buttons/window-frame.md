# The window frame (title bar, padlock, ⋯, ×, resize, size kept) and skins

## 1. What the owner sees and does

Every overlay panel and window (Settings, the stack monitor panel, the attention panel, a camera window, the feed panel,
an agent's panel) has the same frame: a title bar along the top with its title on the left and, on the right, the
window's own controls in one pill (a camera window's Live, Start or Stop), then a padlock, ⋯ and ×. He drags it by the
title bar and resizes it from the bottom-right corner at any time, no edit mode needed, unless the padlock is locked.
A window he resized keeps that size, across restarts, until Reset in its ⋯ menu. It can never be dragged off the
screen. × closes it. The small HUD pieces (the control dock, his docks, the bell's dock, the status bars) have no title
bar except in edit mode; toasts and the launcher never have one.

Everything is drawn in the skin in use: a theme plus, per kind of part, its own colours, corner radius, edge and
default opacity. A skin never sets the text size. (The ⋯ menu's entries are in dock-menus.md; switching skins is in
theme.md.)

## 2. Behaviour

### Which parts get the frame

```
a window = part "panel" and not bare (host _windowed; page class "framed")
not windows: bare parts, docks, the strip and status bars (hud), toasts, the launcher
docks of the owner's, the control dock and the bell's dock show the same title bar only in edit mode (a "tool" bar above
  their row; dock-menu.md)
```

### The title bar

```
#bar: [category chip] [title group] ... [pill] [ack] [padlock] [⋯] [×]
title: the panel's header block (its title, and its Back as an icon), moved into the bar, the header's line staying in
  the body; else a leading heading; else (no category) its one card's title, else its first control's name, else the
  part's kind ("Panel"); never blank
pill: the window's own controls (a camera window's Live / Start / Stop)
ack: a placement with an acknowledge label gets that button; it closes the part
padlock: shown for a window (and a dock's tool bar); icon lock|unlock; name "Lock: no moving or resizing" (a dock of
  his: "Lock: no moving, adding, reordering or removing"); aria-pressed says the state; tooltip in the page's own tip
  (a dock's short window: the system tooltip)
  click on a window -> frame change {locked: not locked} sent to the host -> kept as his frame
  click on his dock -> the dock's own lock op
⋯: "Panel settings" on a window ("<title> menu" on a dock); opens the part's menu (dock-menus.md); a window he sized
  grows down for the open menu at its own height and the menu's room is never kept as his size; never on the launcher
×: "Close" ("Close this dock" on his docks and the bell's dock); hidden on the launcher, on bare parts (except the
  bell's dock's tool bar) and on a panel that draws its own close button (a camera window)
  click -> the page posts close -> the host sends closed -> the service: an overlay part to its module's dismiss(key,
  "owner"); a client's container closes with its owner's others in its group, and each owner gets a closed event
```

### Moving and resizing

```
the bar drags a window at any time (off its buttons, fields and links); the move bar and corner drag the HUD pieces in
  edit mode only
refused while the frame is locked or the part is pinned to another app's window; the grip text says "Locked: unlock it
  in ⋯ to move" or "Pinned: it follows its window"
drag(what): follows the cursor while the primary button is down (SetWindowPos without activation, never a system move
  loop), up to 120 s
  move: never past the edge of the screen it is dragged on (kept inside that screen's work area)
  resize: from the top-left kept; between the limits: the frame's min/max width and height (default 80 x 40 to 3840),
    a window at least 200 logical px wide (room for its title, padlock, ⋯, × and pill), and never past the work area
    from its top left
let go:
  moved -> its place is his: "framed" {rect, moved true, shape, opacity, locked, click_through, sized}
  resized -> the page drawn for the new size; frame.sized = true for a window (its size is his from now on);
    "framed" with the kept rect (a menu's extra room left out)
  let go where it began -> no change kept
the service keeps it (FrameStore, per layout: runtime/frames/<layout id>.json, keyed "screen key/placement id"):
  the place from its nearest edge in logical px (so it survives a resolution change), opacity, locked,
  click_through, sized; a part held in place (a locked dock of his) keeps its place, only its look is kept
drawing again: his frame wins over the plan's; a window with sized true keeps that size unless it is pinned; only
  Reset forgets it (dock-menus.md)
a frames file that fails overlay-frames.v1 is moved aside (kept), its last good copy used and written back
```

### Skins

```
a skin (overlay-skin.v1): skin_id, label, theme_id, optional parts {panel, dock, hud, toast, launcher, marks}, each
  {tokens: ink, muted, accent, alert, ok, paper, code, line, soft (#rrggbb), opacity 0.2-1 (used when the plan and
  the owner set none), radius 0-16, edge 0-4}
shipped: 21 skins (synapse_overlay/skins/skins) and 21 themes; the owner's own in <styles>/skins and /themes, a file with
  a built-in's id replacing it; a file that fails its schema, or a skin naming a missing theme, is listed as refused
  with the reason and never used; default skin fluent-mica; the chosen skin kept in <styles>/state.json
resolve(skin, part, category): the theme's flat values, the part's tokens over them, font from the theme's type,
  scale always 1 (a theme or skin never sets text size; an older file's size fields are dropped on load), radius and
  edge from the part or the theme, the theme's colour for a category, and the look groups the pages draw (palette,
  material, shape, depth, type, controls, density, effects); the part's opacity returned beside it
the part's skin opacity is its frame's opacity when the plan gives none (plan_frame)
the page takes only checked values: colours #rrggbb and a font from a fixed list, or nothing is drawn
the title bar's title, padlock, ⋯ and × take each skin's own title-bar style
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16).

- Which parts: `synapse_overlay/host/host.py:270-276` (_windowed), `synapse_overlay/host/panel.html:3537`,
  `panel.html:3960-3966`.
- Title bar: markup `panel.html:825-829`; CSS rules `panel.html:388-400`, `panel.html:460-472`; title
  `panel.html:1648-1673`, `panel.html:4040-4052`; padlock `panel.html:3669-3676`, `panel.html:3708-3712`; ⋯ and ×
  names and visibility `panel.html:3990-3999`, `panel.html:4004-4012`; close `panel.html:4246`,
  `host.py:1276-1277`, `synapse_overlay/client.py:389`, `synapse_overlay/hub.py:664-674`.
- Moving and resizing: `panel.html:3690-3707`; `host.py:103-110` (limits), `host.py:264-267` (_inside),
  `host.py:308-323` (_corner_limits), `host.py:875-883` (framed), `host.py:891-940` (drag, moved_by),
  `host.py:944-955` (kept), `host.py:970-995` (resized).
- Kept: `synapse_overlay/hub.py:1336-1340`, `hub.py:1352-1360`; `synapse_overlay/style.py:15-22`,
  `style.py:405-417`, `style.py:576-588`; `synapse_overlay/protocol.py:171-173` (sized).
- Skins: `schemas/overlay-skin.v1.schema.json`; `style.py:1-14`, `style.py:41-46`, `style.py:58-75`,
  `style.py:266-286`; `synapse_overlay/protocol.py:890-900`; `panel.html:3-6`.
- Settled: archive/PRD/prd.json REQ-0050 rev 3 (the owner's spec and sketch, 2026-11-11: title bar, pill, padlock, ⋯, ×;
  drag and resize without edit mode unless locked; the padlock replaces "Locked in place"; a resized window keeps its
  size; Reset refits it; the HUD pieces get no title bar except in edit mode); REQ-0003 rev 4 (frames kept per monitor
  and container until reset).

## 4. What the HUD does not have yet

Has:

- A title bar per dock from data: `title_bar` never, edit_mode or always (`data/seed/kinds/dock.json:405-411`); its
  controls from the dock style: lock, menu and close, close shown only for a closable or opened dock
  (`data/seed/styles/style.dock.json`; `synapse_hud/pages/draw.js:84-100`, `draw.js:141-147`).
- Panels with the title bar always and moving any time: Settings, the attention panel, cameras, layout, lights,
  monitor, screens, services, voice and camera windows (`data/seed/scene/hud.settings.json:25-31` and the other
  `hud.*.json`, `data/seed/templates/template.camera_window.json:21-31`; `synapse_hud/host/host.py:3125-3132`).
- A camera window's Start or Stop in its title bar, before the window's own controls (`draw.js:473-495`).
- The padlock flips `frame.locked`; a locked dock does not move (`host.py:2984-2986`, `host.py:3131`).
- × closes: an opened panel shut until its button opens it, any other dock kept closed until Docks opens it
  (`host.py:2987-2998`).
- Resize from the corner for a resizable dock, the size kept as `sizing {mode: resizable, size}` (`host.py:3134-3135`,
  `host.py:3194-3198`; `draw.js:120`); never narrower than `bar_min_width` while its bar shows
  (`synapse_hud/host/place.py:47-51`).
- Never dragged off the screen it is on (`host.py:3164-3170`; `place.py:141`).
- Skins as records: 21 skins and 21 themes (`data/seed/skins/`, `data/seed/themes/`), a skin's per-part tokens,
  radius, edge and opacity applied when drawing (`synapse_hud/core/drawing.py:588-631`).

Partial:

- Which skin applies: the HUD picks a theme record and uses the first skin that points at it
  (`synapse_hud/core/themes.py:1-30`, `drawing.py:98`); the overlay picks a skin, of which there can be several per
  theme.

Lacks:

- A resize capped at the screen's work area from the window's top left: the HUD caps a resize only at the frame's limits
  (up to 20,000 page px; `synapse_hud/host/place.py:45-54`, `host.py:3171-3173`), so the corner can be dragged past
  the screen's edge.
