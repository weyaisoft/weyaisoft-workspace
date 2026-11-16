"""The watcher: `pythonw -m synapse_hud.supervisor` starts the HUD (`-m synapse_hud`, hidden) and starts it again when
it stops unexpectedly, as Synapse_Overlay's service starts a new window host and redraws the docks it lost.

scripts/hud_service.py start launches this, detached and hidden. It holds the watch mutex (one watcher per runtime
folder) and the HUD's stop event from before the HUD starts until it ends, so a stop asked while the HUD is down is
still seen. Then:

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

Each restart, give-up and clean stop is a dated line in runtime/service.log (the rolling log of __main__._log_file).
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import time
from collections import deque
from pathlib import Path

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


def hud_command(runtime, port=None, windows=True, python=sys.executable):
    runtime = Path(runtime).resolve()
    return [str(python), "-m", "synapse_hud", *(["--runtime", str(runtime)] if runtime != lifecycle.RUNTIME else []),
            *(["--port", str(port)] if port is not None else []), *([] if windows else ["--no-windows"])]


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


def watch(runtime=lifecycle.RUNTIME, port=None, windows=True, start=_start, values=restart_values, log=None,
          python=sys.executable):
    """Run the HUD until it stops cleanly, a stop is asked or the restarts run out. The exit code: 0 for a clean stop,
    else the HUD's last code."""
    runtime = Path(runtime)
    runtime.mkdir(parents=True, exist_ok=True)
    log = log or _log_file(runtime / "service.log")
    hold = lifecycle.Claim.watch(runtime)
    if hold is None:
        return 0  # A watcher is already running for this runtime folder.
    try:
        command, restarts, came_up, stopped_at = hud_command(runtime, port, windows, python), deque(), False, None
        while True:
            code, up = _wait(start(command), runtime, lambda: stopped_at is not None and log(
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
    finally:
        hold.release()


def main(argv=None):
    parser = argparse.ArgumentParser(prog="synapse_hud.supervisor")
    parser.add_argument("--runtime", type=Path, default=lifecycle.RUNTIME)
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--no-windows", action="store_true")
    args = parser.parse_args(argv)
    return watch(args.runtime, port=args.port, windows=not args.no_windows)


if __name__ == "__main__":
    sys.exit(main())
