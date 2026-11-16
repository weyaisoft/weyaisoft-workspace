# The HUD comes back after its process dies (overlay-better item 8)

Branch `feat/crash-recovery`, build dbfdd713. Measured on 16 November 2026 in a Windows VM (`synhud-crash`, 150%,
text size 110) forked on linux-host and removed afterwards.

## What changed

`scripts/hud_service.py start` now starts a hidden watcher (`pythonw -m synapse_hud.supervisor`), and the watcher
starts the HUD (`pythonw -m synapse_hud`) hidden in the same way. When the HUD exits with any code other than 0 after
it came up, the watcher waits `restart_wait_s` and starts it again. The new HUD reopens every dock from the store, in
its place and state. A clean exit (`hud_service.py stop`, or the HUD's own quit) stays stopped, and so does a stop
asked while the watcher is waiting. After `restart_limit` restarts within `restart_window_s`, the next unexpected stop
makes it give up and say so in `runtime/service.log`. The three values are fields of the config record
`config.service`, with their ranges in `kind.config`:

| field | shipped | range |
|---|---|---|
| `restart_wait_s` | 1 | 0 to 60 s |
| `restart_limit` | 5 | 0 to 20 (0: never restart) |
| `restart_window_s` | 300 | above 0, up to 86400 s |

The watcher reads them from the store at each unexpected stop, so a change applies to the next one.

## Method

The audit's method (`docs/evidence/overlay-better/tools/fail.sh`): kill the HUD's window process (`Stop-Process
-Force` on the pid in `runtime/service.json`) and watch QEMU's own framebuffer for 30 s with `qwatch.py`. Each kill gets
a screenshot just before it and one 30 s after, and the two are compared pixel by pixel. "Back" is the first frame
from which the screen stays within 50 changed pixels of the frame before the kill until the 30 s are up. Scripts:
`tools/crash.sh`, `tools/k.sh`, `tools/cfg.py` (sets a `config.service` field through the store, as an edit would),
`tools/procs.sh` and `tools/seedtime.py`. Raw traces are in `data/*.jsonl`.

## Steps

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | Kill the window process, 3 times (this branch) | All docks gone at 1.0 / 0.9 / 0.9 s. All back on their own at **16.2 / 17.0 / 14.8 s** (3 of 3). Before and after shots are the same: 0 / 126 / 0 px differ, and the 126 px are the taskbar clock (box 1128,750 to 1148,763). The log reads "running again 11.0 / 10.8 / 10.4 s after it stopped". | `shots/kill1-before.png`, `shots/kill1-after.png`, `kill2-after.png`, `kill3-after.png`, `data/kill.jsonl` |
| 2 | Same 3 kills on this branch plus 92284c9f (audit item 6, on the unmerged `feat/audit-fixes-1`) | Gone at 0.9 s each time. All back at **5.6 / 5.5 / 5.3 s** (3 of 3). Before and after shots differ only at the taskbar clock (65 / 0 / 75 px). The log reads "running again 1.6 / 1.6 / 1.4 s after it stopped". | `shots/combo1-before.png`, `shots/combo1-after.png`, `data/combo.jsonl` |
| 3 | `hud_service.py stop` | "stopped". At 10, 20 and 30 s, status reads "not running". No `synapse_hud` process is left, and no dock is on screen. The log reads "the HUD stopped cleanly; not starting it again". | `shots/stop-before-qemu.png`, `shots/stop-after25s-qemu.png`, `data/service.log` |
| 4 | Set `restart_wait_s` to 5, then kill | The store gives "set restart_wait_s = 5". The log reads "starting it again in 5 s (restart 1 of 5 within 300 s)", then "running again, 18.1 s after it stopped". The docks are back in place. | `shots/wait51-after.png`, `data/service.log` |
| 5 | Out-of-range values | Refused by the store against `kind.config`: `restart_wait_s` 61 ("61 is greater than the maximum of 60"), -1 ("less than the minimum of 0") and `restart_limit` 21 ("greater than the maximum of 20"). The value stayed 5 each time. | output below |
| 6 | Set `restart_limit` 2 and `restart_wait_s` 0, then kill until it gives up | Restart 1 was step 4's. The next kill gave "restart 2 of 2", back 9.4 s after it stopped. The next kill gave "after 2 restarts within 300 s; giving up (restart_limit 2)". Status read "not running" about 40 s later and again 20 s after that, with no `synapse_hud` process and no dock on screen. | `shots/giveup-after-qemu.png`, `data/service.log` |
| 7 | crash.log | Still written by the HUD (`faulthandler`): one dated "started" line per start, 4 in the steps above. | VM `runtime/crash.log` |

Step 5's output, as `tools/cfg.py` printed it:

```
set restart_wait_s = 5
refused restart_wait_s = 61: fields/restart_wait_s: 61 is greater than the maximum of 60; still 5
refused restart_wait_s = -1: fields/restart_wait_s: -1 is less than the minimum of 0; still 5
refused restart_limit = 21: fields/restart_limit: 21 is greater than the maximum of 20; still 5
```

The 5 s run's own before shot (`wait51-before.png`, not kept) was taken while the docks were still drawing:
`hud_service.py start` returns once the port answers. Its pixel comparison does not count, so only the after shot is
used.

## Against the overlay

The overlay's docks were all back by about 10 s (audit row 11). On this branch alone the HUD's take 14.8 to 17.0 s, so
**on its own this branch does not meet "at least as fast as the overlay"**. A restart repeats the whole start-up, and
8.7 s of it goes to validating the unchanged shipped seed (`tools/seedtime.py` in this VM: `seed_errors` 8.72 s). That
is audit item 6, and commit 92284c9f on `feat/audit-fixes-1` fixes it. With that commit added (step 2), the docks are
back in 5.3 to 5.6 s, about twice as fast as the overlay. This branch does not include that commit. Item 8 meets its
speed target once both are merged.

## VM

`synhud-win150` could not be forked: the bottom layer of its disk chain
(`<vm-storage>/vmm/qemu/_layers/synhud-win150-18e857419ba5f59f.qcow2`) is missing. It was left unchanged. The VM was
forked instead from `synhud-upfinal-base`, which another task rebuilt today with this repo's `bake.sh` (150%, text
size 110, WebView2 157.0.4341.60, Python 3.12.8 with the HUD's packages).
