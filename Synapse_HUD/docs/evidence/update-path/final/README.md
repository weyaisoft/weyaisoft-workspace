# Update path, final: the merged build against Synapse_Overlay, and the no-regression rows

The update path (`feat/update-path` 3aa06b2c, reviewer A's fix be9d4bd3) with `main` 4ec55b67 merged in, on branch
`final/update-path`. The plan, the rows and the tools are the ones in [../README.md](../README.md), run again on the
merged build, plus the parts `main` added since: Settings' Services and Linked hosts groups, the Services panel and the
stack monitor following a service's state.

## The merge

No file conflicted in git. Four files changed on both sides and merged on their own: `synapse_hud/core/drawing.py`,
`synapse_hud/host/host.py`, `synapse_hud/pages/draw.js`, `synapse_hud/pages/hud.js`. Each part `main` added was checked
against the update path's kept model (`drawing.Models`), which builds a dock again only when the store generation, the
epoch or a view part in `drawing.READS` changed:

| Added on main | What it draws from | Covered by |
|---|---|---|
| Settings, Services rows' status (`runner.row_status`) | the runner's state, not the store | `READS` `row_extras`, keyed on what each row's extras say now (fixed in a05c1854) |
| Settings, Linked hosts rows' status and Set up (`linked.row_view`) | the link's state, not the store | the same |
| Linked hosts and Services row secrets (token set or not) | sealed files, not the store | the host's `epoch`, bumped on every saved Settings change |
| Services and Linked hosts rows added, edited, removed; Services `row_checks` | store records | store generation |
| Stack monitor rows' Restart and Unload controls and their icons | the sampler's snapshot (`view.monitor`) and store assets | `READS` `monitor` |
| Stack monitor linked hosts card, Services tab | the sampler's snapshot (made due on a runner or link change) | `READS` `monitor` |
| Stack monitor notice (a click's or tool call's outcome) | `view.values` | laid over the kept model each time, not cached |
| Services panel lines and notice | `view.values` | the same |
| Linked hosts' cameras in the Cameras list | `view.values` (`cameras.lines`) | the same |

The one gap: `main`'s `view["row_extras"]` (callables) was not in `READS`, so the kept model was built without the
rows' status and the callables were handed on in the page's view, which cannot be sent as JSON: on the merged build the
Settings window could not be drawn at all once a runner or linked hosts were set up
(`TypeError: Object of type function is not JSON serializable`). a05c1854 keys the model on what each row's extras
say now, passes them to the build and never to the page. Two regression tests fail without it:
`tests.test_drawing.Drawing.test_a_settings_rows_status_from_outside_the_store_builds_the_window_again_when_it_changes`
and `tests.test_services_run.PanelClicks.test_settings_services_rows_follow_the_runner_through_the_kept_model_and_the_page_gets_plain_data`.

## Where it ran

The base VM `synhud-win150` on linux-host could not be forked: its disk's backing file
`<vm-storage>/vmm/qemu/_layers/synhud-win150-18e857419ba5f59f.qcow2` is missing (`qemu-img info --backing-chain`
stops there; the disk was last written at 14:32 UTC on 16 November 2026, before this run; nothing here changed it). So
the project's `bake.sh` built a base of this run's own, `synhud-upfinal-base` (`BASE=synhud-upfinal-base bash bake.sh`:
the same Windows Server 2022 image, WebView2, the HUD's packages, system DPI 144 = 150%, text size 110, checked after
its reboot: "monitor dpi 144 (150%)"), and `fork.sh` forked `synhud-upfinal` from it. HUD merged is a05c1854 packed by
`pack.sh` with the VM-only test docks and the Services test records (`tests/vm_host/services/make.py`). The overlay is
Synapse_Overlay at 4323ca0 (its HEAD, the same commit as the earlier run), packed with `git archive`, installed in the
same fork from its `requirements.txt` and started with `scripts/overlay_service.py start`. One program ran at a time.

One difference in this base: its PowerShell runs DPI-unaware, so the guest's own `click` step (`run.ps1`) takes logical
pixels. Row 1's injected click at 604,50 landed at about 906,75 (Stack monitor) and did nothing; it was made again at
403,33, which is Edit (`r-01b`).

## Timing

`tests/vm_host/host/updatepath.sh`, 10 repeats per row, the screen put back between repeats, measured by `qtime.py`
on QEMU's framebuffer as in the earlier run. HUD rows: `../rows-hud.tsv`, unchanged. Overlay rows: `rows-overlay.tsv`
here, which is `../rows-overlay.tsv` with the Paint key and its menu moved to where this run's overlay dock put them
(the dock made from the Docks menu's Empty dock with Paint picked into it sat at 33,32, the earlier one at 110,32);
every other overlay row is unchanged. Raw lines: `runs/hud-merged.jsonl`, `runs/overlay.jsonl`. Dump spacing was 4.0 to
4.7 ms in every row, and no repeat missed.

Median ms from press to the watched change, range in brackets. HUD after is the earlier run's `feat/update-path`
43dbfdf5 (`../README.md`), for comparison; it ran in another fork, so read it as a reference, not as this run.

| Interaction | HUD merged (a05c1854) | Overlay (4323ca0) | HUD after, earlier run |
|---|---|---|---|
| Edit (first change) | 181.5 [146-311] | 76.5 [51-98] | 185 |
| Theme menu | 119 [99-155] | 123.5 [114-149] | 129 |
| Dock key right-click menu | 77 [34-123] | 117 [109-131] | 68 |
| Hide everything | 66.5 [49-70] | 34.5 [34-52] | 69 |
| Settings | 104.5 [71-325] | 152 [127-308] | 108 |
| Program key open (settled, `final_ms`) | 209 [186-795] | 63.5 [50-85] | 206 |

The merged build is where the update path left the HUD: level with the overlay on the Theme menu, ahead on the dock
key's menu and Settings, behind on Edit, Hide everything and the program key, by about as much as before the merge. For
the program key the HUD's first change (2 to 3 ms) is the key's own pressed look, so the settled figure is the one that
counts. Three slow HUD program repeats (477, 481, 795 ms) and four Hide everything repeats that settled late (469 to
486 ms; their first change was on time) are in the raw lines; not traced.

## No-regression rows (HUD merged, a05c1854)

`tests/vm_host/host/updatepath_rows.sh synhud-upfinal r`, hardware input through QEMU, a screendump per step; the ones
kept are in `shots/`.

| Row | Result | Evidence |
|---|---|---|
| An in-guest injected click on Edit runs nothing | holds | host.log "hud.control: press ignored: not the owner's own mouse click on this dock"; `r-01b` |
| Edit on and off by hardware | holds | title bars on, then off; `r-02` |
| Theme opens its menu; a picked theme is put in use | holds | `r-04`; "chose hud.control.theme.menu.aurora for hud.control.theme: done" |
| Paint's right-click menu while idle | holds | Program: Start; Button: Move to dock, Show as |
| Paint started from its key shows open; its menu offers Bring to front, Close, Restart; Close warns | holds | "pressed hud.programs.paint: running"; `r-08` (Open chip), `r-09` ("Close Paint?") |
| Hide everything, then Show everything | holds | only the Show key, then every dock back; `r-11` |
| Settings opens, a change saves, scroll kept across a redraw | holds | "setting.dock_shows set: saved" (`r-14`, Icons only); `r-16` keeps the Attention scroll after Edit redraws |
| A still pointer on a key: its tooltip shows once and stays | holds | the three dumps 1 s apart are the same pixels over the docks (no difference box); no "drawn N times" line in that row; `r-17-tip-c` |
| Edit mode: a hardware drag of Programs moves it and writes it back | holds | "moved by -200,-100; anchor bottom, offsets now -133,-91"; `r-18` |
| A press-to-drawn line per dock per press | holds | e.g. "hud.control: drawn 156 ms after the owner's press on hud.control" |

## Services and Linked hosts, the merged build

Hardware clicks and keys through QEMU; a state changed from outside the HUD where it says so.

| Row | Result | Evidence |
|---|---|---|
| Services panel follows a service's state with no click | holds | slow enabled: "Enabled, starting (pid 908)" (`s-02`), then "Enabled, running (pid 908)" (`s-03`) |
| Settings, Services: each run service's row shows its status | holds | `s-07`: demo "Disabled, stopped", slow "Enabled, running (pid 908)" |
| Settings, Services: a state change redraws the row with Settings open and no click, scroll kept | holds | mute "Enabled, failed: not answering after 10 s" (`s-09`); slow's process ended in the guest (taskkill): its row "Enabled, failed: ended with exit code 1" (`s-10`), same scroll |
| Settings, Linked hosts: a row added by hand shows its status and Set up | holds | testhost, "no token yet (Set up, or enter the host's token)" with the Set up icon (`s-14`); "setting.linked_hosts add: saved" |
| Settings, Linked hosts: Set up runs, and the row follows the link's state with no click | holds | "Setting up" with no Set up control (`s-15`), then "Setup failed: token: kex_exchange_identification: write: Connection refused" with Set up back (`s-16`); the guest has no SSH server |
| Stack monitor follows a service's state | holds | demo "disabled, stopped" (`s-22`); enabled from the Services panel: "enabled, pid 6616, starting" (`s-26`), then "running" at the monitor's next read (`s-27`) |

## Seen on the way, not traced

- After a click on the stack monitor's Services tab, Windows' own tooltip "Lock size and place" (the title bar's lock)
  showed while the pointer rested at 1100,500, and was still there 20 s later (`s-20`); the next pointer move cleared
  it. Not part of these rows; not traced.
- A started-by-hand listener for `outside` (port 8765) left its row "disabled, stopped": the monitor does not look at
  the port of a disabled service. Not a state change, so not used.

## Not checked here

- A live change from 175% to 150%: the VM's 1280x800 screen offers at most 125% live (as in the earlier run).
- An agent's tool calls on Services and Linked hosts (`linked_host_set`, `service_request`): covered by the unit tests
  in `tests/test_linked.py` and `tests/test_services_full.py`, not driven in the VM.

The fork `synhud-upfinal`, the base `synhud-upfinal-base` and their folder on linux-host were removed after the run.
