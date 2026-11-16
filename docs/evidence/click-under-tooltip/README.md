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

## Not fixed: case 2

Case 2 needs the window's origin not to move when a tooltip shows, or the tooltip out of the dock's window. Neither
is done here; each changes how tooltips look or how windows are placed:

- Keep the tooltip inside the dock's width when centring it under the key would overhang the dock's left edge (it
  is then not centred under the first keys). Small (`draw.js` `place`), and would cover the Edit case measured here (not tried); a dock
  narrower than its tooltip at the right edge of the screen would still move.
- Show the tooltip in a window of its own, as Synapse_Overlay's system tooltip is (`btn.title`). The dock's window
  never changes. Larger.

## Not checked

- the owner's PC; this is a 4-vCPU VM with software rendering on a shared host.
- The Notifications dock, and Programs on main (the stop rule called for them only after 25 of 25 on Edit).
- Keys other than Edit and Paint, and whether any other key's tooltip overhangs its dock.

## Files

- `data/*.txt`: one line per press (press time, round, acted, qwatch's first change and release ms, load).
  `main-edit`, `fix-edit`, `fix-edit032`, `fix-prog`, `fix-prog2`: counted runs; `probe1` (main) and `probe2` (fix):
  probe runs.
- `data/main-edit.host.log`, `data/fix-edit.host.log`: the HUD's log for those runs, with every `pressed` line.
- `data/probe-main-lost.txt`, `data/probe-fix-lost.txt`: the probe's lines for one lost press of each case.
- `tools/sweep.sh` (on linux-host, beside `fork.sh`'s tools and `qwatch.py`), `tools/probe.js`, `tools/guest.sh`
  (puts the probe in the guest's page or takes it out, restarting the guest's HUD).
