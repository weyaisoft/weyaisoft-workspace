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

## 2. Results

(filled after the runs)
