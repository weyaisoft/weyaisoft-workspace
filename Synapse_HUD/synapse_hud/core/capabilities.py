"""The capability registry (ARC-0006, REQ-0007, BRN-0005, BRN-0010): the fixed set of named code capabilities that
behaviour records call by name. No window code.

Code supplies what data cannot: talking to Windows, to a service's UTCP manual, to the live view. Everything else is
data: which capability a behaviour calls and with what inputs (the behaviour record), which kinds may use it (each
kind record's `capabilities` list), who may run it (permission rules on `capability:<name>`). A new feature is a new
kind plus, only where no capability does the job yet, one new entry here.

A Capability has a name, a plain description, a JSON Schema (2020-12) for its inputs, `targets(inputs, element)`: the
other nodes a run acts on (a setting it changes, a dock it opens), whose permissions are checked as well as the
element's, `prepare(ctx)`: checks that need the outside world (a tool's own schema from its manual, a program's file),
returning problems, and `run(ctx)`: does the work and reports through ctx.report (behaviours.py). The framework's own
capabilities are here (send an event, change a setting, open a menu or dock, show or hide parts, edit mode, remove a
node, move a node among its siblings or to another parent, reset a dock's window, open or close a dock, say a feature
is not built yet); starting, restarting and closing programs and scripts are in programs.py, running
a service's tool is in services.py, enabling, disabling and restarting the services Synapse runs in services_run.py,
filling a dock with the apps used most is in apps.py, the camera pick and camera windows are in cameras/cameras.py,
a screen's switches are in screens/screens.py, the PC's lights settings are in lighting/lights.py, and saying and
stopping speech are in voice/service.py.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Callable

from jsonschema import Draft202012Validator

from .kinds import rule
from .permissions import OWNER
from .store import StaleRevision

NODE_ID = {"type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"}
SETTING_PATH = {"type": "string", "pattern": "^[a-z][a-z0-9_]{0,63}(\\.[A-Za-z0-9_]{1,64}){0,7}$"}


class CapabilityError(ValueError):
    """A run that cannot go ahead, in plain words."""


@dataclass(frozen=True)
class Capability:
    name: str
    description: str
    input_schema: dict
    run: Callable
    prepare: Callable = lambda ctx: []
    targets: Callable = lambda inputs, element: []
    states: Callable | None = None  # [inputs] -> [state name]: the state an element running it shows (programs.py)
    owns: Callable | None = None  # ([inputs], pid) -> [bool]: whether a process is the program each would run
    asks: Callable | None = None  # (inputs, element) -> {"what", "where"}: an ask's own words (services_run.py)
    before_ask: Callable | None = None  # (inputs, element) -> problems, checked before any ask (and again in prepare)
    binds: Callable | None = None  # (inputs, element) -> what an ask names beyond its inputs; changed by Approve: fails
    validator: Draft202012Validator = field(init=False, repr=False, compare=False)

    def __post_init__(self):
        object.__setattr__(self, "validator", Draft202012Validator(
            {"$schema": "https://json-schema.org/draft/2020-12/schema", **self.input_schema}))

    def problems(self, inputs, ignore=()):
        """'inputs.path: rule' for inputs against the input schema; errors at or under a key in ignore (inputs
        bound to something not readable yet) are left out."""
        out = []
        for e in sorted(self.validator.iter_errors(inputs), key=lambda e: list(map(str, e.absolute_path))):
            path = list(e.absolute_path)
            if path and path[0] in ignore:
                continue
            if e.validator == "required" and any(repr(k) in e.message for k in ignore):
                continue
            out.append(f"inputs{''.join(f'.{p}' for p in path)}: {rule(e)}")  # Never the value (REQ-0052).
        return out


class Registry:
    def __init__(self, capabilities=()):
        self._by_name = {}
        for cap in capabilities:
            self.register(cap)

    def register(self, capability):
        if capability.name in self._by_name:
            raise ValueError(f"capability {capability.name} is already registered")
        self._by_name[capability.name] = capability

    def get(self, name):
        cap = self._by_name.get(name)
        if cap is None:
            raise CapabilityError(f"there is no capability {name!r}")
        return cap

    def names(self):
        return sorted(self._by_name)

    def describe(self):
        """Every capability's name, description and input schema, for the generated matrix and the manual."""
        return [{"name": c.name, "description": c.description, "input_schema": c.input_schema}
                for _, c in sorted(self._by_name.items())]


# The framework's own capabilities. ctx is behaviours.Context.

def _send_event(ctx):
    ctx.events.post(ctx.element["owner"], {"type": "event", "event": ctx.inputs["event"],
                                           "element": ctx.element["id"], "caller": ctx.caller,
                                           "values": {**ctx.controls(), **ctx.inputs.get("values", {})}})
    ctx.report("done")


def _setting_target(inputs, element):
    return [inputs.get("target") or element["id"]]


def _change_setting(ctx):
    target_id = ctx.inputs.get("target") or ctx.element["id"]
    from .feed import SETTINGS as FEED_SETTINGS

    path = ctx.inputs["setting"].split(".")
    if target_id == "store.settings" and path[0] in FEED_SETTINGS and ctx.caller != OWNER:
        raise CapabilityError("only the owner changes the Feed settings")
    if path[0] == "screens" and ctx.caller != OWNER:
        raise CapabilityError("only the owner replaces the screens list, including its Explanation switches")
    if target_id == "store.settings" and path[0] == "allow_remote_answers" and ctx.caller != OWNER:
        raise CapabilityError("only the owner sets Answer from your phone")  # Issue 335: answers from outside this PC.
    if path[0] in ("screens_known", "screens_remote") and ctx.caller != OWNER:
        raise CapabilityError("only Synapse and the owner change the screens' pairings and where they are served")
    store, last = ctx.store, None
    for _ in range(3):  # Another write between the read and this one: read again.
        target = store.get(target_id)
        if target is None:
            raise CapabilityError(f"no node {target_id!r}")
        settings = _copy(target["settings"])
        if ctx.inputs.get("clear"):
            _clear(settings, path)
        elif ctx.inputs.get("toggle"):  # Flipped from what the cascade gives it there now (Mute flips voice_on).
            from .tree import Tree
            current = Tree(store).settings(target_id)["values"]
            for key in path:
                current = current.get(key) if isinstance(current, dict) else None
            if not isinstance(current, bool):
                raise CapabilityError(f"{'.'.join(path)} is not on or off, so it cannot be flipped")
            here = settings
            for key in path[:-1]:
                here = here.setdefault(key, {})
                if not isinstance(here, dict):
                    raise CapabilityError(f"{'.'.join(path)} is not inside an object setting")
            here[path[-1]] = not current
        else:
            here = settings
            for key in path[:-1]:
                here = here.setdefault(key, {})
                if not isinstance(here, dict):
                    raise CapabilityError(f"{'.'.join(path)} is not inside an object setting")
            here[path[-1]] = ctx.inputs["value"]
        try:
            if target["kind"] == "dock" and path[0] in ("show", "frame"):
                _rule_checked(store, target_id, settings, target["revision"])
            else:
                store.update(target_id, {"settings": settings}, target["revision"])
        except StaleRevision as e:
            last = e
            continue
        ctx.report("done", result={"target": target_id, "setting": ctx.inputs["setting"]})
        return
    raise last


def _rule_checked(store, dock_id, settings, revision):
    """A dock's show or frame written only if no dock's auto-hide rule is refused by it that was not before
    (core/autohide.py's checks, Synapse_Overlay layout.py:101-119): refused, nothing changes."""
    from . import autohide
    from . import hotkeys as hotkeys_mod
    cfg, hk = autohide.config(store), hotkeys_mod.Rules.load(store)
    with store.tx():
        _, before = autohide.rules(store, cfg, hk)
        store.update(dock_id, {"settings": settings}, revision)
        _, after = autohide.rules(store, cfg, hk)
        new = [why for d, why in after.items() if before.get(d) != why]
        if new:
            raise CapabilityError(new[0])


def _open(ctx):
    """Open a menu or dock beside the element; mode toggle closes a dock that is open already (the Settings button
    opens the settings window and closes it on its second click, as Synapse_Overlay's cog.py click does)."""
    target = ctx.store.get(ctx.inputs["target"])
    if target is None or target["kind"] not in ("menu", "dock"):
        raise CapabilityError(f"{ctx.inputs['target']} is not a menu or dock")
    if ctx.inputs.get("mode") == "toggle" and target["kind"] == "dock" and ctx.view.is_open(target["id"]):
        ctx.view.close(target["id"])
        ctx.report("done", result={"closed": target["id"]})
        return
    ctx.view.open(target["id"], beside=ctx.element["id"])
    ctx.report("done", result={"opened": target["id"]})


def _show(ctx):
    for node_id in ctx.inputs["targets"]:
        if ctx.store.get(node_id) is None:
            raise CapabilityError(f"no node {node_id!r}")
    shown = ctx.view.show(ctx.inputs["targets"], ctx.inputs["mode"])
    ctx.report("done", result={"shown": shown})


def _hide_everything(ctx):
    """Synapse_Overlay's Hide everything (host.py _hide): from the owner's key (toggle_all with bell_stays) what keep
    names stays (a dock whole, a key alone in its dock); from an agent (set_hidden) that stays too, and so do docks
    kept above."""
    for node_id in ctx.inputs.get("keep", []):
        if ctx.store.get(node_id) is None:
            raise CapabilityError(f"no node {node_id!r}")
    hidden = ctx.view.hide_everything(ctx.inputs["mode"], ctx.inputs.get("keep", []), by_agent=ctx.caller != OWNER)
    ctx.report("done", result={"hidden": hidden})


def _edit(ctx):
    ctx.report("done", result={"edit": ctx.view.set_edit(ctx.inputs["mode"])})


def _removable(store, node_id):
    node = store.get(node_id)
    if node is None:
        raise CapabilityError(f"no node {node_id!r}")
    kind = store.kinds.by_name.get(node["kind"])
    if "delete" not in ((kind or {}).get("fields", {}).get("tools") or []):
        raise CapabilityError(f"a {node['kind']} cannot be removed")
    return node


def _unlocked(store, node_id, doing):
    """Refuse when node_id is a locked dock or sits in one: a locked dock is not added to, reordered or emptied
    (Synapse_Overlay docks.py: "the dock is locked: ask to unlock it first")."""
    from .tree import Tree
    if Tree(store).locked(node_id):
        node = store.get(node_id) or {}
        raise CapabilityError(f"{node.get('label') or node_id} is in a locked dock: unlock it to {doing}")


def _not_full(store, dock_id):
    """Refuse a key into a dock that holds its keys_max already, in its full_note words (Synapse_Overlay docks.py:
    "the dock is full (59 apps)")."""
    from .tree import Tree
    room, words = Tree(store).room(dock_id)
    if room == 0:
        raise CapabilityError(words)


def _remove(ctx):
    from .tree import Tree
    node = _removable(ctx.store, ctx.inputs["target"])
    _unlocked(ctx.store, node["id"], "remove it")
    tree = Tree(ctx.store)
    removed = [n["id"] for n in tree.subtree(node["id"])]
    tree.delete(node["id"], node["revision"])  # A shipped node removed is never brought back (store.seed_removed).
    ctx.report("done", result={"removed": removed})


def _reorder(ctx):
    """Swap the node with its neighbour of the same kind (step -1: towards the start), numbering that kind's
    siblings 0, 1, 2 ... in one transaction."""
    store, target = ctx.store, ctx.inputs["target"]
    with store.tx():
        node = store.get(target)
        if node is None or node["parent_id"] is None:
            raise CapabilityError(f"{target} has no siblings to move among")
        _unlocked(store, target, "move it")
        row =[n for n in store.children(node["parent_id"]) if n["kind"] == node["kind"]]
        at = next(i for i, n in enumerate(row) if n["id"] == target)
        to = at + ctx.inputs["step"]
        if not 0 <= to < len(row):
            raise CapabilityError(f"{node['label'] or target} is already at the {'start' if to < 0 else 'end'}")
        row[at], row[to] = row[to], row[at]
        for i, n in enumerate(row):
            if n["order"] != i:
                store.update(n["id"], {"order": i}, n["revision"])
    ctx.report("done", result={"moved": target, "place": to})


def _move(ctx):
    """Put the node under another parent, last among that parent's children of its kind, as the move tool does: it
    keeps its own fields, settings, menu and behaviours (they sit under it). A loop or a place its kind may not go is
    refused by the store, with nothing changed."""
    from .tree import Tree
    store, target, to = ctx.store, ctx.inputs["target"], ctx.inputs["to"]
    with store.tx():
        node, parent = store.get(target), store.get(to)
        if node is None:
            raise CapabilityError(f"no node {target!r}")
        if parent is None:
            raise CapabilityError(f"no node {to!r} to move {node['label'] or target} to")
        kind = store.kinds.by_name.get(node["kind"])
        if "move" not in ((kind or {}).get("fields", {}).get("tools") or []):
            raise CapabilityError(f"a {node['kind']} cannot be moved")
        if node["parent_id"] == to:
            raise CapabilityError(f"{node['label'] or target} is already in {parent['label'] or to}")
        _unlocked(store, target, "move it")
        _unlocked(store, to, "move anything into it")
        if node["kind"] == "button":
            _not_full(store, to)  # Checked in the move's own transaction.
        row =[n["order"] for n in store.children(to) if n["kind"] == node["kind"]]
        tree = Tree(store)
        tree.move(target, to, node["revision"], order=max(row, default=-1) + 1)
        top = tree.path(to)[0]["id"]
    ctx.view.show([top], "show")  # The dock it went to shows, even one closed or empty and hidden till now.
    ctx.report("done", result={"moved": target, "to": to})


RESET_SETTINGS = ("placement", "sizing")  # Where the dock sits and the size given by its corner, whole.
RESET_FRAME = ("opacity", "locked", "click_through")  # And these keys of its frame.


def _reset_dock(ctx):
    """Synapse_Overlay's Reset (style.FrameStore.reset, hub.frame_reset): the owner's changes to the dock's window are
    undone. Its place, the size he gave it by its corner, its opacity, lock and clicks pass through go back to how the
    dock was shipped (data/seed); a dock not shipped goes back to what it inherits. A locked dock is left as it is."""
    from .tree import Tree
    store, target = ctx.store, ctx.inputs["target"]
    for _ in range(3):  # Another write between the read and this one: read again.
        dock = store.get(target)
        if dock is None or dock["kind"] != "dock":
            raise CapabilityError(f"{target} is not a dock")
        if Tree(store).locked(target):
            raise CapabilityError(f"{dock['label'] or target} is locked: unlock it to reset it")
        shipped = (store.shipped(target) or {}).get("settings") or {}
        settings = _copy(dock["settings"])
        for key in RESET_SETTINGS:
            if key in shipped:
                settings[key] = _copy(shipped[key])
            else:
                settings.pop(key, None)
        frame, shipped_frame = settings.get("frame") or {}, shipped.get("frame") or {}
        for key in RESET_FRAME:
            if key in shipped_frame:
                frame[key] = shipped_frame[key]
            else:
                frame.pop(key, None)
        if frame:
            settings["frame"] = frame
        else:
            settings.pop("frame", None)
        if settings == dock["settings"]:
            ctx.report("done", result={"target": target, "reset": False})
            return
        try:
            store.update(target, {"settings": settings}, dock["revision"])
        except StaleRevision:
            continue
        ctx.report("done", result={"target": target, "reset": True})
        return
    raise CapabilityError(f"{target} kept changing; it was not reset")


def set_shown(store, view, dock_id, mode):
    """Open or close one of the owner's docks, kept across restarts (show.held_hidden), as Synapse_Overlay's dock x
    (docks.dismiss) and the Docks list's Open and Close (docks.set_shown) do. mode: open, close or toggle. A dock
    that may not be closed (show.closable false: the control dock) is refused. Returns whether it is open now."""
    from .tree import Tree
    for _ in range(3):
        dock = store.get(dock_id)
        if dock is None or dock["kind"] != "dock" or dock["parent_id"] is not None:
            raise CapabilityError(f"{dock_id} is not one of the docks")
        show = Tree(store).settings(dock_id)["values"].get("show") or {}
        closed = bool(show.get("held_hidden"))
        close = (not closed) if mode == "toggle" else mode == "close"
        if close and show.get("closable") is False:
            raise CapabilityError(f"{dock['label'] or dock_id} cannot be closed")
        if close != closed:
            settings = _copy(dock["settings"])
            settings.setdefault("show", {})["held_hidden"] = close
            try:
                store.update(dock_id, {"settings": settings}, dock["revision"])
            except StaleRevision:
                continue
        if close != closed:
            from .layouts import dock_shown
            dock_shown(store, dock_id, not close)  # A layout of the owner's in use keeps which docks are open.
        if not close:
            view.show([dock_id], "show")  # Opened: shown now, unless Hide everything hides it (as the overlay's
            # hidden_why puts the hide before a dock's own show rules).
        return not close
    raise CapabilityError(f"{dock_id} kept changing; it was not opened or closed")


def _set_shown(ctx):
    ctx.report("done", result={"target": ctx.inputs["target"],
                               "open": set_shown(ctx.store, ctx.view, ctx.inputs["target"], ctx.inputs["mode"])})


def _rename_dock(ctx):
    """Synapse_Overlay's Rename (docks.edit op rename): the text the owner saved, its control characters removed, trimmed
    and cut to max_length, names the dock on its title bar, in its menus and in the Docks list (its label and title).
    Empty text gives the dock back its own name: a dock Make made is "Programs n" or "Scripts n" again (its numbered
    words, Synapse_Overlay's dock_name), a shipped dock its shipped name. A locked dock is renamed too, as there."""
    store, target, label = ctx.store, ctx.inputs["target"], ctx.inputs.get("label")
    if not isinstance(label, str):
        raise CapabilityError("label: the dock's new name is missing")
    label = "".join(c for c in label if ord(c) >= 32 and ord(c) != 127).strip()[:ctx.inputs["max_length"]].strip()
    for _ in range(3):  # Another write between the read and this one: read again.
        dock = store.get(target)
        if dock is None or dock["kind"] != "dock" or dock["parent_id"] is not None:
            raise CapabilityError(f"{target} is not one of the docks")
        numbered = dock["fields"].get("numbered")
        own = numbered["words"].replace("{n}", str(numbered.get("number", 1))) if isinstance(numbered, dict) else None
        name = label or own or (store.shipped(target) or {}).get("label") or ""
        if not name:
            raise CapabilityError("give the dock a name")
        if name == dock["label"] and dock["fields"].get("title") == name:
            ctx.report("done", result={"target": target, "label": name, "renamed": False})
            return
        try:
            store.update(target, {"label": name, "fields": {**dock["fields"], "title": name}}, dock["revision"])
        except StaleRevision:
            continue
        ctx.report("done", result={"target": target, "label": name, "renamed": True})
        return
    raise CapabilityError(f"{target} kept changing; it was not renamed")


def _not_built(ctx):
    """A button whose feature is not built yet: its owner is told (event feature.not_built, as before) and the run
    says so; it never reports done."""
    values = {"feature": ctx.inputs["feature"], "message": ctx.inputs["message"]}
    ctx.events.post(ctx.element["owner"], {"type": "event", "event": "feature.not_built",
                                           "element": ctx.element["id"], "caller": ctx.caller, "values": values})
    ctx.report("failed", error=ctx.inputs["message"], not_built=True)


SEND_EVENT = Capability(
    "event.send", "Sends an event to the element's owner with the values of its controls.",
    {"type": "object", "additionalProperties": False, "required": ["event"],
     "properties": {"event": {"type": "string", "pattern": "^[a-z][a-z0-9_.]{0,63}$"},
                    "values": {"type": "object"}}},
    _send_event)

CHANGE_SETTING = Capability(
    "setting.change", "Sets, clears or flips (toggle: an on-or-off setting turned the other way) one setting on a "
    "node: the element itself unless target names another.",
    {"type": "object", "additionalProperties": False, "required": ["setting"],
     "properties": {"target": NODE_ID, "setting": SETTING_PATH, "value": {}, "clear": {"const": True},
                    "toggle": {"const": True}},
     "oneOf": [{"required": ["value"]}, {"required": ["clear"]}, {"required": ["toggle"]}]},
    _change_setting, targets=_setting_target)

OPEN = Capability(
    "open", "Opens a menu or a dock beside the element; with mode toggle, a dock open already is closed.",
    {"type": "object", "additionalProperties": False, "required": ["target"],
     "properties": {"target": NODE_ID, "mode": {"enum": ["open", "toggle"]}}},
    _open, targets=lambda inputs, element: [inputs["target"]])

SHOW = Capability(
    "show", "Shows, hides or toggles parts (docks, buttons, any node drawn).",
    {"type": "object", "additionalProperties": False, "required": ["targets", "mode"],
     "properties": {"targets": {"type": "array", "minItems": 1, "maxItems": 200, "uniqueItems": True,
                                "items": NODE_ID},
                    "mode": {"enum": ["show", "hide", "toggle"]}}},
    _show, targets=lambda inputs, element: list(inputs["targets"]))

HIDE_EVERYTHING = Capability(
    "hide_everything", "Hides every dock and key but what keep names (a dock stays whole, a key stays alone in its "
    "dock), or shows them again (hide, show or toggle). While an agent hid them, docks kept above stay too. Nothing is stored: a restart shows everything.",
    {"type": "object", "additionalProperties": False, "required": ["mode"],
     "properties": {"mode": {"enum": ["hide", "show", "toggle"]},
                    "keep": {"type": "array", "maxItems": 200, "uniqueItems": True, "items": NODE_ID}}},
    _hide_everything)

EDIT = Capability(
    "edit", "Turns edit mode on, off or over: every dock shows its title bar and can be moved and resized.",
    {"type": "object", "additionalProperties": False, "required": ["mode"],
     "properties": {"mode": {"enum": ["on", "off", "toggle"]}}},
    _edit)

REMOVE = Capability(
    "node.remove", "Removes a node and everything under it (a button with its behaviours and menu); a shipped one "
    "is not brought back on later starts.",
    {"type": "object", "additionalProperties": False, "required": ["target"], "properties": {"target": NODE_ID}},
    _remove, targets=lambda inputs, element: [inputs["target"]])

REORDER = Capability(
    "node.reorder", "Moves a node one place towards the start (step -1) or the end (step 1) among its siblings of the "
    "same kind.",
    {"type": "object", "additionalProperties": False, "required": ["target", "step"],
     "properties": {"target": NODE_ID, "step": {"enum": [-1, 1]}}},
    _reorder, targets=lambda inputs, element: [inputs["target"]])

MOVE = Capability(
    "node.move", "Moves a node under another parent (a button to another dock) with everything under it, last among "
    "that parent's nodes of its kind; a loop or a place its kind may not go is refused.",
    {"type": "object", "additionalProperties": False, "required": ["target", "to"],
     "properties": {"target": NODE_ID, "to": NODE_ID}},
    _move, targets=lambda inputs, element: [inputs["target"], inputs["to"]])

RESET = Capability(
    "dock.reset", "Undoes the owner's changes to a dock's window: its place, size, opacity, lock and clicks pass through "
    "go back to how it was shipped; a locked dock is left as it is.",
    {"type": "object", "additionalProperties": False, "required": ["target"], "properties": {"target": NODE_ID}},
    _reset_dock, targets=lambda inputs, element: [inputs["target"]])

SET_SHOWN = Capability(
    "dock.set_shown", "Opens or closes one of the docks, kept across restarts (open, close, or toggle: open a closed "
    "one, close an open one); a dock that may not be closed is refused.",
    {"type": "object", "additionalProperties": False, "required": ["target", "mode"],
     "properties": {"target": NODE_ID, "mode": {"enum": ["open", "close", "toggle"]}}},
    _set_shown, targets=lambda inputs, element: [inputs["target"]])

RENAME = Capability(
    "dock.rename", "Renames one of the docks: the text given (label), its control characters removed, trimmed and cut "
    "to max_length, names it on its title bar and in the Docks list; empty text gives it back its shipped name.",
    {"type": "object", "additionalProperties": False, "required": ["target", "max_length"],
     "properties": {"target": NODE_ID, "label": {"type": "string", "maxLength": 200},
                    "max_length": {"type": "integer", "minimum": 1, "maximum": 200}}},
    _rename_dock, targets=lambda inputs, element: [inputs["target"]])

NOT_BUILT = Capability(
    "feature.not_built", "For a button whose feature is not built yet: tells its owner and fails, saying so.",
    {"type": "object", "additionalProperties": False, "required": ["feature", "message"],
     "properties": {"feature": {"type": "string", "minLength": 1, "maxLength": 200},
                    "message": {"type": "string", "minLength": 1, "maxLength": 500}}},
    _not_built)

FRAMEWORK = (SEND_EVENT, CHANGE_SETTING, OPEN, SHOW, HIDE_EVERYTHING, EDIT, REMOVE, REORDER, MOVE, RESET, SET_SHOWN,
             RENAME, NOT_BUILT)


def framework_registry(programs=None, services=None, apps=None, runner=None, cameras=None, screens=None, lights=None,
                       voice=None, modes=None):
    """The registry with every framework capability: those above, starting, restarting and closing programs
    (programs.py, with the given programs.System), running a service's tool (services.py, with the given
    services.Services), filling a dock with the apps used most and adding an app or a script to one (apps.py, with
    the given apps.Windows), making a new dock (docks.py) and enabling,
    disabling and restarting the services Synapse runs (services_run.py, with the given services_run.Runner), the
    camera pick and camera windows (cameras/cameras.py, with the given cameras.Cameras), a screen's switches
    (screens/screens.py, with the given screens.Screens), the PC's lights settings (lighting/lights.py, waking the
    given lights.Lights), saying and stopping speech (voice/service.py, with the given voice.service.Voice) and the
    capture mode changes the owner is asked about first (modes.py, with the given modes.Modes), a client's approval
    mode set after the owner's Approve (approvals.py), and the event and close buttons of agents' containers
    (containers.py)."""
    from . import approvals as approvals_mod
    from . import apps as apps_mod
    from . import containers as containers_mod
    from . import docks as docks_mod
    from . import layouts as layouts_mod
    from . import modes as modes_mod
    from . import programs as programs_mod
    from . import services as services_mod
    from . import services_run
    from .cameras import cameras as cameras_mod
    from .lighting import lights as lights_mod
    from .screens import screens as screens_mod
    from .voice import service as voice_mod
    return Registry([*FRAMEWORK, *programs_mod.capabilities(programs), *services_mod.capabilities(services),
                     *apps_mod.capabilities(apps), *docks_mod.capabilities(), *layouts_mod.capabilities(), *services_run.capabilities(runner),
                     *cameras_mod.capabilities(cameras), *screens_mod.capabilities(screens),
                     *lights_mod.capabilities(lights), *voice_mod.capabilities(voice),
                     *modes_mod.capabilities(modes), *approvals_mod.capabilities(),
                     *containers_mod.capabilities()])


def _copy(value):
    return json.loads(json.dumps(value))


def _clear(settings, path):
    """Remove one setting (or key of one) and any object left empty above it, so the cascade fills it from above."""
    chain, here = [settings], settings
    for key in path[:-1]:
        here = here.get(key)
        if not isinstance(here, dict):
            return
        chain.append(here)
    here.pop(path[-1], None)
    for parent, key in zip(reversed(chain[:-1]), reversed(path[:-1])):
        if parent.get(key) == {}:
            del parent[key]
