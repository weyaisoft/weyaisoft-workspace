"""Behaviours: running what an element does (ARC-0006, REQ-0007, REQ-0012, BRN-0006), under the permission engine.
No window code.

A behaviour is a node of the one behaviour kind: {capability, inputs}. An element (a button, a content element, a menu
entry) names the behaviour it runs in its `behaviour` field; a behaviour that sits under an element is that element's.
Inputs are data, and any value in them, at any depth, may instead be bound:

- {"$control": "<id>"}: the value of a control beside the element: a node with the same parent and owner as the
  element, of a kind that gives a `changed` output (toggle, choice, text input, number input; any later kind that
  says the same), read from its `value` field when the behaviour runs.
- {"$setting": "<setting>[.<key>...]"}: the setting as the cascade resolves it at the element (tree.py). A behaviour
  bound this way takes its dock's setting: a button moved to another dock runs with that dock's setting, with no
  change to the button, its behaviour or code.
- {"$subject": "id"}: the id of the node whose menu the entry was chosen from (a shared entry such as the button
  menu's Remove acts on the button it was opened for). Only a run from a menu has one; anywhere else it cannot be read.
- {"$choice": "id"}: the id of the node picked in a picker entry's list (Move to dock's dock). Only a run from a menu
  pick has one; anywhere else it cannot be read.

check() is the check "when set" (the tools layer calls it before writing a behaviour or an element that names one,
IMP-0012): the capability exists, the element's kind may use it, bindings are well formed and name real controls and
settings, the inputs as bound now fit the capability's input schema, and the capability's own checks pass (a tool's
schema from its manual). run() makes every check again "when run", then asks the permission engine:

- The action is `capability:<name>`. It is resolved on the element and on every node the capability acts on (the node
  whose setting it changes, the dock it opens); the strictest answer stands, and that node's request decides: allow
  runs, deny fails, ask opens one ask for the owner (the run waits, with the ask id) unless the caller brings a matching
  grant or is in bypass. A grant is bound to the caller, the action and the SHA-256 of the inputs as bound. An ask
  carries the capability's own words when it has them (asks: a Disable says what Synapse will do).
- A run of the owner's own that waits on an ask (a rule asks him first, as Disable and Restart on the Services panel do)
  goes on when he approves it on the trusted surface (resume, with the grant, every check made again), and is
  cancelled when he refuses it; an ask that runs out leaves it waiting, so nothing happens.

Each run reports to the element's owner as events (Events). The first report says it started (running, from the
capability with what it knows, such as a program's pid), finished at once (done) or failed with why; an ask for the owner
reports waiting. Then its result: done (with the result or exit code), failed or cancelled. Runs, events and what is
shown (View) are live state (BRN-0015), held in memory: a restart starts them empty.
"""
from __future__ import annotations

import collections
import itertools
import json
import threading
import time

from .capabilities import CapabilityError
from .permissions import OWNER, STRICTNESS
from .store import NotFound, StoreError
from .tree import Tree

TERMINAL = ("done", "failed", "cancelled")
BINDINGS = ("$control", "$setting", "$subject", "$choice")
PICKED = {"$subject": "subject", "$choice": "choice"}  # Bindings read from the menu pick, not the tree.
UNREAD = {"$subject": "names the node a menu was opened for, and this run is from no menu",
          "$choice": "names the node picked from a menu's list, and this run picked none"}
SHIPPED = "synapse"  # The owner of the records Synapse ships (the seed).
EVENTS_NODE = "store.principals"  # Events belong to owners, who are principals: their settings resolve here.


_UNBOUND = object()  # A run with no ask behind it: nothing named to compare.


def _copy(value):
    return json.loads(json.dumps(value))


class Events:
    """Events for each owner, newest last, the oldest dropped past `kept`; each has a seq, rising across owners."""

    def __init__(self, kept):
        self.kept = kept
        self.lock = threading.Lock()
        self.seq = 0
        self.by_owner = {}
        self.listeners = []

    def post(self, owner, event):
        with self.lock:
            self.seq += 1
            event = {**_copy(event), "seq": self.seq}
            self.by_owner.setdefault(owner, collections.deque(maxlen=self.kept)).append(event)
            listeners = list(self.listeners)
        for listener in listeners:
            listener(owner, event)
        return event["seq"]

    def read(self, owner, after=0):
        with self.lock:
            return [dict(e) for e in self.by_owner.get(owner, ()) if e["seq"] > after]


class View:
    """What is shown, as live state: parts hidden by a show capability, the menus and docks open, each beside the
    element that opened it, and whether edit mode is on. The window host (IMP-0010) draws from it and listens for
    changes; a listener is called with the view and, for a show or open, the node ids shown or opened (the host brings
    those docks to the front: an agent's raise)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.hidden = set()
        self.opened = {}  # menu or dock id -> the element it opened beside
        self.focus = {}  # the settings window's id -> {"group", "n"}: the group settings_open asked to show (cog.open_at)
        self.focus_n = 0
        self.edit = False
        self.everything = None  # Hide everything: None while it is off, else {"keep": node ids, "by_agent": bool}.
        self.listeners = []

    def hide_everything(self, mode, keep=(), by_agent=False):
        """Hide everything (hide, show or toggle), as Synapse_Overlay's host._hide does: every dock and key hides but
        what keep names (a dock in keep stays whole; a key in keep stays alone in its dock: the key that brings them
        back) and, while an agent hid them, docks kept above (its set_hidden: an ask or a standing warning stays).
        Live state only, never stored, so a restart shows everything, as the overlay's STATE does. Returns whether
        everything is hidden now."""
        with self.lock:
            hide = (self.everything is None) if mode == "toggle" else mode == "hide"
            self.everything = {"keep": list(keep), "by_agent": bool(by_agent)} if hide else None
        self._changed()
        return hide

    def hidden_by_everything(self, node_id, keep_above=False, path=None):
        """Whether Hide everything hides this dock or key now: it stays when keep names it or a node it sits in, or
        when it holds a node keep names (the dock of a kept key). path: node id -> the ids from the top down to it
        (Tree.path); without it only the node itself is looked at."""
        with self.lock:
            e = self.everything
        if e is None or (e["by_agent"] and keep_above):
            return False
        path = path or (lambda n: [n])
        if any(i in e["keep"] for i in path(node_id)):
            return False
        return not any(node_id in path(k) for k in e["keep"])

    def show(self, targets, mode):
        with self.lock:
            out = {}
            for node_id in targets:
                hide = (mode == "hide") or (mode == "toggle" and node_id not in self.hidden)
                (self.hidden.add if hide else self.hidden.discard)(node_id)
                out[node_id] = not hide
        self._changed([k for k, shown in out.items() if shown])
        return out

    def open(self, target, beside, focus=None):
        """Open target beside an element; focus: the settings group to show in it, once (Synapse_Overlay cog.open_at)."""
        with self.lock:
            self.opened[target] = beside
            if focus is not None:
                self.focus_n += 1
                self.focus[target] = {"group": focus, "n": self.focus_n}
        self._changed([target])

    def focus_of(self, target):
        with self.lock:
            return dict(self.focus[target]) if target in self.focus else None

    def set_edit(self, mode):
        """Edit mode on, off or toggled; returns whether it is on."""
        with self.lock:
            self.edit = (not self.edit) if mode == "toggle" else (mode == "on")
            on = self.edit
        self._changed()
        return on

    def close(self, target):
        with self.lock:
            self.opened.pop(target, None)
            self.focus.pop(target, None)
        self._changed()

    def is_open(self, target):
        with self.lock:
            return target in self.opened

    def shown(self, node_id):
        with self.lock:
            return node_id not in self.hidden

    def _changed(self, raised=()):
        for listener in list(self.listeners):
            listener(self, list(raised))


class Runs:
    """Every run and its state; wait() blocks until a run is waiting or finished."""

    def __init__(self, events, clock=time.time):
        self.events, self.clock = events, clock
        self.lock = threading.Lock()
        self.ids = itertools.count(1)
        self.runs = {}
        self.settled = {}  # run id -> threading.Event, set at waiting or a final state
        self.by_element = {}  # element id -> its latest run id

    def new(self, caller, element, behaviour, capability):
        with self.lock:
            run_id = f"run-{next(self.ids)}"
            self.runs[run_id] = {"run_id": run_id, "caller": caller, "element": element["id"],
                                 "owner": element["owner"], "behaviour": behaviour["id"] if behaviour else None,
                                 "capability": capability, "state": "new", "started": self.clock()}
            self.settled[run_id] = threading.Event()
            self.by_element[element["id"]] = run_id
        return run_id

    def report(self, run_id, state, **extra):
        """Move a run to state with extra facts (result, exit_code, error, ask_id, pid); a finished run stays as it is.
        Every change is an event to the element's owner."""
        with self.lock:
            run = self.runs[run_id]
            if run["state"] in TERMINAL:
                return dict(run)
            run.update(_copy(extra), state=state, updated=self.clock())
            snapshot = dict(run)
            if state in TERMINAL or state == "waiting":
                self.settled[run_id].set()
        self.events.post(snapshot["owner"], {"type": "run", **{k: v for k, v in snapshot.items() if k != "owner"}})
        return snapshot

    def note(self, run_id, **extra):
        """Add facts to a run without a report (said with its next one)."""
        with self.lock:
            self.runs[run_id].update(_copy(extra))

    def get(self, run_id):
        with self.lock:
            run = self.runs.get(run_id)
            return dict(run) if run else None

    def of(self, element_id):
        """The element's latest run, for its state (running, waiting, done, failed, cancelled)."""
        with self.lock:
            run_id = self.by_element.get(element_id)
            return dict(self.runs[run_id]) if run_id else None

    def wait(self, run_id, timeout=None):
        self.settled[run_id].wait(timeout)
        return self.get(run_id)


class Context:
    """What a capability sees of one run."""

    def __init__(self, behaviours, run_id, caller, element, behaviour, capability, inputs):
        self.behaviours, self.run_id, self.caller = behaviours, run_id, caller
        self.element, self.behaviour, self.capability, self.inputs = element, behaviour, capability, inputs
        self.store, self.events, self.view = behaviours.store, behaviours.events, behaviours.view
        self.on_cancel = None

    def report(self, state, **extra):
        return self.behaviours.runs.report(self.run_id, state, **extra)

    def settings(self):
        """Every setting as the cascade resolves it at the element."""
        return self.behaviours.tree.settings(self.element["id"])["values"]

    def controls(self):
        """{id: value} of the controls beside the element (same parent and owner)."""
        return {c["id"]: c["fields"].get("value") for c in self.behaviours.controls(self.element)}

    def spawn(self, work):
        """Run work() on a thread of its own (a program's exit, a tool call); what it raises fails the run."""
        def body():
            try:
                work()
            except Exception as e:  # noqa: BLE001 - becomes the run's failed state.
                self.report("failed", error=str(e)[:2000])
        return self.behaviours.spawn(body)


def _thread(body):
    t = threading.Thread(target=body, daemon=True, name="behaviour-run")
    t.start()
    return t


class Behaviours:
    def __init__(self, store, permissions, registry, events=None, view=None, runs=None, spawn=_thread,
                 clock=time.time):
        self.store, self.permissions, self.registry = store, permissions, registry
        self.tree = Tree(store)
        self.events = events or Events(self._events_kept())
        self.view = view or View()
        self.runs = runs or Runs(self.events, clock)
        self.spawn = spawn
        self.contexts = {}
        self.lock = threading.Lock()
        # ask id -> (run id, node id, subject, choice, given, what the ask named): the owner's runs waiting on his answer
        self.waiting = {}

    # Finding what runs.

    def target(self, node_id):
        """(element, behaviour) for node_id: an element that names a behaviour, or a behaviour (whose element is the
        node it sits under)."""
        node = self.store.get(node_id)
        if node is None:
            raise NotFound(f"no node {node_id!r}")
        if node["kind"] == "behaviour":
            element = self.store.get(node["parent_id"]) if node["parent_id"] else None
            if element is None or not self.is_element(element):
                raise CapabilityError(f"{node_id} is not under an element; run the element that names it")
            return element, node
        ref = node["fields"].get("behaviour")
        if not ref:
            raise CapabilityError(f"{node_id} has no behaviour")
        behaviour = self.store.get(ref)
        if behaviour is None or behaviour["kind"] != "behaviour":
            raise CapabilityError(f"{node_id} names behaviour {ref}, which is not a behaviour")
        return node, behaviour

    def is_element(self, node):
        """An element is a node whose kind may use a capability (its kind record's capabilities, data)."""
        kind = self.store.kinds.by_name.get(node["kind"])
        return bool(kind and kind["fields"].get("capabilities"))

    def controls(self, element):
        if element.get("parent_id") is None:
            return []
        out = []
        for node in self.store.children(element["parent_id"]):
            kind = self.store.kinds.by_name.get(node["kind"])
            outputs = (kind["fields"].get("outputs") or []) if kind else []
            if node["owner"] == element["owner"] and any(o.get("name") == "changed" for o in outputs):
                out.append(node)
        return out

    def bind(self, element, inputs, subject=None, choice=None):
        """(inputs with every binding replaced by its value, {top-level key: binding} for bindings that could not be
        read, problems). element None: nothing is read (a behaviour not yet under an element), only the bindings'
        shapes are checked. subject: the node a menu was opened for, which {"$subject": "id"} reads; choice: the node
        picked from a picker's list, which {"$choice": "id"} reads; None leaves that binding unread."""
        problems, unresolved = [], {}
        picked = {"subject": subject, "choice": choice}
        controls = {c["id"]: c for c in self.controls(element)} if element else {}
        settings = None

        def resolve(value, path):
            nonlocal settings
            if isinstance(value, dict) and any(k in value for k in BINDINGS):
                key = next(k for k in BINDINGS if k in value)
                ref = value[key]
                where = "inputs" + "".join(f".{p}" for p in path)
                if set(value) != {key} or not isinstance(ref, str) or not ref:
                    problems.append(f"{where}: a binding is exactly {{\"{key}\": \"<name>\"}}")
                    return value
                if key in PICKED and ref != "id":
                    problems.append(f"{where}: {key} reads only \"id\"")
                    return value
                if element is None or (key in PICKED and picked[PICKED[key]] is None):
                    unresolved.setdefault(path[0], key)
                    return value
                if key in PICKED:
                    return picked[PICKED[key]]
                if key == "$control":
                    control = controls.get(ref)
                    if control is None:
                        problems.append(f"{where}: {ref} is not a control beside {element['id']} with the same owner")
                        return value
                    return _copy(control["fields"].get("value"))
                if settings is None:
                    settings = self.tree.settings(element["id"])["values"]
                here = settings
                for part in ref.split("."):
                    if not isinstance(here, dict) or part not in here:
                        problems.append(f"{where}: there is no setting {ref}")
                        return value
                    here = here[part]
                return _copy(here)
            if isinstance(value, dict):
                return {k: resolve(v, path + [k]) for k, v in value.items()}
            if isinstance(value, list):
                return [resolve(v, path + [i]) for i, v in enumerate(value)]
            return value

        bound = {k: resolve(v, [k]) for k, v in (inputs or {}).items()}
        return bound, unresolved, problems

    def _capability(self, behaviour, element):
        cap = self.registry.get(behaviour["fields"]["capability"])
        if element is not None:
            kind = self.store.kinds.by_name.get(element["kind"])
            allowed = (kind["fields"].get("capabilities") or []) if kind else []
            if cap.name not in allowed:
                raise CapabilityError(f"a {element['kind']} may not use {cap.name} (its kind's capabilities: "
                                      f"{', '.join(allowed) or 'none'})")
        return cap

    # When set.

    def check(self, behaviour, element=None, run_prepare=True):
        """Problems with a behaviour record (written or about to be) as run by element (None: the node it sits under
        when that is an element, else only what can be checked without one). [] when it may be set."""
        if element is None and behaviour.get("parent_id"):
            parent = self.store.get(behaviour["parent_id"])
            if parent is not None and self.is_element(parent):
                element = parent
        try:
            cap = self._capability(behaviour, element)
        except CapabilityError as e:
            return [str(e)]
        inputs, unresolved, problems = self.bind(element, behaviour["fields"].get("inputs"))
        problems += cap.problems(inputs, ignore=unresolved)
        if problems or unresolved or not run_prepare:
            return problems
        ctx = Context(self, None, None, element, behaviour, cap, inputs)
        return list(cap.prepare(ctx))

    def check_all(self):
        """Every behaviour in the store checked against every element that names it (or none), without the outside
        world: for the service's start and the seed."""
        out = []
        users = collections.defaultdict(list)
        for node in self.store.nodes():
            ref = node["fields"].get("behaviour") if isinstance(node.get("fields"), dict) else None
            if isinstance(ref, str):
                users[ref].append(node)
        for behaviour in self.store.nodes("behaviour"):
            for element in users.get(behaviour["id"]) or [None]:
                out += [f"{behaviour['id']}: {p}" for p in self.check(behaviour, element, run_prepare=False)]
        return out

    # When run.

    def run(self, caller, node_id, grant=None, subject=None, choice=None, given=None):
        """Run node_id's behaviour for caller (owner, agent:<id>, provider:<id>, screen:<id>); subject is the node
        whose menu node_id was chosen from, if any, and choice the node picked from its list; given: inputs set by the
        call over the behaviour's own (the hide tool sets mode), checked and bound to a grant as the rest. Returns the
        run as it stands when this returns: running (started; its result follows as events), waiting (an ask for
        the owner, with ask_id), done or failed. The node that is not there, or not runnable, raises (nothing to report to)."""
        element, behaviour = self.target(node_id)
        name = behaviour["fields"].get("capability")
        run_id = self.runs.new(caller, element, behaviour, name)
        return self._go(run_id, caller, node_id, element, behaviour, grant, subject, choice, given)

    def resume(self, ask_id, grant):
        """the owner answered the ask his own run waits on (the trusted surface calls this, never an agent): with the
        grant his Approve gave, the run goes on, every check made again on the records as they are now, and fails
        when what the ask named beyond its inputs (Capability.binds) has changed since; with None (Refuse) it is
        cancelled. Returns the run, or None when no run of his waits on that ask."""
        with self.lock:
            waiting = self.waiting.pop(ask_id, None)
        if waiting is None:
            return None
        run_id, node_id, subject, choice, given, bound = waiting
        if grant is None:
            return self.runs.report(run_id, "cancelled")
        try:
            element, behaviour = self.target(node_id)
        except Exception as e:  # noqa: BLE001 - gone since the ask: said as the run's failed state.
            return self.runs.report(run_id, "failed", error=str(e)[:2000])
        return self._go(run_id, OWNER, node_id, element, behaviour, grant, subject, choice, given, bound)

    def _go(self, run_id, caller, node_id, element, behaviour, grant, subject, choice, given, bound=_UNBOUND):
        try:
            cap = self._capability(behaviour, element)
            inputs, unresolved, problems = self.bind(element, behaviour["fields"].get("inputs"), subject, choice)
            inputs = {**inputs, **(given or {})}
            problems += [f"inputs.{k}: {UNREAD.get(b, 'cannot be read here')}" for k, b in sorted(unresolved.items())]
            problems += cap.problems(inputs)
            if not problems and cap.before_ask is not None:  # Never ask the owner about what would be refused.
                problems += list(cap.before_ask(inputs, element))
            if problems:
                return self.runs.report(run_id, "failed", error="; ".join(problems))
            binds = cap.binds(inputs, element) if cap.binds is not None else None
            if bound is not _UNBOUND and binds != bound:  # Approve covers what the ask named, nothing since.
                return self.runs.report(run_id, "failed", error="what the ask named changed before Approve; "
                                                                "nothing was done")
            decision = self._permit(caller, cap, element, inputs, grant)
            if decision.answer == "deny":
                return self.runs.report(run_id, "failed", error=f"{caller} may not run {cap.name} here "
                                                                f"({decision.source or 'no rule allows it'})")
            if decision.answer == "ask":
                if caller == OWNER:  # His own click: his Approve on the surface makes it go on (resume).
                    pending = self.permissions.pending()
                    with self.lock:  # Asks that ran out are let go here.
                        self.waiting = {k: v for k, v in self.waiting.items() if k in pending}
                        self.waiting[decision.ask_id] = (run_id, node_id, subject, choice, given, binds)
                return self.runs.report(run_id, "waiting", ask_id=decision.ask_id)
            ctx = Context(self, run_id, caller, element, behaviour, cap, inputs)
            problems = list(cap.prepare(ctx))
            if problems:
                return self.runs.report(run_id, "failed", error="; ".join(problems))
            self.contexts[run_id] = ctx
            if decision.via:
                self.runs.note(run_id, via=decision.via)
            cap.run(ctx)
            if self.runs.get(run_id)["state"] == "new":  # Its work went to a thread without a word: it has started.
                self.runs.report(run_id, "running")
        except Exception as e:  # noqa: BLE001 - whatever stops a run is its failed state, said to the owner.
            return self.runs.report(run_id, "failed", error=str(e)[:2000])
        return self.runs.get(run_id)

    def states(self, node_ids):
        """{node id: state} for each of node_ids whose behaviour's capability says a state (a program button: open or
        idle, Capability.states), from one look per capability. A node whose behaviour cannot be read or bound is left
        out (it shows no state)."""
        asked = {}  # capability name -> (capability, [(node id, inputs)])
        for node_id in node_ids:
            try:
                element, behaviour = self.target(node_id)
                cap = self._capability(behaviour, element)
            except (NotFound, CapabilityError, StoreError, KeyError):
                continue
            if cap.states is None:
                continue
            inputs, unresolved, problems = self.bind(element, behaviour["fields"].get("inputs"))
            if unresolved or problems or cap.problems(inputs):
                continue
            asked.setdefault(cap.name, (cap, []))[1].append((node_id, inputs))
        out = {}
        for cap, rows in asked.values():
            out.update(zip([n for n, _ in rows], cap.states([i for _, i in rows])))
        return out

    def owner(self, node_ids, pid):
        """The first of node_ids whose behaviour's program has the process pid (Capability.owns), or None: the program
        button a window in front belongs to."""
        asked = {}
        for node_id in node_ids:
            try:
                element, behaviour = self.target(node_id)
                cap = self._capability(behaviour, element)
            except (NotFound, CapabilityError, StoreError, KeyError):
                continue
            if cap.owns is None:
                continue
            inputs, unresolved, problems = self.bind(element, behaviour["fields"].get("inputs"))
            if unresolved or problems or cap.problems(inputs):
                continue
            asked.setdefault(cap.name, (cap, []))[1].append((node_id, inputs))
        for cap, rows in asked.values():
            for (node_id, _), yes in zip(rows, cap.owns([i for _, i in rows], pid)):
                if yes:
                    return node_id
        return None

    def run_at_start(self, caller, wait_s=None):
        """Run each behaviour marked at_start "once" (on an element) for caller, in order; once its run is done the
        record is removed, so it never runs again (a shipped one is not brought back). One that failed, or did not
        finish, stays for the next start. Only a shipped one or one caller owns runs: an agent's would otherwise run
        with caller's permissions, unasked. Returns {behaviour id: final run}."""
        out = {}
        for beh in sorted(self.store.nodes("behaviour"), key=lambda b: (b["order"], b["id"])):
            if beh["fields"].get("at_start") not in ("once", "each") or beh["owner"] not in (SHIPPED, caller):
                continue
            try:
                run = self.run(caller, beh["id"])
            except Exception as e:  # noqa: BLE001 - not runnable here: it stays, and the next start tries again.
                out[beh["id"]] = {"state": "failed", "error": str(e)[:2000]}
                continue
            run = self.runs.wait(run["run_id"], wait_s)
            if run["state"] == "done" and beh["fields"]["at_start"] == "once":
                current = self.store.get(beh["id"])
                if current is not None:
                    self.store.delete(beh["id"], current["revision"])
            out[beh["id"]] = run
        return out

    def cancel(self, run_id):
        """Cancel a run that has not finished: a waiting one is dropped; a running one is told (its capability decides
        what that means: a program is never killed)."""
        ctx = self.contexts.get(run_id)
        if ctx is not None and ctx.on_cancel is not None:
            ctx.on_cancel()
        return self.runs.report(run_id, "cancelled")

    def _permit(self, caller, cap, element, inputs, grant):
        action = f"capability:{cap.name}"
        nodes = [element["id"], *[n for n in cap.targets(inputs, element) if n != element["id"]]]
        strictest, worst = nodes[0], -1
        for node_id in nodes:
            answer = self.permissions.resolve(caller, action, node_id).answer
            if STRICTNESS[answer] > worst:
                strictest, worst = node_id, STRICTNESS[answer]
        words = cap.asks(inputs, element) if cap.asks is not None else None
        return self.permissions.request(caller, action, strictest, inputs, grant=grant, words=words)

    def _events_kept(self):
        return self.tree.settings(EVENTS_NODE)["values"]["events_kept"]
