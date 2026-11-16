# Audit fixes 1: program key state, start-up, dock creep

Items 5, 6 and 9 of `docs/evidence/overlay-better/README.md`, fixed on `feat/audit-fixes-1` and measured the way that audit
measured them: black-box, hardware input through QEMU, the screen read from QEMU's own framebuffer, its `qwatch.py`,
`batch.sh` and `life.sh` unchanged apart from the VM's name.

## Method and what differed from the audit

- **VM.** `synhud-win150` could not be forked: its bottom disk layer
  (`<vm-storage>/vmm/qemu/_layers/synhud-win150-18e857419ba5f59f.qcow2` on linux-host) is missing, so every fork fails
  with "Could not open backing file", and so does `fleet_vm.py fork`. It was left as it is. A VM of my own,
  `synhud-af1`, was built the long way with `bake.sh`'s own steps up to its `info` check (`tools/mk.sh`: Windows Server
  2022, 4 vCPUs, 8 GB, WebView2, Python 3.12, 150% scaling, text size 110), then the fork steps (`minconsoles`,
  `target`, `notepad`, `layout`, `fg`, `dpi`). Same set-up as the audit's `synhud-ob`, but not the same disk. It has
  been removed.
- **Same-VM baseline.** Because the VM and linux-host's load (2.1 to 7.3 during these runs) differ from the audit's,
  main at `3763a17a` was measured in the same VM as well, with the same steps. The audit's own figures are given too.
- **Builds.** Each one was packed with `git archive` (no VM-only test docks) and put in with `fresh.sh` (a fresh
  database).
- **The Programs dock's order changes from one fresh start to the next** (the Start menu's order): Notepad was the
  third key in some starts and the fourth in others. Before each counted batch the order was read from the HUD's log
  (`hud.programs.fill: done`) and `PROG`/`PROG_REG` set to Notepad's key (`tools/hud.conf`: the audit's, plus this).
  Notepad also opened at the top left here, so `NP_TITLE` (the click that brings it to the front before Alt+F4) is
  `170 99`. One trial before that sent Alt+F4 to the desktop; it was dismissed and not counted.
- **Item 5 open look.** The audit's rule for a program's open look (the first frame where more than 1,400 px of the
  key differ from before the press) catches a one-frame flash: about 300 ms after the press the whole Programs dock
  disappears for one frame (`shots/prog-press-frames.png`, the 305 ms frame shows the window behind). That flash is in
  the audit's main-branch traces too (`overlay-better/data/hud-counted.jsonl.gz`), so the audit's 290 ms was the flash,
  not the open look. Both are given: the audit's rule, and the first frame from which the key holds the change for
  150 ms (`tools/openlook.py`), which matches the filled key in the frames. Applied to the audit's own data that rule
  gives 576 ms for the HUD and 136 ms for the overlay (the overlay's is the same under both rules).

## Side by side

Medians with quartiles; 10 runs each for item 5, 3 for item 6.

| Item | Measure | Audit HUD (main) | Main, this VM | Branch, this VM | Overlay (audit) |
|---|---|---|---|---|---|
| 5 | Program closed (its own Alt+F4) to the key's open look gone | 2,189 ms [2,172-2,205] | 2,459 ms [2,436-2,470] | **356 ms** [349-371] | 124 ms [119-127] |
| 5 | Press to the key's open look, held 150 ms | 576 ms [548-583] | 849 ms [825-894] | **414 ms** [403-425] | 136 ms [126-148] |
| 5 | Press to the first change over 1,400 px (the audit's rule: the flash) | 290 ms [287-293] | 290 ms [284-296] | 299 ms [290-302] | 136 ms [126-148] |
| 6 | Start to the first dock drawn | 8.7 s | 11.0, 11.9, 12.0 s | **2.23, 2.25, 2.28 s** | 3.4 s |
| 6 | Start to every dock drawn | 9.2 s | 12.0, 12.6, 12.8 s | **3.04, 3.14, 3.55 s** | 3.4 s |
| 9 | Notifications dragged 300 px sideways and back in edit mode, edit off | 48 px lower | 48 px lower (y 18 to 66) | **unchanged** (y 18, 3 drags and back) | unchanged |
| 9 | The same after restarting the app | still 48 px lower | still 48 px lower | **unchanged** (`[260, 18, 222, 66]`) | unchanged |

Start-up figures carry the audit's ± 0.3 s (the start command goes through `cua sb exec`). Load averages for each start
are in the data files.

## Each item

### 5. A program's key after its program starts and ends

- Cause (measured, `synapse_hud/host/host.py`): the host learnt of a start or an end only from its `program.scan_s`
  (2 s) look at every process, then rebuilt every dock in turn. Timing probes in a VM-only copy of the build showed the
  end reported at once once the first fix was in, and then Notifications 60-250 ms, Control 330-930 ms and Programs
  140-320 ms rebuilt one after another, Programs last.
- Fix 1 (`300a43a1`): `program.start` already waits on the process it started and reports its pid as it starts and
  its exit code as it ends. The host listens to those reports (`Host.program_run`, Behaviours' events) and sets that
  button's state at once, as the overlay marks its key on start and when `proc.wait()` returns
  (`docs/reference/overlay-buttons/program-slot.md`). A look at the processes follows at once (another copy with a
  window shows open again); a look begun before the report is dropped. Closed look 2,459 to 838 ms in this VM.
- Fix 2 (`6796270c`): a state-only change redraws only the docks holding the changed keys (`Dirty.set(docks)`); every
  other change still redraws every dock. Closed look 838 to 356 ms; open look 849 to 414 ms.
- Still behind the overlay: about 230 ms on the closed look and 280 ms on the open look. What is left is the Programs
  dock's own model rebuild (140-320 ms in the probes) and the page drawing its whole dock again, plus the host's click
  path for the press (the audit's item 2 measured that at 70-100 ms over the overlay). The overlay sends one per-key
  `state` message and the page changes that key only. That is the update-path change of audit item 2 (per-key messages,
  no model rebuild), being done on `final/update-path`, which owns `host.py`'s sync, `drawing.py` and `pages`.
- The overlay shows a "done" look on its key when the program ends (`docks.py:910`, `panel.html:4150-4167`); the HUD
  goes back to its plain look. Not changed: not part of the audit's item.

### 6. Start-up

- Cause (measured locally with cProfile on a second load of a fresh store): `Store.load_seed` ran `seed_errors` over
  all shipped records (`jsonschema`, mostly `$dynamicRef` resolution) before it read the seed digest and found the set
  unchanged; on a second load all of `load_seed`'s time was in `seed_errors`.
- Fix (`92284c9f`): the digest is read first; the same set returns at once, as it already did after the check. A
  changed set is still checked whole before any of it is loaded, and refused it leaves nothing (the transaction rolls
  back). The digest is written only after a load passed every check, so the store refuses what it refused before; code
  changes to the validator are covered by `tests.test_store.StoreAndKinds.test_shipped_records_validate`.
- Result: first dock 2.25 s against the overlay's 3.4 s; every dock 3.0-3.5 s against 3.4 s.

### 9. A dock creeping down after a drag

- Cause (`Host.drag`): with no room above for its edit-mode title bar, a dock's row is drawn under the bar, pushed
  down; the drag kept the row as drawn, so every drag added the push-down to the saved place. Two earlier commits
  (`5679f24c`, `3010b6a2`) did this on purpose, citing the overlay's `kept()`; the overlay's code does the opposite
  (`docs/reference/overlay-buttons/edit.md`: with no room above, `oy` is 0 and the place kept is the window's top plus
  the drag).
- Fix (`ee066f7b`): the row's place is its own place when the bar had no room above (the window's top is the row's
  own); the two tests that pinned the old rule now expect the overlay's place.
- Result: `shots/notifications-drag-main-vs-branch.png`: main ends 48 px lower and stays there after a restart; the
  branch stays at `[260, 18, 222, 66]` after three drags and back, with edit mode off and after a restart (log: offsets
  `0,0` each time; main's `0,32`).
- A consequence of following the overlay: a dock dragged down from the top of the screen in edit mode now moves up by
  the bar's height once the bar has room above it (the overlay's behaviour); it did not before. Not measured in the VM.

## the owner's store

A read-only copy of `D:\Projects\Synapse_HUD\runtime\hud.db` (SQLite backup API, `mode=ro`, into the session scratch
folder, an empty scratch assets folder) loaded with the branch: `load_seed` updated 4, kept 1 (his own record with a
shipped id), left 452 unchanged, removed none, `kept_whole` empty; `check()` empty. A second `load_seed` on the same
copy and a third after reopening it refused nothing and changed nothing, the same as the first. The copy was deleted.

## Found on the way (not fixed here)

- About 300 ms after a program key's press the whole Programs dock disappears for one frame (main and branch;
  `shots/prog-press-frames.png`).
- `synhud-win150` on linux-host cannot be forked (its bottom disk layer is missing, see Method).

## Files

- `data/prog-after.jsonl.gz`, `data/prog-main.jsonl.gz`: item 5 runs (branch, main) with each frame's trace.
- `data/startup-after.jsonl.gz`, `data/startup-main.jsonl.gz`: item 6 runs.
- `shots/notifications-drag-main-vs-branch.png`: item 9, QEMU frames before, after the drags and after a restart.
- `shots/prog-press-frames.png`: the Notepad key's frames after a press (the flash at 305 ms, the open look at 424 ms).
- `tools/hud.conf`: the coordinates used (the audit's plus Notepad's key and title); `tools/item9.sh`: the drag and
  restart check; `tools/progstat.py`, `tools/openlook.py`: the item 5 and 6 figures; `tools/mk.sh`: the VM build.
