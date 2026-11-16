"""Entry point (IMP-0004, IMP-0010, IMP-0012): `pythonw -m synapse_hud` holds the one-copy mutex, serves the tool
server on the config record's port, runs the window host (every dock its own window, the trusted ask surface) on the
main thread, and runs until its stop event is set.

--runtime DIR runs on another runtime folder (the tests); --port N serves on another port (0: any free one);
--no-windows runs the tool server alone (the tests, so no window ever opens on the owner's PC). With windows, behaviours
marked to run once at start (the Programs dock filling itself with the apps used most) run beside the window host.
Every enabled service Synapse runs is started at start-up and stopped at a clean stop (services_run.py). The running record
(runtime/service.json) holds the pid and the port once the port answers. A config record that cannot be read, or a port
that cannot be taken, exits 2 with the reason in runtime/service.log; the window host logs to runtime/host.log, and the
providers' answer-back worker (synapse_hud/service/providers.py) logs each outcome to runtime/providers.log, and the
cameras (synapse_hud/core/cameras) log a finding or reader that failed to runtime/cameras.log, the screens
(synapse_hud/core/screens) log what they find and open to runtime/screens.log, and the lights (synapse_hud/core/lighting)
a route, device or state file that failed to runtime/lighting.log.
"""
from __future__ import annotations

import argparse
import json
import sys
import threading
import time
import traceback
from pathlib import Path

from synapse_hud import lifecycle


def main(argv=None):
    parser = argparse.ArgumentParser(prog="synapse_hud")
    parser.add_argument("--runtime", type=Path, default=lifecycle.RUNTIME)
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--no-windows", action="store_true")
    args = parser.parse_args(argv)
    claim = lifecycle.Claim.take(args.runtime)
    if claim is None:
        return 0  # One copy per session: a second start finds the mutex held and exits.
    try:
        from synapse_hud.service import build
        try:
            store, services, server, parts = build(args.runtime, port=args.port)
        except Exception as e:  # noqa: BLE001 - logged by type and reason, then exit 2 (REQ-0051).
            args.runtime.mkdir(parents=True, exist_ok=True)
            with open(args.runtime / "service.log", "a", encoding="utf-8") as log:
                log.write(f"start-up failed: {type(e).__name__}: {str(e)[:2000]}\n")
                traceback.print_exc(limit=0, file=log)
            return 2
        for node_id, why in parts["seed"]["kept_whole"].items():  # A shipped change his record could not take.
            with open(args.runtime / "host.log", "a", encoding="utf-8") as log:
                log.write(time.strftime("%H:%M:%S ") + f"seed upgrade: {node_id} kept as the owner had it; the shipped "
                          f"change merged into it breaks its kind: {'; '.join(why)[:2000]}\n")
        providers, runner, cameras = parts["providers"], parts["runner"], parts["cameras"]
        screens, lights = parts["screens"], parts["lights"]
        providers.emit = _line_log(Path(args.runtime) / "providers.log")
        cameras.emit = cameras.feeds.emit = _line_log(Path(args.runtime) / "cameras.log")
        screens.emit = _line_log(Path(args.runtime) / "screens.log")
        lights.emit = _line_log(Path(args.runtime) / "lighting.log")
        try:
            server.start()
            providers.start()
            screens.start()  # Finds phones, tablets and TVs over adb (once platform-tools is in runtime/tools).
            cameras.start()  # Finds this PC's cameras every few seconds; none is turned on until a window opens.
            lights.start()  # Drives no light until lighting_follow is on (the Lights panel or lights_set).
            threading.Thread(target=runner.start_enabled, daemon=True, name="services-start").start()
            lifecycle.write_state(args.runtime, state="running", port=server.port)
            if args.no_windows:
                claim.wait_for_stop()
            else:
                run_host(args.runtime, store, parts, claim)
        finally:
            runner.close()  # Each service Synapse started is stopped, before the store closes.
            lights.close()  # Synapse's OpenRGB ends; the lighting keeper keeps iCUE's devices lit; before the store.
            cameras.close()  # Every camera stops and every picture's stream ends, before the server closes.
            screens.close()  # The screens' panels and adb reverse tunnels are removed.
            providers.close()
            server.close()
            services.close()
            store.close()
    finally:
        lifecycle.clear_state(args.runtime)
        claim.release()
    return 0


def _line_log(path):
    """One JSON line per answer-back outcome (ask id, provider, outcome, why), never the line sent."""
    lock = threading.Lock()

    def write(line):
        with lock, open(path, "a", encoding="utf-8") as f:
            f.write(time.strftime("%H:%M:%S ") + json.dumps(line) + "\n")
    return write


def run_host(runtime, store, parts, claim):
    """The window host on this (the main) thread until the stop event is set."""
    from synapse_hud.host.host import Host
    lock = threading.Lock()

    def log(line):
        with lock, open(Path(runtime) / "host.log", "a", encoding="utf-8") as f:
            f.write(time.strftime("%H:%M:%S ") + line + "\n")

    host = Host(store, parts["permissions"], parts["behaviours"], parts["answers"], log=log, runner=parts["runner"],
                cameras=parts["cameras"], screens=parts["screens"])

    def at_start():  # Behaviours marked to run once at the first start (the Programs dock's fill), off this thread.
        from synapse_hud.core.permissions import OWNER
        for behaviour_id, run in parts["behaviours"].run_at_start(OWNER).items():
            log(f"at start: {behaviour_id}: {run.get('state')} {run.get('error') or run.get('result') or ''}")

    threading.Thread(target=at_start, daemon=True, name="at-start").start()

    def stop_when_asked():
        claim.wait_for_stop()
        host.quit()

    threading.Thread(target=stop_when_asked, daemon=True, name="stop").start()
    try:
        host.run()
    except Exception:  # noqa: BLE001 - the tool server keeps serving; the reason is in host.log.
        log("window host stopped: " + traceback.format_exc(limit=6))
        claim.wait_for_stop()


if __name__ == "__main__":
    sys.exit(main())
