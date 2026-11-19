"""The watcher: `pythonw -m synapse_hud.supervisor` starts the HUD (`-m synapse_hud`, hidden) and starts it again when
it stops unexpectedly, as Synapse_Overlay's service starts a new window host and redraws the docks it lost.

scripts/hud_service.py start launches this, detached and hidden, and so does the logon task (hud_service.py logon-on).
It holds the watch mutex (one watcher per runtime folder) and the HUD's stop event from before the HUD starts until it
ends, so a stop asked while the HUD is down is still seen. A running record left by a HUD killed at shutdown is cleared
before the first start (as hud_service.py start does), so it is not taken for that HUD coming up. Then:

- the HUD exits 0 (a clean stop: hud_service.py stop, or the HUD's own quit, or another copy already running): the
  watcher ends too, and the HUD stays stopped;
- the HUD exits otherwise (killed, a native crash, an error) after it had come up (written runtime/service.json): the
  watcher waits the config record's restart_wait_s and starts it again; the HUD reopens every dock in its place and
  state from the store. restart_limit restarts are allowed within restart_window_s; one more unexpected stop within
  that time and it gives up, saying so in runtime/service.log (as the overlay's service gives up on a host that
  keeps failing). The values are read from the store at each stop, so a change takes effect at the next one;
- the very first HUD stops before it came up: no restart (its own line in service.log says why), and the watcher
  exits with its code, so hud_service.py start reports the failed start as before;
- a stop asked while waiting to start it again: nothing is started.

The watcher itself may be killed while the HUD runs (issue 181). The HUD it started is told the watcher's pid
(--watcher) and holds it (keep_watched, on the HUD's own thread): when that watcher ends while the HUD runs and no stop
was asked, the HUD starts a new watcher, hidden, that adopts it (--adopt: it waits on that running HUD instead of
starting one) and holds that one the same way, so the HUD is never left running unwatched.

Each restart, give-up, clean stop and adoption is a dated line in runtime/service.log (the rolling log of
__main__._log_file).
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from collections import deque
from pathlib import Path

import psutil

from synapse_hud import lifecycle
from synapse_hud.__main__ import _log_file

DETACHED_PROCESS, CREATE_NO_WINDOW = 0x00000008, 0x08000000
POLL_S = 0.2  # How often the watcher looks for the HUD's running record while the HUD starts.


def restart_values(runtime):
    """(restart_wait_s, restart_limit, restart_window_s) from the config record in runtime's store."""
    from synapse_hud.core.store import Store
    from synapse_hud.service.server import config
    store = Store(Path(runtime) / "hud.db", assets=Path(runtime) / "assets")
    try:
        fields = config(store)
        return fields["restart_wait_s"], fields["restart_limit"], fields["restart_window_s"]
    finally:
        store.close()


def _args(runtime, port, windows):
    runtime = Path(runtime).resolve()
    return [*(["--runtime", str(runtime)] if runtime != lifecycle.RUNTIME else []),
            *(["--port", str(port)] if port is not None else []), *([] if windows else ["--no-windows"])]


def hud_command(runtime, port=None, windows=True, python=sys.executable, watcher=None):
    """The HUD's command; watcher: the pid of the watcher starting it, which the HUD holds (keep_watched)."""
    return [str(python), "-m", "synapse_hud", *_args(runtime, port, windows),
            *(["--watcher", str(watcher)] if watcher is not None else [])]


def watcher_command(runtime, port=None, windows=True, adopt=None, python=sys.executable):
    """The watcher's command; adopt: the pid of a running HUD it is to watch instead of starting one."""
    return [str(python), "-m", "synapse_hud.supervisor", *_args(runtime, port, windows),
            *(["--adopt", str(adopt)] if adopt is not None else [])]


def _start(command):
    return subprocess.Popen(command, cwd=str(lifecycle.ROOT), creationflags=DETACHED_PROCESS | CREATE_NO_WINDOW,
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _wait(proc, runtime, on_up):
    """Wait for the HUD to exit: (exit code, whether it came up (wrote its running record)); on_up() is called once
    when it does. A HUD killed between two looks leaves its record behind, so the record is looked for once more after
    the exit."""
    up = False
    while True:
        try:
            code = proc.wait(timeout=POLL_S)
        except subprocess.TimeoutExpired:
            code = None
        if not up and lifecycle.read_state(runtime) is not None:
            up = True
            on_up()
        if code is not None:
            return code, up


def _adopt(pid, runtime, log):
    """The running HUD (pid) held as a started one is. One already gone before it was held exits 1 when it left its
    running record behind (it was killed), else 0 (it stopped cleanly)."""
    proc = lifecycle.Process(pid)
    log(f"watcher: watching the running HUD (pid {pid}), whose watcher had ended")
    if not proc.handle:
        proc.code = 1 if lifecycle.read_state(runtime) is not None else 0
    return proc


def watch(runtime=lifecycle.RUNTIME, port=None, windows=True, start=_start, values=restart_values, log=None,
          python=sys.executable, adopt=None):
    """Run the HUD until it stops cleanly, a stop is asked or the restarts run out; adopt: the pid of a running HUD to
    watch first instead of starting one. The exit code: 0 for a clean stop, else the HUD's last code."""
    runtime = Path(runtime)
    runtime.mkdir(parents=True, exist_ok=True)
    log = log or _log_file(runtime / "service.log")
    hold = lifecycle.Claim.watch(runtime)
    if hold is None:
        return 0  # A watcher is already running for this runtime folder.
    try:
        command = hud_command(runtime, port, windows, python, watcher=os.getpid())
        restarts, came_up, stopped_at = deque(), False, None
        if adopt is None and not lifecycle.held(lifecycle.names(runtime)[0]):  # Started at logon, not by hud_service.py
            lifecycle.clear_state(runtime)  # start: a record a HUD killed at shutdown left is not this HUD coming up.
        proc = _adopt(adopt, runtime, log) if adopt is not None else start(command)
        while True:
            code, up = _wait(proc, runtime, lambda: stopped_at is not None and log(
                f"watcher: the HUD is running again, {time.monotonic() - stopped_at:.1f} s after it stopped"))
            came_up = came_up or up
            if code != 0:
                lifecycle.clear_state(runtime)  # The record a HUD that was killed left behind.
            if code == 0:
                log("watcher: the HUD stopped cleanly; not starting it again")
                return 0
            if hold.stop_asked():
                log(f"watcher: the HUD exited with code {code} after a stop was asked; not starting it again")
                return 0
            if not came_up:
                log(f"watcher: the HUD exited with code {code} before it came up; not starting it again")
                return code
            stopped_at = time.monotonic()
            try:
                wait_s, limit, window_s = values(runtime)
            except Exception as e:  # noqa: BLE001 - logged by type and reason; the HUD would not start either.
                log(f"watcher: the HUD stopped unexpectedly (exit code {code}), and the restart settings could not be "
                    f"read ({type(e).__name__}: {str(e)[:300]}); giving up")
                return code
            while restarts and stopped_at - restarts[0] > window_s:
                restarts.popleft()
            if len(restarts) >= limit:
                log(f"watcher: the HUD stopped unexpectedly (exit code {code}) after {len(restarts)} restarts within "
                    f"{window_s:g} s; giving up (restart_limit {limit}). Its last faults are in crash.log")
                return code
            restarts.append(stopped_at)
            log(f"watcher: the HUD stopped unexpectedly (exit code {code}); starting it again in {wait_s:g} s "
                f"(restart {len(restarts)} of {limit} within {window_s:g} s)")
            if hold.wait_for_stop(wait_s):
                log("watcher: a stop was asked while waiting; not starting the HUD again")
                return 0
            proc = start(command)
    finally:
        hold.release()


def keep_watched(runtime, claim, watcher, port=None, windows=True, start=_start, log=None, python=sys.executable):
    """The HUD's side, on its own thread: hold its watcher (pid) and, when it ends while the HUD runs and no stop was
    asked (it was killed), start a new watcher, hidden, that adopts this HUD, then hold that one the same way. A pid
    that names a process started after this HUD is not its watcher (that one has ended and Windows gave its pid out
    again), so a new watcher is started at once. A new watcher is started only once no watcher holds the watch mutex
    (the one that ended may take a moment to let it go), and none again after one that ended before it took the watch
    (it would fail the same way each time)."""
    log = log or _log_file(Path(runtime) / "service.log")
    held = lifecycle.Process(watcher)
    try:
        if held.handle and psutil.Process(watcher).create_time() > psutil.Process().create_time():
            held.close()
    except psutil.Error:
        held.close()
    command = watcher_command(runtime, port, windows, adopt=os.getpid(), python=python)
    while True:
        held.wait()
        while lifecycle.watched(runtime) and not claim.wait_for_stop(POLL_S):
            pass
        if claim.stop_asked():
            return
        log(f"watcher: the watcher (pid {held.pid}) ended while the HUD ran; starting a new one to watch it")
        try:
            held = start(command)
        except OSError as e:
            log(f"watcher: a new watcher could not be started ({type(e).__name__}: {str(e)[:300]}); the HUD runs "
                f"unwatched")
            return
        if not _took_watch(held, runtime, claim):  # One that cannot start would fail the same way each time.
            log(f"watcher: the new watcher (pid {held.pid}) ended before it took the watch; not starting another, the "
                f"HUD runs unwatched")
            return


def _took_watch(proc, runtime, claim):
    """Whether a new watcher (proc) took the watch mutex, or a stop was asked first; False when it ended without
    taking it."""
    while not lifecycle.watched(runtime):
        if claim.stop_asked():
            return True
        try:
            proc.wait(timeout=POLL_S)
        except subprocess.TimeoutExpired:
            continue
        return lifecycle.watched(runtime)
    return True


def main(argv=None):
    parser = argparse.ArgumentParser(prog="synapse_hud.supervisor")
    parser.add_argument("--runtime", type=Path, default=lifecycle.RUNTIME)
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--no-windows", action="store_true")
    parser.add_argument("--adopt", type=int, default=None, help="watch this running HUD (pid) instead of starting one")
    args = parser.parse_args(argv)
    return watch(args.runtime, port=args.port, windows=not args.no_windows, adopt=args.adopt)


if __name__ == "__main__":
    sys.exit(main())
