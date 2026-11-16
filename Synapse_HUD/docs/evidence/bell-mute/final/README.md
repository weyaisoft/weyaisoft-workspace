# Evidence: bell and Mute on final/bell-mute (review/bell-mute with main's Screens and fixes merged in)

Build: `final/bell-mute` at the merge `1a2433f8` (review/bell-mute `24c886dc` merged with main `3f29aef7`: Screens,
the dock, opacity, scroll and tooltip fixes). Proven in a throwaway disk fork of `synhud-win150` on linux-host
(`synhud-bellfinal`: Windows at 150%, text size 110, 1280x800), packed with `DIR=synhud-bellfinal bash
tests/vm_host/pack.sh`, forked with `fork.sh`, put in with a fresh database by `VM=synhud-bellfinal bash fresh.sh
app.zip 00-start`, then `g.sh run pip`. The fork and its folder were removed afterwards; `synhud-win150` was not
touched. Nothing ran on the owner's PC.

Every click, key and wheel turn is hardware input through QEMU (`tests/vm_host/host/qclick.py`, via
`docs/evidence/layout/run/cs.sh`, wrapped by `run/s.sh`), so it counts as the owner's own; every picture is a QEMU
screendump. The agent is the guest's `alpha` token calling the tool server with `tests/vm_host/attn.py`. Ring strips
are 8 or 10 screendumps of the bell about 0.5 s apart (`run/strip.py`), compared pixel for pixel. Windows' client-area
animation was read and set with `run/anim.ps1`. The guest clock is Pacific time (03:18 to 03:47 on 16 Nov).

## the owner's store, upgraded with the merged branch

A read-only copy of `D:\Projects\Synapse_HUD\runtime\hud.db` (sqlite backup API, `mode=ro`) into scratch, upgraded by
`Store.load_seed()` from this branch (`run/upgrade.py`, output `upgrade.txt`), then deleted:

- `check()` `[]`; `kept_whole` `{}`; `removed` `[]`; added 23 (the attention kinds, panel, list, menus, settings and
  `icon.back`), updated 13, merged 1 (`hud.notifications`), kept 1 (`hud.programs.fill`), unchanged 398.
- His 12 docks: unchanged but for `hud.notifications`, which gains only `settings.show.with_attention = true`;
  `hud.attention` added.
- His 4 layouts: each gains only `fields.docks.hud.attention` (Gaming and Quiet with `frame.auto_hide_s` 10); nothing
  else in them changed.
- Every opened panel's whole subtree unchanged: Settings (2 records), Services (6), Stack monitor (2), Cameras (7),
  Layout (8), Screens (4).

## The attention panel in each shipped layout

Synapse_Overlay's `layouts/desk.json`, `gaming.json`, `quiet.json` and `wide.json` put `attention-panel` on the cog
grid at cell 11, row 1 (the bell at 10, the monitor panel at 12), with `hide_after_s` 10 in Gaming and Quiet. The HUD's
four layouts place `hud.attention` below Notifications (column, gap 8), 52 page px further from the corner. The grid
step is 52 page px (cell 32 + frame 12 + gap 8), Notifications' anchored edge is cell 10's start (Control spans 10
cells, gap 8), and below it with gap 8 is row 1 (inset 12 + 52 = 64). So it is the overlay's cell 11, row 1, and it
follows the bell when the bell's dock moves. In the VM the panel opens at y 96 device px (64 page px at 150%), the same
top as the Stack monitor at grid 12, row 1 (log `hud.attention: shown at [0, 96, ...]`, `hud.monitor: shown at [0,
96, 630, 626]`; both clamped to the screen's left edge on this 853-page-px-wide screen). `tests.test_layouts.Layouts.
test_shipped_layouts_place_every_shipped_dock_as_it_ships` checks the four records.

## Rows of the earlier run (`../README.md`) that ran in the VM, on the merged build

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Bell on the Notifications dock, label Attention, icon bell | Pass | 00 |
| 2 | Count = open items; badge hidden at 0, "99+" over 99 | Pass | 02 (none), 05 ("3"), 51 ("99+" with 101 open) |
| 3 | Tooltip "Attention: N open" / "Attention: nothing open" | Pass | 02, 05 |
| 4 | Ring while bell-animation is on and an urgent item is open, or needs_you outside quiet hours | Pass | 07 (10 frames, 7 distinct); 49 (urgent in quiet hours: 8 frames, 6 distinct) |
| 5 | No ring when Windows' animation effects are off and motion follows Windows | Pass | 06: client-area animation 0 in this fork, 10 frames, 1 distinct; 07 after setting it to 1 |
| 6 | No ring for needs_you in quiet hours | Pass | 47d, 47 (03:00-07:00 typed and saved through Settings: log `setting.quiet_hours set: saved`, store `"03:00-07:00"`), 48b (8 frames, 1 distinct) |
| 7 | Chime once per new needs_you/urgent item, bell-sound on, outside quiet hours | Pass | Sound off by default (09), on by a click (10, `setting.bell_sound set: saved`); `chime 1 played True` for the review posted next, none for the FYI after it; none for the ask (48) or the urgent (49) in quiet hours (count stayed 5). No audio device: the page played the tone, not heard |
| 8 | After a start with the dock up, items already open count as chimed | Pass | Restart at 03:45 with an ask and an urgent open, Sound on, quiet hours empty: chime lines 5 before and after (50) |
| 9 | Hover: tooltip | Pass | 02, 03b |
| 10 | Left click toggles the panel | Pass | 04 opens (`pressed hud.notifications.bell: done`), 35 shuts |
| 12 | The panel's x shuts it | Pass | 36 (`hud.attention: closed by its x`) |
| 14 | Placement under the bell's dock, 420 page px wide, height up to 640 | Pass | 04, 52: at y 96 under the docks, 645 x 146 device px empty; with 101 items 660 x 644 and it scrolls inside the room under the dock instead of being pushed over the docks (main's room cap; the earlier run's note no longer applies) |
| 15 | Header "Attention", sub "N open" / "Nothing open"; empty "No open items." | Pass | 04, 05 |
| 16 | Sorted urgent, needs_you, fyi, then oldest first | Pass | 05, 12 |
| 17 | At most 25 shown, "N more not shown. Answer these to see them." | Pass | 53: wheel to the end with 101 open, "76 more not shown. Answer these to see them." (unit only before: the earlier VM had no wheel) |
| 18 | Grouped "From poster" | Pass | 05 "From alpha" ("Thread: title" needs a title from T3: unit) |
| 19 | Row: title, meta line, urgency chip, Show icon | Pass | 05, 12 |
| 21 | Detail: meta and Back, title, body, where the answer goes, media | Pass | 13, 16, 20 |
| 22 | Images keep their size; the panel fits them | Pass | 16 |
| 23 | HTML mocks: own page, styles apply, script and remote image blocked | Pass | 20 (red heading, blue box; no "SCRIPT RAN"; remote image alt text only), 21 (the panel scrolled by the wheel), 22 approved (`answered Approve`) |
| 24 | notify: Dismiss | Pass | 28 (icon and word side by side), 29 (`dismiss ...: answered dismissed`) |
| 25 | review: Reject without a comment says why; Approve | Pass | 17 (`refused Say why in the comment box to reject.`), 18 (`answered Approve`) |
| 26 | ask: optional comment and its own choices | Pass | 13, 14 (typed with hardware keys), 15 |
| 27 | The answer reaches the agent | Pass | attention_get: `{"choice": "Deploy now", "text": "Go ahead", "surface": "panel"}`; review and mock `Approve`; notify `answered` (dismissed) |
| 30 | Count falls as items close | Pass | 3 (05) → 2 (07, the FYI closed itself after 60 s) → 3 (12) → 2 (15) |
| 31 | Shown while bell-dock is on, and while closed whenever an item needs the owner | Pass | 43, 44: closed from the Docks menu with an urgent open, still shown, describe `held_hidden: true`; 45 withdrawn: gone; 46 a new urgent: `shown again`; 48 an ask in quiet hours brings it back too |
| 34 | attention_post / get / list / withdraw | Pass | Every call in this run answered 200 `allow` |
| 36 | Settings defaults: bell-animation on, sound off, quiet hours "" , FYI 60 s, expiry 24 h, media 7 days | Pass | 09 (quiet hours shows its placeholder; the stored value is "") |
| 38 | Items stored, outlasting a restart | Pass | After the restart: attention_list open gives the urgent and the ask; `ea50f111d39bbf65` still answered `Deploy now` |
| 39 | voice-on true: voice icon, "Mute the voice"; false: mute icon, "Unmute the voice", the key's off look | Pass | 03b, 37b, 40 |
| 40 | Click flips voice-on through the settings registry (Settings, Voice, Speak) | Pass | 37 then 38 (Speak off); 39 Speak turned on in Settings, the key follows; 40a and 40 by the key again |
| 44 | Hide everything hides every dock and key but its own, the bell and Mute included, with an urgent open | Pass | 41 |
| 45 | Shown again with the count kept | Pass | 42 (badge 1); see "Found" for the tooltip |

## New rows for this run

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 46 | Right-click on the bell opens nothing | Pass | 03: no menu, no host.log line |
| 47 | Right-click on Mute opens nothing | Pass | 03b: no menu, no host.log line, the voice still on |
| 48 | The answer line in the overlay's words | Pass | An ask posted with a T3 thread claim (`run/thread_ask.py`, `X-Synapse-Identity` with `T3CODE_THREAD_ID=bellfinal-thread`), answered "Hold" with "Not yet" by hardware clicks and keys (26, 27). A stand-in for T3's CLI at the provider record's path (`run/t3stand.ps1`: writes its arguments and stdin to a file) received `thread send bellfinal-thread -` with `[Synapse] item 1a9bbcdc06df883a: Hold - Not yet` (`27-t3-sent.txt`): Synapse_Overlay's `answer_line` with its x-wording `"[Synapse] item {id}: {choice}"` and `" - {comment}"` (`schemas/attention-item.v1.schema.json`). The item's delivery: `{"state": "sent"}` to `provider.t3`, `bellfinal-thread` (`run/delivery.py`). The first such answer (25, "Merge") was also sent; the stand-in then logged only its arguments |
| 49 | Settings opens from its key with the bell's panel open | Pass | 08 (`pressed hud.control.settings: done`, `hud.settings: shown`); the attention panel stays open |
| 50 | Services opens and shuts from its key with the bell's panel open | Pass | 30 (`hud.services: shown at ...`), shut by the key |
| 51 | Stack monitor opens and shuts from its key with the bell's panel open | Pass | 31 (`hud.monitor: shown at [0, 96, 630, 626]`) |
| 52 | Cameras opens and shuts from its key with the bell's panel open | Pass | 32 |
| 53 | Layout opens and shuts from its key with the bell's panel open | Pass | 33 |
| 54 | Screens opens and shuts from its key with the bell's panel open | Pass | 34 (each `-shut` shot: the key shut it, the attention panel still open) |

## Not checked in the VM

- The chime's sound (no audio device; the page reported each tone played).
- Bell timers bell-hide-after and bell-back-every (defaults off; `test_the_bells_timers`).
- Row 42 (chime and ring not affected by Mute: code only, as before), and the rows the earlier run marked unit only
  or not built.
- "Thread: <title>" grouping and "Your answer goes to the T3 thread “…”." (the stand-in gives no thread title, so the
  panel shows "alpha reads your answer itself.", the overlay's wording when there is no title).
- Each layout's attention panel on screen (records and `test_shipped_layouts_place_every_shipped_dock_as_it_ships`).

## Found, not fixed here

- After Show everything, with the pointer resting on the bell, the tooltip read "Hide everything" for the Hide key that
  had moved from under the pointer (42); moving within the bell kept it (42b), leaving and coming back gave the bell's
  (42c). Likely main's still-pointer guard (`hud.js` `stillPointer`: pointer events at an unmoved screen point are
  ignored, so the redraw that moved the keys never updates the tooltip); unconfirmed, and not part of the bell or Mute.
- In this guest, several keys in one QMP `send-key` batch into a Settings text field were mostly dropped; one key per
  call worked. A test-harness quirk, not the HUD.
