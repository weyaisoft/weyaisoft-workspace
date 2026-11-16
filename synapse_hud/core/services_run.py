"""The services Synapse runs (REQ-0035; Synapse_Overlay's services_run.py, docs/reference/overlay-buttons/services.md):
the service.enable, service.disable and service.restart capabilities and Runner, which starts, watches and stops the
program a service record names. No window code.

A service record that says how to run it (run_exe, run_args, run_cwd) can be enabled on the Services panel, so Synapse
runs it and starts it again whenever Synapse starts. Synapse keeps the process it started (no shell, no window, a
process group of its own) and each service's state: stopped, starting (started, its manual's host and port not
answering yet), running, failed with the reason (it could not start, ended by itself with its exit code, or did not
answer within service_run.start_wait_s), or elsewhere (it answers but Synapse holds no process for it). A service
Synapse holds no process for is checked for an answer every service_run.poll_s; answering means a connection to its
manual URL's host and port is accepted within service_run.connect_s. The waits are settings the service kind declares,
resolved at the record.

Enable sets the record's enabled and starts it unless it already answers. Disable and Restart are asked first: the
Services panel holds permission rules that ask the owner (data), and the ask says what will happen (asks()); on his
Approve the run goes on (Behaviours.resume) and is checked again here (prepare): disable clears enabled and stops it,
restart stops it, waits for it to end, then starts it. Stopping calls the stop tool the record names (tool.run's
Services, with no inputs), waiting up to service_run.stop_wait_s for the process Synapse holds to end or the service
to stop answering; with no stop tool, or one that failed or left the process running, Synapse ends the process tree it
started (end_tree: taskkill naming each process by its pid, hidden), forced (/F) after stop_wait_s, or at once when
taskkill without /F does not succeed. It never ends any other process: the tree is the process its own Popen holds a
handle to and each process one of them started, a child counted only when it was created no earlier than its parent
(a parent pid alone may be an older process's whose parent ended and whose pid was reused), and a handle is held on
each from that check until taskkill ends, so Windows reuses none of their pids in between. A service running
elsewhere is offered Disable and Restart only when it names a stop tool; with none, its line says to stop it where it
runs.

At start-up (start_enabled) every enabled service not already answering is started (the answer checks run together);
at a clean stop (close) each service Synapse started is stopped. Process handles and states live in memory only.
Every word the panel shows, and the ask's, is a field of the service list record (kind service_list).
"""
from __future__ import annotations

import os
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

from .capabilities import NODE_ID, Capability, CapabilityError
from .store import StaleRevision
from .tree import Tree

ACTS = ("enable", "disable", "restart")
RUN_FIELDS = ("name", "run_exe", "run_args", "run_cwd", "stop_tool")  # What an ask names; Approve covers them.
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["service"], "properties": {"service": NODE_ID}}
WATCH_S = 0.25


def answers(url, timeout):
    """Whether a connection to the manual URL's host and port is accepted within timeout seconds."""
    parts = urlsplit(url or "")
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
        if not parts.hostname:
            return False
        with socket.create_connection((parts.hostname, port), timeout=timeout):
            return True
    except (OSError, ValueError):
        return False


def members(root, table):
    """The root and each process it, or one of those, started, from table {pid: (parent pid, created)}. A process
    counts as a member's child only when its parent pid is that member's and it was created no earlier than that
    member: one created before is an older process whose parent ended and whose pid the member now has."""
    if (table.get(root) or (None, None))[1] is None:
        return [root] if root in table else []
    kids = {}
    for pid, (ppid, _) in table.items():
        kids.setdefault(ppid, []).append(pid)
    out, stack = [root], [root]
    while stack:
        parent = stack.pop()
        for pid in kids.get(parent, ()):
            created = table[pid][1]
            if pid not in out and created is not None and created >= table[parent][1]:
                out.append(pid)
                stack.append(pid)
    return out


def end_tree(pid, force, wait_s):
    """End the process Synapse started and the processes it started (members), each named to taskkill by its own pid
    (/PID a /PID b ..., and /F when force; hidden, no shell; never /T, which follows parent pids alone). A handle is
    held on each from the check to taskkill's end, so none of the pids it names can be reused in between. Returns
    taskkill's exit code (0: each was ended or asked to close; 0 too when none is left), or None when it did not
    finish."""
    import ctypes
    from ctypes import wintypes

    import psutil

    from .programs import CREATE_NO_WINDOW, system_program
    table = {p.pid: (p.info["ppid"], p.info["create_time"]) for p in psutil.process_iter(["ppid", "create_time"])}
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.OpenProcess.argtypes, k.OpenProcess.restype = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD], wintypes.HANDLE
    k.CloseHandle.argtypes, k.CloseHandle.restype = [wintypes.HANDLE], wintypes.BOOL
    handles, pids = [], []
    try:
        for member in members(pid, table):
            handle = k.OpenProcess(0x1000, False, member)  # PROCESS_QUERY_LIMITED_INFORMATION: holds the pid.
            if not handle:
                continue  # Ended since the look.
            handles.append(handle)
            try:  # The process the handle holds is the one checked (not a new one on a reused pid).
                if psutil.Process(member).create_time() == table[member][1]:
                    pids.append(member)
            except psutil.Error:
                pass
        if not pids:
            return 0
        proc = subprocess.Popen([system_program("taskkill.exe"), *[a for p in pids for a in ("/PID", str(p))]]
                                + (["/F"] if force else []), shell=False, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=CREATE_NO_WINDOW)
        try:
            return proc.wait(timeout=wait_s + 5)
        except subprocess.TimeoutExpired:
            return None
    finally:
        for handle in handles:
            k.CloseHandle(handle)


def fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def clip(text, n):
    return text if len(text) <= n else text[:max(0, n - 1)].rstrip() + "…"


class Runner:
    """The services Synapse runs. services: services.Services (stop tools), or None; popen(argv, folder) starts a
    program hidden in a process group of its own (programs.System.popen); answer(url, timeout) and kill(pid, force,
    wait_s) stand in for the network and taskkill in tests."""

    def __init__(self, store, services=None, popen=None, answer=answers, kill=end_tree, watch_s=WATCH_S):
        from .programs import System
        self.store, self.services, self.answer, self.kill, self.watch_s = store, services, answer, kill, watch_s
        self.popen = popen or (lambda argv, folder: System().popen(argv, folder, group=True))
        self.tree = Tree(store)
        self.lock = threading.RLock()
        self.held = {}  # record id -> {"proc", "stopping", "since"}: the processes Synapse started and holds
        self.last = {}  # record id -> (state, reason) for the last thing that happened to it
        self.answering = {}  # record id -> bool, for services Synapse holds no process for (the poll's last check)
        self.doing = {}  # record id -> "stopping" or "starting": an approved Disable or Restart under way
        self.listeners = []  # Called with no arguments when a state changes (the window host redraws).
        self.stopped = threading.Event()
        self.threads = []

    # Records and states.

    def records(self):
        return sorted(self.store.nodes("service"), key=lambda r: (r["order"], r["id"]))

    def record(self, rid):
        rec = self.store.get(rid) if isinstance(rid, str) else None
        return rec if rec is not None and rec["kind"] == "service" else None

    def waits(self, rid):
        return self.tree.settings(rid)["values"]["service_run"]

    def state(self, rid):
        """(state, reason) of a service now."""
        with self.lock:
            if rid in self.held:
                return self.last.get(rid, ("starting", None))
            if self.answering.get(rid):
                return "elsewhere", None
            return self.last.get(rid, ("stopped", None))

    def offered(self, rec):
        """The acts the service's line offers now: Enable while not enabled; Disable and Restart while enabled and
        stoppable (not running elsewhere with no stop tool); nothing while a Disable or Restart is under way."""
        f = rec["fields"]
        if not f.get("run_exe"):
            return []
        with self.lock:
            if rec["id"] in self.doing:
                return []
            state, _ = self.state(rec["id"])
        enabled = f.get("enabled") is True
        stoppable = not (state == "elsewhere" and not f.get("stop_tool"))
        return (["enable"] if not enabled else []) + (["disable", "restart"] if enabled and stoppable else [])

    def lines(self, service_list):
        """The list's lines as the page draws them: {id, label, state, status, acts: [{id, label, icon}]}, worded by
        the service list record's fields."""
        f = service_list["fields"]
        w, out = f["words"], []
        for rec in self.records():
            r = rec["fields"]
            if not r.get("run_exe"):
                out.append({"id": rec["id"], "label": r["name"], "state": "not_run", "status": f["not_run"],
                            "acts": []})
                continue
            with self.lock:
                state, reason = self.state(rec["id"])
                doing, held = self.doing.get(rec["id"]), self.held.get(rec["id"])
            enabled = r.get("enabled") is True
            text = (w["enabled"] if enabled else w["disabled"]) + ", " + w[doing or state]
            if held and state in ("starting", "running"):
                text += fill(w["pid"], pid=held["proc"].pid)
            if reason:
                text += fill(w["reason"], reason=reason)
            elif state == "elsewhere" and enabled and not r.get("stop_tool") and not doing:
                text += w["no_stop_tool"]
            offered = self.offered(rec)
            out.append({"id": rec["id"], "label": r["name"], "state": state, "status": clip(text, f["status_max"]),
                        "acts": [{k: a[k] for k in ("id", "label", "icon") if k in a}
                                 for a in f["acts"] if a["id"] in offered]})
        return out

    # The capabilities.

    def problems(self, act, inputs, element):
        """Why act cannot run now on the service picked (checked when run, and again on the owner's Approve)."""
        w = element["fields"]["words"]
        rec = self.record(inputs.get("service"))
        if rec is None:
            return [fill(w["no_service"], id=str(inputs.get("service"))[:60])]
        name = rec["fields"]["name"]
        if not rec["fields"].get("run_exe"):
            return [fill(w["no_run"], name=name)]
        with self.lock:
            doing = self.doing.get(rec["id"])
        if doing:
            return [fill(w["already"], name=name, doing=w[doing])]
        if act not in self.offered(rec):
            label = next((a["label"] for a in element["fields"]["acts"] if a["id"] == act), act)
            return [fill(w["not_offered"], name=name, act=label)]
        return []

    def binds(self, inputs):
        """What an ask on the service picked names: its id and how Synapse runs and stops it."""
        rec = self.record(inputs.get("service"))
        return None if rec is None else [rec["id"], *(rec["fields"].get(k) for k in RUN_FIELDS)]

    def asks(self, act, inputs, element):
        """The ask's words for Disable and Restart: what Synapse will do, and how it stops it."""
        rec = self.record(inputs.get("service"))
        if act == "enable" or rec is None:
            return None
        w, f = element["fields"]["words"], rec["fields"]
        with self.lock:
            held = self.held.get(rec["id"])
        how = (fill(w["how_tool"], tool=f["stop_tool"]) if f.get("stop_tool") else
               fill(w["how_tree"], pid=held["proc"].pid) if held else w["how_none"])
        program = clip(subprocess.list2cmdline([f.get("run_exe") or "", *f.get("run_args", [])]), 600)
        return {"what": w["ask_title"],
                "where": fill(w["ask_" + act], name=f["name"], how=how, program=program)}

    def run(self, act, ctx):
        rid = ctx.inputs["service"]
        if act == "enable":
            self.set_enabled(rid, True)
            self.spawn(self.enable_start, rid)
        else:
            if act == "disable":
                self.set_enabled(rid, False)
            with self.lock:
                self.doing[rid] = "stopping"
            self.spawn(self.stop_then_start if act == "restart" else self.stop_only, rid)
            self.changed()
        ctx.report("done", result={"service": rid, "act": act})

    def set_enabled(self, rid, on):
        for _ in range(3):  # Another write between the read and this one: read again.
            rec = self.record(rid)
            if rec is None:
                raise CapabilityError(f"there is no service {rid}")
            if rec["fields"].get("enabled") is on:
                return
            try:
                self.store.update(rid, {"fields": {**rec["fields"], "enabled": on}}, rec["revision"])
                return
            except StaleRevision:
                continue
        raise CapabilityError(f"{rid} kept changing; it was not changed")

    # Starting and stopping (their own threads).

    def spawn(self, target, *args):
        thread = threading.Thread(target=target, args=args, daemon=True, name=f"service-{target.__name__}")
        with self.lock:
            self.threads = [t for t in self.threads if t.is_alive()] + [thread]
        thread.start()
        return thread

    def changed(self):
        for listener in list(self.listeners):
            listener()

    def set(self, rid, state, reason):
        with self.lock:
            self.last[rid] = (state, clip(reason, 300) if reason else None)
        self.changed()

    def enable_start(self, rid):
        """Just enabled: started unless it already answers (then it is running elsewhere)."""
        rec = self.record(rid)
        if rec is not None and self.answer(rec["fields"]["manual_url"], self.waits(rid)["connect_s"]):
            with self.lock:
                if rid not in self.held:
                    self.answering[rid] = True
            self.changed()
            return
        self.start(rid)

    def start(self, rid):
        """Start a service's program, hidden, in its own process group (not if Synapse already holds one)."""
        from .programs import problem
        rec = self.record(rid)
        with self.lock:
            if rec is None or not rec["fields"].get("run_exe") or rid in self.held or self.stopped.is_set():
                return
            f = rec["fields"]
            exe, args = f["run_exe"], list(f.get("run_args", []))
            folder = f.get("run_cwd") or os.path.dirname(exe)
            why = problem({"program": exe, "args": args, "folder": folder})
            if why:
                self.set(rid, "failed", "could not start: " + why.replace("inputs.program", "its program")
                         .replace("inputs.folder", "its folder"))
                return
            try:
                proc = self.popen([exe, *args], folder)
            except (OSError, ValueError) as e:
                self.set(rid, "failed", f"could not start: {type(e).__name__}: {e}")
                return
            entry = {"proc": proc, "stopping": False, "since": time.monotonic()}
            self.held[rid] = entry
            self.answering.pop(rid, None)
            self.set(rid, "starting", None)
        self.spawn(self.watch, rid, entry)

    def watch(self, rid, entry):
        """Follow a process Synapse started: running once it answers, failed if it does not within start_wait_s, and
        stopped (asked) or failed with its exit code (by itself) when it ends."""
        proc = entry["proc"]
        rec = self.record(rid)
        url = rec["fields"]["manual_url"] if rec else None
        waits = self.waits(rid) if rec else {"start_wait_s": 60, "connect_s": 0.5}
        while True:
            code = proc.poll()
            with self.lock:
                if self.held.get(rid) is not entry:
                    return
                if code is not None:
                    del self.held[rid]
                    if entry["stopping"]:
                        self.set(rid, "stopped", None)
                    else:
                        self.set(rid, "failed", f"ended with exit code {code}")
                    return
                state = self.last.get(rid, ("starting", None))[0]
            if state == "starting":
                if url and self.answer(url, waits["connect_s"]):
                    with self.lock:
                        if self.held.get(rid) is entry and self.last.get(rid, ("starting",))[0] == "starting":
                            self.set(rid, "running", None)
                elif time.monotonic() - entry["since"] > waits["start_wait_s"]:
                    with self.lock:
                        if self.held.get(rid) is entry and self.last.get(rid, ("starting",))[0] == "starting":
                            self.set(rid, "failed", f"not answering after {waits['start_wait_s']:g} s")
            time.sleep(self.watch_s)

    def stop_only(self, rid):
        try:
            done, why = self.stop(rid)
            if not done:
                self.set(rid, "failed", f"could not stop it: {why}")
        finally:
            with self.lock:
                self.doing.pop(rid, None)
            self.changed()

    def stop_then_start(self, rid):
        try:
            done, why = self.stop(rid)
            if done:
                with self.lock:
                    self.doing[rid] = "starting"
                self.changed()
                self.start(rid)
            else:
                self.set(rid, "failed", f"could not stop it: {why}")
        finally:
            with self.lock:
                self.doing.pop(rid, None)
            self.changed()

    def stop(self, rid):
        """Stop a service: (True, None) once it is stopped, else (False, why). Its stop tool first when it names one;
        else, or if that leaves the process Synapse started running, that process's tree ended."""
        rec = self.record(rid)
        with self.lock:
            entry = self.held.get(rid)
            if entry is not None:
                entry["stopping"] = True
        f = rec["fields"] if rec else {}
        url, tool = f.get("manual_url"), f.get("stop_tool")
        waits = self.waits(rid) if rec else {"stop_wait_s": 10, "connect_s": 0.5}
        why = None
        if tool:
            try:
                if self.services is None:
                    raise CapabilityError("there is no services connection")
                self.services.call(f["name"], tool, {}, owner=rec["owner"])
            except Exception as e:  # noqa: BLE001 - the stop failed; its reason is shown on the line.
                why = f"its stop tool failed: {clip(str(e) or type(e).__name__, 200)}"
            if why is None and self.wait(lambda: self.gone(rid, entry, url, waits), waits["stop_wait_s"]):
                self.forget(rid, entry)  # Before a restart's start, which skips a service still held.
                return True, None
            if entry is None:
                return False, why or f"still answering {waits['stop_wait_s']:g} s after its stop tool"
        elif entry is None:
            if url and self.answer(url, waits["connect_s"]):
                return False, "Synapse did not start it and it has no stop tool"
            return True, None
        proc = entry["proc"]  # Held here, so its handle stays open and its pid cannot be reused.
        if proc.poll() is None:
            asked = self.kill(proc.pid, False, waits["stop_wait_s"]) == 0  # Not 0: some could not be asked to close.
            if not self.wait(lambda: proc.poll() is not None, waits["stop_wait_s"] if asked else 0):
                self.kill(proc.pid, True, waits["stop_wait_s"])
                if not self.wait(lambda: proc.poll() is not None, 5):
                    return False, f"its process (pid {proc.pid}) did not end"
        self.forget(rid, entry)
        return True, None

    def forget(self, rid, entry):
        """A stopped process Synapse held is let go now: the watcher may not have seen the end yet."""
        if entry is None:
            return
        with self.lock:
            if self.held.get(rid) is entry:
                del self.held[rid]
                self.set(rid, "stopped", None)

    def gone(self, rid, entry, url, waits):
        """After a stop tool: the process Synapse holds has ended, or (holding none) the service stopped answering."""
        if entry is not None:
            return entry["proc"].poll() is not None
        gone = not (url and self.answer(url, waits["connect_s"]))
        if gone:
            with self.lock:
                self.answering[rid] = False
            self.set(rid, "stopped", None)
        return gone

    def wait(self, done, seconds):
        end = time.monotonic() + seconds
        while not done():
            if time.monotonic() >= end:
                return False
            time.sleep(self.watch_s)
        return True

    # Start-up, the poll and the end.

    def start_enabled(self):
        """At start-up: every enabled service that is not already answering is started (the answer checks run
        together, so start-up waits for the slowest, not their sum); then the poll runs."""
        rows = [r for r in self.records() if r["fields"].get("run_exe") and r["fields"].get("enabled") is True]

        def answering(rec):
            try:
                return self.answer(rec["fields"]["manual_url"], self.waits(rec["id"])["connect_s"])
            except Exception:  # noqa: BLE001 - not answering: it is started, and fails there with its reason.
                return False
        with ThreadPoolExecutor(max_workers=max(1, len(rows)), thread_name_prefix="service-answer") as pool:
            up = list(pool.map(answering, rows))
        for rec, on in zip(rows, up):
            if on:
                with self.lock:
                    self.answering[rec["id"]] = True
            else:
                self.start(rec["id"])
        self.changed()
        self.spawn(self.poll_loop)

    def poll(self):
        """Check whether each service Synapse runs but holds no process for answers; a change redraws."""
        changed = False
        for rec in self.records():
            rid = rec["id"]
            if rec["fields"].get("run_exe") and rid not in self.held:
                now = self.answer(rec["fields"]["manual_url"], self.waits(rid)["connect_s"])
                with self.lock:
                    if rid not in self.held and self.answering.get(rid, False) != now:
                        self.answering[rid], changed = now, True
        if changed:
            self.changed()

    def poll_loop(self):
        while True:
            try:
                every = min([self.waits(r["id"])["poll_s"] for r in self.records()] or [5])
            except Exception:  # noqa: BLE001 - the store is closing.
                every = 5
            if self.stopped.wait(every):
                return
            try:
                self.poll()
            except Exception:  # noqa: BLE001 - the next poll tries again.
                pass

    def close(self, timeout=None):
        """Synapse is stopping: the poll ends, nothing new starts, and every service Synapse started is stopped (in
        parallel, as Disable stops it but with no ask); then the other threads are waited for, all within timeout."""
        self.stopped.set()
        with self.lock:
            rids = sorted(self.held)
        if timeout is None:
            timeout = max([self.waits(r)["stop_wait_s"] for r in rids if self.record(r)] or [10]) + 10
        threads = [self.spawn(self.stop, rid) for rid in rids]
        end = time.monotonic() + timeout
        for thread in threads:
            thread.join(max(0.0, end - time.monotonic()))
        with self.lock:
            others = [t for t in self.threads if t.is_alive() and t is not threading.current_thread()]
        for thread in others:
            thread.join(max(0.0, end - time.monotonic()))


def capabilities(runner=None):
    def one(act, description):
        def problems(ctx):
            if runner is None:
                return ["services are not run here"]
            return runner.problems(act, ctx.inputs, ctx.element)
        return Capability(f"service.{act}", description, SCHEMA, lambda ctx: runner.run(act, ctx), prepare=problems,
                          targets=lambda inputs, element: [inputs["service"]],
                          asks=(lambda inputs, element: runner.asks(act, inputs, element)) if runner else None,
                          before_ask=(lambda inputs, element: runner.problems(act, inputs, element)) if runner
                          else None, binds=lambda inputs, element: runner.binds(inputs) if runner else None)
    return [one("enable", "Enables a service Synapse runs (started whenever Synapse starts) and starts it unless it "
                          "already answers."),
            one("disable", "Stops a service Synapse runs (its stop tool, else the process tree Synapse started) and "
                           "no longer starts it with Synapse."),
            one("restart", "Stops a service Synapse runs, waits for it to end, then starts it again.")]
