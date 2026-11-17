# Speed gaps: Edit and the program key against Synapse_Overlay

Branch `hud/speed-gaps`. The goal: make Edit (first change) and the program key (settled) as fast as Synapse_Overlay
or faster, measured the way [../update-path/final/README.md](../update-path/final/README.md) measured them, with
nothing that works today broken. That README had the HUD at 181.5 ms for Edit against the overlay's 76.5 ms, and at
209 ms for the program key against 63.5 ms.

## Where it ran

The project's own scripts: `tests/vm_host/host/fork.sh` forked `synhud-speed` from the base `synhud-win150` on
linux-host. The base's backing chain was checked whole before forking. The fork runs QEMU's emulated std VGA with no GPU
passthrough and no virgl. Builds were packed with `tests/vm_host/pack.sh`. Synapse_Overlay at
`D:/Projects/Synapse_Overlay` (4323ca0) was packed with `git archive` and run only in the fork (`tools/ov.sh`). One
program ran at a time.

Timing is `tests/vm_host/host/updatepath.sh` with `qtime.py`: a hardware click on QEMU's tablet, then QEMU's
framebuffer dumped about every 4 ms until the watched region changes. The rows are the README's (Edit at 604,50, region
500,597 to 780,632 for the HUD; 560,622 to 880,655 for the overlay). `tools/cmp.sh` (and `tools/final.sh` before it)
runs main, the branch and the overlay one after another, in rounds, so linux-host's load falls on all three alike.
linux-host's load average before each row is in the `.load` files.

### The program key: where Paint's own window opens

Programs is filled at first start with the guest's most used apps (`dock.fill_most_used`), so Paint's key moves from
one fresh start to another. `cmp.sh` reads its place from host.log's fill line (x = 523 + (index + 1) × 77.5; 678,670
in every run here). Paint's own window opens at its default place, 137,80 to 1140,708, which lies behind the Programs
dock. Before main's 53518f24 that dock was see-through, so the HUD's settled figure included Paint's own window
drawing: about 100 to 120 ms of it in the pre-merge run below. The overlay's Paint key at 33,32 is clear of that
window. Each run therefore has two program rows:

- `program`: Paint at its default place, as the earlier README measured it.
- `program-clear`: Paint's `WindowPlacement` set to 560,110 to 1270,560 (`tools/paintpos.sh`), clear of every key, so
  only the app's own change is timed. This is the like-for-like row.

## The causes, measured

A stage-timing probe (`tools/probe.patch`, never pushed) logged, from the owner's raw press, each stage of the host and
the page. It ran on main and again after each fix, in the same fork. Its lines are in `runs/probe*.jsonl`,
`runs/fix*.jsonl` and `runs/pm-*`.

Edit, on main:

1. Every dock's whole model was built again for a change of edit mode, 10 to 38 ms each, one dock after another. Edit
   mode and a key's state change only the menus.
2. A dock whose edit-mode title bar changes its frame was drawn, placed, then drawn again in its new frame: a second
   round trip through the page, about 40 ms.
3. Each sync read every dock's settings cascade from SQLite again, about 10 ms.
4. A press set off the program scan (psutil) at once, and it held the GIL while the docks were drawn.
5. Every page message (each dock's `drawn` among them) got pywebview's reply, a script run through the one UI thread
   every window shares, which held up the next dock's drawing.

The program key, from the probe's host.log lines on main (those logs were not kept): Popen takes 10 to 30 ms, the
redraw 15 to 37 ms, and the page's repaint about 40 ms. On the pre-merge builds the settled figure at Paint's default
place was set by Paint's own window appearing behind the dock (above). An earlier note said the window wait was the
gap. It is not: `Programs.states` marks a key open while its run is starting.

## The fixes

| Commit | What changed | Regression test |
|---|---|---|
| 3140f180 | Edit mode and a key's state build only the menus again over a kept base model (`drawing.base`, `with_menus`, `MENU_READS`); the output is byte-identical to the old model | `tests.test_drawing.Drawing.test_edit_mode_or_a_buttons_state_builds_only_the_menus_over_the_kept_base` |
| 2a9e7a2c | A node's menu is kept per edit mode and state | the same test, extended |
| 6133b66a | A frame the page laid out before is drawn once: the host works out the frame from the kept layout (`laid_frame`, `_lay`) | `tests.test_host.AsksAndEdit.test_a_new_frame_is_drawn_once_when_the_page_laid_out_the_same_model_before` |
| 30543416 | The window host reads each dock's settings once per committed write (`Tree(store, memo="generation")`) | `tests.test_tree.Engine.test_a_generation_memo_reads_once_per_committed_write_and_never_gives_an_old_value` |
| 054bd79b, 868d34ff | A press's look at the programs waits until its drawing is drawn by the pages (`Dirty.idle`) | `tests.test_host.DirtyFlag.test_idle_only_once_the_drawing_asked_for_is_drawn_by_the_pages` |
| 4cecdf87, 2176b573 | The HUD's pages (hud.js, tip.js and main's new menu.js) post page messages with no reply id; the host hands each to its window's Api with no reply, in order | `tests.test_host.Patch.test_a_hud_page_message_goes_straight_to_its_window_with_no_reply` |
| 84183e27 | The no-regression rows find Paint and Show everything where today's main puts them | (test script) |

No timing or limit was added. Nothing is special-cased for Edit or the program key, and no look or behaviour was cut.

Probe medians for Edit, first change, in this fork as the fixes went in (4 to 10 presses each, so read them as a
trend): main 174.5 and 166 (`probe`, `probe2`); menus only 141.5 and 127 (`fix1probe`, `fix1b`); frame drawn once 115
(`fix2`); settings memo and the scan waiting 95.5 (`fix3`); the scan waiting for the pages too 87 (`fix4`); menus kept
99 (`fix5`); no reply 87.5 (`fix6`).

## The table

One fork (`synhud-speed`), one app at a time. Each app and row ran 2 rounds of 5 repeats, interleaved
(`tools/cmp.sh`). The figures are the median ms from press to the watched change over the 10 repeats, with the range
in brackets. For Edit and Hide everything that is the first change. For the program key it is the settled figure
(`final_ms`): the HUD's first change there (2 to 3 ms) is only the key's own pressed look. No repeat missed. linux-host's
1-minute load average before each row was between 1.3 and 4.9 (`runs/cmp.load`, `runs/hide.load`), with three
exceptions, all branch rounds: the second program rounds at 6.9 and 6.6, and the second Hide everything round at 9.75.

Builds:

- main: `origin/main` 1ee3d6f6. Its Synapse_HUD is the same as at 78d55a40.
- branch: 2176b573, with main merged in.
- overlay: Synapse_Overlay 4323ca0, the commit the earlier README measured (its HEAD is now 885a329; not measured).

Raw lines: `runs/cmp-*.jsonl`, `runs/hide-*.jsonl`.

| Interaction | main | branch | overlay |
|---|---|---|---|
| Edit (first change) | 164.5 [148-179] | 77.5 [68-119] | 66.5 [48-97] |
| Program key, settled, Paint at its default place | 95.5 [81-134] | 73.5 [48-133] | 66 [47-99] |
| Program key, settled, Paint kept clear | 103.5 [89-126] | 67 [65-68] | 66.5 [51-83] |
| Hide everything (first change) | 74 [67-115] | 51.5 [42-69] | 35 [22-54] |

Round by round:

- Edit: the branch took 79 then 70 ms, the overlay 68 then 65 ms.
- Program key with Paint kept clear: the branch took 67 then 67 ms, the overlay 62 then 69 ms.

The branch is not at or below the overlay:

- Edit is 11 ms behind on the median.
- The program key is level with Paint kept clear (0.5 ms behind), and 7.5 ms behind with Paint at its default place.
- Hide everything moved from 74 to 51.5 ms with these fixes, and is 16.5 ms behind the overlay's 35. Hide redraws
  every dock, so it takes the same per-dock path as Edit.

Main's program key no longer pays for Paint's window drawing behind the dock, as it did in the earlier README (209 ms
there, 95.5 here). Main's 53518f24 made a dock at 100% opacity solid, and the shots show the Programs dock solid over
Paint. That is the likely reason; I did not trace it further.

### Before main was merged in

The same run before the merge: the branch at 4cecdf87 against main at f35dad2c, with the overlay (`tools/final.sh`,
`runs/premerge/`). On those builds Programs was still see-through over Paint.

| Interaction | main (f35dad2c) | branch (4cecdf87) | overlay |
|---|---|---|---|
| Edit (first change) | 193.5 [161-240] | 84.5 [68-153] | 76 [51-105] |
| Program key, settled, Paint at its default place | 203 [149-226] | 180.5 [143-296] | 68 [51-88] |
| Program key, settled, Paint kept clear | 104 [85-124] | 58.5 [46-106] | 59.5 [51-83] |

## What is left of the Edit gap

I ran the stage probe on the merged build: 10 presses, 84.5 ms first change with the probe in (`runs/pm-host.log`,
`runs/pm-edit.jsonl`). It times the Programs dock, which is where the Edit row's region sits, from the hardware press:

| Stage | median ms [range] |
|---|---|
| The page's press message reaches the host | 5.5 [3-28] |
| The press is handled and the sync starts (the view takes 3 ms to build) | 15 [11-49] |
| Programs' model is handed to its window (`present`) | 23 [15-54] |
| Programs' window thread starts the page script (`run_js`) | 30 [22-56] |
| Programs' page reports it has drawn (its own drawing takes 2 ms) | 58 [54-104] |
| The window is placed | 62 [56-130] |
| The screen changes (qtime, first change) | 84.5 |

Three places take the time:

- About 7 ms between handing Programs its model and its window thread starting. All five docks' window threads start
  at once, and each builds its JSON payload under the GIL.
- About 28 ms between the script starting and the page reporting it has drawn, although the page's own drawing takes
  2 ms. The rest is the one UI thread all windows share (pywebview's Invoke) and WebView2's script round trip, taken
  for each dock in turn.
- The last ~25 ms, from the page's report to the screen changing, while WebView2 and the desktop put the frame on
  screen. The overlay pays this floor too.

I tried a 1 ms GIL switch interval (`sys.setswitchinterval`) and dropped it. It made no difference: 82 and 81 ms
against 80 and 87 without (`runs/sw-*`), so the GIL's 5 ms hand-over is not what holds Edit back.

## No-regression rows (branch 2176b573)

`tests/vm_host/host/updatepath_rows.sh synhud-speed nr` ran on a fresh start of the merged build, with Paint at its
default place and its key at 678,670 (`runs/nr.out`, `runs/nr-host.log`, shots in `shots/`). The same rows ran on main
(`runs/nrmain.out`, `runs/nrmain-host.log`). Every shot the two runs share is pixel-identical between main and the
branch except the taskbar clock (PIL difference box within 1138,750 to 1149,763 in each).

| Row | Result | Evidence |
|---|---|---|
| An in-guest injected click on Edit runs nothing | holds | "hud.control: press ignored: not the owner's own mouse click on this dock" |
| Edit on and off by hardware | holds | title bars on, then off; `nr-02`, `nr-03` |
| Theme opens its menu; a picked theme is put in use | holds | `nr-04`, `nr-05`; "chose hud.control.theme.menu.aurora for hud.control.theme: done" |
| Paint's right-click menu while idle | holds | Program: Start; Button: Move to dock, Show as; `nr-06` |
| Paint started from its key shows open; its menu offers Bring to front, Close, Restart; Close warns | holds | "pressed hud.programs.paint: running"; `nr-08` (Open chip), `nr-09` ("Close Paint?") |
| Hide everything, then Show everything | holds | only the Show key, then every dock back; `nr-11`, `nr-12` |
| Settings opens, a change saves, scroll kept across a redraw | holds | "setting.dock_shows set: saved" (`nr-14`, Icons only); `nr-16` keeps the Attention scroll after Edit redraws |
| A still pointer on a key: its tooltip shows once and stays | holds | the three shots 1 s apart were pixel-identical (`nr-17-tip-c` kept); no "drawn N times" line in that row |
| Edit mode: a hardware drag of Programs moves it and writes it back | holds | "moved by -200,-100; anchor bottom, offsets now -133,-91"; `nr-18`, `nr-19` |
| A press-to-drawn line per dock per press | holds | e.g. "hud.programs: drawn 141 ms after the owner's press on hud.control" |

When Settings first opens, it logs "drawn 6 times in 2 s (6 models from the host, 0 redraws of its own); last change:
view.frame". Main logs the same line, so it does not come from this branch. It is listed for triage; I did not trace
it.

## Tests

By name and fail-fast, on the merged branch:

- The regression tests in the fixes table. Each one fails without its fix; the no-reply test also fails on main's
  menu.js.
- main's menu and tooltip window tests:
  - `tests.test_host.AsksAndEdit.test_a_dock_page_loaded_afresh_takes_away_its_tooltip_and_menu`
  - `test_a_tooltip_or_menu_showing_is_said_again_when_the_theme_changes`
  - `test_a_menu_opening_never_draws_its_dock_again_or_changes_its_box`
  - `test_a_menu_shows_in_its_own_window_and_only_owner_real_click_there_chooses`
- The 16 placement, drag, hide, Patch and DirtyFlag tests that go through `fit` and `present`.
- The 11 tests in `tests/test_timings_settings.py`, which read settings through the Tree this branch changed.

## Not checked

- The live HUD on the owner's PC: everything here ran in the VM.
- A screen at another scale, and two monitors.
- The Theme menu, the dock key's menu and Settings were not timed again on the merged build; the earlier figures for
  the pre-merge branch are in `runs/branch-*.jsonl` and `runs/main.jsonl`.
- Synapse_Overlay's newer commits.

## Other raw lines kept

All rows run earlier, one app at a time, on the pre-merge builds (`tools/rows-hud-now.tsv`, `tools/rows-ov.tsv`,
`tools/rowsrun.sh`):

- `runs/main.jsonl`, `runs/branch-*.jsonl` and `runs/overlay-*.jsonl`, with their `.load` files.
- `runs/main-hidebroken.jsonl`: main's first try with `../update-path/rows-hud.tsv`. Its Hide everything put-back
  (448,50) is stale for today's main: it hit the bell, and the program row after it missed all 10. `rows-hud-now.tsv`
  puts it back at 292,50. In the same run the dock-key menu row, which comes before Hide, missed 9 of 10.
- `runs/main-dm.jsonl` (5 repeats) and `runs/main-tdm.jsonl` (3 and 3): that menu row run again with no misses, as in
  `runs/main.jsonl`. The 9 misses were not traced.
- `runs/branch-dockmenu.jsonl` is not valid. Its region (737 to 1117) took in the pointer's resting point, 1100,500.

## Recommendation for the rest of the gap

Each of the following is a hypothesis to measure, not a measured fix:

- Build each dock's payload on the loop thread as the sync goes, so a window thread only hands a ready string to the
  UI thread.
- Hand every dock's script to the UI thread in one Invoke rather than one each.

The probe above gives the stage each one should shorten.
