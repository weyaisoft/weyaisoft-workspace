"""The processes the HUD starts that end with it (issue 181 item 3): the services it runs (core/services_run.Runner) and
each linked host's ssh tunnel (core/linked.LinkedHosts). A clean stop ends them (Runner.close, LinkedHosts.close); a
HUD that is killed or crashes cannot, and the next HUD would start its own beside them (a service still starting, a
tunnel on a new port). So each one is recorded in runtime/children.json as it starts (its pid, start time and what
it is), and the next HUD to start on that runtime folder, before it starts any of its own, ends each recorded process
still running (end_left) and the processes it started, through core/programs.end_tree, the walk every part of Synapse
uses: each process bound to its start time, so a pid Windows has since given to another process is never ended.
Each entry also names the HUD that started it (its pid and start time), and one whose HUD still runs is never ended:
a HUD started on a copy of another's runtime folder (children.json copied with it) leaves that HUD's processes alone.
Nothing is ended by name or pattern. A clean stop removes the record. Programs the owner starts from a dock
(program.start) are his and are never recorded.
"""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path

import psutil

from synapse_hud import lifecycle

FILE = "children.json"


def path(runtime):
    return Path(runtime) / FILE


def _read(runtime):
    try:
        entries = json.loads(path(runtime).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [e for e in entries if isinstance(e, dict) and type(e.get("pid")) is int
            and isinstance(e.get("created"), (int, float)) and _hud(e) is not None] if isinstance(entries, list) else []


def _hud(entry):
    """{"pid", "created"} of the HUD that recorded entry, or None when the entry does not name one."""
    hud = entry.get("hud")
    if isinstance(hud, list) and len(hud) == 2 and type(hud[0]) is int and isinstance(hud[1], (int, float)):
        return {"pid": hud[0], "created": hud[1]}
    return None


def _same(entry):
    """Whether the process recorded is still running (its pid names the process started at the recorded time)."""
    try:
        return psutil.Process(entry["pid"]).create_time() == entry["created"]
    except psutil.Error:
        return False


class Children:
    """runtime/children.json, written as each process is started: track(popen, what) is popen with the process it
    starts recorded."""

    def __init__(self, runtime):
        self.runtime, self.lock = Path(runtime), threading.Lock()
        me = psutil.Process()
        self.hud = [me.pid, me.create_time()]  # This HUD: what it records is ended only once it no longer runs.

    def track(self, popen, what):
        def start(*args, **kwargs):
            proc = popen(*args, **kwargs)
            self.add(proc.pid, what)
            return proc
        return start

    def add(self, pid, what):
        with self.lock:
            try:
                created = psutil.Process(pid).create_time()
            except psutil.Error:
                return  # It has ended already.
            entry = {"pid": pid, "created": created, "what": what, "hud": self.hud}
            entries = [e for e in _read(self.runtime) if _same(e)] + [entry]
            tmp = path(self.runtime).with_suffix(".tmp")
            tmp.write_text(json.dumps(entries), encoding="utf-8")
            os.replace(tmp, path(self.runtime))

    def clear(self):
        with self.lock:
            path(self.runtime).unlink(missing_ok=True)


def end_left(runtime, log, end=None):
    """Before this HUD starts its own: end each process the last HUD on runtime recorded that is still running, and
    what it started (end_tree, forced: that HUD can no longer stop it the polite way), each held by a handle from the
    start-time check until it is ended so its pid cannot be given out in between; then remove the record. Returns the
    pids ended."""
    from synapse_hud.core.programs import end_tree
    end = end or end_tree
    ended = []
    for entry in _read(runtime):
        held = lifecycle.Process(entry["pid"])
        try:
            if not held.handle or not _same(entry) or _same(_hud(entry)):
                continue  # Ended already, its pid given out again, or its HUD still runs (a copied runtime folder).
            code = end(entry["pid"], True, 0)
            ended.append(entry["pid"])
            log(f"children: ended {str(entry.get('what'))[:120]} (pid {entry['pid']}) and what it started, left "
                f"running by a HUD that stopped unexpectedly (taskkill exit {code})")
        finally:
            held.close()
    path(runtime).unlink(missing_ok=True)
    return ended
