# The bell, Attention (Notifications dock)

## 1. What the owner sees and does

The right key on the Notifications dock, a bell. Its tooltip says "Attention: <n> open" or "Attention: nothing open";
a badge shows the count of open items (99+ past 99). It rings (swings) while something open needs him, and chimes once
when a new such item arrives (if Sound is on and he is not in quiet hours). Clicking it opens the attention panel under
it: open items grouped by T3 thread or by poster; clicking one shows it with its answers. Clicking the bell again, or
the panel's ×, shuts the panel. An agent can move the bell into view to call him.

## 2. Behaviour

### The key

```
KEY open ON Notifications dock:
  id "open", kind "bell", label "Attention", icon "bell", no hotkey
  count = number of open attention items (badge hidden at 0, "99+" over 99)
  tooltip = "Attention: <count> open" | "Attention: nothing open"
  ring  = bell-animation on and (an urgent item open, or a needs_you item open outside quiet hours)
          (no ring when Windows' animation effects are off and motion follows Windows)
  chime = an open needs_you/urgent item the bell has not drawn before, bell-sound on, not quiet hours
          -> the page plays a short 880 Hz tone once (0.55 s, soft)
  hover: tooltip. right-click: nothing.
  left click -> service (key attention-bell, control "open", values must be {}) -> toggle_panel()
  launcher entry "Attention": presses this key if the dock is up; if the dock is closed, the launcher asks the service
    to open the panel directly
```

### toggle_panel

```
toggle_panel():
  called = the agent call that has the bell now (if any)
  OPEN = not OPEN; clear the panel notice
  SELECTED = called's item if OPEN and called, else none          # a bell an agent moved opens on that item
  if there were agent calls: drop them all; if the bell had been moved, draw it back at home
  OPEN: draw the panel; else close it
  reply "open" | "closed"

panel placement: panels.json "attention" -> layout region attention-panel
  (Desk: cog group corner, column 11, row 1, width = panel-width (default 420), height 640), on the attention-monitor
  setting's display (default primary), or the monitor an agent's call named
panel content:
  list (nothing selected):
    header "Attention", sub "<n> open" | "Nothing open"; empty -> "No open items."
    open items sorted urgent, needs_you, fyi, then oldest first; at most 25 shown, "<n> more not shown. Answer these
      to see them."
    grouped "Thread: <T3 thread title>" or "From <poster>"; each row: title, meta line, urgency chip (warning tone for
      needs_you/urgent), and a Show icon -> selects it
    items shown in the list are marked seen (this stops their light alert)
  detail (an item selected):
    header with meta and a Back icon; title; body; "Your answer goes to the T3 thread “…”." or "<poster> reads your
      answer itself."; media (images, HTML mocks)
    notify: Dismiss
    review, or an ask carrying a grant: comment box "Comment (needed to reject)" and Approve / Reject
      (Reject without a comment -> "Say why in the comment box to reject.")
    other asks: optional comment box (if allowed) and the ask's own choices
  answering: the item becomes answered with the choice, comment and time; an answer line is queued to its T3 thread
    when it has reply_to; an item no longer open since drawn -> "That item is no longer open."

panel's ×: OPEN = false; selection cleared
```

### The Notifications dock around it

```
placement: a bare dock part, key attention-bell, region attention-bell
  (Desk: cog group corner, column 10, row 0, 3 cells wide: Hide everything, Mute, bell)
shown: while setting bell-dock is on, and also while closed whenever an open item needs the owner (needs_you/urgent)
the dock's × (edit mode only, on its toolbar): bell-dock = false; Docks menu "Notifications dock" Open turns it on
host lost it: drawn again at the next tick
over full-screen video (video-hide on): hidden with everything on that monitor; a notification arriving brings the
  bell back alone (one cell wide, no Hide or Mute) while that notification is open
bell timers: bell-hide-after N min (0 never) hides the dock N minutes after the latest notification; with
  bell-back-every M min (0 never) it comes back every M minutes for N minutes while one is unseen; never while its
  panel is open or while it is the way back from Hide everything
after a service start with the dock closed: items already open count as chimed, so the next new one chimes
```

### Agents

```
attention_post / get / list / withdraw: an agent's own items (the bell's count follows)
attention_show(item_id, bell?, monitor?, open?) while agents-call is on:
  bell: one of the layout's bell_places (Desk: top_left, top, top_right, left, right, bottom_left, bottom,
    bottom_right, centre) -> the bell moves there, one gap in from that edge; a place the owner gave the bell himself wins
    ("kept_by_owner")
  open: the panel opens on the item, unless he has another item open ("busy")
  an fyi notify cannot call him; agents-call off -> refused "... your item waits in the bell"
  the bell goes home when the item closes, when the owner opens the bell, or when the switch goes off
```

### Settings

```
bell-dock true · bell-animation true · bell-sound false · quiet-hours "" ("HH:MM-HH:MM", UK time) ·
agents-call true · attention-monitor "primary" · panel-width 420 (280-520) · video-hide true ·
bell-hide-after 0 (0-240 min) · bell-back-every 0 (0-240 min)
items: runtime overlay.db attention_items (seen kept, so it outlasts a restart); media under runtime/attention/media
```

## 3. Sources

- Key: `synapse_overlay/dock_keys.json:20`; drawn `synapse_overlay/attention.py:772-808` (ring, chime, count, label at
  `attention.py:782-799`); page `synapse_overlay/host/panel.html:1263-1271` (badge, ring), `panel.html:1591-1603`
  (chime); ring CSS `panel.html:378-379`.
- Click: `attention.py:440-471`; launcher `synapse_overlay/host/host.py:1242`, `host.py:1249`, `host.py:1322-1331`.
- Panel: `attention.py:813-823` (placement), `attention.py:836-856` (list), `attention.py:857-887` (detail),
  `attention.py:500-535` (answer), `attention.py:89` (25 items); `synapse_overlay/panels.json` "attention".
- Dock shown and ×: `attention.py:537-553`, `attention.py:739-745`; start `attention.py:164-188`.
- Video and timers: `synapse_overlay/autohide.py:2-13`, `autohide.py:111-121`, `attention.py:789-796`;
  host `host.py:714-727`.
- Quiet hours: `attention.py:644-655`.
- Agents: `attention.py:307-356`; places `synapse_overlay/layout.py:423-446`, `synapse_overlay/layouts/desk.json`.
- Settings: `schemas/overlay-settings.v1.schema.json:398`, `:415`, `:418-422`, `:426`, `:431-432`.
- Settled: archive/PRD/prd.json REQ-0020 to REQ-0023, REQ-0045; changelog 2026-11-10 TASK-0003, TASK-0011, TASK-0009;
  2026-11-13 TASK-0063 entries; PR #83 (2026-11-14).
- the owner, 2026-11-12 17:20: "only bring the bell back when full screen video is playing if an actual notification
  arrives? and also an auto hide that hides the bell after a notifiacation after n minutes and a setting to bring it
  back after nminutes if theres still a unseen notifiacation?"
- the owner, 2026-11-13 10:43-11:03: "after clicking the bell and its notification and it clearing the bell persisted";
  "as soon as i cliicked the bell it vanished no notificatiopn panel"; "will you fucking chack all states".
- Where sources differ: `attention.py:39-43` (docstring) says the bell's dock "is never closed: one owner closes is
  drawn again at once"; the code closes it through bell-dock (`attention.py:537-546`) and brings it back only while
  something needs him. The code is the truth.
- Overlay build thread items 29109-29179 (2026-11-14): a closed dock comes back while something needs him; the
  launcher's Attention works with it closed; the first item after a restart with it closed chimes. All three match the
  code above.
- Overlay build thread (item 29239, 2026-11-16 00:15): agrees (tooltip, badge, ring and chime rules, launcher with the dock closed, agents-call refusals).

## 4. What the HUD does not have yet

Built (branch feat/bell-mute): attention items as records (`kind.attention_item` in `store.attention`), posted, read,
listed and withdrawn by agents with the attention_post, attention_get, attention_list and attention_withdraw tools;
the bell's count, tooltip, ring (bell_animation, quiet hours, Windows' reduce motion) and chime (bell_sound, quiet
hours); the attention panel (`hud.attention`, opened and shut by the bell or its x) with groups, the 25-item cap, an
item in full, answers, comments, dismissing FYIs and seen marking; the answer line sent back to the poster's T3
thread through the provider answer-back queue; expiry, fyi_auto_dismiss and media_kept_days; the bell's dock showing
while an item needs the owner even when closed, and the bell timers (bell_hide_after, bell_back_every). An HTML mock is
its own page on the tool server (`core/attention_pages.py`): sent with its own policy (inline styles and data: images
only; no script, network, forms, base or navigation; sandboxed) at an address tied to the item that dies when it
closes, and framed by the dock page with an empty sandbox. The dock page's policy gained only `frame-src
http://127.0.0.1:*` (the owner's choice, 2026-11-16): the page is a fixed file and learns the tool server's port only
from the addresses the host hands it, as the cameras' `img-src` does.

Agents calling the owner, built since (issue 326, branch hud/attention-reach): the attention_show tool
(`data/seed/tools/attention_show.json`, `core/attention.py` show), bell_places on each layout record (Gaming without
the centre, as the overlay's) and kept by Save as new layout, the agents_call switch (Settings, Attention, on by
default), the bell's dock drawn at the place (`attention.bell_placement` from its grid setting) until the item closes,
the owner presses the bell, the switch goes off or the layout has no such place, and a place he gave the dock himself
winning (kept_by_owner). The refusals are the item kind's attention_call_words. The attention panel sits beside the
bell's dock, so it opens next to the moved bell, where the overlay keeps it at its home region.

Not built:

- The launcher Attention entry: built since (issue 345, [launcher.md](launcher.md) section 5): it presses the bell as
  the owner's click does, so the attention panel opens or shuts with the bell's dock closed too.
- Full-screen video auto-hide: built since (`synapse_hud/host/video.py`, [video-hide.md](video-hide.md) section 4),
  including the bell coming back alone for a notification made during the video.
- Escalation and send to phone: built since (issue 335): Settings, Attention, Send to phone after (escalate_after,
  0 to 240 min, step 5, 0 never) and Send to phone through (escalation_route: a screen whose Away from home switch
  is on); an open needs_you or urgent item past it goes once (quiet hours: urgent only) as {id, from, title,
  urgency}, never the body or media, to Synapse Screen over Tailscale, which raises an Android notification that
  opens the screen's Attention view (`synapse_hud/core/attention.py` escalate, `synapse_hud/service/remote.py`).
  Answer from your phone (allow_remote_answers, Synapse_Overlay allow-remote-answers: its title and default, off;
  only the owner sets it): while on, the paired screen's Attention view over Tailscale shows each item's body and
  images (a mock stays on the PC) and answers it through the panel's own answer() and dismiss(), recorded as
  surface phone with its serial; off, it lists titles only ("Answer on the PC") and answers are refused.
- The attention-monitor and panel-width settings: the panel sits under the Notifications dock at the width its style
  gives (as the Services panel).
- grant_for on an item: permission asks go through the HUD's trusted ask surface instead.
