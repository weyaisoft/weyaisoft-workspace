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
