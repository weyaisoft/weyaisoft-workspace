# Update path: HUD before, HUD after, Synapse_Overlay, on the same clicks

## Plan (written before the run)

Question: after the change on `feat/update-path`, does the HUD answer a click as fast as Synapse_Overlay on the same
click, and does every behaviour those clicks prove still hold?

Machine: one disk fork of `synhud-win150` on linux-host (Windows Server 2022, 150% scaling, text size 110), made with
the project's scripts (`pack.sh`, `fork.sh`, `fresh.sh`). The three programs run one at a time in that same VM, each
from a fresh database or runtime folder:

1. HUD before: `main` at 2959cc43.
2. HUD after: `feat/update-path` (the commit named in the results).
3. Synapse_Overlay as it is (D:\Projects\Synapse_Overlay at its HEAD, packed with `git archive`), started as its
   README says (`scripts/overlay_service.py start`), with its own requirements installed in the guest. Nothing that
   touches devices: the VM has no lights, phones, cameras or adb devices, and nothing is configured to reach any.

Measure: press to screen change, black-box. `tests/vm_host/host/qtime.py` sends a hardware click on QEMU's USB tablet
(as `qclick.py`), moves the pointer straight off to a resting point, and dumps QEMU's own framebuffer over and over
for 2.5 s. `first_ms` is the time to the first dump in which a watched region differs from the dump taken before the
click; the region is where the click's effect shows and never the pressed key itself (its hover look is not the
effect). For the program key the region is the key and the figure is `final_ms` (the first dump that matches the
settled screen), as the effect is on the key. Each time is when its dump returned, so it can be up to one dump spacing
late; the spacing is reported. The same tool, regions picked the same way, for all three programs.

Interactions, 10 repeats each, the screen put back between repeats:

| Row | Click | Effect watched | Put back by |
|---|---|---|---|
| Edit | Edit on the control dock | edit-mode title bars on the docks | Edit again |
| Theme menu | Theme on the control dock | the Theme menu (HUD) or Theme panel (overlay) | Theme again |
| Dock key menu | right-click a program key on the Programs dock | its right-click menu | a click on the desktop |
| Hide everything | Hide everything | the control dock going | the same key (Show everything) |
| Settings | the cog | the Settings window | the cog again |
| Program open | a program key (Paint) | the key's open look once Paint runs | Paint ended in the guest, key idle again |

Result: a table of the median `first_ms` (and `final_ms` for the program key) per interaction for HUD before, HUD after
and the overlay, with each run's raw lines kept in `runs/`.

No-regression rows, on HUD after, each with a QEMU screendump: Edit on and off with a hardware drag of a dock in edit
mode (`dockclick.sh`'s rows) and an in-guest injected click ignored; the Theme menu opens and a picked theme is put in
use; a program key's right-click menu idle and open (program-buttons rows 2 and 3) and its Close warning; Hide
everything hides and Show everything brings every dock back; Settings opens, keeps its scroll across a redraw and saves
a change; a program started from its key shows open and the open key's menu offers Bring to front; a still pointer on
a key shows its tooltip once without it coming and going; the host log has a press-to-drawn line per press.

The fork is removed at the end (`cua sb rm -f`), and its folder on linux-host.

## Results

Run on 16 November 2026 in the fork `synhud-upath` of `synhud-win150`. HUD before is `main` 2959cc43; HUD after is
`feat/update-path` 43dbfdf5; the overlay is Synapse_Overlay at its HEAD. Rows and watched regions are in
`rows-hud.tsv` and `rows-overlay.tsv` (the overlay's keys sit in other places, so its regions are its own); each run's
raw lines are in `runs/`. Dump spacing was 4 to 5 ms in every run, and no repeat missed (every one saw its change).

Median ms from press to the watched change, 10 repeats each, range in brackets:

| Interaction | HUD before | HUD after | Overlay |
|---|---|---|---|
| Edit (first change) | 1338 [1234-1666] | 185 [151-219] | 74 [48-104] |
| Theme menu | 549 [462-681] | 129 [102-172] | 128 [114-197] |
| Dock key right-click menu | 77 [59-90] | 68 [33-92] | 113 [105-129] |
| Hide everything | 147 [136-185] | 69 [55-85] | 37 [23-38] |
| Settings | 911 [849-1218] | 108 [94-306] | 150 [133-255] |
| Program key open (settled, `final_ms`) | 891 [819-1244] | 206 [160-484] | 73 [53-101] |

For the program key the first change (2 to 3 ms) is the key's own pressed look, so the settled figure is the one that
counts. No row is slower after than before. The HUD after still trails the overlay on Edit, Hide everything and the
program key, matches it on the Theme menu, and is ahead on the dock key's menu and Settings.

What is left in those three gaps, from the host log of the regression run: an Edit press redraws all five docks (edit
mode changes each one), and the host's press-to-drawn lines put them at 156 to 250 ms after the press, the control dock
at 156 to 188 ms. The overlay does Edit and Hide everything in its own host without its service. For the program key
the HUD shows open once Paint has a window the owner can see (`Behaviours.states`), and `host.watch_programs` says the
overlay marks it open on start; that the window wait is the gap is a reading of the code, not measured.

`runs/hud-after-0f0cc5b1.jsonl` is the first after-run, on 0f0cc5b1, and is superseded. It found a regression: Settings
opened at [0,0,1280,740], covering the screen, so its Settings and program rows put nothing back and read the same
every repeat. The cause: the page's morph wrote the new inline style with `setAttribute("style")`, WebView2's style
object stayed stale, and the page's later `style.setProperty` wrote the old 1100 px width back. 43dbfdf5 copies style
through `style.cssText`; `tests.test_host.AsksAndEdit.test_the_page_keeps_every_element_that_did_not_change` fails on
the old draw.js. After it, host.log shows Settings at [18, 96, 1244, 626].

The raw-input wait (`CATCH_UP_S`, 0.25 s): the host logs "the click waited N ms for its raw input" whenever a release
was not already seen. Across the HUD after timing run and the regression run there were no such lines, so no press
waited on it here.

### No-regression rows (HUD after, 43dbfdf5)

`tests/vm_host/host/updatepath_rows.sh synhud-upath r`, hardware input through QEMU, a screendump per step; the ones
kept are in `shots/`.

| Row | Result | Evidence |
|---|---|---|
| An in-guest injected click on Edit runs nothing | holds | host.log "press ignored: not the owner's own mouse click"; `r-01` |
| Edit on and off by hardware | holds | title bars on, then off; `r-02` |
| Theme opens its menu; a picked theme is put in use | holds | `r-04`; "chose hud.control.theme.menu.aurora: done" |
| Paint's right-click menu while idle | holds | Program: Start, Move to dock, Show as |
| Paint started from its key shows open; its menu offers Bring to front, Close, Restart; Close warns | holds | "pressed hud.programs.paint: running"; `r-08`, `r-09` |
| Hide everything, then Show everything | holds | only the Show key, then every dock back; `r-11` |
| Settings opens, a change saves, scroll kept across a redraw | holds | "setting.dock_shows set: saved"; `r-14`; `r-16` keeps the Attention scroll after Edit redraws |
| A still pointer on a key: its tooltip shows once and stays | holds | the same tooltip in three dumps 1 s apart; no "drawn N times" line in that row; `r-17-tip-c` |
| Edit mode: a hardware drag of Programs moves it and writes it back | holds | "moved by -200,-100; anchor bottom, offsets now -133,-91"; `r-18` |
| A press-to-drawn line per dock per press | holds | e.g. "hud.control: drawn 156 ms after the owner's press on hud.control" |

The fork `synhud-upath` and its folder on linux-host were removed after the run.

## Dock sizes and Hide everything, HUD after against the overlay

Asked for after the timing run, from what the owner saw on his PC. A second fork `synhud-upath2` of `synhud-win150` (150%,
text size 110). HUD after is `feat/update-path` at 57c29ab6 (product code as 43dbfdf5). The overlay is
Synapse_Overlay at 4323ca0, fresh, with its defaults. One program ran at a time. `tests/vm_host/host/hiderows.sh` ran
the same steps on each: at rest, then Hide everything, Show everything, Hide, Show by hardware click. After every step
there is a QEMU screendump and every visible python window's rect in device px (a per-monitor-DPI-aware probe calling
GetWindowRect), and after each press the pointer rests on the key for 2.5 s so its tooltip shows.
`shots/hide-hud-vs-overlay.png` puts the two side by side, step by step.

### Dock sizes, device px at 150%

| Dock | HUD after | Overlay |
|---|---|---|
| Control | 494,18 768x66 | 494,18 768x66 |
| Bell (Hide everything, Mute, bell) | 260,18 222x66 | 260,18 222x66 |
| Programs (Paint, ...) | 490,638 300x66 | no such dock in a fresh overlay |
| Readout strip (Windows, Agents, CPU, RAM, VRAM, Attention) | not in the HUD's seed | 537,662 731x66 |

In this VM, fresh, the HUD's docks are the same size as the overlay's. The overlay's Control size comes from its
region scaled by the monitor DPI (`synapse_overlay/host/host.py:298-306`, `dock_row`). The difference the owner saw came
after a live change from 175% to 150%, and that was not reproduced here. The VM's 1280x800 screen offers at most 125%
live, and its 150% is a system DPI that only applies after a reboot (`tests/vm_host/ps/run.ps1:139-145`), so a live
175% to 150% change cannot be made in it.

### Hide everything, each press

| Press | HUD after | Overlay | Overlay source |
|---|---|---|---|
| At rest | bell dock 222x66: Hide everything, Mute, bell | the same | |
| 1 Hide everything | every other dock goes; **only the key stays**, its dock shrunk to 66x66 and moved right to 416,18 so the dock's right edge (482) stays put | every other dock goes; **the whole bell dock stays** at 260,18 222x66, with Hide everything now Show everything, plus Mute and the bell | `host/host.py:1612-1613` (the key calls `toggle_all(bell_stays=True)`), `host/host.py:721` (the bell's dock is not hidden while `bell_stays`), `host/panel.html:4065-4070` (only the hide key changes, to Show everything with the show icon) |
| 2 Show everything | every dock back, same places and sizes | the same | |
| 3, 4 | the same as 1 and 2 | the same as 1 and 2 | |
| The key's look | the eye icon, then the open-eye icon while hidden; an accent-coloured ring after a press | the same icons; a white ring after a press | no `.it:focus` rule in `host/panel.html` (`.it` is styled at 107 and 226), so it is WebView2's default focus ring |
| Tooltip | the HUD's own: a title ("Hide everything" / "Show everything"), a key chip `Ctrl+Alt+H`, and a line ("Hides everything but this key; press again to show it all." / "Shows every dock again."), below the key (`shots/hide-hud-tooltips.png`) | the system tooltip, one line: "Hide everything (Ctrl+Alt+Backspace)" / "Show everything (Ctrl+Alt+Backspace)" | `host/panel.html:1247-1249` (`btn.title`), `dock_keys.py:74-77` (label plus its hotkey), `hotkeys.py:14` (hide is `Ctrl+Alt+Backspace`) |
| How a hidden dock goes | cloaked and moved to -32000,-32000 (`synapse_hud/host/win32.py:180-186`, kept that way on purpose: SW_HIDE left a black box in captures) | `ShowWindow(SW_HIDE)` (`host/host.py:780`) | not visible either way |

The HUD's "only this key stays" comes from its data. The key's behaviour record
`data/seed/scene/hud.notifications.hide.press.json` keeps `["hud.notifications.hide"]`, and the button's own states
and tooltip words are in `data/seed/scene/hud.notifications.hide.json`. Keeping the dock `hud.notifications` instead
would keep the whole dock (`Behaviours.hide_everything`: "a dock in keep stays whole"). Not changed here: it is not
part of the update path.

Not exercised: the hotkey. In the overlay, Ctrl+Alt+Backspace hides the bell's dock too (`host/host.py:1506-1510`).
