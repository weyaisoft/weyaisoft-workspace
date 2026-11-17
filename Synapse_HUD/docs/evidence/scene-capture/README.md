# Scene capture in a real Windows VM (PR 284, REQ-0048)

Reviewer B's real-window proof of `scene_capture` on branch `hud/scene-capture` at `b6305faa`, on 17 November 2026,
in one VM (`synhud-scenecap-b`) forked from the stopped base `synhud-win150` with `tests/vm_host/host/fork.sh`
(150% scaling, 1280x800 device pixels). The HUD ran hidden from `pack.sh`'s build with a fresh database, started by
`fresh.sh`. The VM and its folder on linux-host were removed afterwards.

Two things differ from a plain run, both only inside the VM:

- `config.scene_capture`'s `settle_s` was 1 (the schema's largest) instead of 0.25, so a picture stays open long enough
  for step 2's mid-picture press. Every capture here used it.
- `./g.sh run pip` ran after `fresh.sh`'s unzip, as the README in `tests/vm_host` says to when requirements change:
  the base lacks `num2words`, so the HUD would not start without it.

Every call went through the HUD's own tool server inside the guest (`scene_proof.py call`, tokens issued in the guest
by `run.ps1 tokens`, never copied out). The screen captures "by another program" are Pillow's `ImageGrab` in a
separate process. The QEMU screendumps are the ground truth: they show every window whatever its affinity.

## 1. scene_capture with the docks and a tooltip showing

The cursor was put over the Settings key (1229, 50) so its tooltip showed, then:

| Step | Evidence |
|---|---|
| Docks and tooltip on screen (ground truth) | `s0-start-qemu.png` (before the hover), `w1-before.json`: `hud.control`, `hud.notifications`, `hud.programs`, `hud.test`, `hud.test.ct` and `hud.tip` shown, every window `0x11` |
| Another program's capture before | `s1-before.png`: no HUD window in it |
| `scene_capture` as `agent:alpha` | `scene_capture_reply.txt`: 200, five docks, `not_pictured: []`, `kept_out_again: true` |
| The picture | `scene_capture.png`: all five docks and the Settings tooltip ("Opens Settings, or closes it when it is open") |
| Another program's capture straight after | `s2-after.png`: no HUD window in it |
| Affinity read back after | `w2-after.json`: `0x11` for all eight HUD windows (ask surface, menu and tooltip included) |
| No black box | `compare.json`: over each shown window's rectangle, `s1-before` against `s2-after` differ by a mean of 0.0, with the same brightness (the desktop or ClickTarget behind, never black) |

The tooltip (`hud.tip`) and `hud.test.ct` are layered (click-through), yet both were let into the picture and read
`0x11` afterwards: on this Windows build a window kept out before it is layered can still have its affinity changed
after (see 3).

## 2. Review A's check for 0c57e9f3: a dock asks to become click-through mid-picture

1. Edit mode on, through the Edit key's own behaviour (`act` on `hud.control.edit` as the owner's token).
2. `ct2.json` and `ct2_label.json` created as the owner: a click-through dock made while edit mode is on, so its window is
   not layered (`m3-windows.json`: `hud.test.ct2` shown, `0x11`, `layered: false`).
3. `scene_proof.py midpicture hud.test.ct2`: `scene_capture` on one thread; as soon as the dock read `0x0` (let in), Edit
   was pressed again (edit mode off, so the dock asks to become click-through); its window polled every 10 ms.

`m5-midpicture.json`, seconds from the picture's start:

| t | affinity | layered | transparent | what happened |
|---|---|---|---|---|
| 0.000 | 0x11 | no | no | before the lift |
| 0.016 | 0x0 | no | no | let in; Edit pressed at 0.016 (result `edit: false`) |
| 1.063 | 0x11 | no | no | kept out again: the click-through waited the whole picture |
| 1.094 | 0x11 | yes | yes | made click-through at the redraw after the restore |

The picture returned at 1.110 s with `kept_out_again: true` and `not_pictured: []`
(`m5-scene_capture-midpicture.png` shows `hud.test.ct2`). Afterwards `m6-windows-after.json` reads `hud.test.ct2`
`0x11`, layered and transparent; another program's capture `m7-later.png` has no HUD window, while the QEMU screendump
`m11-ground-truth-qemu.png` shows the dock on screen.

## 3. Does Windows refuse a layered window's affinity change?

0c57e9f3 rests on the spike's finding (`docs/evidence/vm-and-window-spikes.md`: error 8 when affinity is set after
layering). `layer_probe.py` (`layer_probe.txt`) tried it on two plain windows of one process: one kept out, let in,
layered, then kept out again; one layered first, then kept out. Every call returned 1 and read back as set, the second
one too, so the probe did not reproduce the spike's refusal and cannot say when Windows refuses. The HUD's own layered
windows in step 1 point the same way. The deferral in 0c57e9f3 (and B's follow-up for a late restore) is therefore a
guard for a refusal not seen on this build, and costs only a held click-through for the length of a picture.

## Files

`scene_proof.py` (the guest tool: windows, hover, grab, call, compare, midpicture), `layer_probe.py`, `ct2.json`,
`ct2_label.json`, and the pictures and readbacks named above.
