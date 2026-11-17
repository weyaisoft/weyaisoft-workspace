# Program key flash (issue 179) and the rest of the speed gap

Branch `hud/program-flash-and-speed`, cut from main b8970bfd (its Synapse_HUD is the same as at 643b5451, PR 254's
merge).

## Part 1: the Programs dock blanking after a program key press (issue 179)

**It no longer happens on main.** Its cause was the tooltip being drawn inside the dock's own window. 0318b713 (PR 193,
review/click-under-tooltip) moved tooltips into a window of their own, and since then no press has blanked the dock.
No code change was needed.

### How it was checked

One fork of `synhud-win150` (`synhud-flash`, linux-host), 150% scaling. `tools/qframes.py` presses a program key with a
hardware click on QEMU's tablet, moves the pointer away, then dumps QEMU's own framebuffer for 1.2 s, about every
4.3 ms. Every dump whose region differs from the one before is saved. A frame counts as the dock gone when fewer than
half the pixels of a box on the dock's background, between two keys, match that box before the press.
`tools/flash.sh` runs N presses and ends the program in the guest between presses. Each build went in with `fresh.sh`
(a fresh database). The detector was checked both ways: it found the flash on the old builds (below), confirmed by
eye in the saved frames, and found none on main.

A first region, the dock and 8 px around it, also flagged a frame where a tooltip covered the dock box (`mdd3np-6`,
51 ms). Every flagged frame was then looked at. The runs from `tdd3np` on use a taller region (420,420 to 860,712),
which takes in the tooltip above the key.

### Results

| Build | Presses | Frames with the dock gone | Notes |
|---|---|---|---|
| 3763a17a (the audit's commit) | Notepad 5 | 3 presses: 33.6, 440.2, 439.6 and 443.8 ms | the dock gone, ClickTarget or Notepad behind it |
| dd38e56d (main, update-path merged) | Notepad 6, then 8 | 1 of 6 (438.2 ms); 2 of 8 (445.0, 447.2 ms) | the 8 with the taller region |
| adaadc13 (main just before 0318b713) | Notepad 10 | 3 of 10 (451.7 and 469.5, 34.6, 443.8 ms) | |
| 91b8e264 (main with 0318b713) | Notepad 10 | none | |
| ec0e7936, 1ee3d6f6 | Notepad 6 each | none | |
| main b8970bfd | Notepad 20, Paint 10 | none | 274 to 297 dumps per press, 4.1 to 4.6 ms apart |

`shots/flash-before-0318b713.png` holds three presses on adaadc13 and dd38e56d, every changed frame in order. At
461.7 ms the "Notepad, open" tooltip is drawn where the dock was. At 469.5 ms it sits above the key and the dock row is
missing. At 482.3 ms the dock is back under it. The missing dock lasts one dump to about 30 ms.
`shots/no-flash-main.png` holds one Notepad and one Paint press on main.

### Cause

Before 0318b713 a key's tooltip was drawn in the dock's own window: showing one grew the window and redrew the page
(the README of `../click-under-tooltip`). In the flash frames the key's tooltip ("Notepad", or "Notepad, open" once
the program has started) shows or moves at that moment, about 35 ms or about 440 ms after the press, and in the same
frame the dock's row is not drawn. Why the page's row was missing in that one frame of the old window was not traced:
the code that drew it is gone. 0318b713 put tooltips in a window of their own, which "never moves, grows
or redraws a dock's window", and the blank frame went with it.

### Tests

Already on main from 0318b713, run by name and fail-fast on this branch:

```
.venv/Scripts/python.exe -m unittest -f -q tests.test_host.AsksAndEdit.test_a_tooltip_shows_without_drawing_the_dock_again_or_changing_its_box tests.test_host.AsksAndEdit.test_a_tooltip_showing_is_said_again_when_its_key_changes_state tests.test_host.AsksAndEdit.test_a_tooltip_shows_in_its_own_window_beside_its_key_and_the_dock_window_never_moves
Ran 3 tests ... OK
```

No new regression test was added: main does not have the fault, so a test that fails on main cannot be written.

### Seen on the way (for triage)

- In the VM, pressing Notepad's key also shows the T3 Code key as open (`shots/no-flash-main.png`, first key from
  53 ms). T3 Code is not installed in the guest. Not traced.

## Part 2: the rest of the speed gap from PR 254

**Not closed. Both of PR 254's ideas were tried and dropped: neither made Edit, the program key or Hide everything
faster, measured from the screen.** No code change is kept.

### How it was measured

The same fork as part 1, with the speed-gaps tools (`../speed-gaps/tools/cmp.sh`, `ov.sh`, `paintpos.sh`,
`trace.sh` and the project's `updatepath.sh` and `qtime.py`), the rows the speed-gaps README used. `cmp.sh` runs the
apps one at a time in interleaved rounds, each from a fresh database, so linux-host's load falls on all of them alike.
`tools/table.py` gives the medians. The stage probe of PR 254 (`../speed-gaps/tools/probe.patch`) no longer applies
to main, so it was redone as text edits (`tools/probe.py`), applied only to the copy packed for the VM. It adds the
page's own clock at the start and end of its draw, so the gap between the host handing the script over and the
host hearing "drawn" splits into its parts. `tools/stages.py` gives the medians of the Edit "on" presses, the first
press after a fresh start left out (its edit-mode frame is new, so it is drawn twice).

linux-host was shared and busy throughout: its 1-minute load average was 2 to 8 for the A run, 4 to 13 for the B run
and 3 to 7 for the last run (`runs/*.load`).

### The ideas

| Idea | What was built | Patch |
|---|---|---|
| A | Each dock's parts (the JSON the page is sent) made on the loop thread as the sync hands the dock its model, and used for the "same model?" check, so the window thread only picks the parts that changed | `tools/idea-a.patch` |
| B | One hand-off to the UI thread for every window's script: a script that comes while another is being handed over waits for the next hand-off, which starts all those waiting in one Invoke | `tools/idea-b.patch` |
| B2 | The literal form of B: each dock's script made during the sync and all of them handed to the UI thread in one BeginInvoke at the end of the sync; a window's own thread waits for those before its next script | `tools/idea-b2.patch` |

A+B is both A and B.

### Stage probe, Edit, the Programs dock

ms from the hardware press, medians of 9 presses (`runs/probe-*.log`):

| Stage | main | A | B | A+B | B2 |
|---|---|---|---|---|---|
| The sync starts | 13.4 | 7.2 | 13.2 | 9.7 | 13.7 |
| Programs' model handed over | 24.3 | 19.4 | 23.5 | 26.8 | 28.1 |
| The last dock's model handed over | 26.8 | 24.4 | 26.4 | 30.1 | 32.1 |
| Programs' script handed over | 32.5 | 23.3 | 26.7 | 31.1 | (with the last, 32.1) |
| The page starts drawing | 39.5 | 33.2 | 61.7 | 46.6 | 44.1 |
| The page has drawn | 42.9 | 36.2 | 63.8 | 49.9 | 46.0 |
| The host hears "drawn" | 58.6 | 50.9 | 71.4 | 61.7 | 62.7 |
| The window is placed | 64.7 | 56.2 | 74.9 | 69.2 | 67.2 |
| Edit, first change on screen (10 presses) | 86 | 77 | 83.5 | 93 | 100 |

- A starts Programs' script 3.9 ms after its model, against 8.2 ms on main: the one stage it was meant to shorten.
  Its other stages moved by the run's own spread (its sync started 6 ms earlier, which A does not touch).
- B made the page start later. Likely, not traced: each further hand-off waits for the one before to come back to its thread first,
  where main's five Invokes were all queued at once.
- B2 starts every page about 12 ms after the last dock's model, as main does.

### From the screen

Medians in ms with the range; Edit and Hide everything are the first change, the program key is the settled figure.

A against main, 2 rounds of 5 (`runs/cmpa-*`):

| Interaction | main | A |
|---|---|---|
| Edit | 82.5 [60-121] | 77 [66-132] |
| Program key, Paint at its default place | 66.5 [47-90] | 67.5 [51-101] |
| Program key, Paint kept clear | 65 [47-72] | 65 [50-86] |
| Hide everything | 52 [49-58] | 54 [49-75] |

A's Edit rounds were 86 then 69 against main's 80 then 86: within the rounds' own spread.

main, B, A+B and B2, 3 rounds of 4 (`runs/cmpc-*`, main against A+B and B2) and 2 rounds of 5 (`runs/cmpb-*`, at a
load of 4 to 13, with B and the overlay):

| Interaction | main | A+B | B2 | main (cmpb) | B (cmpb) | A+B (cmpb) | overlay (cmpb) |
|---|---|---|---|---|---|---|---|
| Edit | 86 [81-131] | 87.5 [65-121] | 88 [68-104] | 104.5 [73-160] | 98 [74-275] | 91 [80-205] | 77.5 [35-96] |
| Program key, Paint at its default place | 66 [49-99] | 66.5 [47-113] | 66 [48-83] | 90 [65-152] | 75.5 [51-106] | 64 [50-68] | not valid |
| Program key, Paint kept clear | 66.5 [51-98] | 65 [47-69] | 67.5 [58-82] | 65.5 [48-191] | 66 [49-151] | 65.5 [48-86] | not valid |
| Hide everything | 53 [50-70] | 55 [45-88] | 55.5 [49-100] | 57.5 [50-97] | 54 [42-87] | 54 [50-118] | 36 [33-57] |

In the busier `cmpb` run A+B's program key came out at 65 and 63 against main's 93 and 87. In `cmpc`, with the load
steadier and the three builds interleaved in three rounds, A+B was 67, 57 and 69.5 against main's 65.5, 65 and 68.5.
That is load, not A+B.

The overlay's program rows are not valid in this fork: most repeats settle at 2 ms, the key's own look with no open
look after it, so `qtime` saw no change from Paint starting. PR 254's overlay figures for those rows (66 and 66.5 ms)
came from its own fork, `synhud-speed`.

### The measured gap

Against the overlay in the same fork and run (`cmpb`, load 4 to 13): Edit 104.5 against 77.5, Hide everything 57.5
against 36. On main the Programs dock's Edit time goes (probe, main column above):

| From | To | ms |
|---|---|---|
| The press | the loop wakes and the sync starts | 13.4 |
| The sync starts | Programs' model handed over (the view, then each dock's model in turn; Programs is third of five) | 10.9 |
| Model handed over | its window thread hands the script to the UI thread | 8.2 |
| Script handed over | the page starts drawing | 7.0 |
| The page starts drawing | the page has drawn | 3.4 |
| The page has drawn | the host hears "drawn" (WebMessageReceived on the shared UI thread, then the page message's own thread) | 15.7 |
| The host hears "drawn" | the window is placed | 6.1 |
| The window is placed | the screen changes (`qtime`, first change) | about 21 |

The two ideas touched the third and fourth rows (15 ms between them). The largest single parts left are the return
path from the page to the host (15.7 ms), the wait before the sync starts (13.4 ms) and the screen after placing
(about 21 ms, which the overlay pays too). None of these was tried here.

### Tests

None added or changed: no code is kept.

### Not checked

- The live HUD on the owner's PC.
- The overlay's program key rows in this fork (above).
- Synapse_Overlay's newer commits.
