# Evidence: the stack monitor panel, ported from Synapse_Overlay's monitor (feat/stack-monitor)

Proven in a throwaway Cua Windows VM on linux-host (`synhud-monitor`, a disk fork of `synhud-win150`: 150% scaling,
Windows' text size 110%, 1280x800), removed afterwards with its folder. Nothing ran on the owner's PC. Builds: d5992d54
(build 1) and 28676180 (build 2), each packed with `tests/vm_host/pack.sh` (with the VM-only records in
`tests/vm_host/seed`, among them `service.vmtest`, a service nothing answers for) and put in with a fresh database by
`fresh.sh`. Every picture is a QEMU screendump; every click and wheel turn is hardware input through QMP
(`tests/vm_host/host/qclick.py`; `--wheel` added for this), run by `run/cs.sh`. `host.log` is the HUD's log from
build 2 (times are the VM's clock). The agent `alpha` is the one `fresh.sh` issues a token for.

Overlay references are Synapse_Overlay at master eccb6d3, read only. The behaviour is written out in
`docs/reference/overlay-buttons/stack-monitor.md`.

## Results

| # | Check | Result | Evidence |
| --- | --- | --- | --- |
| 1 | The Stack monitor key opens the panel: title bar (padlock, ⋯, ×), "Updated 19:52", tabs Overview, Agents 1, Services 2, Resources, Overview chosen | Pass | `01-opened-by-key.png`, `11-opened-by-key.png`; log `pressed hud.control.monitor: done`, `hud.monitor: shown at [0, 96, 630, 626]` |
| 2 | Place and size: grid column 12, row 1 from the top right, 420 × 640 page px, cut to the work area (at 150% on 1280 × 800 it is pushed to the left edge and 626 px high, as the overlay's hub clamps a region) | Pass | log `shown at [0, 96, 630, 626]`; `tests/test_monitor.py` checks the records |
| 3 | Overview with live numbers: Agents 1 live, Services 1 of 2 up (warning), CPU, RAM 28% (2.2 of 8.0 GB), Disk C: 50.1 GB free of 63.7 GB, then the Services rows Synapse ok and vmtest down | Pass | `01-opened-by-key.png`, `19-after-restart-overview.png` |
| 4 | Agents tab: alpha, "agent · token issued 19:51", live | Pass | `02-tab-agents.png` |
| 5 | Services tab: Synapse "up 1 min" ok, vmtest "not answering on port 9" down | Pass | `03-tab-services.png` |
| 6 | Resources tab: This PC (CPU, RAM, Up for), Drives, GPUs; the numbers change on the next read (CPU 3% then 12%) | Pass | `04-tab-resources.png`, `05-resources-later.png` |
| 7 | GPUs card: the VM's only adapter (Microsoft Basic Render Driver, integrated, no memory counter) shows "–" and "VRAM unknown (no counter)" | Pass on build 2 (build 1 said "integrated": fixed in 28676180) | `16-resources-gpus.png` (build 1: `06-resources-scrolled.png`) |
| 8 | The key's second press shuts it | Pass | `13-closed-by-key.png`; log `pressed hud.control.monitor: done` |
| 9 | The last tab is kept while it is shut and opened again (Services) | Pass | `12-tab-services.png`, `14-reopened-services-kept.png`; log `hud.monitor: shown again` |
| 10 | Its × shuts it | Pass | `17-closed-by-x.png`; log `hud.monitor: closed by its x` |
| 11 | After a restart (`svc stop`, `svc start`) the panel is shut, and the key opens it on Overview (Resources had been chosen before) | Pass | `18-after-restart-shut.png`, `19-after-restart-overview.png` |
| 12 | Settings › Monitor: Refresh every 5 s, Tabs shown per tab, Display for the monitor panel (Primary, DISPLAY1) | Pass | `22-settings-monitor.png` |
| 13 | Tabs shown: Agents off leaves the tab out; Display set to DISPLAY1 (the VM's only display) keeps it there | Pass | `24-display1-chosen.png`, `26-panel-agents-off-display1.png`; log `setting.monitor_tab_agents set: saved`, `setting.monitor_panel_monitor set: saved` |
| 14 | Sampling is light and hidden: no new process or window; the whole HUD process used 0.61 CPU-seconds over 20 s with the panel open (reading every 5 s), below normal priority | Pass | `run/load.ps1` run in the guest: `pythonw CPU seconds over 20 s with the panel open: 0.61`, `6280 threads 26 priority BelowNormal` |

Not checked in the VM: a second display (the QEMU machine takes only one, so the panel on another display is checked
by `tests/test_monitor.py` and `place.area`, not on screen); a discrete GPU's VRAM meter (the VM has none; the reader
was run once on the build PC's counters, read only, and the template is checked by `tests/test_monitor.py`); an agent
waiting on the owner (the Waiting on you card and "waiting on you" state are checked by `tests/test_monitor.py`).

## Each pseudocode step against the HUD

Steps from `docs/reference/overlay-buttons/stack-monitor.md`.

| Step (overlay) | HUD | Result |
| --- | --- | --- |
| Key `monitor` on the control dock, label "Stack monitor", icon monitor, no hotkey, tooltip = label | `hud.control.monitor` (unchanged record; its words now say it opens the panel) | Pass (row 1) |
| Left click → `monitor.toggle()`: open = not open | `hud.control.monitor.press`: capability `open`, mode toggle, target `hud.monitor` (`capabilities.py` `_open`) | Pass (rows 1, 8) |
| Values on the click refused "no button monitor" | The page's press carries no values | Same in effect |
| No stack monitor in this service → refused "the stack monitor is not available in this service" | `open` refuses a target that is not a dock or menu; the panel is a shipped record | Same in effect |
| Toggle clears the selected thread and notice | No thread view or notice is built (T3 threads not built) | Not built (no state to clear) |
| Open: draw the panel; if its tab is Logs, wake the log reader | The host shows the `show.when opened` dock and turns the sampler on, every source read at once (`host.py` sync, `monitor.py` `Sampler.set_active`) | Pass (row 1); Logs not built |
| Shut: close the panel; reply open or closed | The view closes it; the run reports done with opened or closed | Pass (row 8) |
| Hover: tooltip; right-click: nothing | As every control dock key | Pass (row 1 shows the tooltip) |
| Launcher entry "Stack monitor" presses the key; no control dock → error | The HUD has no launcher | Not built (no launcher) |
| The panel's ×: open = false until the key opens it; a lost panel the same | `host.py` control close on a `show.when opened` dock | Pass (row 10) |
| Placement: region monitor-panel, cog corner, column 12, row 1, panel-width (420) × 640, on the display monitor-panel-monitor names; framed, drag and resize any time | `hud.monitor` placement.grid {at 12, row 1}, `style.monitor` window 420 × 640, `frame.moves_any_time`, `sizing.resizable`; Settings › Monitor › Display sets `placement.monitor` | Pass (rows 2, 12, 13); another display not checked on screen |
| Content refreshed every monitor-refresh seconds | Each `monitor_source` read every `monitor_refresh` s (Settings › Monitor › Refresh every, 2 to 60, default 5; a source may set its own), only while the panel is open | Pass (row 6) |
| Tabs the owner leaves on (monitor-tabs), with counts | `monitor_tab` records, `tab_shown` setting per tab, count from a source field; "All tabs are off (Settings, Monitor)." when none | Pass (rows 1, 13); Logs and Alerts tabs not built |
| Cards from monitor.json merged with monitor-cards rows | `monitor_card` records under their tab, `card_shown` setting each | Pass for the built cards; the monitor-cards Settings rows not built |
| Actions Connect, Open T3, View a thread, Back | Need T3's API and read token | Not built |
| Restart and Unload a service (both asked first) | Service records have no restart or unload tool yet (feat/services owns them) | Not built |
| Logs, Apply the filter | Logs tab not built | Not built |
| Check for stray processes | Stray card not built | Not built |
| Open is memory only: after a restart the panel is shut | View state, never stored | Pass (row 11) |
| The last tab kept while open; Overview after a restart | The page's own tab state, kept while the window is put away, new after a restart | Pass (rows 9, 11) |
| A value whose source did not answer is unknown with the reason, never healthy | Each reader gives fields or why not; a tile says "–" and why | Pass (row 7; `tests/test_monitor.py`) |
| Agent tools `monitor_panel(open)` and `monitor_get` | Agent paths, outside the key and panel | Not built |

## What differs from the overlay, and why

- Agents tab: Synapse's own agents (principal records, their asks waiting on the owner), not T3's threads, as the brief
  asked; T3's threads need its API and read token (not built).
- Services: each service record answers on its loopback port or is down, after Synapse's own row; the overlay also
  reads a status tool or path, which HUD service records do not name yet.
- Sources are read only while the panel is open; the overlay reads all the time because its strip and alert rules
  need it, and neither is built here.
- Display choice lists this PC's displays now (Primary, then each by device name), as the overlay's x-options-from
  monitors; the HUD keeps it on the panel's own `placement.monitor` instead of a separate setting.
