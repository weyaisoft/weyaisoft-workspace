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

The rest of Synapse_Overlay's services_run (docs/reference/overlay-buttons/services.md, Agents and Status):
- Settings' Services rows (core/settings.py, a records list) show each run service's status line (row_status) and are
  checked by row_check: a service Synapse holds a process for is not renamed or removed, and a program to run must
  be one that can start.
- status(): a service's own status (host-status.v2, Synapse_Overlay's overlay-status.v2) from its status tool (called
  through tool.run's Services with its owner's rights, no inputs) or a GET on its status path at its manual URL's
  loopback host and port, with its token as a bearer when it has one; statuses() reads them together, one check in
  flight per service, each waited for up to a limit. A reply that fails the schema is unknown with the rule it broke.
- service.tool: the stack monitor's Restart and Unload, its owner's own restart or unload tool called with no inputs,
  asked first by the monitor's rules; ends no process.
- listing() and request(): services_list and service_request for agents, every act an ask, Enable included; on the
  grant the same calls as the owner's (apply).
"""
from __future__ import annotations

import http.client
import json
import os
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator

from .capabilities import NODE_ID, Capability, CapabilityError
from .programs import end_tree, members  # noqa: F401 - members: the walk end_tree uses, shared with programs.py
from .store import StaleRevision
from .tree import Tree

ACTS = ("enable", "disable", "restart")
TOOL_ACTS = ("restart", "unload")  # Input pattern: the record fields <act>_tool a call may name (restart_tool, unload_tool).
RUN_FIELDS = ("name", "run_exe", "run_args", "run_cwd", "stop_tool")  # What an ask names; Approve covers them.
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["service"], "properties": {"service": NODE_ID}}
TOOL_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["service", "act"],
               "properties": {"service": NODE_ID, "act": {"enum": list(TOOL_ACTS)}}}
WATCH_S = 0.25
STATUS_BODY_MAX = 1 << 20  # Security cap: a status reply past 1 MiB is refused unread (as the linked hosts' BODY_MAX).
STATUS = Draft202012Validator(json.loads((Path(__file__).resolve().parents[2] / "data" / "schemas" /
                                          "host-status.v2.schema.json").read_text(encoding="utf-8")))


def get_status(url, token, timeout, w):
    """(JSON, None) or (None, why) from a GET on a loopback URL with its token as a bearer; no redirect is followed and
    nothing the reply says is quoted in why, which is worded by the service list's words w."""
    from .services import loopback
    if not loopback(url):
        return None, w["status_not_local"]
    parts = urlsplit(url)
    conn = (http.client.HTTPSConnection if parts.scheme == "https" else http.client.HTTPConnection)(
        parts.hostname, parts.port, timeout=timeout)
    try:
        conn.request("GET", (parts.path or "/") + (f"?{parts.query}" if parts.query else ""),
                     headers={"Authorization": f"Bearer {token}"} if token else {})
        reply = conn.getresponse()
        body = reply.read(STATUS_BODY_MAX + 1)
    except (OSError, http.client.HTTPException) as e:
        return None, fill(w["status_silent"], kind=type(e).__name__)
    finally:
        conn.close()
    if reply.status != 200:
        return None, fill(w["status_http"], status=int(reply.status))
    if len(body) > STATUS_BODY_MAX:
        return None, w["status_big"]
    try:
        return json.loads(body.decode("utf-8")), None
    except (UnicodeDecodeError, ValueError):
        return None, w["status_not_json"]


def status_problem(reply, w):
    """None when reply fits host-status.v2, else the first rule it breaks, by where and which rule (not its text)."""
    errors = sorted(STATUS.iter_errors(reply), key=lambda e: list(map(str, e.absolute_path)))
    if not errors:
        return None
    where = "/".join(map(str, errors[0].absolute_path)) or w["status_whole"]
    return fill(w["status_unfit"], where=where, rule=errors[0].validator)


def status_text(status, f):
    """A status's words after its state: version, up <duration>, detail (Synapse_Overlay monitor.py _status_text), in
    the service list's fields f."""
    from .readers import duration, one_line
    w, words = f["words"], []
    if status.get("version"):
        words.append(status["version"])
    if status.get("uptime_s") is not None:
        words.append(fill(w["mon_up"], duration=duration(status["uptime_s"])))
    if status.get("detail"):
        words.append(one_line(status["detail"], f["reason_max"]))
    return w["mon_join"].join(words)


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
        self.checking = {}  # record id -> its status check's thread, at most one in flight each
        self.loaded = {}  # record id -> what its last status said it has loaded ([{gpu, model}])
        self.requested = {}  # record id -> how its owner's restart or unload tool call went (services_list)
        self.said = (0.0, None)  # (when, words) of the last restart or unload tool call's outcome (the monitor's)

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

    def health(self, rid):
        """{state, shown, reason, pid} of a service now: its own state, the one shown while an approved Disable or
        Restart is under way (stopping, starting), the reason, and the pid of the process Synapse holds while it is
        starting or running. The Services panel and the stack monitor both read it, so they never disagree."""
        with self.lock:
            state, reason = self.state(rid)
            doing, held = self.doing.get(rid), self.held.get(rid)
        pid = held["proc"].pid if held and state in ("starting", "running") else None
        return {"state": state, "shown": doing or state, "reason": reason, "pid": pid}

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
        out = []
        for rec in self.records():
            r = rec["fields"]
            if not r.get("run_exe"):
                out.append({"id": rec["id"], "label": r["name"], "state": "not_run", "status": f["not_run"],
                            "acts": []})
                continue
            state, text = self.status_line(rec, f)
            offered = self.offered(rec)
            out.append({"id": rec["id"], "label": r["name"], "state": state, "status": text,
                        "acts": [{k: a[k] for k in ("id", "label", "icon") if k in a}
                                 for a in f["acts"] if a["id"] in offered]})
        return out

    def status_line(self, rec, f):
        """(state, the line's status words) of a service Synapse runs, worded by the service list's fields f."""
        w, r = f["words"], rec["fields"]
        h = self.health(rec["id"])
        state, reason = h["state"], h["reason"]
        enabled = r.get("enabled") is True
        text = (w["enabled"] if enabled else w["disabled"]) + ", " + w[h["shown"]]
        if h["pid"] is not None:
            text += fill(w["pid"], pid=h["pid"])
        if reason:
            text += fill(w["reason"], reason=reason)
        elif state == "elsewhere" and enabled and not r.get("stop_tool") and h["shown"] == state:
            text += w["no_stop_tool"]
        return state, clip(text, f["status_max"])

    def service_list(self):
        """The service list record whose words the runner speaks in (the Services panel's), or None."""
        return next(iter(sorted(self.store.nodes("service_list"), key=lambda n: (n["order"], n["id"]))), None)

    def named(self, name):
        return next((r for r in self.records() if r["fields"].get("name") == name), None)

    # Settings' Services rows (core/settings.py records list; Synapse_Overlay services_run.row_view, _row_check).

    def row_status(self, row):
        """A Services row's status line (Settings shows the status only; the controls are the Services panel's), or
        None for a service Synapse does not run."""
        rec, node = self.named(row.get("name")), self.service_list()
        if rec is None or node is None or not rec["fields"].get("run_exe"):
            return None
        state, text = self.status_line(rec, node["fields"])
        return {"status": {"state": state, "text": text}}

    def row_check(self, old, new):
        """Why a Services row may not be written: renaming or removing one Synapse holds a process for, or a program
        that cannot start (Synapse_Overlay services_run._row_check); else None."""
        from .programs import problem
        w = self.service_list()["fields"]["words"]
        with self.lock:
            busy = old is not None and old["id"] in self.held
        if busy and (new is None or new.get("name") != old["fields"].get("name")):
            return fill(w["busy"], name=old["fields"].get("name"))
        if new is not None and new.get("run_exe"):
            exe = new["run_exe"]
            why = problem({"program": exe, "args": list(new.get("run_args") or []),
                           "folder": new.get("run_cwd") or os.path.dirname(exe)})
            if why:
                return why.replace("inputs.program", w["its_program"]).replace("inputs.folder", w["its_folder"])
        return None

    # A service's own status (Synapse_Overlay monitor/sources.service_status, monitor.py _services).

    def status(self, rec):
        """(status, None), (None, why) or (None, None) for a service naming no status source: from its status tool
        (Services.call with its owner's rights, no inputs), else a GET on its status path with its token."""
        from .services import _scrub
        f, sl = rec["fields"], self.service_list()["fields"]
        w, most = sl["words"], sl["reason_max"]
        token = None
        try:
            if f.get("status_tool"):
                if self.services is None:
                    raise CapabilityError(w["no_connection"])
                reply = self.services.call(f["name"], f["status_tool"], {}, owner=rec["owner"])
                if isinstance(reply, str):
                    try:
                        reply = json.loads(reply)
                    except ValueError:
                        return None, w["status_tool_not_json"]
            elif f.get("status_path"):
                parts = urlsplit(f["manual_url"])
                host = f"[{parts.hostname}]" if ":" in (parts.hostname or "") else parts.hostname
                url = (f"{parts.scheme}://{host}:{parts.port or (443 if parts.scheme == 'https' else 80)}"
                       f"{f['status_path']}")
                if self.services is not None:
                    token = self.services.setup(f["name"], rec["owner"])[2]
                reply, why = get_status(url, token, self.waits(rec["id"])["status_s"], w)
                if why:
                    return None, why
            else:
                return None, None
        except CapabilityError as e:
            return None, (fill(w["status_tool_failed"], reason=clip(str(e), most)) if f.get("status_tool") else
                          clip(str(e), most))
        except Exception as e:  # noqa: BLE001 - any failure is the row's reason, never raised.
            return None, fill(w["status_unread"], kind=type(e).__name__)
        reply = _scrub(reply, token)
        why = status_problem(reply, w)
        return (None, why) if why else (reply, None)

    def statuses(self):
        """{record id: (status, why)} for every service naming a status source, read together, one check in flight
        per service, each waited for up to its service_run.status_wait_s (status_late)."""
        w = self.service_list()["fields"]["words"]
        started, out, waits = {}, {}, {}
        for rec in self.records():
            f = rec["fields"]
            if not (f.get("status_tool") or f.get("status_path")):
                continue
            rid = rec["id"]
            waits[rid] = self.waits(rid)["status_wait_s"]
            with self.lock:
                busy = rid in self.checking and self.checking[rid].is_alive()
            if busy:
                out[rid] = (None, fill(w["status_late"], wait=f"{waits[rid]:g}"))
                continue
            box = {}

            def check(rec=rec, box=box):
                box["result"] = self.status(rec)
            thread = threading.Thread(target=check, daemon=True, name=f"service-status-{rid}")
            with self.lock:
                self.checking[rid] = thread
            started[rid] = (thread, box)
            thread.start()
        begun = time.monotonic()
        for rid, (thread, box) in started.items():
            thread.join(max(0.0, begun + waits[rid] - time.monotonic()))
            out[rid] = box.get("result") or (None, fill(w["status_late"], wait=f"{waits[rid]:g}"))
            status = out[rid][0]
            with self.lock:
                self.loaded[rid] = list((status or {}).get("loaded") or [])
        return out

    # The owner's own restart and unload tools (the stack monitor's, and agents' service_request).

    def tool_problems(self, inputs, element=None):
        w = (self.service_list() or {"fields": {"words": {}}})["fields"]["words"]
        rec = self.record(inputs.get("service"))
        if rec is None:
            return [fill(w["no_service"], id=str(inputs.get("service")))]
        if not rec["fields"].get(f"{inputs.get('act')}_tool"):
            return [fill(w["no_tool"], name=rec["fields"]["name"], act=inputs.get("act"))]
        return []

    def tool_asks(self, inputs, element=None):
        """The ask's words for an owner's restart or unload tool (Synapse_Overlay monitor.py _ask)."""
        rec = self.record(inputs.get("service"))
        node = self.service_list()
        if rec is None or node is None:
            return None
        sl, f, act = node["fields"], rec["fields"], inputs.get("act")
        w = sl["words"]
        with self.lock:
            loaded = [fill(w["mon_loaded"], model=m["model"], gpu=m["gpu"]) for m in self.loaded.get(rec["id"], [])
                      if m.get("gpu")]
        return {"what": w["ask_title"],
                "where": fill(w[f"ask_{act}_tool"], name=f["name"], tool=f.get(f"{act}_tool") or "",
                              loaded=fill(w["loaded"], models=clip(w["mon_parts"].join(loaded), sl["reason_max"]))
                              if loaded else "")}

    def tool_binds(self, inputs):
        rec = self.record(inputs.get("service"))
        act = inputs.get("act")
        return None if rec is None else [rec["id"], act, rec["fields"].get("name"), rec["fields"].get(f"{act}_tool")]

    def call_tool(self, act, rid):
        """Call the service's own restart or unload tool on a thread of its own, with no inputs; how it went is kept
        (requested, said) and said to the listeners. Ends no process."""
        rec = self.record(rid)
        sl = self.service_list()["fields"]
        w, f = sl["words"], rec["fields"]
        name, tool, label = f["name"], f[f"{act}_tool"], w[f"{act}_tool_label"]
        self.tell(rid, fill(w["calling"], Act=label, name=name, tool=tool))

        def call():
            try:
                if self.services is None:
                    raise CapabilityError(w["no_connection"])
                self.services.call(name, tool, {}, owner=rec["owner"])
                said = fill(w["called"], Act=label, name=name)
            except Exception as e:  # noqa: BLE001 - how it went is said, never raised on this thread.
                said = fill(w["call_failed"], Act=label, name=name,
                            reason=clip(str(e) or type(e).__name__, sl["reason_max"]))
            self.tell(rid, said)
        self.spawn(call)

    def tell(self, rid, said):
        with self.lock:
            self.requested[rid] = said
            self.said = (time.monotonic(), said)
        self.changed()

    def tool_run(self, ctx):
        rid, act = ctx.inputs["service"], ctx.inputs["act"]
        self.call_tool(act, rid)
        ctx.report("done", result={"service": rid, "act": act})

    # Agents (Synapse_Overlay services_run.listing, offers, request).

    def offers(self, rec):
        """What an agent may ask for a service now: its Services line's controls, then its owner's restart and
        unload tools."""
        acts = list(self.offered(rec))
        return acts + [a for a in TOOL_ACTS if rec["fields"].get(f"{a}_tool") and a not in acts]

    def listing(self):
        """services_list: each service's name, whether Synapse runs it, enabled, its state and reason, what is under
        way, what an agent may ask for now (offers) and how an approved tool call went. Never a token, path or
        command line."""
        out = []
        for rec in self.records():
            f, rid = rec["fields"], rec["id"]
            runs = bool(f.get("run_exe"))
            state, reason = self.state(rid) if runs else (None, None)
            with self.lock:
                doing, last = self.doing.get(rid), self.requested.get(rid)
            out.append({"name": f["name"], "runs": runs, "enabled": f.get("enabled") is True, "state": state,
                        "reason": reason, "doing": doing, "offers": self.offers(rec), "last_request": last})
        return {"services": out}

    def request(self, name, act):
        """An agent's service_request: None when it is already so (enable while enabled, disable while disabled);
        else (the ask's words {what, where}, the record id). CapabilityError for no service or an act not offered."""
        node = self.service_list()
        w = node["fields"]["words"]
        rec = self.named(name)
        if rec is None:
            raise CapabilityError(fill(w["no_service"], id=str(name)))
        f, rid = rec["fields"], rec["id"]
        with self.lock:
            doing = rid in self.doing
        enabled = f.get("enabled") is True
        if f.get("run_exe") and not doing and (act, enabled) in (("enable", True), ("disable", False)):
            return None
        self.offered_or_refuse(rec, act, w)
        if act == "enable":
            words = {"what": w["ask_title"], "where": fill(w["ask_enable"], name=f["name"])}
        elif act in self.offered(rec):
            words = self.asks(act, {"service": rid}, node)
        else:
            words = self.tool_asks({"service": rid, "act": act})
        return words, rid

    def offered_or_refuse(self, rec, act, w):
        offers = self.offers(rec)
        if act not in offers:
            raise CapabilityError(fill(w["offers_now"], name=rec["fields"]["name"], act=str(act),
                                       offers=", ".join(offers) or w["nothing"]))

    def apply(self, rid, act):
        """An agent's request on the owner's grant, checked again (it may have changed while the ask waited): Enable,
        Disable and Restart as the Services panel's, or the owner's own tool."""
        w = self.service_list()["fields"]["words"]
        rec = self.record(rid)
        if rec is None:
            raise CapabilityError(fill(w["no_service"], id=str(rid)))
        self.offered_or_refuse(rec, act, w)
        if act in self.offered(rec):
            self.do(act, rid)
        else:
            self.call_tool(act, rid)
        return {"service": rec["fields"]["name"], "act": act}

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
        self.do(act, rid)
        ctx.report("done", result={"service": rid, "act": act})

    def do(self, act, rid):
        """Enable now; Disable and Restart (already approved) on their own thread."""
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
    def tool_problems(ctx):
        if runner is None:
            return ["services are not run here"]
        return runner.tool_problems(ctx.inputs, ctx.element)
    return [one("enable", "Enables a service Synapse runs (started whenever Synapse starts) and starts it unless it "
                          "already answers."),
            one("disable", "Stops a service Synapse runs (its stop tool, else the process tree Synapse started) and "
                           "no longer starts it with Synapse."),
            one("restart", "Stops a service Synapse runs, waits for it to end, then starts it again."),
            Capability("service.tool", "Calls a service's own restart or unload tool (the one its record names), with "
                       "no inputs; ends no process.", TOOL_SCHEMA,
                       lambda ctx: runner.tool_run(ctx), prepare=tool_problems,
                       targets=lambda inputs, element: [inputs["service"]],
                       asks=(lambda inputs, element: runner.tool_asks(inputs, element)) if runner else None,
                       before_ask=(lambda inputs, element: runner.tool_problems(inputs, element)) if runner else None,
                       binds=lambda inputs, element: runner.tool_binds(inputs) if runner else None)]
