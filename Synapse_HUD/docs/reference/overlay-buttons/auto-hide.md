# Per-part auto-hide (hide after a delay, show on hover, hide under the pointer, a part's own hotkey)

## 1. What the owner sees and does

In some layouts a part hides itself once the pointer has been away from it for a while (Gaming and Quiet hide the
Settings panel and window, the attention panel and the stack monitor panel after 10 seconds) and comes back as soon as
the pointer goes over the place it was. A part set to show on hover stays hidden until the pointer is over its place
and goes a second after the pointer leaves. The monitor's status bars in Gaming hide while the pointer is over them, so
he can see what is underneath, and come back when it leaves. A part set to show on a hotkey shows only while its own
Ctrl+Alt key has it on. Edit mode shows everything so he can move it. None of this has a menu entry: it comes from the
layout in use (shipped or his own) or a client's container frame. (Hiding for full-screen video and the bell's timers
are in video-hide.md and bell.md.)

## 2. Behaviour

### Where a part's rule comes from

```
layout file (overlay-layout.v1), per part slot:
  show            always (default) | hover | hotkey | needed (only while an attention item needs the owner)
  hotkey          one letter or digit, with show hotkey only
  hide_after_s    0 (never) to 3600: hidden once the pointer has been away this long
  hide_under_pointer  true: hidden while the pointer is over its place
  monitor         the monitor it is drawn on
layout checks (a file that fails keeps the last good layout):
  settings-cog and attention-bell: always, no hide_after_s, no hide_under_pointer ("the cog and the bell always show")
  launcher: no rule at all ("the launcher shows while its hotkey has it open")
  show hotkey and a hotkey go together; the key must not be one of the overlay's own, already taken, or a key that
    types a character on this keyboard
  hide_under_pointer: only monitor-bars and monitor-strip (the click-through parts), and never with show hover
shipped: Gaming and Quiet give settings-panel, settings-window, attention-panel and monitor-panel hide_after_s 10;
  Gaming gives monitor-bars hide_under_pointer; Quiet gives monitor-bars show needed; Desk and Wide set none
a client's container: frame.auto_hide_s 0 or 5 to 3600 (else refused "frame: auto_hide_s is 0 (never) or 5 to 3600")
```

### Into the part's frame (service)

```
Hub.ruled(placement):
  rule = the layout's rule for the placement's slot (no slot: always)
  frame: hotkey, hide_under_pointer (when set); show (when hover or hotkey); auto_hide_s = hide_after_s (when set)
  held = true when the overlay is switched off (all but settings-cog, settings-panel, settings-window) or show needed
    and nothing needs the owner
  the plan's own frame wins over the rule; monitor from the rule only when the plan names none
plan_frame: auto_hide_s defaults to 0
```

### In the host

```
after each draw (drawn()):
  not a hover part: last_seen = now; with no auto_hide_s it is not auto-hidden    # a redraw shows a timed part again
  a hover part drawn for the first time: auto-hidden until the pointer comes      # last_seen = -infinity
  no hide_under_pointer: not "under"
every 250 ms (autohide_loop), for each drawn part with auto_hide_s, show hover or hide_under_pointer:
  over = the pointer is inside the part's place
  timed or hover part: pointer over, a field in it focused, or edit mode on -> last_seen = now
    hidden once now - last_seen >= auto_hide_s (a hover part with none: 1 s)
  under = hide_under_pointer and click_through and over and not edit mode
  changed -> show or hide the window (one part's failure is logged and the loop goes on)
edit mode on: auto-hidden parts show (set_edit clears it; the loop keeps last_seen fresh)
a hotkey part: its Ctrl+Alt key, registered while a shown part names it, flips it on or off; keys no shown part names
  are let go and turned off; a key another app holds is said once
why a part is hidden (first match): closed / not drawn, held, the launcher shut, Hide everything, the bell's timers,
  video, its pin's window gone, auto-hidden ("hover" or "timer"), its hotkey off ("hotkey"), the pointer over it
  ("under_pointer")
the layout's rule: held hides it; edit mode shows the rest; a hotkey part needs its key on; a hide_under_pointer part
  goes while the pointer is over it only while it lets clicks through (the owner turning click-through off makes it
  clickable again)
```

### What agents see

```
part_get: rule {show, hotkey, hide_after_s, hide_under_pointer}, visible, hidden_because, in words:
  hover "it shows while the pointer is over its place"; timer "it hid after N s; a change shows it again";
  hotkey "it shows while Ctrl+Alt+<key> is on (press it to show it)"; under_pointer "the pointer is over its place;
  it comes back when the pointer leaves"
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16).

- Layout rule fields: `schemas/overlay-layout.v1.schema.json:5` (description), `$defs` show, hide_after_s,
  hide_under_pointer (`:718-733` per part); checks `synapse_overlay/layout.py:27-29`, `layout.py:40`,
  `layout.py:101-119`; rule `layout.py:390-394`.
- Shipped: `synapse_overlay/layouts/gaming.json:15-19`, `synapse_overlay/layouts/quiet.json:15-19`.
- Client frame: `schemas/overlay-container.v1.schema.json:62-66`; `synapse_overlay/hub.py:802-803`;
  `synapse_overlay/protocol.py:152-155`, `protocol.py:890-900`.
- Into the frame: `hub.py:156-180`.
- Host: `synapse_overlay/host/host.py:17-23` (contract), `host.py:97` (HOVER_HIDE_S), `host.py:522-536` (drawn),
  `host.py:704-748` (hidden_why, rule_allows), `host.py:884-887` (set_edit), `host.py:1617-1623` (toggle_key),
  `host.py:1634-1660` (layout keys), `host.py:1834-1864` (the loop).
- Scene words: `synapse_overlay/scene.py:70-82`; reason codes `protocol.py:162-170`.
- Settled: archive/PRD/prd.json REQ-0003 rev 4 (auto-hide after 5-3,600 s without the pointer), REQ-0043 rev 2 (per
  panel auto hide and show, hide under the pointer, cog and bell always stay).
- Where sources differ: the layout schema allows hide_after_s 1 to 4 s (`minimum: 0`) while a client's frame refuses
  1-4 (`hub.py:802-803`); no shipped layout uses 1-4. The code is as stated.

## 4. What the HUD does not have yet

Has:

- The fields as data: a dock's `frame.auto_hide_s` (0 or 5-3600), `show.when` (always, hover, hotkey, needs_owner,
  opened), `show.hotkey` and `show.hide_under_pointer` (`data/seed/kinds/dock.json:301-327`, `dock.json:360-397`).
- Gaming and Quiet layouts carry `auto_hide_s: 10` for their panels (`data/seed/layouts/layout.gaming.json:58-187`,
  `data/seed/layouts/layout.quiet.json:58-77`), copied onto docks with the layout (`synapse_hud/core/layouts.py:50`).
Partial:

- Show "needed": the bell's dock shows while an item needs the owner through `show.with_attention` and `held_hidden`
  (`synapse_hud/host/host.py:1185-1188`), but `show.when: needs_owner` itself is never read, so no other dock can use it.

Lacks:

- Hiding a dock after `auto_hide_s` with the pointer away, and showing it when the pointer comes back: the host's
  `why_not` (`host.py:1176-1199`) checks opened, overlay off, held hidden, the bell's timers, video, shown,
  everything and empty, never the timer.
- Show on hover: nothing reads `show.when == "hover"` (only `opened` is read, `host.py:1182`, `host.py:1940`).
- Show on a dock's own hotkey: nothing registers or reads `show.hotkey`.
- Hide under the pointer: nothing reads `hide_under_pointer`.
- Edit mode showing auto-hidden docks, and the hidden reasons hover, timer, hotkey and under_pointer in the scene.
- The layout checks (cog and bell always show, hide under the pointer only on click-through parts, a part's hotkey not
  taken).

Built (hud/auto-hide, issue 341):

- `synapse_hud/core/autohide.py`: each dock's rule from its own settings (`frame.auto_hide_s`, `show.when` hover or
  hotkey, `show.hotkey`, `show.hide_under_pointer`), the checks, and the Tracker (last seen, hidden, under, the keys
  turned on). Values and words are `config.auto_hide` (kind `auto_hide`): tick_s 0.25, hover_hide_s 1, the always
  docks (`hud.control`, `hud.notifications`), the click-through docks (`hud.bars`, the status bars) and the refusals.
- The host (`synapse_hud/host/host.py`): a thread looks at the pointer every tick_s against each dock's last placed
  rect; `Host.why_not` gives hover, timer, hotkey and under_pointer after every other reason; a dock opened, shown by an
  agent or changed in its records shows again for its time; a hover dock not placed yet is drawn once and never shown,
  so its place is known; edit mode shows them all. A dock's own key is held by `hotkeys.Holder` with Synapse's keys
  (ids from 100, none while a keycap waits or Synapse_Overlay holds its mutex) and flips its docks.
- The scene: `config.scene_capture` hidden_why words for the four reasons, timer naming the seconds and hotkey the key.
- The checks refuse a rule where it is written (`setting.change` on a dock's show or frame, an agent's create of a
  dock, a layout giving the Control dock or the bell's dock auto_hide_s); a rule refused some other way is not used
  and said once in the host log. A dock key that is one of Synapse's keys loses to Synapse's key.
- No Synapse_Overlay setting is per-dock auto-hide: its auto-hide settings are video-hide, bell-hide-after and
  bell-back-every, already HUD settings (`video_hide`, `bell_hide_after`, `bell_back_every`) with its titles,
  defaults and ranges.

- A layout's place may carry show {when, hotkey, hide_under_pointer} (`kind.layout` `$defs.place.show`), read from the
  layout in use's docks plan (`layouts.show_rules`), never written onto the dock, so switching layouts applies and
  clears it and Save as new layout copies it. The dock's own record wins key by key, as the overlay's plan frame wins
  over the rule (`hub.py:178-179`). use() refuses a layout whose rules the checks refuse; Settings refuses a Synapse
  key any layout gives a dock. Shipped as the overlay's: Gaming's status bars (`hud.bars`) hide_under_pointer, Quiet's
  show only when needed (`when: needs_owner`, held hidden while no open item needs the owner).

Not built: the overlay's part_get rule reporting has no HUD tool.
