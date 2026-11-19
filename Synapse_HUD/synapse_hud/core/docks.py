"""the owner's new docks (Synapse_Overlay docks.py new and dock_name, control.py NEW_DOCKS, agent_tools.py dock_new):
the dock.new capability the Docks menu's Make lines run, and make(), which the dock_new tool calls too. No window code.

What each Make line makes is config.new_dock (data): the dock template copied, the new dock's own menu entry run at
once (Dock of most used apps runs its Fill with most used), whether agents may ask for it and the words their ask says,
and where a new dock goes. A new dock is unlocked and empty, the owner's, numbered within its kind of dock (the template's
fields.numbered.family) with the lowest number free, and named by the template's words ("Programs {n}",
"Scripts {n}") until he renames it. It sits beside the last dock made this way that is still there (the configured
dock for the first), as Synapse_Overlay stacks his docks one slot apart.
"""
from __future__ import annotations

import json
import secrets

from .capabilities import Capability, CapabilityError
from .permissions import OWNER
from .tree import Tree

CONFIG = "config.new_dock"
ID_HEX = 5  # Bytes of random hex in a new dock's id (10 digits, as Synapse_Overlay's "d-" ids).
OWNS = ("synapse", OWNER)  # A record the owner's new dock follows or is copied from: shipped or his, never an agent's.


def settings_of(store):
    """config.new_dock's fields."""
    rec = store.get(CONFIG)
    if rec is None or rec["kind"] != "new_dock":
        raise CapabilityError(f"there is no {CONFIG}: no dock can be made")
    return rec["fields"]


def spec(store, make_id):
    """What the Make line make_id makes."""
    found = settings_of(store)["makes"].get(make_id) if isinstance(make_id, str) else None
    if found is None:
        raise CapabilityError(f"there is no new dock {str(make_id)[:40]!r} to make")
    return found


def name_of(numbered):
    """A made dock's own name: its words with its number ("Programs 2")."""
    return numbered["words"].replace("{n}", str(numbered.get("number", 1)))


def _made(store):
    """the owner's top-level docks that Make made (they carry fields.numbered), in the order they draw. Only his own: an
    agent's dock may carry numbered too, and must neither take a number nor be the dock his next one stacks beside."""
    return [n for n in store.children(None) if n["kind"] == "dock" and n["owner"] == OWNER
            and isinstance(n["fields"].get("numbered"), dict)]


def lowest_free(store, family):
    """The lowest whole number from 1 that no made dock of this family uses (Synapse_Overlay docks.new)."""
    used = {n["fields"]["numbered"].get("number") for n in _made(store)
            if n["fields"]["numbered"].get("family") == family}
    return next(n for n in range(1, len(used) + 2) if n not in used)


def _beside(store, placement):
    """The dock a new dock sits beside: the last one made that is still there, else the configured one (if there, and
    shipped or the owner's: an agent's dock that took its id after he removed it is not it)."""
    made = sorted(_made(store), key=lambda n: (n["order"], n["id"]))
    if made:
        return made[-1]["id"]
    after = store.get(placement["after"])
    return after["id"] if after is not None and after["kind"] == "dock" and after["parent_id"] is None \
        and after["owner"] in OWNS else None


def make(store, behaviours, make_id, caller=OWNER):
    """Make the dock make_id names: a copy of its template, unlocked and empty, numbered, named and placed; then its
    own menu entry the line runs (Fill with most used), as the owner: his click, or his Approve of an agent's ask that
    said so. The template, and the entry run, must be shipped or the owner's (OWNS), else nothing is made. Returns
    {"dock", "label", "number"} and, when an entry runs, "runs": {"entry", "run_id", "state"}."""
    cfg = settings_of(store)
    line = spec(store, make_id)
    if caller != OWNER and not line.get("agents"):
        raise CapabilityError(f"agents may not ask for a new {make_id} dock")
    template = store.get(line["template"])
    numbered = (template or {}).get("fields", {}).get("numbered") if template else None
    if template is None or template["kind"] != "dock" or not isinstance(numbered, dict) \
            or template["owner"] not in OWNS:  # An agent's dock that took a removed template's id is not it.
        raise CapabilityError(f"{line['template']} is not a dock template that names and numbers its docks")
    if line.get("runs"):  # Run as the owner, so only the shipped entry or his: an agent's copy keeps the agent's owner.
        held = store.get(f"{line['template']}.{line['runs']}")
        if held is None or held["kind"] != "menu_entry" or held["owner"] not in OWNS:
            raise CapabilityError(f"{line['template']} has no entry {line['runs']} of its own to run")
    tree = Tree(store)
    place = cfg["placement"]
    with store.tx():  # Numbered and placed in one transaction, so two Makes at once never share a number.
        number = lowest_free(store, numbered["family"])
        own = {**numbered, "number": number}
        name = name_of(own)
        dock_id = f"{cfg['id_prefix']}.{secrets.token_hex(ID_HEX)}"
        while store.get(dock_id) is not None:
            dock_id = f"{cfg['id_prefix']}.{secrets.token_hex(ID_HEX)}"
        beside = _beside(store, place)
        order = max((n["order"] for n in store.children(None)), default=-1) + 1
        root = tree.create_from_template(line["template"], dock_id, None, OWNER, label=name)
        settings = json.loads(json.dumps(root["settings"]))
        placement = {"anchor": place["anchor"], "offset_x": 0, "offset_y": 0}
        if beside is not None:
            placement["beside"] = {"dock": beside, "gap": place["gap"], "direction": place["direction"]}
        settings["placement"] = placement
        frame = settings.setdefault("frame", {})
        frame["locked"] = False  # A new dock starts unlocked (Synapse_Overlay docks.new).
        store.update(dock_id, {"fields": {**root["fields"], "title": name, "numbered": own}, "settings": settings,
                               "order": order}, root["revision"])
    out = {"dock": dock_id, "label": name, "number": number}
    if line.get("runs"):
        entry = f"{dock_id}.{line['runs']}"
        run = behaviours.run(OWNER, entry, subject=dock_id)
        out["runs"] = {"entry": entry, "run_id": run.get("run_id"), "state": run.get("state")}
    return out


def _new(ctx):
    ctx.report("done", result=make(ctx.store, ctx.behaviours, ctx.inputs["make"], ctx.caller))


def capabilities():
    return [Capability(
        "dock.new", "Makes a new dock of the owner's as the Docks menu's Make does: make names a line of config.new_dock "
        "(empty, most_used, scripts); the dock is unlocked and empty, numbered within its kind with the lowest number "
        "free and named by its template's words, and the line's own entry runs on it (Fill with most used).",
        {"type": "object", "additionalProperties": False, "required": ["make"],
         "properties": {"make": {"type": "string", "pattern": "^[a-z][a-z0-9_]{0,63}$"}}},
        _new)]


# the owner's docks as agents see them (Synapse_Overlay's docks_list, dock_apps, dock_add, dock_slot_start and dock_edit;
# docs/reference/overlay-buttons/dock-menu.md): a top-level dock of his or Synapse's whose own menu adds apps with
# config.agent_tools' add behaviour. Never a path.

TOOL_CONFIG = "config.agent_tools"


def tool_config(store):
    rec = store.get(TOOL_CONFIG)
    if rec is None or rec["kind"] != "agent_tools":
        raise CapabilityError(f"there is no {TOOL_CONFIG}")
    return rec["fields"]


def entry(store, dock_id, behaviour_id):
    """The dock's own menu entry that runs behaviour_id, or None."""
    for menu in store.children(dock_id):
        if menu["kind"] == "menu":
            for e in store.children(menu["id"]):
                if e["kind"] == "menu_entry" and e["fields"].get("behaviour") == behaviour_id:
                    return e
    return None


def owner_docks(store):
    add = tool_config(store)["dock_entries"]["add"]
    return [n for n in store.children(None) if n["kind"] == "dock" and n["owner"] in OWNS
            and entry(store, n["id"], add) is not None]


def slots(store, dock_id):
    """[(button, its program.start inputs)] of the dock: its slots."""
    out = []
    for b in store.children(dock_id):
        beh = store.get(b["fields"].get("behaviour") or "") if b["kind"] == "button" else None
        if beh is not None and beh["kind"] == "behaviour" and beh["fields"].get("capability") == "program.start":
            out.append((b, beh["fields"].get("inputs") or {}))
    return out


def listing(store, behaviours, shown=None):
    """Each of the owner's docks: id, label, locked, on screen (None when no window host runs) and its slots (slot id,
    name, kind app or program, running now)."""
    tree, docks = Tree(store), []
    for dock in owner_docks(store):
        held = slots(store, dock["id"])
        states = behaviours.states([b["id"] for b, _ in held])
        docks.append({"id": dock["id"], "label": dock["label"], "locked": tree.locked(dock["id"]),
                      "on_screen": shown(dock["id"]) if shown is not None else None,
                      "slots": [{"slot": b["id"], "name": b["label"],
                                 "kind": "app" if isinstance(inputs.get("app_id"), str) else "program",
                                 "running": states.get(b["id"]) == "open" or _running(behaviours, b["id"])}
                                for b, inputs in held]})
    return {"docks": docks, "refused": []}


def _running(behaviours, node_id):
    run = behaviours.runs.of(node_id)
    return bool(run and run["state"] in ("new", "running", "waiting"))


def find_dock(store, dock_id):
    words = tool_config(store)["words"]
    dock = next((d for d in owner_docks(store) if d["id"] == dock_id), None)
    if dock is None:
        raise CapabilityError(words["not_a_dock"].replace("{dock}", str(dock_id)[:64]))
    return dock


def find_slot(store, behaviours, dock_id, slot_id):
    words = tool_config(store)["words"]
    dock = find_dock(store, dock_id)
    slot = next((b for b, _ in slots(store, dock["id"]) if b["id"] == slot_id), None)
    if slot is None:
        raise CapabilityError(words["no_slot"].replace("{slot}", str(slot_id)[:64]).replace("{dock}", dock["label"]))
    if behaviours.states([slot["id"]]).get(slot["id"]) == "open" or _running(behaviours, slot["id"]):
        raise CapabilityError(words["slot_running"])
    return dock, slot
