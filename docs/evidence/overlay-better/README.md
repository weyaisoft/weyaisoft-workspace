# Where Synapse_Overlay feels better in use than the HUD

the owner finds the HUD janky and the overlay much more responsive. The feature comparison
(`D:\Projects\Synapse_Overlay\temp\hud-comparison\`) compared features; this compares how the two feel, measured the
same way on the same VM.

## 1. Measurement plan (written before any measured run)

### Builds and machine

- HUD: this repo at `cb3a44d3` (main's head when this branch was cut), packed with `git archive` (no VM-only test docks),
  fresh database, started with `scripts/hud_service.py start`.
- Overlay: `D:\Projects\Synapse_Overlay` at `4323ca0`, packed with `git archive` as it is (no change to any file),
  its own `.venv` from its `requirements.txt` in the guest, fresh `runtime/`, started with its own
  `scripts/overlay_service.py start`. No phones, cameras, lights or adb exist in the VM.
- One Windows VM on linux-host, `synhud-ob`, a disk fork of `synhud-win150`: Windows Server 2022, 4 vCPUs, 8 GB,
  1280x800 at 150% with Windows' text size 110%, WebView2 and Python 3.12. ClickTarget and Notepad are open as in every
  fork. Only one app runs at a time; the other is stopped. Nothing else runs in the guest apart from the fork's loggers.
  linux-host's load average is recorded with each batch.

### How time is measured (black-box, as the owner sees it)

`qwatch.py` (kept beside this README) runs on linux-host and touches neither app:

- Input is hardware input through QMP: the VM's USB tablet for the pointer and buttons, its keyboard for keys. Windows
  in the guest sees device input, as from the owner's mouse.
- The screen is QEMU's own framebuffer, read with QMP `screendump` as fast as it returns (5 to 8 ms per frame for a
  region of up to about 300x300 px; frame times are in every result). Both apps exclude their windows from in-guest
  capture, so only this sees them.
- Each run: the pointer is placed on the target, a baseline frame is taken, the input goes out and frames are read
  until the region has not changed for 8 frames. A click is timed from its press; the release follows 80 ms later.
- A frame "changes" where more than 3 pixels differ by more than 24 levels. Reported per run:
  - **first**: ms from the input to the first changed frame;
  - **done**: ms to the first frame that matches the final, settled frame (the result fully drawn, any motion over).
- Each result region is chosen away from the pressed key where it can be, so the key's own hover and press looks do not
  count as the result.
- Floor: a native WinForms window (ClickTarget) changing its text on a click, measured the same way.

### Interactions and repeats

10 repeats per interaction per app to start, each from the same starting state (the previous repeat undone first).
More only where 10 do not separate the two.

| # | Interaction | Input | Result timed |
|---|---|---|---|
| 1 | Edit on and off | click Edit (control dock) | edit look on the bell dock (away from the key) |
| 2 | Theme menu open | click Theme | the menu fully drawn |
| 3 | A dock key's right-click menu | right-click a key | the menu fully drawn |
| 4 | Hide everything, and back | click Hide everything | the control dock gone; back again |
| 5 | Settings open | click Settings (cog) | the settings window fully drawn |
| 6 | Program key after its program starts / ends | click a Notepad key; then Notepad's own close box | the key's open look on; off |
| 7 | Tooltip | move onto a key and rest 4 s | delay to the tooltip, and any change while resting |
| 8 | Drag a dock (edit mode) | press its bar, move 300 px in 30 steps of 16 ms, let go | lag of the dock behind the pointer per frame, and frames where it did not move |
| 9 | Start-up | the app's own start command | ms to the first dock drawn and to all docks drawn |
| 10 | Idle | nothing, 60 s | CPU seconds and memory of each app's processes; visible changes per dock |
| 11 | Failure | kill one dock's page process; kill the host process | what shows, and whether and when it comes back (3 repeats) |
| 12 | Theme pick (the update path) | pick another theme in the Theme menu | every dock redrawn in the new theme |

Anything else found where the overlay feels better is added below the table with the same method.

### What counts as the HUD being behind

- Timed interactions: the HUD's median is more than one display frame (17 ms) above the overlay's **and** at least 8 of
  its 10 runs are above the overlay's median. Inside that, it is reported as a gap only if it is larger than the spread
  (interquartile range) of either app.
- Tooltip: any disappearance or flicker while the pointer rests, or a delay more than 17 ms longer.
- Drag: a median lag more than 17 ms longer, or more frames where the dock stood still while the pointer moved.
- Idle: more CPU seconds over 60 s (beyond the spread of 3 windows), more memory, or more visible redraws.
- Failure: a dock left blank or gone with no recovery where the overlay recovers, or a longer outage.

## 2. What changed from the plan, and why

- **Presses come 0.2 s after the pointer arrives, in both apps.** The first HUD runs pressed 0.4 s after arriving and
  the HUD acted on none of them: its tooltip redraws the dock while the button is down and the click is lost
  (finding 1). Every timed click in both apps then pressed before any tooltip. The overlay's first pass (0.4 s) is kept
  in the all-runs files; its counted runs are the 0.2 s pass.
- **"Done" is the first frame that matches the screen 1.5 s after the input** (3.5 s for program keys, 25 s for
  start-up), not "8 still frames". The HUD fades its settings window and menus in, and each step of a fade is too small
  to count as a change. The first rule stopped early (the HUD's Settings showed 99 changed pixels). Counted runs all
  use the final-frame rule. Earlier passes stay in the all-runs files.
- **The overlay needed an app dock** for the right-click and program tests. It was made through its own Docks menu
  ("Empty dock", then Notepad from its app picker) and moved to the bottom, as the HUD's Programs dock is.
- **Theme** opens a panel in the overlay and a menu in the HUD. Both are timed to fully drawn.
- **Program start** is compared at the first frame showing the key's open look (more than 1,400 pixels of the key
  different from before the press). "Done" there includes each app's own tooltip, which shows while the pointer rests
  on the key.
- **Failure**: each WebView2 page process was killed in turn (watched 12 s each), and the window host process 3 times
  (watched 25 s each).
- **The HUD's Edit, Hide/Show and theme pick were measured again on a fresh database.** The HUD's drag runs had moved
  its Notifications dock 48 px down (finding 9), so the second-pass Hide clicks missed it.
- linux-host was shared with other work: load average 1.3 to 5.7 during the runs, recorded on every run.
- Floor: a native WinForms window changed 52 to 76 ms after a hardware press (6 runs during the tool check).

## 3. Side by side

Medians with quartiles, from the counted runs (`data/*-counted.jsonl.gz`, summarised in `data/summary.json`). "Above"
is how many of the HUD's 10 runs were slower than the overlay's median.

| # | Interaction | HUD | Overlay | Above | HUD behind? |
|---|---|---|---|---|---|
| 1 | Edit on: fully drawn (first change) | 563 ms [526-588] (229) | 169 ms [159-176] (132) | 10 | yes |
| 1 | Edit off: fully drawn (first change) | 675 ms [637-700] (238) | 169 ms [160-174] (141) | 10 | yes |
| 2 | Theme opens: fully drawn (first change) | 467 ms [463-482] (324), in 3 visible steps | 213 ms [198-218] (206), in 1 step | 10 | yes |
| 3 | A dock key's right-click menu | 173 ms [168-176] | 197 ms [192-202] | 1 | no (HUD faster) |
| 4 | Hide everything | 187 ms [173-188] | 115 ms [113-118] | 10 | yes |
| 4 | Show everything again | 523 ms [511-565] | 205 ms [198-212] | 10 | yes |
| 4 | Where the Show key is after hiding | moves 155 px (x 293 to 448) | stays put | | yes |
| 5 | Settings opens: fully drawn (first change) | 555 ms [532-574] (327); first opening 1,357 ms | 230 ms [230-238]; first opening 312 ms | 10 | yes |
| 6 | Program key shows open after its press | 290 ms [287-293] | 136 ms [126-148] | 10 | yes |
| 6 | Program key shows idle after the program ends | 2,189 ms [2,172-2,205] (1,181 ms in the first pass) | 124 ms [119-127] | 10 | yes |
| 7 | Tooltip appears / changes while resting 4 s | 507 ms [501-519] / 0 | 544 ms [537-553] / 0 | | no |
| 7 | A click pressed while the tooltip appears | lost every click pressed about 0.34-0.42 s after arriving (15 of 15 on a fresh HUD; 3 of 3 at 0.38 s and 5 of 5 at 0.4 s on the first one); 1 of 6 lost at 0.2 s; 0 of 15 lost at 0.46-1.0 s | acted: 21 of 21 at every press time from 0.2 to 1.0 s | | yes |
| 8 | Drag a dock 300 px: lag behind the pointer | 47 / 45 ms (right / left) | 41 / 42 ms | | no (under 17 ms) |
| 8 | Drag: frames standing still while the pointer moved | 4.5 / 3 | 3 / 3 | | no |
| 8 | A sideways drag and back, then edit mode off | dock 48 px lower, and stays lower after a restart | dock where it was | | yes |
| 9 | Start-up to first dock / all docks | 8.7 s / 9.2 s (± 0.3 s) | 3.4 s / 3.4 s (± 0.3 s) | 10 | yes |
| 10 | Idle 60 s: CPU seconds | 0.06, 0.16, 0.14 | 0.06, 0.08, 0.08 | | no (both near zero) |
| 10 | Idle: private memory, processes | 268 MB, 11 | 532 MB, 15 | | no (HUD lighter) |
| 10 | Idle 60 s: frames where a dock visibly changed | 0 | 0 | | no |
| 11 | One page process killed | that dock turns into a dark box with a broken-page icon, no recovery in 12 s | the same | | no |
| 11 | Window host process killed | every dock gone, nothing back in 25 s (3 of 3) | every dock gone at about 1 s, all back by about 10 s on their own (3 of 3) | | yes |
| 12 | Theme pick: docks redrawn | 341 ms [301-363] | 162 ms [152-171] | 10 | yes |
| 12 | Theme pick back | 323 ms [309-371] | 166 ms [161-179] | 10 | yes |

The start-up figures carry ± 0.3 s: the start command goes through `cua sb exec`, whose round trip measured 0.6 to
1.0 s (`data/rtt.jsonl`), and the timing starts when the command is sent.

## 4. Ranked: where the overlay is better in use

Ranked by how often the owner meets it and how much it shows. Every fix size is for the HUD.

1. **Clicks that do nothing.**
   - What the owner notices: he moves onto a key, clicks just as its tooltip is about to show, and nothing happens.
   - Numbers: the HUD lost every click pressed in a band about 0.34 to 0.42 s after the pointer arrived: 15 of 15 on a
     fresh HUD, and 3 of 3 at 0.38 s and 5 of 5 at 0.4 s on the first one (at 0.42 s that one acted 3 of 3, so the
     band shifts a little). Outside it: 1 of 6 lost at 0.2 s, 0 of 15 lost at 0.46 to 1.0 s. The overlay acted on 21
     of 21 at every press time.
   - Overlay: a dock key's tooltip is the system tooltip (`btn.title`, `synapse_overlay/host/panel.html:1247-1249`), so
     the key's element is never replaced.
   - HUD: the tooltip timer redraws the whole dock (`synapse_hud/pages/hud.js:184-185` calls `redraw`, and
     `synapse_hud/pages/draw.js:1084` `replaceChildren`). The key under the held button is a new element by the
     release, so no `click` fires (`hud.js:221`).
   - Fix: show and hide the tooltip without rebuilding the dock (toggle one tooltip element, or use the system tooltip
     as the overlay does), and never redraw while a button is down. **Medium.**
2. **Edit mode is slow and arrives in stages.**
   - What the owner notices: after pressing Edit, the docks change in 4 visible steps over half a second; the overlay
     changes in 2 or 3 steps within 0.17 s.
   - Numbers: on 563 ms against 169 ms; off 675 ms against 169 ms.
   - Overlay: Edit is handled inside the window host; each page gets one `edit` call and is fitted from its reply
     (`synapse_overlay/host/host.py:1572-1580`, `884-888`).
   - HUD: the press goes to the host, which changes the view. `Host.sync` then rebuilds every shown dock's model
     (`synapse_hud/host/host.py:890-919` → `model_for` `745-770` → `synapse_hud/core/drawing.py:55`). Each page
     redraws its whole DOM, reports its size, and the host places the window afterwards (`host.py:976-1040`), dock by
     dock.
   - Fix: the update-path change already identified (per-key and per-flag messages that change one element, no full
     model rebuild). **Large.**
3. **Show everything is slow, and its key jumps.**
   - What the owner notices: after Hide everything, the Show key is no longer under the pointer, so a second click on the
     same spot does nothing. When he finds it, the docks take half a second to come back.
   - Numbers: hide 187 ms against 115 ms; show 523 ms against 205 ms; the key moves 155 px.
   - Overlay: hide and show happen inside the host (`host.py:1520-1534`). Windows are hidden and shown again with
     their pages as they were: shown cloaked, then uncloaked 60 ms later (`host.py:770-775`). The bell's dock keeps
     its keys (`host.py:557-559`).
   - HUD: hidden keys are left out of the bell dock's drawing, so the dock shrinks towards its right anchor
     (`host.py:710-717`). Showing again waits for every dock to be rebuilt, redrawn and refitted before the window is
     brought back (`host.py:1024-1031`, `synapse_hud/host/win32.py:189-192`).
   - Fix: keep the hidden keys' places (**Small**); bring windows back as they were and redraw only what changed
     (part of item 2's change, **Medium**).
4. **Settings and the Theme menu build up on screen.**
   - What the owner notices: the Theme menu appears in three visible steps, and Settings fades in late.
   - Numbers: Theme 467 ms (3 steps) against 213 ms (1 step); Settings 555 ms against 230 ms, and 1,357 ms against
     312 ms the first time.
   - Overlay: a panel is drawn by a call that returns its size, fitted in the same call, then shown cloaked and
     uncloaked (`host.py:484-521`, `770-775`). The right-click menu has its own window made in advance
     (`host.py:503`, `1680-1690`).
   - HUD: a menu is drawn inside the dock's own window. The page draws, reports its box, and the host grows the window
     (`hud.js:77-141`, `host.py:976-1040`). Until then the menu is drawn clipped, and a second draw follows for the new
     frame. The settings window is made on its first opening.
   - Fix: give menus and panels windows of their own made at start, shown once drawn. **Medium.**
5. **A program's key stays "open" after the program has closed.**
   - Numbers: 2.19 s against 0.12 s, and 1.18 s in the first pass. The HUD's delay is anywhere from 0 to 2 s plus
     about 0.2 s, depending on where its 2 s scan is.
   - Overlay: it waits on the process it started and marks the key idle as soon as it exits
     (`synapse_overlay/docks.py:886-911`). A per-key `state` message changes that one key
     (`synapse_overlay/client.py:148-150`, `panel.html:4147`).
   - HUD: it only looks every `program.scan_s` = 2 s (`host.py:562-602`, `data/seed/kinds/behaviour.json:85`), then
     rebuilds every dock.
   - Fix: wait on the process the HUD started and set `programs_now` when it exits. **Small.**
   - Its open look after a press is also slower: 290 ms against 136 ms (rescan, then a full rebuild).
6. **Start-up takes nine seconds.**
   - Numbers: first dock 8.7 s and all docks 9.2 s, against 3.4 s.
   - Overlay: it starts its service and window host without re-checking shipped records.
   - HUD: every start validates all 413 shipped records against their JSON Schemas
     (`synapse_hud/core/store.py:481` `seed_errors` → `synapse_hud/core/kinds.py:179` `check_all`, mostly
     `jsonschema` `$dynamicRef` resolution). This runs before the check that skips an unchanged seed
     (`store.py:488-490`). Measured in the VM: `build()` 5.7 to 6.8 s of the 9 s (`data/startprobe.txt`).
   - Fix: compare the seed digest first and validate only when it changed. **Small.**
7. **A theme pick redraws slowly.**
   - Numbers: 341 ms against 162 ms (back again: 323 against 166).
   - Same cause as item 2: every dock's model is rebuilt from the store, about 100 ms each for Control and Programs.
   - Fix: part of item 2's change. **Large**, shared.
8. **When the window host dies, the HUD is gone until restarted.**
   - Numbers: HUD 3 of 3 runs with nothing back in 25 s. The overlay came back by itself in about 10 s, 3 of 3.
   - Overlay: the window host is its own process, and the service starts a new one and redraws the docks it lost
     (`client.py:337-363`, `docks.py:390-396`).
   - HUD: the windows, tool server and store share one process with nothing to restart it
     (`synapse_hud/__main__.py:31-75`).
   - Fix: restart the HUD when it exits abnormally (a watchdog in `scripts/hud_service.py`, **Medium**), or split the
     window host into its own process as the overlay does (**Large**).
9. **A dock creeps down after being dragged.**
   - What the owner notices: dragging the Notifications dock sideways and back leaves it 48 px lower, and it stays there
     after a restart (`shots/hud-dock-creep-before-after-drag-after-restart.png`). The log reads "moved by 300,0;
     anchor top_right, offsets now 200,32". The overlay's docks stayed in place after 20 drags and a restart.
   - Overlay: the place it keeps is the row's own, without its edit-mode bar (`host.py:944-955`).
   - HUD: `Host.drag` adds the row's drawn shift (pushed down by the title bar when there is no room above) to the drop
     offset (`host.py:1428-1431`, `1473-1475`).
   - Fix: leave out the bar's push-down when the bar had no room above. **Small.**
10. **Hide everything itself is a little slower**: 187 ms against 115 ms. Same cause as item 3 (through the host and a
    full rebuild). Fixed with item 2.

### Where the HUD is not behind

- Right-click menu: the HUD is faster, 173 ms against 197 ms (drawn in the page, with no host round trip).
- Tooltips: both appear at about 0.5 s and both stay steady while the pointer rests (0 changes in 10 runs each). The
  only fault is the lost click (item 1).
- Dragging: lag 45 to 47 ms against 41 to 42 ms, under one frame apart, with about the same number of still frames.
- Idle: both use near-zero CPU and neither redraws visibly. The HUD uses half the memory (268 MB against 532 MB).
- A crashed page looks the same in both: a dark box, and neither recovers.

### On the lead's suspects

- Update path: confirmed. Items 2, 3, 5 (open look), 7 and 10.
- Window show and hide: confirmed for showing again (523 ms against 205 ms). The time goes on the redraw and refit
  before the window comes back, not on the cloak or off-screen move themselves.
- Tooltip handling: confirmed, as lost clicks (item 1). No flicker was measured in either app.
- Click path (`CATCH_UP_S`): not timed on its own. For clicks the host handles, the HUD's first visible change comes
  70 to 100 ms after the overlay's (hide 187 against 115; Edit's first change 229 against 132). That includes the
  raw-input match and the rebuild. The page-only right-click menu is faster in the HUD.
- 2 s program scan: confirmed (item 5).
- Process isolation: confirmed (item 8).

### What was not measured

- the owner's own PC. This is a 4-vCPU Windows Server 2022 VM at 150% with software rendering, and linux-host was
  shared with other work.
- How the HUD's host-side time splits between the raw-input wait and the rebuild (that needs probes in the HUD's
  code; black-box timing was asked for).
- A program closed outside the app: both rely on a 2 s scan then; not timed.
- The overlay's voice, lights, phones and cameras, none of which exist in the VM.

### Files

- `tools/qwatch.py` times one hardware input against QEMU's framebuffer. `tools/batch.sh`, `life.sh`, `fail.sh` and
  `pages.sh` run the interactions. `tools/hud.conf` and `ov.conf` hold each app's coordinates. `tools/app.sh` starts,
  stops and measures the apps in the guest; `tools/idle.ps1` measures idle CPU and memory in the guest.
  `tools/startprobe.py` is the VM-only start-up probe. `tools/summarise.py DIR` rebuilds `summary.json` in DIR from
  the counted runs unzipped there as `hud.jsonl` and `ov.jsonl`.
- `data/*-all-runs.jsonl.gz` is every run, including earlier passes; `data/*-counted.jsonl.gz` is the runs counted
  above. Each run has its trace: ms after the input, pixels changed from before, from the previous frame, and from the
  final frame.
- `data/click-vs-tooltip.txt` holds the press-time sweeps. The screen-judged HUD lines in it are marked as not valid:
  the HUD's Edit tooltip overlaps the watched area.
- `data/hud-host.log` is the HUD's log from the last fresh run, including the drag lines.
- `shots/`: ground-truth QEMU frames for the findings.
