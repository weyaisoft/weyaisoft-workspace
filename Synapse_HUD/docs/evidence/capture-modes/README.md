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

## Review A loop 5: the fixes since the first proof (head 56f56536)

Where: a fork (`synhud-cmodes5`) of `synhud-win150`, this branch at 56f56536 (round 4's `seen` fix and loop 5's
re-read before a session or All delete), the HUD hidden from `scripts/hud_service.py`, every click a hardware click
through QEMU's USB tablet (`tests/vm_host/host/step.sh`, `qclick.py`; the wheel through `qclick.py --wheel`), every
picture a QEMU screendump. The kept items came from a stand-in keeping service, `tests/vm_host/services/keptsvc.py`
(its service record has Keeps items on; it holds made-up items in memory, captures nothing and keeps nothing real),
started hidden with `pythonw` in the fork. Its `/control` sets a reply delay and adds an item, as a running capture
would. A reload the owner did not click: Refresh with a 22 s reply delay, then the Delete armed while the list loads, then
an item added; the list that comes back has it. The fork and its folder were removed afterwards.

| # | Step | Result | Evidence |
|---|---|---|---|
| 12 | Kept items lists the stand-in's items by session (All, Session s2 and its items) | Pass | 12-kept-stand-in-list.png |
| 13 | (1) Delete session s2 armed while a Refresh loads ("Click again to confirm") | Pass | 13-session-armed-while-loading.png |
| 14 | k6 kept in s2; the reload finishes with no click: s2 has 4 items and its Delete is no longer armed | Pass | 14-session-reload-disarmed.png; stand-in `kept_list: [... 'k6']` |
| 15 | The next click on Delete session only arms it; no `kept_delete` reaches the service | Pass | 15-session-next-click-arms-only.png; stand-in log has no delete |
| 16 | Loop 5's fix: with it armed, k7 kept in s2 and no reload; the confirm click reads the list again, sends no delete, says "the list changed; try again" and shows 5 items, disarmed | Pass | 16-session-stale-confirm-refused.png; stand-in `kept_list` at 00:07:51, no `kept_delete` |
| 17 | (2) Delete all armed while a Refresh loads | Pass | 17-all-armed-while-loading.png |
| 18 | k8 kept in s1; the reload finishes: 8 items, Delete all no longer armed | Pass | 18-all-reload-disarmed.png |
| 19 | The next click on Delete all only arms it; no `kept_delete` | Pass | 19-all-next-click-arms-only.png |
| 20 | (3) Delete on Review notes (k3) armed while a Refresh loads | Pass | 20-item-armed.png |
| 21 | k9 kept in a newer session s3; the reload puts s3 above and k3 moves down; scrolled there, k3's Delete is still armed | Pass | 21-item-still-armed-after-reload.png |
| 22 | Its second click deletes k3 only | Pass | 22-item-second-click-deleted-only-it.png; stand-in `kept_delete scope item ids ['k3']: deleted ['k3']` |
| 23 | (4) The override turned on through its ask (Approve, hardware click): its warning shows | Pass | 23-override-on-warning.png; log `override on: its standing warning shown` |
| 24 | The eye key (Hide everything): every other dock and Settings hide; the override warning and the eye key stay | Pass | 24-hide-everything-warning-stays.png; log `pressed hud.notifications.hide: done` |
| 25 | Eye key again, then the override switched off in Settings: the warning goes | Pass | 25-override-off-warning-gone.png; log `override off: its standing warning shut` |
| 26 | (5) Note-taker + Screen made (Screen on, Approve), then its Delete asks | Pass | 26-mode-delete-asks.png |
| 27 | A comment record put under that mode in the fork's database (a VM-only script) so the store refuses the delete; Approve: the top of Settings says "Not saved: Note-taker + Screen is still there after the delete: mode.note-taker-screen still holds other nodes", Off is active and the mode is still listed | Pass | 27-mode-still-there-notice.png; log `ask-d7c4cd4a2730235f: approved by the owner's click` |

Log lines (the HUD's `runtime/host.log` and the stand-in's log): log-lines-review-a5.txt. A first try at step 1 used a
40 s reply delay, past utcp-http's 30 s call limit, so that reload failed ("no answer in time", shown on the All line
in 13 to 15) instead of finishing; the steps above used 22 s.
