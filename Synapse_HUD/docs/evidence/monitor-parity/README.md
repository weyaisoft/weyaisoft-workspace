# Stack monitor parity: side-by-side pictures

The HUD's stack monitor next to Synapse_Overlay's, tab by tab, in one Windows VM. The reference for what each part
does, with source lines, is `docs/reference/overlay-buttons/stack-monitor.md`.

## How it was taken

- One Windows VM, `synhud-monparity`, forked from the stopped base `synhud-win150` with
  `tests/vm_host/host/fork.sh`: 1280x800 at 150% with Windows' text size at 110%. It was removed afterwards.
- HUD: this branch after main's text sizes (PR 292) were merged in, packed with `tests/vm_host/pack.sh` (HEAD plus
  the VM test seed, which adds the `vmtest` service with a log file at `C:\hud\vmtest.log`). Fresh database each time,
  started with `scripts/hud_service.py start`. The guest's `draw.css` and `style.monitor.json` were checked to hash the
  same as HEAD as `git archive` writes them. Connect, Settings and `raw/hud-tabs-*.png` are from `ebbb660b`; the
  other HUD pictures are from the commit before it, which differs only in the lines of `hud.js` that bring the
  chosen tab into view from the left (`raw/hud-tabs-back.png` shows that working).
- Overlay: `D:\Projects\Synapse_Overlay` at `885a329`, unpacked with `git archive` and no file changed, its own
  `.venv`, started with its own `scripts/overlay_service.py start`, as in `docs/evidence/dock-size/`.
- One program ran at a time; the other was stopped.
- The VM has no T3, so `tools/t3stand.py` stands in for T3's loopback API on port 3773: it writes
  `server-runtime.json` where T3 does and answers `/api/orchestration/shell` with three fixed threads, only with the
  read token. `tools/seal.py` made a throwaway token in the guest and sealed it with each program's own Secrets
  (DPAPI); it was never printed. For the Connect picture the HUD's sealed token was removed.
- Pictures are QEMU screendumps (`qshot.py`) and input is hardware input through QEMU's tablet (`qclick.py`). Both
  programs keep their windows out of in-guest capture.
- `tools/pairs.py raw .` cuts the panel corner (640x740) from each screendump and puts the HUD on the left. All
  pictures are stored as 256-colour PNGs.

## Side by side

| Tab or part | Picture | Overlay | HUD before this branch | HUD now |
|---|---|---|---|---|
| Overview | `1-overview-*.png` | Summary (T3, Agents, Alerts, CPU, RAM, disks); Waiting on you; Services | Summary of the HUD's own agents, services, CPU, RAM, disks; the HUD's agents waiting; Services | Summary adds T3 and T3's Agents ("Synapse agents" for the HUD's own); T3 threads waiting on you with View; Services. No Alerts tile (Alerts not built) |
| Agents | `2-agents-*.png` | Threads with Open T3 and Show; T3 (projects, providers, linked machines) | HUD agents only | Threads with Open T3 and Show; T3 card; the HUD's own Agents card kept below |
| A thread's detail | `2-thread-detail-*.png` | State, Provider, Project; Back in the title bar; Open T3 | none | State, Provider, Project; Back in the card head; Open T3 |
| Services | `3-services-*.png` | Services; Stray processes with Check | Services (with Restart and Unload asks) | Services with a Logs control per service that has a log; Stray processes with Check |
| Stray processes | `3-stray-processes-*.png` | listed on Check, ends none | none | listed on Check, ends none; read once, only while the panel shows |
| Resources | `4-resources-*.png` | This PC, Drives, GPUs, Linked hosts | the same | unchanged |
| Logs | `5-logs-*.png` | Source, Lowest level, Search, Pause, Apply; masked lines | no tab | the same controls and Apply; masked lines; a service's Logs control opens it on that log |
| Alerts | `6-alerts-*.png` | Alerts and Active rules | no tab | not built: see below |
| Connect | `7-connect-*.png` | "T3 not connected" card when the read token is missing | none | the same card; its control opens Settings at Monitor (`raw/hud-6-settings-monitor.png`) |

Raw screendumps are in `raw/` (`hud-*` and `ov-*`). `raw/ov-2-back.png` is the overlay after Back,
`raw/ov-tabs.png` its tab strip scrolled to show Logs and Alerts. `raw/hud-tabs-logs.png` and
`raw/hud-tabs-back.png` are the HUD's strip on Logs and then back on Overview. `5-logs-lines` pairs the HUD with
Warning applied to `vmtest` against the overlay's lines scrolled down (its own log only).

## Found in the pictures and fixed on this branch

- The five tabs no longer fit at main's text sizes and Logs was cut off with no way to scroll to it. The strip now
  scrolls sideways, the wheel too, keeps the chosen tab in view and fades a cut edge, as the overlay's does.
- A warning row's line under its name was grey; it is now the alert colour, as the overlay's.
- Check for stray processes showed a tick; it now shows the overlay's find icon (`icon.find`, its drawing).
- The log lines were 11 px; they are now the overlay's code role (13.6 px), as main's text-size decision sets.

## Differences seen in the pictures

- Alerts tab and the Overview's Alerts tile: in the overlay only. The overlay checks alert rules all the time and
  posts bell items while the panel is shut; decision stack-monitor-panel has the HUD read its sources only while the
  panel shows. That conflict is reported, not built.
- Services: the overlay lists only its own Synapse service here; the HUD also lists the VM seed's `vmtest`, so its
  Logs tab has a `vmtest` source and the overlay's does not.
- Linked machines with no T3 command: the overlay says "T3 is not available on this PC (no t3 command found)"; the
  HUD says "T3's command is not set up", because the HUD runs T3 through its provider record, not a `t3` on the path.
- T3 card layout: the overlay shows Projects as a tile and Providers and Linked machines as rows; the HUD shows three
  tiles.
- Back: in the overlay's title bar; in the HUD's detail card head.

## Not pictured

- The overlay's Connect card (its token was sealed for this run).
- A real T3: the stand-in answers in T3's shape but is not T3.
- A real graphics card: the VM has Microsoft Basic Render Driver only.
- Open T3 starting T3 (the VM has no T3) and T3's linked machines (no T3 command in the VM).
