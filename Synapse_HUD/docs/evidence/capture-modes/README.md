# Evidence: capture modes, the override and kept items (REQ-0046, hud/capture-modes)

Where: a disk fork (`synhud-modes`) of the base VM `synhud-win150` on linux-host: Windows at 150% with text size 110,
this branch's build (commit `d56adb2a` plus the drawing fix that collects a live list's icons, pushed into the guest
before these shots). The HUD ran hidden from `scripts/hud_service.py`. Every click below is a hardware click through
QEMU's USB tablet (`tests/vm_host/host/qclick.py`), so it counts as the owner's own; every picture is a QEMU screendump.
Agent reads are `mode_active` through `tests/vm_host/agent.py` as `agent:alpha`. Times in the log lines are the VM's own
clock. The fork was removed afterwards.

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | Settings opened by the cog: Modes and captures is the first group; Off (active, locked) and Note-taker (locked, Use, Hide); a switch per capture | Pass | 01-settings-modes.png |
| 2 | Use on Note-taker: it is active with Mic and PC audio on | Pass | 02-use-note-taker.png |
| 3 | Mic (listed) switched off: applies at once, no ask; `mode_active` says captures_on ["pc_audio"], version 2 | Pass | 03-mic-off-at-once.png |
| 4 | Screen (not listed) switched on: the trusted surface asks, naming Screen, the new mode's name and what it keeps | Pass | 04-screen-on-asks.png; log `ask ... on the surface: owner capability:mode.ask on hud.modes` |
| 5 | Approve (hardware click): Note-taker + Screen made and active with PC audio and Screen on; Note-taker unchanged; the new mode has Lock, Delete and Rename | Pass | 05-approved-copy-active.png; log `approved by the owner's click`, `the owner's run done`; `mode_active` mode.note-taker-screen, captures_on ["pc_audio","screen"], version 3 |
| 6 | Kept items group: the override switch and "No service keeps items" | Pass | 06-kept-items.png |
| 7 | Override switched on: asks first | Pass | 07-override-asks.png |
| 8 | Approve: the override is on, its standing warning shows above the other windows, the row says when it went on; `mode_active` override_on true, version 4 | Pass | 08-override-warning.png; log `override on: its standing warning shown` |
| 9 | The warning's x (hardware click): the override is off; `mode_active` override_on false, version 5 | Pass | 09-warning-closed-off.png; log `override off: the owner closed its warning` |
| 10 | Delete on Note-taker + Screen: asks, naming the mode, that it is not locked, that Synapse switches to Off first and that kept items stay | Pass | 10-delete-asks.png |
| 11 | Approve: the mode is gone and Off is active; `mode_active` mode.off, version 6 | Pass | 11-deleted-off-active.png |

Log lines from the VM's `runtime/host.log`: host-log-lines.txt.

Not exercised in the VM: Rename, Lock and Unlock, Hide and Show, a refused mode, kept items from a real keeping
service (no service in the base VM keeps items), and `mode_request` from an agent; each is covered by the named tests
in `tests/test_modes.py`. No real capture was turned on anywhere: the HUD only keeps the mode; capturing services are
not part of this build.
