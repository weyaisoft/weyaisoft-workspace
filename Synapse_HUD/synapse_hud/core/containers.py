"""Agents' containers and items (Synapse_Overlay's hub.py; docs/reference/overlay-buttons/agent-tools.md, "containers
and items"), on the HUD's own records. No window code.

A container is a top-level dock of its owner's (BRN-0016: every window-like surface is a dock), so the window host
draws it as it draws any dock, while it holds at least one item; its items are the dock's nodes, of the kinds of the
same names (heading, text, list, code, status, button, toggle, choice, text_input, number_input, mark_box, mark_arrow,
mark_label, mark_spot). A button's action is its behaviour: a command is tool.run (a service's tool; one that answers
needs_approval asks the owner on the trusted surface, core/approvals.py), a program is program.start, an event is
container.event and close is container.close. What Overlay keeps that the kinds do not (a container's id among its
owner's, part, group, shared, version and fields as given; an item's id, type and version) is the dock's container field
and the item's item field. Ids are the owner's own: a container's node id is made from its owner and container_id, an
item's from its container's and its item_id.

Every call names its caller (the principal of its token, tokens.py) and is one store transaction. A client sees and
changes its own containers; a container its owner marks shared is listed to every client, which may add items to it and
change, move or remove its own; the container's owner may also remove any item in it. Ids starting with the config's
reserved prefixes are Synapse's and refused. Every container and item has a version, +1 per change; a change inside a
container counts as a change to it; a change naming another version changes nothing and answers {status: conflict} with
what is stored. A container holds at most items_max items.

Events (the last events_kept, live state like every run, BRN-0015) go to their recipient only: a button's states and
results and an event button's values to the button's owner, a container closed to its owner and its items' owners. Only
the owner's own click makes them: a run of a container's button by anyone else makes none, and container.event and
container.close refuse it. A command result over result_inline characters of JSON comes as result_chars and
result_summary and is read in result_page pages with event_result while its event is kept. Everything configurable is
config.containers.
"""
from __future__ import annotations

import collections
import hashlib
import itertools
import json
import threading
import time
import unicodedata

from .capabilities import Capability, CapabilityError
from .permissions import OWNER
from .store import StoreError
from .tree import Tree

CONFIG = "config.containers"
TOOL_CONFIG = "config.agent_tools"  # The words frames and layouts refuse with.
LAYOUTS, LAYOUT_PREFIX = "store.container_layouts", "clayout."  # Saved container layouts.
CONTAINER_PREFIX, ITEM_PREFIX = "ct.", "it."  # Node ids made here (Tools.create refuses them to anyone else).
RUN_SUFFIX = ".run"  # A button's behaviour sits under it with this id.
LOOK = ("layout", "size", "region", "orientation", "item_style", "category")
DOCK_ONLY = ("orientation", "item_style", "category")
SPEC_FIELDS = ("part", "monitor", "pin", "frame", "group_id", "shared", "lifetime") + LOOK
RENAMED = {"number_input": {"min": "minimum", "max": "maximum"}}  # Overlay's field -> the kind's.
KEPT = ("group", "icon", "source_ref")  # Overlay's item fields kept in the item field, not drawn.
CAPABILITY = {"command": "tool.run", "program": "program.start", "event": "container.event", "close": "container.close"}
FINISHED = ("done", "failed", "cancelled")


class ContainerError(Exception):
    """A call turned down, in the config's words."""


def short(principal):
    """The name a client is known by in containers and events (Synapse_Overlay's principal): agent:x and provider:x are
    x, as approval_ask names them."""
    return principal.partition(":")[2] or principal


def principals(name):
    return [name] if name in (OWNER,) else [f"agent:{name}", f"provider:{name}"]


def _digest(*parts):
    return hashlib.sha256("\0".join(parts).encode("utf-8")).hexdigest()[:24]


def container_node(owner, container_id):
    return CONTAINER_PREFIX + _digest(owner, container_id)


def item_node(container_node_id, item_id):
    return ITEM_PREFIX + _digest(container_node_id, item_id)


def _copy(value):
    return json.loads(json.dumps(value))


def _fill(text, **values):
    out = str(text)
    for k, v in values.items():
        out = out.replace("{" + k + "}", str(v))
    return out


def escaped(text):
    """An agent's text as the trusted ask surface may show it: every control, format (bidi) and line or paragraph
    separator character written as its code (U+2028 as \\u2028), so the text cannot draw a line or turn words round."""
    def one(c):
        if unicodedata.category(c) not in ("Cc", "Cf", "Zl", "Zp"):
            return c
        return f"\\u{ord(c):04x}" if ord(c) <= 0xFFFF else f"\\U{ord(c):08x}"
    return "".join(one(c) for c in str(text))


def clip(text, limit):
    return text if len(text) <= limit else text[:limit - 1] + "…"


class Containers:
    def __init__(self, store, behaviours, services=None, clock=time.time):
        self.store, self.behaviours, self.services, self.clock = store, behaviours, services, clock
        self.tree = Tree(store)
        self.lock = threading.RLock()
        self.changed = threading.Condition(self.lock)
        self.events = collections.deque()  # {seq, recipient, event}, oldest first
        self.seq = 0
        self.results = {}  # seq -> (recipient, JSON text) of long results, oldest first
        self.results_chars = 0
        self.runs = {}  # run id -> what the run's events are about (its button, container and action)
        self.sweeper = None
        behaviours.events.listeners.append(self._on_run)

    # Config and words.

    def config(self):
        node = self.store.get(CONFIG)
        if node is None:
            raise CapabilityError(f"there is no {CONFIG}")
        return node["fields"]

    def refuse(self, word, **values):
        raise ContainerError(_fill(self.config()["words"][word], **values))

    # Start and time.

    def start(self):
        """At start: toasts and containers whose lifetime has run out go (no event); every other container stays and
        is drawn again. Then lapsed containers are swept every sweep_s."""
        now = self.clock()
        with self.lock, self.store.tx():
            for node in self._containers():
                meta = node["fields"]["container"]
                if meta["part"] == "toast" or (meta["ends"] is not None and meta["ends"] <= now):
                    self.tree.delete(node["id"], node["revision"])

    def run_sweeper(self):
        def loop():
            while True:
                try:
                    time.sleep(self.config()["sweep_s"])
                    self.sweep()
                except Exception:  # noqa: BLE001 - the next sweep tries again.
                    time.sleep(1)
        self.sweeper = threading.Thread(target=loop, daemon=True, name="containers-sweep")
        self.sweeper.start()

    def sweep(self):
        """Containers whose lifetime in seconds has ended go, with no event (Synapse_Overlay's tick)."""
        now = self.clock()
        with self.lock, self.store.tx():
            for node in self._containers():
                ends = node["fields"]["container"]["ends"]
                if ends is not None and ends <= now:
                    self.tree.delete(node["id"], node["revision"])

    # Finding.

    def _containers(self, owner=None):
        return [n for n in self.store.children(None) if n["kind"] == "dock" and "container" in n["fields"]
                and n["id"].startswith(CONTAINER_PREFIX) and (owner is None or n["owner"] == owner)]

    def is_container(self, node_id):
        node = self.store.get(node_id) if isinstance(node_id, str) else None
        return bool(node and node["kind"] == "dock" and node["parent_id"] is None and "container" in node["fields"]
                    and node["id"].startswith(CONTAINER_PREFIX))

    def find(self, caller, container_id, owner=None):
        """The container the caller names: its own, or another client's shared one (owner: that client's name).
        Another's private one is not found, as if it were not there."""
        if owner is None:
            node = self.store.get(container_node(caller, container_id))
            if node is None or not self.is_container(node["id"]) or node["owner"] != caller:
                self.refuse("no_container", container_id=container_id)
            return node
        found = []
        for principal in principals(owner):
            node = self.store.get(container_node(principal, container_id))
            if node is not None and self.is_container(node["id"]) and node["owner"] == principal and (
                    principal == caller or node["fields"]["container"]["shared"]):
                found.append(node)
        if not found:
            self.refuse("no_container_of", container_id=container_id, owner=owner)
        if len(found) > 1:
            self.refuse("ambiguous_owner", container_id=container_id, owner=owner)
        return found[0]

    def items(self, node_id):
        return [n for n in self.store.children(node_id) if isinstance(n["fields"].get("item"), dict)]

    def item(self, container, item_id):
        node = self.store.get(item_node(container["id"], item_id))
        if node is None or node["parent_id"] != container["id"]:
            self.refuse("no_item", item_id=item_id, container_id=container["fields"]["container"]["container_id"])
        return node

    # Views (Synapse_Overlay's _container_view and _item_view).

    def container_view(self, node):
        meta = node["fields"]["container"]
        return {"owner": short(node["owner"]), "container_id": meta["container_id"], **_copy(meta["spec"]),
                "version": meta["version"], "created": meta["created"], "updated": meta["updated"]}

    def item_view(self, node):
        meta = node["fields"]["item"]
        kind, f = meta["type"], node["fields"]
        back = {v: k for k, v in RENAMED.get(kind, {}).items()}
        body = {back.get(k, k): _copy(v) for k, v in f.items() if k not in ("item", "behaviour", "does", "tooltip")}
        body.update({k: meta[k] for k in KEPT if k in meta})
        if kind == "button":  # What it runs is never shown (writeOnly, REQ-0048): its kind and, for an event, its name.
            body["action"] = {"kind": meta["action"], **({"event": meta["event"]} if "event" in meta else {})}
        return {"item_id": meta["item_id"], "type": kind, **body, "owner": short(node["owner"]),
                "position": node["order"], "version": meta["version"]}

    def full(self, node):
        return {"container": self.container_view(node), "items": [self.item_view(i) for i in self.items(node["id"])]}

    # Checks.

    def _own_id(self, what_id):
        prefixes = self.config()["reserved_prefixes"]
        if what_id.startswith(tuple(prefixes)):
            self.refuse("reserved", prefixes=" or ".join(prefixes))

    def spec(self, spec):
        """A container's fields, checked past its schema, with their defaults filled in as stored."""
        cfg = self.config()
        out = {"part": spec.get("part", "panel"), "monitor": spec.get("monitor"), "pin": spec.get("pin"),
               "frame": spec.get("frame"), "group_id": spec.get("group_id"), "shared": spec.get("shared", False),
               "lifetime": spec.get("lifetime"), "layout": spec.get("layout", "stack"),
               "size": spec.get("size", "normal"), "region": spec.get("region")}
        if out["part"] not in cfg["parts"]:
            raise ContainerError(f"part must be one of {', '.join(cfg['parts'])}")
        frame = out["frame"] or {}
        for low, high in (("min_width", "max_width"), ("min_height", "max_height")):
            if low in frame and high in frame and frame[low] > frame[high]:
                self.refuse("frame_min_max", low=low, high=high)
        life = out["lifetime"] or {}
        if out["part"] == "toast" and not (life.get("until") == "seconds"
                                           and life.get("seconds", cfg["toast_max_s"] + 1) <= cfg["toast_max_s"]):
            self.refuse("toast_lifetime", toast_max_s=cfg["toast_max_s"])
        if out["part"] == "dock":
            out.update(orientation=spec.get("orientation", "row"), item_style=spec.get("item_style", "both"),
                       category=spec.get("category"))
        return out

    @staticmethod
    def settings_of(spec):
        """The dock settings a container's fields give (its place, monitor, orientation, look and frame); the rest is
        the dock kind's defaults."""
        placement = {"monitor": spec["monitor"]}
        region = spec.get("region")
        if region and "anchor" in region:
            placement["anchor"] = region["anchor"]
        elif region:
            placement["region"] = _copy(region)
        if spec.get("pin"):
            placement["pin"] = {k: _copy(v) for k, v in spec["pin"].items() if k in ("window", "show_when")}
        out = {"placement": placement}
        if spec["part"] == "dock":
            out.update(orientation=spec["orientation"], item_style=spec["item_style"])
        if spec.get("frame"):
            out["frame"] = _copy(spec["frame"])
        return out

    def _bound(self, item_id, action, controls, owner):
        """A command's inputs with each {"$control": item_id} pointed at that control's node: only a value control of
        the button's own owner in the same container."""
        cfg = self.config()
        inputs = action.get("inputs", {})
        if "grant" in inputs:
            self.refuse("grant_input", item_id=item_id)
        if len(json.dumps(inputs, ensure_ascii=False)) > cfg["inputs_max"]:
            self.refuse("inputs_long", item_id=item_id, inputs_max=cfg["inputs_max"])
        out, later = {}, set()
        for name, value in inputs.items():
            if isinstance(value, dict) and "$control" in value:
                target = controls.get(value["$control"]) if isinstance(value["$control"], str) \
                    and set(value) == {"$control"} else None
                if target is None or target["type"] not in cfg["value_types"] or target["owner"] != owner:
                    self.refuse("binding", item_id=item_id, name=name)
                value = {"$control": target["node"]}
                if target["type"] in ("text_input", "number_input"):
                    later.add(name)  # the owner types it later: checked in full at the click.
            out[name] = value
        return out, later

    def block_problem(self, item_id, kind, body):
        cfg = self.config()
        if kind == "choice":
            ids = [o["id"] for o in body["options"]]
            if len(set(ids)) != len(ids):
                self.refuse("choice_ids", item_id=item_id)
            if body.get("value") is not None and body["value"] not in ids:
                self.refuse("choice_value", item_id=item_id)
        elif kind == "number_input":
            low, high, value = body.get("min"), body.get("max"), body["value"]
            if low is not None and high is not None and low > high:
                self.refuse("number_min_max", item_id=item_id)
            if (low is not None and value < low) or (high is not None and value > high) or (
                    body.get("integer") and value != int(value)):
                self.refuse("number_value", item_id=item_id)
        elif kind == "text_input":
            if len(body["value"]) > body.get("max_length", cfg["text_max_length"]):
                self.refuse("text_length", item_id=item_id)

    def schemas(self, items, owner):
        """Each command's tool view, read from its service's manual again (an item being added or changed), before
        any lock: reading a manual calls the service."""
        out = {}
        for item in items:
            action = item.get("action") if item.get("type") == "button" else None
            if isinstance(action, dict) and action.get("kind") == "command":
                if self.services is None:
                    self.refuse("no_services")
                key = (action["service"], action["tool"])
                try:
                    out[key] = self.services.view(*key, fresh=True, owner=owner)
                except CapabilityError as e:
                    self.refuse("button_problem", item_id=item["item_id"], problem=str(e)[:600])
        return out

    # Writing.

    def _records(self, container, owner, items, stored, schemas):
        """The node records for new items (and each button's behaviour), checked against the part and the container's
        other items: [(item record, behaviour record or None)]."""
        cfg = self.config()
        meta = container["fields"]["container"]
        part, cid = meta["part"], meta["container_id"]
        allowed, marks = cfg["parts"][part], cfg["mark_types"]
        controls = {i["fields"]["item"]["item_id"]: {"type": i["fields"]["item"]["type"], "owner": i["owner"],
                                                    "node": i["id"]} for i in stored}
        planned = []
        for item in items:
            item_id, kind = item["item_id"], item["type"]
            self._own_id(item_id)
            if item_id in controls:
                self.refuse("duplicate", item_id=item_id)
            if allowed is None and kind in marks:
                self.refuse("marks_only", item_id=item_id)
            if allowed is not None and kind not in allowed:
                self.refuse("part_holds", item_id=item_id, part=part, types=", ".join(allowed), type=kind)
            controls[item_id] = {"type": kind, "owner": owner, "node": item_node(container["id"], item_id)}
            planned.append(item)
        out = []
        for item in planned:
            item_id, kind = item["item_id"], item["type"]
            body = {k: _copy(v) for k, v in item.items() if k not in ("item_id", "type")}
            self.block_problem(item_id, kind, body)
            node_id = item_node(container["id"], item_id)
            fields = {RENAMED.get(kind, {}).get(k, k): v for k, v in body.items() if k not in KEPT + ("action",)}
            if kind == "text_input" and "max_length" not in fields:
                fields["max_length"] = cfg["text_max_length"]
            item_meta = {"item_id": item_id, "type": kind, "version": 1, **{k: body[k] for k in KEPT if k in body}}
            behaviour = None
            if kind == "button":
                action = body["action"]
                item_meta["action"] = action["kind"]
                words = cfg["words"]
                if action["kind"] == "command":
                    inputs, later = self._bound(item_id, action, controls, owner)
                    run = {"service": action["service"], "tool": action["tool"], "inputs": inputs}
                    does = _fill(words["runs_command"], tool=action["tool"], service=action["service"])
                elif action["kind"] == "program":
                    run = {"program": action["program"], **({"args": action["args"]} if "args" in action else {}),
                           **({"folder": action["cwd"]} if "cwd" in action else {})}
                    does, later = _fill(words["runs_program"], program=action["program"]), set()
                elif action["kind"] == "event":
                    item_meta["event"] = action["event"]
                    run, later = {"event": action["event"]}, set()
                    does = _fill(words["runs_event"], event=action["event"])
                else:
                    run, later, does = {}, set(), words["runs_close"]
                fields.update(behaviour=node_id + RUN_SUFFIX, does=clip(does, 500))
                behaviour = {"id": node_id + RUN_SUFFIX, "parent_id": node_id, "kind": "behaviour",
                             "label": f"{item_id} runs", "description": clip(does, 500), "order": 0, "owner": owner,
                             "lifetime": None, "fields": {"capability": CAPABILITY[action["kind"]], "inputs": run},
                             "settings": {}, "permissions": []}
                behaviour["later"] = later
                behaviour["view"] = schemas.get((action.get("service"), action.get("tool")))
            fields["item"] = item_meta
            record = {"id": node_id, "parent_id": container["id"], "kind": kind,
                      "label": clip(str(body.get("label") or item_id), 200),
                      "description": clip(_fill(cfg["words"]["item_description"], item_id=item_id,
                                                owner=short(container["owner"]), container_id=cid), 500),
                      "order": 0, "owner": owner, "lifetime": None, "fields": fields, "settings": {},
                      "permissions": []}
            out.append((record, behaviour))
        return out

    def _write_items(self, planned, position=None, start=0):
        """Create the planned items (and behaviours) in order from start, each button's behaviour checked as run would
        check it (a command's inputs against its tool's schema, a program's file)."""
        from . import services as services_mod
        checks = []
        for n, (record, behaviour) in enumerate(planned):
            record = {**record, "order": start + n if position is None else position + n}
            self.store.create(record)
            if behaviour is None:
                continue
            behaviour = dict(behaviour)
            later, view = behaviour.pop("later"), behaviour.pop("view")
            self.store.create(behaviour)
            checks.append((record, behaviour, later, view))
        for record, behaviour, later, view in checks:  # Bindings read the controls beside: checked once all are in.
            item_id = record["fields"]["item"]["item_id"]
            stored = self.store.get(behaviour["id"])
            element = self.store.get(record["id"])
            problems = self.behaviours.check(stored, element, run_prepare=False)
            cap = behaviour["fields"]["capability"]
            if not problems and cap == "tool.run":
                inputs, _, _ = self.behaviours.bind(element, stored["fields"]["inputs"])
                problems = [p for p in services_mod.input_problems(view, inputs["inputs"])
                            if not any(p.startswith(f"inputs.inputs.{k}") for k in later)]
            elif not problems and cap == "program.start":
                from .programs import problem
                why = problem(stored["fields"]["inputs"])
                problems = [why] if why else []
            if problems:
                self.refuse("button_problem", item_id=item_id, problem="; ".join(problems)[:600])

    def _bump(self, node, **meta):
        fields = _copy(node["fields"])
        fields["container"].update(version=fields["container"]["version"] + 1, updated=self.clock(), **meta)
        return self.store.update(node["id"], {"fields": fields}, node["revision"])

    def _restack_orders(self, node_id):
        for n, item in enumerate(sorted(self.items(node_id), key=lambda i: (i["order"], i["id"]))):
            if item["order"] != n:
                self.store.update(item["id"], {"order": n}, item["revision"])

    def has_program(self, items):
        return any(i.get("type") == "button" and (i.get("action") or {}).get("kind") == "program" for i in items)

    def create(self, caller, container_id, spec, items, from_layout=None, replace=False, schemas=None):
        """A new container of the caller's with its first items (all or none); returns {status created, container,
        items}."""
        self._own_id(container_id)
        cfg = self.config()
        spec = self.spec(spec or {})
        if len(items) > cfg["items_max"]:
            self.refuse("too_many", items_max=cfg["items_max"])
        schemas = self.schemas(items, caller) if schemas is None else schemas
        node_id = container_node(caller, container_id)
        with self.lock, self.store.tx():
            old = self.store.get(node_id)
            if old is not None:
                if not self.is_container(node_id) or old["owner"] != caller:
                    self.refuse("taken", container_id=container_id)
                if not replace:
                    self.refuse("exists", container_id=container_id)
            if self.store.shipped_removed(node_id):
                self.refuse("taken", container_id=container_id)
            now = self.clock()
            seconds = (spec["lifetime"] or {}).get("seconds")
            meta = {"container_id": container_id, "part": spec["part"], "group_id": spec["group_id"],
                    "shared": spec["shared"], "version": 1, "created": now, "updated": now,
                    "ends": now + seconds if seconds else None, "from_layout": from_layout, "spec": spec}
            record = {"id": node_id, "parent_id": None, "kind": "dock", "label": container_id,
                      "description": clip(_fill(cfg["words"]["container_description"], owner=short(caller),
                                                container_id=container_id), 500),
                      "order": 0, "owner": caller, "lifetime": spec["lifetime"], "fields": {"container": meta},
                      "settings": self.settings_of(spec), "permissions": []}
            if old is not None:
                self._close(old, "layout", self._item_owners(old) - {caller})
            container = self.store.create(record)
            self._write_items(self._records(container, caller, items, [], schemas))
            self.changed.notify_all()
            return {"status": "created", **self.full(self.store.get(node_id))}

    def list(self, caller):
        with self.lock:
            nodes = [n for n in self._containers() if n["owner"] == caller or n["fields"]["container"]["shared"]]
            views = [self.container_view(n) for n in nodes]
        return {"containers": sorted(views, key=lambda v: (v["owner"], v["container_id"]))}

    def get(self, caller, container_id, owner=None):
        with self.lock:
            return self.full(self.find(caller, container_id, owner))

    def delete(self, caller, container_id, expected_version):
        with self.lock, self.store.tx():
            node = self.find(caller, container_id)
            if node["fields"]["container"]["version"] != expected_version:
                return {"status": "conflict", **self.full(node)}
            self._close(node, "owner", self._item_owners(node) - {caller})
            self.changed.notify_all()
            return {"status": "deleted", "container_id": container_id}

    def item_add(self, caller, container_id, item, owner=None, position=None, schemas=None):
        schemas = self.schemas([item], caller) if schemas is None else schemas
        cfg = self.config()
        with self.lock, self.store.tx():
            node = self.find(caller, container_id, owner)
            stored = self.items(node["id"])
            if len(stored) >= cfg["items_max"]:
                self.refuse("full", container_id=container_id, items_max=cfg["items_max"])
            planned = self._records(node, caller, [item], stored, schemas)
            at = len(stored) if position is None else min(position, len(stored))
            for other in stored:
                if other["order"] >= at:
                    self.store.update(other["id"], {"order": other["order"] + 1}, other["revision"])
            self._write_items(planned, position=at)
            return self._item_done(node, item["item_id"])

    def item_update(self, caller, container_id, item_id, expected_version, item, owner=None, schemas=None):
        if item.get("item_id", item_id) != item_id:
            self.refuse("item_id_fixed")
        item = {**item, "item_id": item_id}
        schemas = self.schemas([item], caller) if schemas is None else schemas
        with self.lock, self.store.tx():
            node = self.find(caller, container_id, owner)
            current = self._own_item(node, item_id, caller)
            if current["fields"]["item"]["version"] != expected_version:
                return {"status": "conflict", "item": self.item_view(current)}
            stored = [i for i in self.items(node["id"]) if i["id"] != current["id"]]
            planned = self._records(node, caller, [item], stored, schemas)
            version, order = current["fields"]["item"]["version"], current["order"]
            self.tree.delete(current["id"], current["revision"])
            planned[0][0]["fields"]["item"]["version"] = version + 1
            self._write_items(planned, position=order)
            return self._item_done(node, item_id)

    def item_move(self, caller, container_id, item_id, expected_version, position, owner=None):
        with self.lock, self.store.tx():
            node = self.find(caller, container_id, owner)
            current = self._own_item(node, item_id, caller)
            if current["fields"]["item"]["version"] != expected_version:
                return {"status": "conflict", "item": self.item_view(current)}
            rest = [i for i in sorted(self.items(node["id"]), key=lambda i: i["order"]) if i["id"] != current["id"]]
            rest.insert(min(position, len(rest)), current)
            for n, other in enumerate(rest):
                fields = other["fields"]
                if other["id"] == current["id"]:
                    fields = {**_copy(fields), "item": {**fields["item"], "version": fields["item"]["version"] + 1}}
                if other["order"] != n or other["id"] == current["id"]:
                    self.store.update(other["id"], {"order": n, "fields": fields}, other["revision"])
            return self._item_done(node, item_id)

    def item_remove(self, caller, container_id, item_id, expected_version, owner=None):
        with self.lock, self.store.tx():
            node = self.find(caller, container_id, owner)
            current = self.item(node, item_id)
            if caller not in (current["owner"], node["owner"]):
                self.refuse("item_not_yours", item_id=item_id, owner=short(current["owner"]))
            if current["fields"]["item"]["version"] != expected_version:
                return {"status": "conflict", "item": self.item_view(current)}
            self.tree.delete(current["id"], current["revision"])
            self._restack_orders(node["id"])
            node = self._bump(self.store.get(node["id"]))
            return {"status": "removed", "item_id": item_id,
                    "container_version": node["fields"]["container"]["version"]}

    def set_value(self, node_id, value):
        """the owner set a control in a container (typed in a field, flipped a toggle, picked an option): kept as the
        item's value, a change to it and its container. Refused when it does not fit the control."""
        with self.lock, self.store.tx():
            node = self.store.get(node_id)
            if node is None or not isinstance(node["fields"].get("item"), dict) \
                    or not self.is_container(node["parent_id"]) \
                    or node["fields"]["item"]["type"] not in self.config()["value_types"]:
                raise ContainerError("not a toggle, choice or input in a container")
            meta = node["fields"]["item"]
            body = {"value": value, **{k: v for k, v in self.item_view(node).items()
                                       if k not in ("item_id", "type", "owner", "position", "version", "value")}}
            self.block_problem(meta["item_id"], meta["type"], body)
            if node["fields"].get("value") == value and type(node["fields"].get("value")) is type(value):
                return
            fields = {**_copy(node["fields"]), "value": _copy(value), "item": {**meta, "version": meta["version"] + 1}}
            self.store.update(node_id, {"fields": fields}, node["revision"])  # The kind's schema checks the value too.
            self._bump(self.store.get(node["parent_id"]))

    def dismiss(self, node_id, by="owner"):
        """the owner closed a container on screen (its x): it goes with its owner's others in its group, and each owner
        involved hears it closed."""
        with self.lock, self.store.tx():
            node = self.store.get(node_id)
            if node is None or not self.is_container(node_id):
                return False
            self._close_group(node, by)
            self.changed.notify_all()
            return True

    def _own_item(self, container, item_id, caller):
        current = self.item(container, item_id)
        if current["owner"] != caller:
            self.refuse("item_not_yours", item_id=item_id, owner=short(current["owner"]))
        return current

    def _item_done(self, node, item_id):
        node = self._bump(self.store.get(node["id"]))
        return {"status": "ok", "item": self.item_view(self.item(node, item_id)),
                "container_version": node["fields"]["container"]["version"]}

    def _item_owners(self, node):
        return {i["owner"] for i in self.items(node["id"])}

    def _close_group(self, node, by):
        group = node["fields"]["container"]["group_id"]
        rows = [node] + ([n for n in self._containers(node["owner"]) if n["id"] != node["id"]
                          and n["fields"]["container"]["group_id"] == group] if group is not None else [])
        for row in rows:
            self._close(row, by, self._item_owners(row) | {row["owner"]})

    def _close(self, node, by, recipients):
        """Delete a container and tell each recipient it closed."""
        current = self.store.get(node["id"])
        if current is not None:
            self.tree.delete(current["id"], current["revision"])
        for who in sorted(recipients):
            self._event(who, node, None, "closed", by=by)

    # Frames (Synapse_Overlay's frame_set and frame_reset, hub.frame_set): only the caller's own containers. A frame is
    # kept in the container dock's settings, as the owner's own changes to a dock are, until frame_reset.

    def _tool_words(self):
        node = self.store.get(TOOL_CONFIG)
        if node is None:
            raise CapabilityError(f"there is no {TOOL_CONFIG}")
        return node["fields"]["words"]

    def _say(self, word, **values):
        raise ContainerError(_fill(self._tool_words()[word], **values))

    def frame_set(self, caller, container_id, monitor=None, opacity=None, locked=None, click_through=None, size=None):
        """Opacity, lock, click-through or size (logical px) of the caller's own container, where it is drawn (monitor,
        if named, must be that one: the one its fields name, when they name one). What is not named stays as it is."""
        with self.lock, self.store.tx():
            node = self.find(caller, container_id)
            if not self.items(node["id"]):
                self._say("not_on_screen", container_id=container_id)
            drawn = (node["settings"].get("placement") or {}).get("monitor")
            if monitor is not None and drawn is not None and monitor != drawn:
                self._say("monitor_other", container_id=container_id, drawn=drawn, monitor=monitor)
            settings = _copy(node["settings"])
            frame = settings.setdefault("frame", {})
            for key, value in (("opacity", opacity), ("locked", locked), ("click_through", click_through)):
                if value is not None:
                    frame[key] = value
            if size is not None:
                settings["sizing"] = {**(settings.get("sizing") or {}), "resizable": True, "mode": "resizable",
                                      "size": {"width": size["width"], "height": size["height"]}}
            node = self.store.update(node["id"], {"settings": settings}, node["revision"])
            values = self.tree.settings(node["id"])["values"]
            kept, sized = values.get("frame") or {}, (values.get("sizing") or {}).get("size")
            return {"monitor": drawn, "opacity": kept.get("opacity", 1), "locked": bool(kept.get("locked")),
                    "click_through": bool(kept.get("click_through")), "sized": sized is not None,
                    "size": [sized["width"], sized["height"]] if sized else None}

    def frame_reset(self, caller, container_id, monitor="*"):
        """the owner's moves, sizes, opacity, lock and click-through for the caller's own container forgotten, so it is
        drawn as created again. The HUD keeps one frame per dock, so monitor names no other."""
        with self.lock, self.store.tx():
            node = self.find(caller, container_id)
            settings = self.settings_of(node["fields"]["container"]["spec"])
            if settings == node["settings"]:
                return {"reset": []}
            self.store.update(node["id"], {"settings": settings}, node["revision"])
            return {"reset": [monitor]}

    # Saved container layouts (Synapse_Overlay's layouts_list, layout_save, layout_show; overlay-container-layout.v2):
    # records in store.container_layouts, each its saver's; a container's buttons are kept whole there (the record's
    # containers field is writeOnly, so no agent reads what another's buttons run), and only its saver shows it.

    def item_doc(self, node):
        """An item as overlay-item.v1 has it, a button with its whole action (for a saved layout only)."""
        view = self.item_view(node)
        out = {k: v for k, v in view.items() if k not in ("owner", "position", "version")}
        if view["type"] != "button":
            return out
        behaviour = self.store.get(node["fields"].get("behaviour") or "")
        inputs = _copy((behaviour or {}).get("fields", {}).get("inputs") or {})
        kind = node["fields"]["item"]["action"]
        if kind == "command":
            ids = {i["id"]: i["fields"]["item"]["item_id"] for i in self.items(node["parent_id"])}
            bound = {k: ({"$control": ids.get(v["$control"], v["$control"])}
                         if isinstance(v, dict) and "$control" in v else v) for k, v in inputs["inputs"].items()}
            out["action"] = {"kind": "command", "service": inputs["service"], "tool": inputs["tool"], "inputs": bound}
        elif kind == "program":
            out["action"] = {"kind": "program", "program": inputs["program"],
                             **({"args": inputs["args"]} if "args" in inputs else {}),
                             **({"cwd": inputs["folder"]} if "folder" in inputs else {})}
        elif kind == "event":
            out["action"] = {"kind": "event", "event": inputs["event"]}
        else:
            out["action"] = {"kind": "close"}
        return out

    def layouts(self):
        out = []
        for node in self.store.children(LAYOUTS):
            f = node["fields"]
            out.append({"layout_id": f["layout_id"], "label": f["label"], "skin_id": f["skin_id"],
                        "owner": short(node["owner"]), "containers": [c["container_id"] for c in f["containers"]]})
        return {"layouts": out, "refused": []}

    def layout_save(self, caller, layout_id, label, skin_id):
        """The caller's containers, with its own items in them (another client's items in a shared one stay theirs),
        and the skin in use, saved as layout_id; the same id of the caller's replaces it."""
        with self.lock, self.store.tx():
            nodes = sorted(self._containers(caller), key=lambda n: n["fields"]["container"]["container_id"])
            if not nodes:
                self._say("no_containers")
            containers = [{"container_id": n["fields"]["container"]["container_id"],
                           "container": _copy(n["fields"]["container"]["spec"]),
                           "items": [self.item_doc(i) for i in self.items(n["id"]) if i["owner"] == caller]}
                          for n in nodes]
            fields = {"layout_id": layout_id, "label": label, "skin_id": skin_id, "containers": containers}
            node_id = LAYOUT_PREFIX + layout_id
            current = self.store.get(node_id)
            if current is not None and current["owner"] != caller:
                self._say("layout_taken", layout_id=layout_id)
            if current is None:
                self.store.create({"id": node_id, "parent_id": LAYOUTS, "kind": "container_layout", "label": label,
                                   "description": clip(f"{short(caller)}'s saved containers {layout_id}.", 500),
                                   "order": 0, "owner": caller, "lifetime": None, "fields": fields, "settings": {},
                                   "permissions": []})
            else:
                self.store.update(node_id, {"label": label, "fields": fields}, current["revision"])
            return {"saved": layout_id, "containers": [c["container_id"] for c in containers]}

    def layout(self, layout_id):
        """The saved layout's record (one read: what is checked and asked about is what is shown)."""
        node = self.store.get(LAYOUT_PREFIX + layout_id)
        if node is None or node["kind"] != "container_layout":
            self._say("no_layout", layout_id=layout_id)
        return node

    def layout_show(self, caller, layout, schemas=None):
        """A saved layout's containers (layout: its record as read once) created for the caller (all or none),
        replacing those it made from the same layout before; a container of the caller's with the same id that this
        layout did not make is refused. Only its saver (or the owner) shows it: its buttons are whole there (a command's
        service, tool and inputs), and the owner of a button gets its results."""
        doc, layout_id = layout["fields"], layout["fields"]["layout_id"]
        if caller not in (OWNER, layout["owner"]):
            self._say("layout_taken", layout_id=layout_id)
        items = [i for c in doc["containers"] for i in c["items"]]
        schemas = self.schemas(items, caller) if schemas is None else schemas
        with self.lock, self.store.tx():
            new_ids = {c["container_id"] for c in doc["containers"]}
            for c in doc["containers"]:
                row = self.store.get(container_node(caller, c["container_id"]))
                if row is not None and row["fields"]["container"]["from_layout"] != layout_id:
                    self._say("from_layout", container_id=c["container_id"], layout_id=layout_id)
            old = [n for n in self._containers(caller) if n["fields"]["container"]["from_layout"] == layout_id]
            for row in old:
                if row["fields"]["container"]["container_id"] not in new_ids:
                    self._close(row, "layout", self._item_owners(row) - {caller})
            for c in doc["containers"]:
                self.create(caller, c["container_id"], c["container"], c["items"], from_layout=layout_id,
                            replace=True, schemas=schemas)
            self.changed.notify_all()
            return {"status": "shown", "layout_id": layout_id, "created": sorted(new_ids),
                    "replaced": sorted(r["fields"]["container"]["container_id"] for r in old)}

    # Events.

    def _event(self, recipient, container, item_id, kind, _text=None, **fields):
        cfg = self.config()
        with self.lock:
            self.seq += 1
            event = {"seq": self.seq, "at": self.clock(), "kind": kind,
                     "container_id": container["fields"]["container"]["container_id"], "item_id": item_id,
                     "container_owner": short(container["owner"]), **_copy(fields)}
            self.events.append({"seq": self.seq, "recipient": recipient, "event": event})
            if _text is not None:
                self.results[self.seq] = (recipient, _text)
                self.results_chars += len(_text)
            while len(self.events) > cfg["events_kept"]:
                self.events.popleft()
            oldest = self.events[0]["seq"] if self.events else self.seq + 1
            for seq in list(self.results):  # A result goes with its event; the oldest go while over the bound.
                if seq >= oldest and self.results_chars <= cfg["results_kept_chars"]:
                    break
                self.results_chars -= len(self.results.pop(seq)[1])
            self.changed.notify_all()
            return self.seq

    def events_wait(self, caller, after=0, timeout_s=0):
        """The caller's events after seq after, waiting up to timeout_s (at most wait_max_s) for one; at most
        wait_budget characters of events (always at least one): when it stops early, more is true and last_seq is
        the last one returned."""
        cfg = self.config()
        deadline = time.monotonic() + min(timeout_s, cfg["wait_max_s"])
        with self.lock:
            while True:
                found = [e["event"] for e in self.events if e["recipient"] == caller and e["seq"] > after]
                left = deadline - time.monotonic()
                if found or left <= 0:
                    last = self.seq
                    break
                self.changed.wait(min(left, 1.0))
        out, used = [], 0
        for event in found:
            used += len(json.dumps(event, ensure_ascii=False))
            if out and used > cfg["wait_budget"]:
                return {"events": out, "last_seq": out[-1]["seq"], "more": True}
            out.append(event)
        return {"events": out, "last_seq": last, "more": False}

    def event_result(self, caller, seq, offset=0):
        cfg = self.config()
        with self.lock:
            kept = self.results.get(seq)
        if kept is None or kept[0] != caller:
            self.refuse("no_result", seq=seq)
        text = kept[1]
        if offset > len(text):
            self.refuse("offset_past", offset=offset, chars=len(text))
        page = text[offset:offset + cfg["result_page"]]
        return {"seq": seq, "offset": offset, "text": page, "result_chars": len(text),
                "more": offset + len(page) < len(text)}

    def summary(self, result):
        cfg = self.config()

        def brief(value):
            if isinstance(value, str):
                return clip(value, cfg["summary_text"])
            if isinstance(value, list):
                return f"{len(value)} items"
            if isinstance(value, dict):
                return f"{len(value)} keys"
            return value if value is None or isinstance(value, (bool, int, float)) else clip(str(value),
                                                                                             cfg["summary_text"])
        if isinstance(result, dict):
            out = {str(k): brief(v) for k, v in itertools.islice(result.items(), cfg["summary_keys"])}
            if len(result) > cfg["summary_keys"]:
                out["…"] = f"{len(result) - cfg['summary_keys']} more keys"
            return out
        return brief(result)

    def _on_run(self, owner, event):
        """A run of a container's button, as its owner's event: only the owner's own click (an agent's act on another's
        button makes none)."""
        if event.get("type") != "run":
            return
        run_id = event["run_id"]
        with self.lock:
            about = self.runs.get(run_id)
            if about is None:
                if event.get("caller") != OWNER:
                    return
                element = self.store.get(event.get("element") or "")
                parent = self.store.get(element["parent_id"]) if element and element["parent_id"] else None
                if parent is None or not self.is_container(parent["id"]) or \
                        not isinstance(element["fields"].get("item"), dict):
                    return
                behaviour = self.store.get(event.get("behaviour") or "")
                about = {"owner": element["owner"], "container": parent,
                         "item_id": element["fields"]["item"]["item_id"],
                         "inputs": _copy((behaviour or {}).get("fields", {}).get("inputs") or {})}
                self.runs[run_id] = about
            if event["state"] in FINISHED:
                self.runs.pop(run_id, None)
        state, cap = event["state"], event.get("capability")
        container, item_id, who = about["container"], about["item_id"], about["owner"]
        if cap == "container.event" and state == "done":
            self._event(who, container, item_id, "event", event=event.get("result", {}).get("event"),
                        values=event.get("result", {}).get("values", {}))
        elif cap == "container.close" and state == "done":
            with self.lock, self.store.tx():
                current = self.store.get(container["id"])
                if current is not None:
                    self._close_group(current, "button")
        elif cap == "tool.run":
            self._command_event(run_id, event, about)
        elif cap == "program.start":
            raw = about["inputs"]
            shown = {"program": raw.get("program"), "args": list(raw.get("args", [])), "cwd": raw.get("folder")}
            if state == "running":
                self._event(who, container, item_id, "program", **shown, state="started", pid=event.get("pid"))
            elif state == "done":
                self._event(who, container, item_id, "program", **shown, state="ended",
                            **({"exit_code": event["exit_code"]} if "exit_code" in event else {}))
            elif state in ("failed", "cancelled"):
                self._event(who, container, item_id, "program", **shown, state=state,
                            reason=clip(str(event.get("error") or event.get("reason") or ""), 1000))

    def _command_event(self, run_id, event, about):
        state = event["state"]
        ctx = self.behaviours.contexts.get(run_id)
        inputs = (ctx.inputs if ctx is not None else about["inputs"]) or {}
        base = {"service": inputs.get("service"), "tool": inputs.get("tool"), "inputs": inputs.get("inputs"),
                "state": state}
        container, item_id, who = about["container"], about["item_id"], about["owner"]
        cfg = self.config()
        if state in ("running", "waiting"):
            self._event(who, container, item_id, "command", **base)
            return
        outcome, text = {"approved": bool(event.get("approved"))}, None
        if state == "done":
            text = json.dumps(event.get("result"), ensure_ascii=False, default=str)
            if len(text) > cfg["result_inline"]:
                outcome.update(result_chars=len(text), result_summary=self.summary(event.get("result")))
            else:
                outcome["result"], text = event.get("result"), None
        elif state == "failed":
            outcome["error"] = clip(str(event.get("error") or ""), cfg["result_inline"])
        else:
            outcome["reason"] = clip(str(event.get("reason") or "Not approved"), 1000)
        self._event(who, container, item_id, "command", _text=text, **base, **outcome)


def _event_run(ctx):
    """An event button: the owner's click tells its owner, with the values of its owner's controls beside it."""
    if ctx.caller != OWNER:
        raise CapabilityError(_words(ctx.store, "owner_only_click"))
    values = {}
    for control in ctx.behaviours.controls(ctx.element):
        meta = control["fields"].get("item")
        if isinstance(meta, dict):
            values[meta["item_id"]] = _copy(control["fields"].get("value"))
    ctx.report("done", result={"event": ctx.inputs["event"], "values": values})


def _close_run(ctx):
    """A close button: the owner's click closes its container and its owner's others in the same group."""
    if ctx.caller != OWNER:
        raise CapabilityError(_words(ctx.store, "owner_only_click"))
    ctx.report("done", result={"closed": True})


def _words(store, word):
    node = store.get(CONFIG)
    return node["fields"]["words"][word] if node is not None else word


def capabilities():
    return [
        Capability("container.event", "An event button in an agent's container: the owner's click tells the button's "
                   "owner the event with the values of its controls beside it (Synapse_Overlay's event action).",
                   {"type": "object", "additionalProperties": False, "required": ["event"],
                    "properties": {"event": {"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"}}},
                   _event_run),
        Capability("container.close", "A close button in an agent's container: the owner's click closes it and its "
                   "owner's others in the same group (Synapse_Overlay's close action).",
                   {"type": "object", "additionalProperties": False, "properties": {}}, _close_run)]
