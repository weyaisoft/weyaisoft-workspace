# Crash recovery edge cases (issue 181)

Branch `hud/crash-recovery-edges`. Every run that kills a process ran in a Windows VM of its own (`synhud-edges`,
forked from `synhud-win150` on linux-host with `tests/vm_host/host/fork.sh`, removed afterwards), never on the owner's PC.
Each build got a fresh database (`fresh.sh`) and two VM-only services (`tools/svc.py`): `edgedemo` answers on
127.0.0.1:8771 at once, `edgeslow` only after 120 s (a service still starting when the HUD is killed). Both are enabled,
so the HUD starts them at each start.

Tools: `tools/runs.sh` (the sequences, each step followed by `hud_service.py status` with its exit code and the process
list), `tools/edge.py` (in the guest: the process list with each process's role, kill by role, set a config field,
reset between sequences), `tools/svc.py`, `tools/item4.py` (store only, no HUD). Raw output is in `data/`; each
sequence header carries the VM host's load average. The host was under heavy memory pressure from other work during
main's second run (load up to 177), which slowed the guest's commands but changed no outcome.

In the process lists, `hud-launcher` and `watcher-launcher` are the venv's `pythonw.exe`, whose child (`hud`,
`watcher`) is the interpreter that runs the code. The `job` column is set for every process (the VM's command runner
holds them all in a job), so it tells nothing apart.

## The six items

| # | Item | Outcome |
|---|---|---|
| 1 | Killing the venv launcher instead of the HUD leaves the real HUD running and unwatched | **Does not happen.** See below. |
| 2 | With `restart_wait_s` above 30, a `start` made while the watcher waits gives up at 30 s and returns 1 | **Fixed.** |
| 3 | Children of a killed HUD (services, tunnels) are not cleaned up, so they may start twice | **Fixed** for services and tunnels. |
| 4 | A seed merge that kept an owner's `config.service` whole without the `restart_*` fields makes the watcher give up at the first crash | **Does not happen.** See below. |
| 5 | No evidence for the maxima 60, 20 and 86400 | **Guards with no evidence;** shipped values unchanged. |
| 6 | Killing the watcher leaves the HUD running unwatched | **Fixed.** |

### 1. The launcher killed: does not happen

The venv's `pythonw.exe` is a launcher that runs the real interpreter as its child, and killing the launcher ends that
child too. On main in the VM (`data/main-run1-launcher.txt`, `data/main-run2.txt`, sequence "item 1"): killing
`hud-launcher` 6656 ended the HUD 692 with it; the watcher logged "the HUD stopped unexpectedly (exit code 15);
starting it again in 1 s", and `status` named the new HUD (`running: pid 448, port 8850`, exit 0) with one HUD and one
watcher in the list. The same on this PC with a plain Python child (`data/launcher-probe.txt`): after the launcher was
killed, its child was gone. So the HUD is never left running after its launcher dies, the watcher does not find the
mutex held, and `status` is not left at "pid unknown". Nothing was built for it.

### 2. A start while the watcher waits: fixed

Cause: `hud_service.py start`, finding a watcher waiting to start the HUD again, waited its own 30 s, while the watcher
first waits `restart_wait_s` (up to 60) and then the HUD takes a start's time. Fix: that wait is now `restart_wait_s`
(read from the store as the watcher reads it) plus the usual 30 s.

### 3. Children of a killed HUD: fixed

Cause: a killed HUD cannot run its clean stop (`Runner.close`, `LinkedHosts.close`), and the processes it started are
not in any job that ends with it (the venv launcher's job lets the interpreter's own children go). The next HUD then
starts each enabled service again unless it already answers, so a service still starting runs twice, and opens each
linked host's tunnel on a new free port beside the old ssh. On main (`data/main-run1-launcher.txt`): after two
restarts there were three `edgeslow` processes (8772), and `edgedemo`'s old copy kept running beside nothing that could
stop it; after a clean stop (`data/main-run2.txt`, "item 3: a clean stop") the killed HUD's `edgedemo` and `edgeslow`
were still running.

Fix (`synapse_hud/children.py`): the HUD records each service process and each ssh tunnel as it starts them (pid,
start time, what it is) in `runtime/children.json`. The next HUD on that runtime folder, before it starts any of its
own, ends each recorded process still running and what it started, through `programs.end_tree` (each process bound
to its start time, a handle held from the check to the end, so a pid Windows gave to another process is never ended).
Nothing is ended by name or pattern, and programs the owner starts from a dock are never recorded. A clean stop removes
the record. The tunnels were not run in the VM: the Windows VM cannot reach an SSH server (see
`docs/evidence/linked-hosts/`), so its ssh ends at once; the tunnel's start goes through the same recorded start as the
services'.

### 4. A config.service without the restart fields: does not happen

`tools/item4.py` on this PC, store only (`data/item4.txt`): the seed from before the fields shipped (dd38e56d), the owner's
own change to `config.service` (port 8851), then this build's seed.

- A: the merge kept his port and added the three fields (`merged`; after: port 8851, 1, 5, 300).
- B: with a shipped `kind.config` his port breaks, the merge is refused and his record kept whole; the kind then
  refuses that record (the three fields are required), so the whole load is refused and nothing is kept. The HUD's
  start-up fails there (exit 2, logged in `service.log`); it never comes up on a record without the fields, so the
  watcher never reads one.
- C: a write that drops the fields is refused.

The only route left would be a `kind.config` that the owner changed himself and whose merge is refused too; not
reproduced and not built for.

### 5. The maxima

No evidence was found for any of them; each is a guard. Nothing measured breaks beyond them:

- `restart_wait_s` 60: with item 2 fixed, `start` waits it out whatever its value; before the fix, anything over 30
  made such a start fail.
- `restart_limit` 20: more restarts of a HUD that keeps dying; nothing else.
- `restart_window_s` 86400: the watcher keeps at most `restart_limit` times, whatever the window.

The shipped values are unchanged.

### 6. The watcher killed: fixed

Cause: nothing held the watcher, so once it was killed the HUD ran on unwatched, and `status` said only "running". On
main (`data/main-run2.txt`, "the watcher killed"): after the watcher 3716 was killed, `status` read `running: pid
4052, port 8850` (exit 0) with no watcher in the list; after the HUD was then killed, nothing started it again
(`not running`, exit 1) and its two services were left running.

Fix: the watcher tells the HUD its pid (`--watcher`), and the HUD holds it (`supervisor.keep_watched`, on its own
thread). When that watcher ends while the HUD runs and no stop was asked, the HUD starts a new watcher, hidden, that
adopts the running HUD (`--adopt <pid>`: it waits on that HUD instead of starting one, and restarts it as usual), and
holds the new one the same way. `status` says "not watched" whenever no watcher holds the HUD.

## On this branch (`data/branch-runs.txt`)

The same sequences on this branch's build, in the same VM with a fresh database. After every step `status` named the
HUD actually running, with its pid and port, and the list held one HUD, one watcher and one copy of each service:

| Sequence | Result |
|---|---|
| Item 1: the HUD's launcher killed | The HUD went with it; the new HUD 7892 ended the two services the old one started ("children: ended a service Synapse runs (pid 2376) ..."), then started one of each. `running: pid 7892, port 8850`. Then the HUD killed: the same again (`running: pid 2760, port 8850`). |
| The watcher killed | The HUD 3988 started a new watcher, `synapse_hud.supervisor --adopt 3988`; `status` read `running: pid 3988, port 8850` with no "not watched". Then the HUD killed: the adopted watcher started it again (`running: pid 5480, port 8850`), and the new HUD ended the old one's services. |
| Item 2: `restart_wait_s` 40 | The start made while the watcher waited took 41 s and printed `running: pid 2668, port 8850` (exit 0); the log read "running again, 40.8 s after it stopped". |
| Item 3: services, the HUD killed | One `edgedemo` and one `edgeslow` after the restart, the killed HUD's two ended. After a clean stop no HUD, watcher or service process was left. |

Both real-HUD named tests passed in the VM (`Ran 2 tests ... OK`).

## Tests

Named regression tests, one per real bug (`tests/test_service_control.py`, class `Control`):

| Test | Item | Main | Branch |
|---|---|---|---|
| `test_a_start_made_while_the_watcher_waits_waits_its_restart_wait_too` | 2 | fails (`start()` takes no restart wait) | passes |
| `test_what_a_killed_hud_started_is_ended_before_the_next_starts_its_own` | 3 | fails (no record) | passes |
| `test_a_killed_watcher_is_replaced_by_one_that_watches_the_same_hud` | 6 | fails in the VM (no watcher comes back) | passes in the VM |

The killed-watcher test and `test_start_status_stop_round_trip_hidden` start a real HUD and watcher, so they ran in
the VM (`data/main-vmtests.txt`, `data/branch-runs.txt`), not on the owner's PC.
