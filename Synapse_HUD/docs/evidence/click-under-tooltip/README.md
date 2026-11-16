# Clicks pressed around a key's tooltip

Item 1 of `docs/evidence/overlay-better/README.md`: the owner moves onto a HUD key, clicks just as its tooltip is about to
show, and nothing happens. Measured again after the update path (PR 182), then on a fix.

## Method

- VM `synhud-clicktip`, a disk fork of `synhud-win150` on linux-host (Windows Server 2022, 1280x800 at 150%, text size
  110%). Each build packed with `git archive` (no VM-only test docks) and started on a fresh database with `fresh.sh`.
- Hardware input only, through QMP on the VM's USB tablet: `overlay-better/tools/qwatch.py`, as in the audit. The
  pointer rests on the desktop for 1.2 s, moves onto the key in two moves 50 ms apart, then waits the press time
  (`--pre`) and presses; the release goes 80 ms after the press. Press times are `--pre` values, as in the audit's
  table, so the pointer first reached the key about 50 ms before them.
- `tools/sweep.sh` runs the presses, interleaving the press times round by round. A press acted when the HUD's
  `host.log` gained a `pressed <key>` line; a press on Edit that acted is undone with a hardware click on Edit's new
  place before the next. The screen column is qwatch's first change in a region away from the key (the bell dock for
  Edit), and agrees with the log for every Edit press.
- Edit is the Control dock's second key (604, 50). Its tooltip, 450 ms after the pointer arrives
  (`style.button` `tooltip_delay_ms`), is wider than the room left of the key.
- `tools/probe.js` is a VM-only page probe (never committed to the app): appended to the guest's `hud.js`, it logs each
  pointer and mouse event and each change of the page's transform, with the window's place, to `host.log`.
  Probe runs are counted apart: the probe's messages shift the timing.
- linux-host was shared with other work: its load average is on every press line (4.7 to 8.8).

## Counts

| Build | Key | Press time (s) | Acted | Lost |
|---|---|---|---|---|
| main `3644520f` | Edit | 0.30 | 5 | 0 |
| | | 0.34 | 4 | 1 |
| | | 0.38 | 5 | 0 |
| | | 0.42 | 5 | 0 |
| | | 0.46 | 5 | 0 |
| main, probe in | Edit | 0.32 | 0 | 4 |
| | | 0.33 | 3 | 1 |
| | | 0.34, 0.35, 0.36 | 12 | 0 |
| fix `c9689e1e` | Edit | 0.30 | 5 | 0 |
| | | 0.32 | 10 | 0 |
| | | 0.34 | 5 | 0 |
| | | 0.38 | 5 | 0 |
| | | 0.42 | 2 | 3 |
| | | 0.46 | 5 | 0 |
| fix, probe in | Edit | 0.40, 0.42, 0.44 | 9 | 3 (one at each) |
| fix | Programs, Paint key (bottom dock) | 0.38, 0.42, 0.44, 0.46, 0.48 | 25 | 0 |

The audit (before the update path) lost every press at 0.34 to 0.42 s. On main the band is much narrower but not gone.

## Cause

Two ways a press is lost, both from one fault: showing the tooltip moves the window's origin in two steps that are
not in step. Edit's tooltip overhangs the dock's left edge, so the box the window is cut to starts further left. The
page shifts the dock right inside its window at once (`hud.js` `redraw`: translate -329.3 px to -262.7 px, 66.7 page
px), and the host moves the window left only once the page's `drawn` message reaches it (`Host.fit` → `win32.place`),
14 to 47 ms later in the probe runs. In between, the dock sits 66.7 px right of where it shows, and the pointer is
over the key to Edit's left, `hud.control.docks`.

1. **Tooltip shows while the button is down** (main, `data/probe-main-lost.txt`): press on Edit at t=20371; the
   tooltip draws at t=20446; the release at t=20450 lands on `hud.control.docks`; the window moves by t=20460. Press
   and release are on different keys, so `click` fires on their common parent, the row, and the page sends nothing.
   No run's host log has an `ignored` line: no press message came.
2. **Press in the moment after the tooltip shows** (fix, `data/probe-fix-lost.txt`): the tooltip draws at t=13999;
   the press at t=14014 lands on `hud.control.docks`; the window has moved by t=14046; the release lands on Edit, and
   `click` again fires on the row.

The update path did fix the audit's cause (the key is no longer a new element after a redraw: `draw.js` `morph`
keeps it), which is why the band shrank.

## The fix on `fix/click-under-tooltip` (case 1 only)

A press clears the tooltip still to come, and no tooltip starts while a button is held (`hud.js` `pointerdown` and
`pointerover`). A tooltip already showing stays; the still-pointer behaviour is unchanged. A key clicked before its
tooltip showed shows it again only once the pointer comes onto a key again. Regression test:
`tests.test_host.AsksAndEdit.test_a_press_puts_off_the_tooltip_still_to_come`.

It removes case 1 (0 of 25 lost at 0.30 to 0.38 s, against 5 of 20 at 0.32 to 0.33 s on main). Case 2 remains:
3 of 5 lost at 0.42 s. The Programs dock, whose tooltips open above it, lost none of 25 at 0.38 to 0.48 s (why
that upward growth loses nothing was not probed).

## Case 2 (as it stood after `c9689e1e`)

Case 2 needs the window's origin not to move when a tooltip shows, or the tooltip out of the dock's window. The two
ways seen then:

- Keep the tooltip inside the dock's width when centring it under the key would overhang the dock's left edge (it
  is then not centred under the first keys). Small (`draw.js` `place`), and would cover the Edit case measured here (not tried); a dock
  narrower than its tooltip at the right edge of the screen would still move.
- Show the tooltip in a window of its own, as Synapse_Overlay's system tooltip is (`btn.title`). The dock's window
  never changes. Larger.

## Fixed: a tooltip window of its own (`fix/click-under-tooltip` from `669c35be`)

A key's tooltip is drawn in one window of its own, as Synapse_Overlay's system tooltip is, so showing or hiding it
never moves, grows or redraws a dock's window (both cases above go: nothing moves under the pointer).

- `host.py`: the host makes the tooltip window (`TIP_DOCK`, `pages/tip.html`) once at start: capture-excluded,
  `WS_EX_NOACTIVATE`, click-through (`WS_EX_LAYERED` and `WS_EX_TRANSPARENT`), topmost, put away (cloaked and
  off-screen, never `SW_HIDE`) while no tooltip shows. A dock's page says which key's tooltip shows (`tip`, with the
  key's and the dock's boxes in its frame); the host hands the tooltip window that key, the button style and the
  theme from that dock's model, and places the window where the page put the tooltip in the dock's frame
  (`place.from_page`), above the docks. A dock saying none takes away only its own tooltip; a dock put away or closed
  takes its tooltip with it.
- `hud.js`: the tooltip is no longer part of the dock's drawing, so the dock is not drawn again and its window's box
  does not change. The press rule from `c9689e1e` is kept (below).
- `draw.js`: `SynapseDraw.tip` draws the tooltip alone with the same `tooltipBox` (parts from the button style's
  `options.tooltip`) and `place` (the style's gaps; `place` takes the key's and dock's boxes when they are not drawn
  in the same page). Renders still draw a tooltip inside the dock's picture (`view.tooltip`).
- Not chosen: a fixed dock window cut with a window region. It would still need a rect wide enough for any tooltip
  on every side, and a dock's window cut by a region keeps taking clicks on the tooltip; the tooltip window takes none.

Regression tests: `tests.test_host.AsksAndEdit.test_a_tooltip_shows_without_drawing_the_dock_again_or_changing_its_box`
(the page) and `tests.test_host.AsksAndEdit.test_a_tooltip_shows_in_its_own_window_beside_its_key_and_the_dock_window_never_moves`
(the host); each fails on the branch before this change (`aee9ac6e`, `e0715d59` with main merged).

### VM proof

VM `synhud-tipwin`, a disk fork of `synhud-win150` as above (1280x800 at 150%, text size 110%), `git archive` builds
on a fresh database. In this VM's layout Notifications sits at the top left of Control, Control runs to 18 px from
the screen's right edge, and Programs sits at the bottom.

Presses: `tools/sweeps.sh` (each line `tools/sweep.sh`, as above), on `f8a176f9`. An Edit press is undone with a
hardware click on Edit in edit mode (604, 98); the eye key, Docks and Settings with a second press on the same key;
Paint by closing Paint in the guest. Every press acted: a `pressed` line in `host.log` and a change on screen in the
region watched (Notifications for Edit, Control for the eye key, the menu's place for Docks, the settings window's
place for Settings, Paint's window for Paint). Every undo press acted too. No `ignored` line in the log.

| Build | Key | Press time (s) | Acted | Lost |
|---|---|---|---|---|
| `f8a176f9` | Control, Edit (604, 50) | 0.30 | 10 | 0 |
| | | 0.34 | 10 | 0 |
| | | 0.38 | 10 | 0 |
| | | 0.42 | 10 | 0 |
| | | 0.46 | 10 | 0 |
| | Programs, Paint (678, 670) | 0.38, 0.42 | 20 | 0 |
| | Notifications, eye key (292, 50), pressed twice | 0.38, 0.42 | 20 | 0 |
| | Control's leftmost, Docks (526, 50) | 0.38, 0.42 | 20 | 0 |
| | Control's rightmost, Settings (1229, 50) | 0.38, 0.42 | 20 | 0 |

150 of 150 acted (against 3 of 5 lost at 0.42 s on `c9689e1e`). linux-host's load average was 1.9 to 4.5.

Window rects (`tools/hover.sh` with `tools/rectwatch.py`, on `e88a5e75`, the head): every HUD window's rect and cloak
state, polled every 2 ms in the guest, while the pointer rested on the desktop, then 2 s on each of seven keys, then
the desktop again. `data/tipwin-rects.txt`: the three docks' windows kept their first rects throughout
(Control `[494, 18, 768, 66]`, Notifications `[260, 18, 222, 66]`, Programs `[490, 638, 300, 66]`); only the tooltip
window changed, shown beside each key and put away (cloaked, off-screen) after it:

| Key | Tooltip window (device px) |
|---|---|
| Edit | `[394, 88, 422, 106]`, centred under the key, overhanging Control's left edge |
| Docks (Control's leftmost) | `[316, 88, 422, 104]` |
| Settings (Control's rightmost) | `[897, 88, 376, 78]`, kept inside the screen's right edge |
| Eye (Notifications) | `[82, 88, 422, 106]` |
| Bell (Notifications) | `[327, 88, 244, 78]` |
| Paint (Programs) | `[474, 545, 410, 78]`, above the dock |
| Programs' rightmost key | `[546, 519, 422, 105]`, above the dock |

Screenshots (QEMU's framebuffer; the windows are capture-excluded in the guest): `shots/tip-edit.png` (Control),
`shots/tip-control-right.png` (Settings at the screen's edge), `shots/tip-notif-eye.png` (Notifications),
`shots/tip-prog-paint.png` (Programs). Each tooltip reads as before: label, hotkey where the key has one, and description, beside its key.

A first build (`669c35be`) placed the tooltip window right but never drew it: the patched pywebview leaves every
window's first show to the host, and the tooltip window had none (`f8a176f9` shows it on its first use).

### The press rule from `c9689e1e`

Kept. It no longer guards a click (nothing moves under the pointer now), but a tooltip that comes up over a key
being pressed, or while a button is held to drag, covers what is being used. Its side effect stays: a key clicked
before its tooltip showed shows it again only when the pointer next comes onto a key.

## Not checked

- the owner's PC; this is a 4-vCPU VM with software rendering on a shared host.
- Two monitors at different scales: the tooltip window is set to the scale of the dock it shows for on each use, but
  only one monitor was tested.
- How long after the pointer arrives the tooltip shows on the new build (the page's 450 ms delay, then one more
  message to the host and one draw in the tooltip window); not timed.
- Keys inside panels (the settings window's own keys) and the ask surface's Approve and Refuse tooltips: they take
  the same path, not exercised in the VM.

## Files

- `data/*.txt`: one line per press (press time, round, acted, qwatch's first change and release ms, load).
  `main-edit`, `fix-edit`, `fix-edit032`, `fix-prog`, `fix-prog2`: counted runs; `probe1` (main) and `probe2` (fix):
  probe runs.
- `data/main-edit.host.log`, `data/fix-edit.host.log`: the HUD's log for those runs, with every `pressed` line.
- `data/probe-main-lost.txt`, `data/probe-fix-lost.txt`: the probe's lines for one lost press of each case.
- `tools/sweep.sh` (on linux-host, beside `fork.sh`'s tools and `qwatch.py`), `tools/probe.js`, `tools/guest.sh`
  (puts the probe in the guest's page or takes it out, restarting the guest's HUD).
- Tooltip window: `data/tipwin-*.txt` (one line per press, as above), `data/tipwin.host.log` (the HUD's log for
  those runs, with all 247 `pressed` lines: the counted presses and the undo presses), `data/tipwin-rects.txt`
  (`rectwatch.py`'s log), `shots/tip-*.png`. `tools/sweeps.sh` runs the presses, `tools/hover.sh` the rects and
  screenshots (`tools/rectwatch.py` in the guest).
