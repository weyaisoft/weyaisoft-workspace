# Settings, Cameras rows and a camera's rename: VM proof (hud/camera-rename)

Checked against [cameras.md section 5](../../reference/overlay-buttons/cameras.md). Every step was a real click or
typing; both programs were run in the same VM, one at a time.

## How it was taken

- One Windows VM, `synhud-camrename`, forked from the stopped base `synhud-win150` with `tests/vm_host/host/fork.sh`:
  1280x800 at 150% with Windows' text size 110%. Removed afterwards with its folder on linux-host.
- HUD: this branch at `0e1d0263`, packed with `tests/vm_host/pack.sh`, fresh database, started with
  `scripts/hud_service.py start` (the base lacked `num2words`, so `g.sh run pip` ran first).
- Overlay: `D:\Projects\Synapse_Overlay` at `885a329`, packed with `git archive` with no change to any file, its own
  `.venv` from its `requirements.txt`, started and stopped with its own `scripts/overlay_service.py`.
- The VM has no camera. Both programs got the same two test webcams, "VM Test Camera" and "VM Second Camera", in the
  VM only: the HUD through `tests/vm_host/cameras/vmcamera.py` (as in `docs/evidence/cameras/`), the overlay through
  `tests/vm_host/cameras/vmcamera_overlay.py`, which adds them to its real finder's list and nothing else. Everything
  above the finder (the list, the merge, the Settings rows and their checks) is each program's own code.
- Pictures are QEMU screendumps. Every click and key was hardware input through QEMU's tablet and keyboard
  (`qclick.py`, `qtype.py`), which both programs count as the owner's own.
- `host.log` is the HUD's log from the run (no token lines). The HUD wrote no `cameras.log` (it writes one only on a
  finding error).

## Steps

| # | Step | HUD | Overlay | Pictures |
|---|---|---|---|---|
| 1 | Settings, Cameras: one row per camera, Connected under each, Edit and Remove on each, Add under the list, the group's help | Pass | Same | [rows](rows-hud-left-overlay-right.png); `raw/hud-04-cameras.png`, `raw/ov-04-cameras.png` |
| 2 | Edit: a form with Name only (the other fields are read-only) | Pass | Same | [edit-form](edit-form-hud-left-overlay-right.png) |
| 3 | Name typed as the other camera's: refused, nothing changed | Pass: "vm second camera" (case only) refused, "Not saved: Cameras: two rows are named vm second camera" | "VM Second Camera" (exact) refused with the same words | [refusal](refusal-hud-left-overlay-right.png) |
| 4 | Case-only clash | Refused (step 3) | Accepted: the first camera became "vm second camera" | `raw/ov-08-case-only.png` |
| 5 | Rename to "Desk Cam" by clicking the field, Ctrl+A, typing and the check icon | Pass | Same | [renamed](renamed-hud-left-overlay-right.png); `raw/hud-09-typed.png` |
| 6 | The Cameras panel says the new name at once: its line, "Showing Desk Cam", its device said apart ("Webcam, VM Test Camera") | Pass | Same | [cameras-panel](cameras-panel-hud-left-overlay-right.png) |
| 7 | Its window opened from the panel is titled with the new name; the row says "Connected, window open, camera on" | Pass | Not taken | `raw/hud-12-window.png`, `raw/hud-14-edit3.png` |
| 8 | Renamed again ("Front Door") while its window is open: the window's title, the panel's line and Automatic's line follow without reopening | Pass | Not taken | `raw/hud-15-renamed2.png`, `raw/hud-16-window-title.png`, `raw/hud-17-window-only.png` |
| 9 | The finding (every 5 s) and a HUD restart keep the name | Pass: "Front Door" after `hud_service.py stop` and `start` | Not taken | `raw/hud-18-after-restart.png` |
| 10 | A camera unplugged: its row says Disconnected | Pass | Not taken | `raw/hud-20-disconnected.png` |

`host.log` has `setting.cameras edit: refused: Cameras: two rows are named vm second camera` and
`setting.cameras edit: saved` for steps 3 and 5.

## What differs, and why

- In this run (0e1d0263) the HUD refused a case-only clash and the overlay accepted it (steps 3 and 4). Review A of PR
  300 put the HUD back to the overlay's rule afterwards (only an exact match is refused; a case-only difference is
  accepted), so the HUD column of steps 3 and 4 is that earlier build's, not this branch's; the unit test
  `SettingsRenameTests.test_a_name_another_camera_has_is_refused_only_when_it_matches_exactly` proves the rule now.
  Not rerun in a VM. Recorded in cameras.md section 5.
- A row's Edit and Remove sit beside its name in the HUD and at the row's right in the overlay; the overlay's refusal
  is red text, the HUD's a notice box. Both are how each program draws every list in Settings, not this change.

## Not exercised in the VM

- Remove on a camera row and Add on the list (unit tests: `test_removing_a_row_ends_its_window_and_the_next_finding_brings_it_back_by_its_devices_name`; Add's refusal measured in the unit run, cameras.md section 5).
- The empty, too long, edge-space and control-character refusals, a read-only field sent, a row that changed since it
  was drawn, a finding racing a rename, and agents (unit tests in `tests/test_cameras.py` `SettingsRenameTests`).
- The screens' camera tab and TV panel (no phone or TV in the VM): they read the row's name each time
  (`Cameras.screen_view`), unchanged by this branch.
