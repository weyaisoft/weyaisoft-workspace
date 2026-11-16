# Stack monitor after merging main: with Services, one service state (final/stack-monitor)

Where: a disk fork (`synhud-monfinal`) of the base VM `synhud-win150` on linux-host: Windows at 150% with text size
110, 1280 x 800, a fresh database, the build of `final/stack-monitor` at fadc6cee packed by `tests/vm_host/pack.sh`
plus two VM-only service records from `run/services.py`: `runs` (enabled, so Synapse starts it at start-up; it listens
on 127.0.0.1:8771) and `rests` (says how to run it, disabled, so stopped). `vmtest` is the VM seed's service nothing
runs or answers for (port 9). Every click is a hardware click through QEMU's USB tablet (`qclick.py`, through
`../run/cs.sh`); every picture is a QEMU screendump. `host.log` is the HUD's log for the run (VM clock). The fork and
its folder were removed afterwards.

What changed in the merge: the Services panel's records, runner and page controls from main sit beside the stack
monitor's; both panels (and Settings) use main's one opened-panel mechanism (`show.when opened`, the open capability's
`mode toggle`, `frame.moves_any_time`). Service state has one source: `services_run.Runner.health` gives a service's
state, the state shown while a Disable or Restart is under way, its reason and its pid; the Services panel's lines and
the monitor's `synapse.services` reader both read it for a service Synapse runs, and only a service Synapse does not
run keeps the monitor's port answer. A runner change makes the monitor read that source again at once
(`Sampler.due`), so the Services tab follows the panel.

| # | Row | Result | Evidence |
|---|---|---|---|
| 1 | The Stack monitor key opens the panel, on Overview, with live numbers (Agents 1 live, Services 2 of 4 up, CPU, RAM, Disk C:) | Pass | 01; log `pressed hud.control.monitor: done`, `hud.monitor: shown at [0, 96, 630, 626]` |
| 2 | Agents tab: alpha, token issued 21:08, live | Pass | 02 |
| 3 | Services tab: Synapse ok, runs running "enabled, pid 692", vmtest down "not answering on port 9", rests stopped "disabled" | Pass | 03 |
| 4 | Resources tab: This PC, Drives, GPUs; the numbers change on the next read (CPU 17% then 10%, up 1 min then 2 min) | Pass | 04, 05 |
| 5 | The Services panel agrees: runs "Enabled, running (pid 692)", rests "Disabled, stopped", vmtest "Not run by Synapse" (the monitor's port answer: down) | Pass | 06 |
| 6 | Enable rests on the panel: both say running with the same pid, 7860 (panel "Enabled, running (pid 7860)", tab "enabled, pid 7860") | Pass | 07; log `hud.services: enable rests: done` |
| 7 | Settings, Services and Stack monitor open together, each in its place: Settings under Control [18, 96, 1244, 626], Services stepped in under Control [425, 288, 645, 315], the monitor at its grid place [0, 96, 630, 626] | Pass | 08; log lines `shown at` for each |
| 8 | The key's second press shuts the monitor (Services stays open) | Pass | 09; log `pressed hud.control.monitor: done` |
| 9 | After a restart (`svc stop`, `svc start`) the monitor is shut | Pass | 10 |
| 10 | The key then opens it on Overview (Services had been chosen before); Services 3 of 4 up, as both enabled services were started again | Pass | 11; log `hud.monitor: shown at [0, 96, 630, 626]` |

Not checked here: Disable and Restart on the panel while the monitor shows (their asks and runs were proven on
`final/services`; the monitor reads the same `Runner.health`, and `tests/test_services_run.py` checks a running and a
stopped service read the same through both); a service running elsewhere (covered by the reader's code path, not on
screen).

## the owner's store, upgraded on a copy

A read-only copy of `runtime/hud.db` (sqlite backup API, `mode=ro`) and `runtime/assets`, loaded with this branch's seed
(`Store.load_seed`), then deleted: `check()` returned `[]`, `kept_whole` was `{}` (33 added, 3 updated, 326
unchanged). His docks and both panels' placement are unchanged: Control `top_right -68,129`, Programs `top -42,32`,
Notifications `top_right -348,0`, Settings beside Control (column, gap 8) at `0,0`, Services beside Control at
`-128,128`. The stack monitor dock was added at grid column 12, row 1, shut until its key opens it.
