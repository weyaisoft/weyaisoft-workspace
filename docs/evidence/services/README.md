# Services button: VM proof against the overlay's pseudocode

Checked step by step against [docs/reference/overlay-buttons/services.md](../../reference/overlay-buttons/services.md),
its shared menu-panel mechanics in [docks.md](../../reference/overlay-buttons/docks.md) ("Menu panel") and
[overlay-buttons-by-overlay-thread.md](../../reference/overlay-buttons-by-overlay-thread.md) Part 3 and Part 5.

Where: a disk fork (`synhud-services`) of the base VM `synhud-win150` on linux-host: Windows at 150% with text size
110, the build of `feat/services` (commit `58e75a80` for shots 17 to 22, `bdf05ff6` before it; the later commit only
changed where a tall dock's own menu opens and how long words wrap). Every click is a hardware click through QEMU's USB
tablet (`tests/vm_host/host/qclick.py`), so it counts as the owner's own; every picture is a QEMU screendump (what is
really on the screen). The fork was removed afterwards.

Test services (VM only, `tests/vm_host/services/make.py`, added to the build's seed after `pack.sh`): harmless Python
one-liners in the fork's own venv on loopback ports. `demo` listens at once; `slow` listens after 8 s; `broken` exits
with code 3; `mute` never listens (its start wait set to 10 s); `outside` has a program, but a copy was started by hand
in the guest (`outside.py`), so it answers without Synapse; `manual` names no program.

## Steps

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 1 | Key: id services, label Services, icon service, no hotkey, tooltip | Pass | 02 (tooltip "Services") |
| 2 | Click opens its own panel; second press shuts it | Pass | 02, 03; host.log `pressed hud.control.services: done` each time |
| 3 | The panel's x shuts it; shut until the key is pressed again | Pass | 04; host.log `hud.services: shut by its x` |
| 4 | Other menus stay as they are | Pass | 16: the Docks menu opens beside it; the panel stays |
| 5 | Placement: the overlay's menu offset from the control corner (4 x 32 px past the panel region), clamped to the work area | Pass | 02: right edge 144 page px from the screen's right; this fork's work area is only 533 page px tall, so the panel is pushed up to fit |
| 6 | Size: panel-width 420, height fits its content up to 640 | Pass | 02 (645 device px = 430 page px wide with its border) |
| 7 | Framed: title, padlock, ..., x; moved by its title bar and resized by its corner without edit mode; his place kept | Pass | 16 (dragged, no edit mode), 21 (resized, scrolls), 18 (place kept after a restart), 22 (Reset) |
| 8 | ... menu: Opacity, Clicks pass through, Reset | Pass | 19 |
| 9 | Open menus are live state: a restart starts with the panel shut | Pass | 17 |
| 10 | One line per service record, under a "Services" heading | Pass | 02 |
| 11 | No program: "Not run by Synapse", no controls | Pass | 02 (`manual`) |
| 12 | Status: Enabled or Disabled, then stopped, starting, running, failed, running (not started by Synapse) | Pass | 02, 06, 07, 08 |
| 13 | " (pid N)" while Synapse holds it starting or running | Pass | 05, 06 |
| 14 | ": reason" (ended with exit code N; not answering after N s) | Pass | 06 (`broken`: exit code 3), 07 (`mute`: not answering after 10 s) |
| 15 | Running elsewhere, enabled, no stop tool: "to disable it, first stop it where it runs (it has no stop tool)", no controls | Pass | 08 |
| 16 | Controls: Enable when not enabled; Disable and Restart when enabled and stoppable; none while one runs | Pass | 02, 05, 08; none-while-doing in `Runner.offered` |
| 17 | "stopping" / "starting" shown while an approved Disable or Restart runs | Built, not seen | Each stop here took under a second, too quick to catch on screen |
| 18 | Status line cut to the row status limit | Pass | 160 characters (`status_max`, a field) |
| 19 | No rows: "No services yet. Add one in Settings, Services." | Built, not seen | The VM had rows; the words are the list record's `empty` field |
| 20 | Drawn again whenever a service's state changes | Pass | 06 to 07 with no click |
| 21 | Enable acts at once (no ask): enabled set, started unless it already answers | Pass | 05; 08 (`outside` already answered: no second copy started, see process list below) |
| 22 | Disable and Restart ask first on the trusted surface (Approve / Refuse), saying how it will be stopped | Pass | 09, 11, 20 ("by ending the process tree it started, pid N"); "with its stop tool T" in `test_a_stop_tool_stops_it_before_any_process_tree_is_ended` |
| 23 | Refuse (Deny): nothing happens | Pass | 10; host.log `refused by the owner's click`, `the owner's run cancelled` |
| 24 | Approve: Disable clears enabled and stops it | Pass | 13; pid 6232 gone |
| 25 | Approve: Restart stops it, waits for it to end, starts it again | Pass | 12: pid 5096 gone, now pid 6232 |
| 26 | Checked again on Approve; a refusal then reaches the owner | Pass | 14, 15: two Disable asks for `slow`; the second, approved after the first, shows "Not done: slow: Disable is not offered now" on the panel |
| 27 | A click on a line that changed since it was drawn: "the list changed; try again" | Pass (unit) | `PanelClicks` test; not made to happen by hand in the VM |
| 28 | A control not offered now: "<name>: <act> is not offered now" | Pass | 15; `PanelClicks` test |
| 29 | Ask expiry (600 s): nothing happens | Built, not waited out | The permission engine ends the ask at `ask_timeout_s` (600); the run stays waiting and is never resumed |
| 30 | Start: hidden, own process group, no shell; starting until its manual's host and port answer | Pass | Process list: every service process has no window (`window 0`), a child of the HUD |
| 31 | Not answering within the start wait: failed, process kept so it can be stopped | Pass | 07; `mute` (pid 4196) still alive, then ended by the clean stop |
| 32 | Stop: stop tool, else the process tree Synapse started (taskkill /T, forced after the wait); never another process | Pass | Process lists below; `outside` (not Synapse's) was never touched |
| 33 | A service Synapse holds no process for is checked every 5 s | Pass | 02: `outside` shown running before any click |
| 34 | At start-up every enabled service not answering is started; at a clean stop each one Synapse started is stopped | Pass | `svc stop`: `mute`'s tree gone, `outside` alive; `svc start` on the same database: `mute` and `broken` started again, `outside` left as running elsewhere (18) |
| 35 | Stored: enabled on the service record, kept across restarts; process handles and states in memory only | Pass | 18 |
| 36 | Agents: services_list, and service_request asking first for Enable, Disable and Restart | Not built | See below |
| 37 | enabled read-only in Settings | Not built here | The Settings window is feat/settings; the field is described on the service kind |
| 38 | A stop tool that asks for a grant | Not built | The HUD's tool.run has no "needs approval" reply to answer |
| 39 | Don't copy: refusals that never reach the owner | Pass | 15 and step 27: every refusal shows at the top of the list until his next click there |

Process lists (guest, `tests/vm_host/services/procs.ps1`):

- After Restart and Disable of `demo`: `5096 gone`, `6232 gone`; `1820` (`slow`) and `4196` (`mute`) alive with
  window 0, children of the HUD (pythonw `-m synapse_hud`); `4804` (`outside`) alive, started by hand.
- After `hud_service.py stop`: `4196 gone`, `4804 alive` (not Synapse's).
- After `hud_service.py start` on the same database: a new `mute` process (6860), child of the new HUD process.

## Not built, and why

- Agents' `services_list` and `service_request` (step 36): agent tools are tool records plus a capability in
  `synapse_hud/service/tools.py`; this brief is the Services button. An agent cannot enable, disable or restart a
  service yet: the panel's behaviours take the service from the owner's click on a line, which an agent's `act` has not.
- The Settings window's read-only `enabled` (step 37) belongs to feat/settings.
- A stop tool asking for a grant (step 38): the overlay's services answer "needs approval" and get a grant; the HUD's
  tool.run has no such reply.

## Differences from the overlay

- The status line is not limited to plain ASCII: that limit came from the overlay's cog status line; the HUD draws any
  text.
- The trusted surface's heading for these asks reads "Synapse asks for your approval" (the list record's `ask_title`)
  and its buttons are the HUD's own Approve and Refuse (the overlay says Deny).
- The panel's ... menu opens under its title bar when it fits neither below nor above the panel.

## Seen and fixed during the run

- The controls' icons did not reach the page (Enable showed as a clipped word, the panel scrolled sideways): fixed in
  `bdf05ff6`.
- The ... menu squeezed into a thin strip above the tall panel, and the Restart ask's program line ran past its box:
  fixed in `58e75a80` (19, 20).
- The test services' listeners never accepted connections, so after many answer checks their backlog filled and
  `outside` read as stopped; the test listeners now accept and close each check.
