# Bell and Mute: VM proof against the overlay's pseudocode

Checked step by step against [bell.md](../../reference/overlay-buttons/bell.md),
[mute-the-voice.md](../../reference/overlay-buttons/mute-the-voice.md) and
[hide-everything.md](../../reference/overlay-buttons/hide-everything.md).

Where: a disk fork (`synhud-bell`) of the base VM `synhud-win150` on linux-host: Windows at 150% with text size 110,
the build of `feat/bell-mute` after merging main (commit `abbf36b9` for shots 01 to 20; `7fb186fa` for 21 to 24, after
the image fix; `dcd1d256` from 26 on, after the Dismiss fix; each later build was unzipped over the same database).
Every click and key is hardware input through QEMU's USB tablet and keyboard (`tests/vm_host/host/qclick.py`), so it
counts as the owner's own; every picture is a QEMU screendump. The agent is the guest's `alpha` token calling the tool
server with `tests/vm_host/attn.py` (no bridge, so no thread: "alpha reads your answer itself"). The guest clock is
Pacific time (23:15 to 23:37 on 15 Nov). The fork and its folder were removed afterwards.

Ring strips (`*-ring-strip-*.png`) are 8 to 10 QEMU screendumps of the bell about 0.5 s apart, enlarged side by side;
the counts come from comparing them pixel for pixel.

## The key

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 1 | Bell on the Notifications dock, label Attention, icon bell, no hotkey | Pass | 01 |
| 2 | Count = open items; badge hidden at 0, "99+" over 99 | Pass | 02 (none), 06 ("3"), 42 ("99+" with 101 open) |
| 3 | Tooltip "Attention: N open" / "Attention: nothing open" | Pass | 02, 07; the HUD adds its usual second line under the label |
| 4 | Ring while bell-animation is on and an urgent item is open, or needs_you outside quiet hours | Pass | 14 (10 frames, 7 distinct); 49 (urgent in quiet hours rings: 8 frames, 6 distinct) |
| 5 | No ring when Windows' animation effects are off and motion follows Windows | Pass | 08: this VM had them off (SPI client-area animation 0), the bell still (8 frames, 1 distinct); 14 after turning them on |
| 6 | No ring for needs_you in quiet hours | Pass | 47 (23:00-07:00 set through Settings at 23:36), 48 (8 frames, 1 distinct) |
| 7 | Chime once per new needs_you/urgent item, bell-sound on, outside quiet hours; 880 Hz, 0.55 s | Pass | Sound off by default (04), on by a click (05); host.log `chime 1 played True` (ask), `chime 2` (urgent), not for the FYI; none for the ask and urgent in quiet hours (48, 49). The VM has no audio device, so the tone was played by the page but not heard |
| 8 | After a start with the dock up, items already open count as chimed | Pass | No chime after the restarts at 23:24 and 23:26 with items open (host.log) |
| 9 | Hover: tooltip; right-click: nothing | Pass / differs | Tooltip 02, 07. Right-click: the HUD gives every key its own key menu, the bell and Mute included (unchanged here, not exercised in this run) |
| 10 | Left click toggles the panel | Pass | 15 opens, 28 shuts; host.log `pressed hud.notifications.bell: done` |
| 11 | Launcher entry "Attention" | Not built | The HUD has no launcher |

## toggle_panel and the panel

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 12 | Open: draw the panel; closed: close it; the panel's x shuts it | Pass | 15, 28, 29 (`hud.attention: closed by its x`) |
| 13 | A bell an agent moved opens on its item; agent calls dropped and the bell drawn back home | Not built | attention_show and bell_places wait on the Layout lane |
| 14 | Placement: under the bell's dock, width panel-width 420, height up to 640 | Pass, see note | 15: under the Notifications dock, 420 page px wide. This VM's screen is 853 x 533 page px, so the panel is clamped to its left edge, and with 101 items (43) its 640 is taller than the screen and it is pushed up over the docks, the same placement rule as the Services panel. panel-width and attention-monitor are not settings yet |
| 15 | Header "Attention", sub "N open" / "Nothing open"; empty "No open items." | Pass | 15, 27 |
| 16 | Sorted urgent, needs_you, fyi, then oldest first | Pass | 15, 19, 43 |
| 17 | At most 25 shown, "N more not shown. Answer these to see them." | Pass (unit) | 43 shows the list scrolling with 101 open; the cap and its line are `test_at_most_25_listed_urgent_first_and_seen_once_shown` (the VM has no scroll-wheel input to reach the end) |
| 18 | Grouped "Thread: title" or "From poster" | Pass / unit | "From alpha" in 15; "Thread: ..." needs an identity from the bridge, covered by `test_an_answer_goes_to_the_posting_thread_once` |
| 19 | Row: title, meta line, urgency chip (warning tone for needs_you/urgent), Show icon | Pass | 15, 43 (FYI chips plain) |
| 20 | Items shown in the list are marked seen | Pass (unit) | `test_at_most_25_listed_urgent_first_and_seen_once_shown` |
| 21 | Detail: meta and Back, title, body, where the answer goes, media | Pass | 16, 22, 26 |
| 22 | Images | Pass after a fix | 20: the image was stretched and the panel cut off its comment box and buttons (sized before the image loaded); fixed in `7fb186fa`, 22 |
| 23 | HTML mocks | Pass after the owner's choice | 46 (before): sandboxed, script blocked, but its own styles blocked too, as the frame inherited the HUD page's style-src 'self'. Now (`a50a5fa5`, fork `synhud-bell2`, hardware clicks on the bell and Show): the mock is its own page on the tool server with its own policy, framed with an empty sandbox. 53: its `<style>` (background, red heading) and `style=` (blue box) apply; its script did not run (no "SCRIPT RAN"); its remote image is blocked (alt text only), though the guest itself fetched that address (HTTP 200, 2,335 bytes). 54: approved with a hardware click, nothing open. The same again on the build with main's Layout merged in (`006520da`, a new `synhud-bell2` fork): 56 shows the mock styled, its script and remote image blocked; 57 approved (attention_get: `Approve`). Its address dying when the item closes, and wrong key, Host or Origin refused: `test_a_mock_is_its_own_sandboxed_page_whose_policy_lets_its_style_apply_and_nothing_else` |
| 24 | notify: Dismiss | Pass after a fix | 25: Dismiss's icon and word stacked and were cut off; fixed in `dcd1d256`, 26, 27 |
| 25 | review: "Comment (needed to reject)", Approve / Reject; Reject without a comment says why | Pass | 22, 23 (`refused Say why in the comment box to reject.`), 24 |
| 26 | ask: optional comment (when allowed) and its own choices | Pass | 16, 17 (typed with hardware keys), 18 |
| 27 | Answering: answered with choice, comment and time; the answer reaches the agent | Pass | attention_get: `{"choice": "Deploy now", "text": "Go ahead", "surface": "panel"}`; review `Approve`; notify `dismissed` |
| 28 | Answer line queued to its T3 thread when it has one | Pass (unit) | No T3 in the VM; `test_an_answer_goes_to_the_posting_thread_once` |
| 29 | An item no longer open since drawn: "That item is no longer open." | Pass (unit) | `test_an_item_gone_since_it_was_drawn_says_so` |
| 30 | Count falls as items close | Pass | 3 → 2 (FYI closed itself after 60 s) → 1 (18) → 2 (19) → 1 (24) → none (27) |

## The Notifications dock around it

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 31 | Shown while bell-dock is on, and also while closed whenever an item needs the owner | Pass | Closed from the Docks menu (38) with an urgent item open: still shown, `held_hidden: true` (host log, describe); withdrawn: gone (40); a new urgent brings it back (41); an ask in quiet hours brings it back too (48b) |
| 32 | Full-screen video hide and the bell coming back alone | Not built | The HUD has no full-screen video detection |
| 33 | Bell timers bell-hide-after and bell-back-every; never while its panel is open or it is the way back from Hide everything | Pass (unit) | `test_the_bells_timers`; both default to 0 (never), so the VM showed nothing to wait for |

## Agents

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 34 | attention_post / get / list / withdraw, the caller's own items only | Pass | Every post, get, list and withdraw in this run (200, `allow`); others' items: `test_post_get_list_withdraw_reach_only_the_callers_own_items` |
| 35 | attention_show (move the bell, open on the item) | Not built | Waits on the Layout lane |

## Settings

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 36 | bell-animation true, bell-sound false, quiet-hours "" (UK time), bell-hide-after 0, bell-back-every 0, FYI close, default expiry, media kept | Pass | 04 (Settings, Attention), 05, 47 |
| 37 | agents-call, attention-monitor, panel-width, video-hide | Not built | Go with attention_show, the monitor choice and video hide |
| 38 | Items stored (seen kept, outlasting a restart); media kept apart | Pass | Items and the answer survived the restarts at 23:24 and 23:26 (22, 26) |

## Mute the voice

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 39 | voice-on true: icon voice, "Mute the voice"; false: icon mute, "Unmute the voice", the key's off look | Pass | 30, 31, 32 |
| 40 | Click flips voice-on through the settings registry (Settings, Voice, Speak) | Pass | 31 then 33 (Speak off); 34 Speak turned on in Settings, 35 the key follows |
| 41 | Muting stops what is being said; while muted new entries are skipped | Not built (REQ-0044) | The HUD has no voice. Mute today changes voice_on and the key only; REQ-0044's speech queue is to read voice_on |
| 42 | Chimes, the bell's ring and the screens are not affected | Pass (code) | The chime and ring read only bell_sound, bell_animation, quiet hours and reduce motion (`Host.update_bell`), never voice_on; not exercised while muted in the VM |
| 43 | voice_set tool and voice volume | Not built (REQ-0044) | |

## Hide everything

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 44 | Hides every dock and key but its own, the bell and Mute included, even with an urgent item open | Pass | 36 (urgent item open, only the Hide everything key left) |
| 45 | Shows them again with the count kept | Pass | 37 |

## Not checked in the VM

- The answer line reaching a real T3 thread (no T3 in the VM; unit tested).
- The 25-item cap's last line (no scroll-wheel input; unit tested).
- The chime's sound (no audio device in the VM; the page reported each tone played).
- Bell timers (unit tested; their defaults are off).

## HTML mocks and the page's policy

Probe in a second fork (`synhud-bell2`, `tests/vm_host/cspprobe.py`): a WebView2 page with the HUD page's exact
policy frames one mock four ways; each mock styles itself and tries a script (and, in 51, a remote image).

- 50, the HUD page's policy unchanged: the `srcdoc` frame loads but its styles and script are blocked (it inherits the
  page's policy); the `data:`, `blob:` and loopback-page frames are all refused (`default-src 'none'` covers frames).
  So no mock page with its own policy can be framed while the page's policy stays exactly as it is.
- 51, the same policy plus only `frame-src http://127.0.0.1:8899`: the loopback page, sent with its own policy
  header (`default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'`) and
  framed sandboxed, shows its styles; its script does not run and the remote image is blocked: the overlay's outcome.

the owner chose that (2026-11-16): `hud.html` gained only `frame-src http://127.0.0.1:*`. It is `127.0.0.1:*`, not the
tool server's own port, because the page is a fixed file that learns the port only from the addresses the window host
hands it, as the cameras' `img-src http://127.0.0.1:*` does. The mock is served by the tool server itself
(`core/attention_pages.py`) at `/attention/mock?i=<item>&m=<index>&k=<HMAC under this run's secret>`, with the
cameras' Host and Origin checks, only while the item is open, under `default-src 'none'; style-src 'unsafe-inline';
img-src data:; base-uri 'none'; form-action 'none'; sandbox`. Shots 53 and 54 are that build (`a50a5fa5`); 56 and 57 the same after merging main's Layout (`006520da`).

## Found and logged, not fixed here

- With the HUD's Reduce motion set to Never, the bell still does not ring when Windows' animation effects are off
  (11): `draw.css`'s `@media (prefers-reduced-motion: reduce)` rule (from the drawing engine work) stops every
  animation whatever the HUD setting says. It affects every HUD animation, not only the bell.
