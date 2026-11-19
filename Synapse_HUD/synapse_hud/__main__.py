"""Entry point (IMP-0004, IMP-0010, IMP-0012): `pythonw -m synapse_hud` holds the one-copy mutex, serves the tool
server on the config record's port, runs the window host (every dock its own window, the trusted ask surface) on the
main thread, and runs until its stop event is set.

--runtime DIR runs on another runtime folder (the tests); --port N serves on another port (0: any free one);
--no-windows runs the tool server alone (the tests, so no window ever opens on the owner's PC). With windows, behaviours
marked to run once at start (the Programs dock filling itself with the apps used most) run beside the window host.
Every enabled service Synapse runs is started at start-up and stopped at a clean stop (services_run.py); each service
and linked host's ssh tunnel is recorded as it starts, and what a HUD that was killed left running is ended before
this one starts its own (children.py). --watcher PID: the watcher that started it, replaced if it is killed while
this runs (supervisor.keep_watched). The running record
(runtime/service.json) holds the pid and the port once the port answers. A config record that cannot be read, or a port
that cannot be taken, exits 2 with the reason in runtime/service.log, which also gets the lifecycle lines starting,
started (with the port), stopping and stopped, as Synapse_Overlay's (and where the watcher, synapse_hud/supervisor.py,
which starts this again after an unexpected stop, logs each restart); the window host logs to runtime/host.log, and the
providers' answer-back worker (synapse_hud/service/providers.py) logs each outcome to runtime/providers.log, and the
cameras (synapse_hud/core/cameras) log a finding or reader that failed to runtime/cameras.log, the screens
(synapse_hud/core/screens) log what they find and open to runtime/screens.log, the lights (synapse_hud/core/lighting)
a route, device or state file that failed to runtime/lighting.log, and the linked hosts (synapse_hud/core/linked.py)
each Set up and a failed round to runtime/linked.log, and the tailnet listener (synapse_hud/service/remote.py) where it
answers and each request it refused to runtime/remote.log. As Synapse_Overlay's logs, each line is
dated and each log rolls over at 1 MB, keeping three old files (host.log.1 to host.log.3); a crash the Python code
cannot catch (a fault in WebView2 or a driver) writes every thread's stack to runtime/crash.log.
"""
from __future__ import annotations

import argparse
import faulthandler
import json
import os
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
    parser.add_argument("--watcher", type=int, default=None, help="the pid of the watcher that started this HUD")
    args = parser.parse_args(argv)
    claim = lifecycle.Claim.take(args.runtime)
    if claim is None:
        return 0  # One copy per session: a second start finds the mutex held and exits.
    try:
        from synapse_hud import children
        args.runtime.mkdir(parents=True, exist_ok=True)
        service_log = _quiet(_log_file(args.runtime / "service.log"))  # A failed line never stops a start or a stop.
        service_log(f"starting: pid {os.getpid()}, runtime {args.runtime}")  # The lifecycle lines, as the overlay's.
        children.end_left(args.runtime, service_log)  # What a killed HUD left running.
        if args.watcher is not None:  # A watcher killed while this runs is replaced (supervisor.keep_watched).
            from synapse_hud import supervisor
            threading.Thread(target=supervisor.keep_watched, args=(args.runtime, claim, args.watcher),
                             kwargs={"port": args.port, "windows": not args.no_windows}, daemon=True,
                             name="keep-watched").start()
        from synapse_hud.service import build
        try:
            store, services, server, parts = build(args.runtime, port=args.port)
        except Exception as e:  # noqa: BLE001 - logged by type and reason, then exit 2 (REQ-0051).
            args.runtime.mkdir(parents=True, exist_ok=True)
            service_log(f"start-up failed: {type(e).__name__}: {str(e)[:2000]}")
            return 2
        host_log = _log_file(Path(args.runtime) / "host.log")
        crash = _crash_log(Path(args.runtime))
        for node_id, why in parts["seed"]["kept_whole"].items():  # A shipped change his record could not take.
            host_log(f"seed upgrade: {node_id} kept as the owner had it; the shipped change merged into it breaks its "
                     f"kind: {'; '.join(why)[:2000]}")
        if parts["seed"]["replaced"]:  # An agent's or provider's rows that held a shipped id, gone for the shipped one.
            host_log(f"seed upgrade: an agent's or provider's rows held a shipped id and were replaced: "
                     f"{', '.join(parts['seed']['replaced'])[:2000]}")
        providers, runner, cameras = parts["providers"], parts["runner"], parts["cameras"]
        screens, lights = parts["screens"], parts["lights"]
        linked, remote = parts["linked"], parts["remote"]
        remote.emit = remote.pages.emit = _line_log(Path(args.runtime) / "remote.log")
        tracked = children.Children(args.runtime)  # Recorded as each starts, so a killed HUD's are ended next start.
        runner.popen = tracked.track(runner.popen, "a service Synapse runs")
        linked.popen = tracked.track(linked.popen, "a linked host's ssh tunnel")
        linked.emit = _line_log(Path(args.runtime) / "linked.log")
        providers.emit = _line_log(Path(args.runtime) / "providers.log")
        cameras.emit = cameras.feeds.emit = _line_log(Path(args.runtime) / "cameras.log")
        screens.emit = _line_log(Path(args.runtime) / "screens.log")
        lights.emit = _line_log(Path(args.runtime) / "lighting.log")
        voice = parts["voice"]
        voice_log = _line_log(Path(args.runtime) / "voice.log")
        voice.emit = voice.speech.emit = voice.engine.emit = voice.devices.emit = voice_log
        try:
            server.start()
            remote.start()  # Answers on this PC's Tailscale address once it has one; sends items due to phone.
            providers.start()
            screens.start()  # Finds phones, tablets and TVs over adb (once platform-tools is in runtime/tools).
            linked.start()  # Keeps each linked host's SSH tunnel and reads its status and cameras.
            cameras.start()  # Finds this PC's cameras every few seconds; none is turned on until a window opens.
            lights.start()  # Drives no light until lighting_follow is on (the Lights panel or lights_set).
            voice.start()  # Kokoro loads with the first sentence; nothing is said until something asks.
            threading.Thread(target=runner.start_enabled, daemon=True, name="services-start").start()
            parts["tools"].containers.run_sweeper()  # Containers whose lifetime ends go at its end.
            lifecycle.write_state(args.runtime, state="running", port=server.port)
            service_log(f"started: port {server.port}")
            if args.no_windows:
                claim.wait_for_stop()
            else:
                run_host(args.runtime, store, parts, claim, log=host_log)
        finally:
            service_log("stopping")
            runner.close()  # Each service Synapse started is stopped, before the store closes.
            voice.close()  # Speech stops and its speakers close, before the store.
            lights.close()  # Synapse's OpenRGB ends; the lighting keeper keeps iCUE's devices lit; before the store.
            cameras.close()  # Every camera stops and every picture's stream ends, before the server closes.
            linked.close()  # After the cameras stop reading it: every tunnel's ssh ends.
            screens.close()  # The screens' panels and adb reverse tunnels are removed.
            providers.close()
            remote.close()  # Its listener and any ask held open end, before the tool server.
            server.close()
            services.close()
            store.close()
            tracked.clear()  # Each was stopped above.
            faulthandler.disable()
            crash.close()
            service_log("stopped")
    finally:
        lifecycle.clear_state(args.runtime)
        claim.release()
    return 0


LOG_BYTES, LOGS_KEPT = 1_000_000, 3  # As Synapse_Overlay's logs: roll over at 1 MB, keep three old files.


def _log_file(path, max_bytes=LOG_BYTES, kept=LOGS_KEPT):
    """A writer of dated lines to path. Once path reaches max_bytes it becomes path.1 (path.1 becomes path.2, and so
    on, the oldest beyond kept dropped) and a new path is started."""
    path, lock = Path(path), threading.Lock()

    def write(line):
        with lock:
            try:
                if path.stat().st_size >= max_bytes:
                    for n in range(kept - 1, 0, -1):
                        older = path.with_name(f"{path.name}.{n}")
                        if older.exists():
                            older.replace(path.with_name(f"{path.name}.{n + 1}"))
                    path.replace(path.with_name(f"{path.name}.1"))
            except OSError:
                pass  # No log yet, or one held open elsewhere: write on to the one there is.
            with open(path, "a", encoding="utf-8") as f:
                f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + line + "\n")
    return write


def _quiet(write):
    """write, but a line that cannot be written (the disk full, the file held) is dropped instead of raising."""
    def quiet(line):
        try:
            write(line)
        except OSError:
            pass
    return quiet


def _line_log(path):
    """One JSON line per answer-back outcome (ask id, provider, outcome, why), never the line sent."""
    write = _log_file(path)
    return lambda line: write(json.dumps(line))


def _crash_log(runtime):
    """runtime/crash.log, which gets every thread's stack if the process dies in native code, as Synapse_Overlay's."""
    f = open(Path(runtime) / "crash.log", "a", encoding="utf-8")
    f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + "started\n")
    f.flush()
    faulthandler.enable(file=f, all_threads=True)
    return f


def run_host(runtime, store, parts, claim, log=None):
    """The window host on this (the main) thread until the stop event is set."""
    from synapse_hud.host.host import Host
    log = log or _log_file(Path(runtime) / "host.log")

    host = Host(store, parts["permissions"], parts["behaviours"], parts["answers"], log=log, runner=parts["runner"],
                attention=parts["attention"], cameras=parts["cameras"], screens=parts["screens"],
                linked=parts["linked"], voice=parts.get("voice"), modes=parts.get("modes"), kept=parts.get("kept"),
                providers=parts.get("providers"), runtime=Path(runtime), approvals=parts.get("approvals"))
    if parts.get("scene") is not None:
        parts["scene"].host = host  # scene_capture and scene_snapshot picture this host's windows (REQ-0048).
    if parts.get("tools") is not None:
        parts["tools"].monitor = host  # monitor_get reads this host's stack monitor sampler.
        host.containers = parts["tools"].containers  # the owner's x and typed values on agents' containers.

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
