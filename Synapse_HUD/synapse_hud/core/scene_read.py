"""What is on screen, as agents read it (Synapse_Overlay's scene_get, part_get and panels_get; scene.py and panels.py):
every dock as the owner sees it, one part by its key, and what each of Synapse's own panels is and does. No window code:
where a dock is and whether it shows come from the window host when one runs (part_state), else they are null.

A part's key is its dock's id, or owner/container_id for an agent's container (core/containers.py). Never a secret, a
button's tool, inputs or program (REQ-0048), or a camera stream's address: a button is described by its label, its
tooltip and its line saying what it does.
"""
from __future__ import annotations

from . import containers as containers_mod
from . import layouts as layouts_mod
from . import themes as themes_mod
from .settings import Registry
from .tree import Tree

SHIPPED = "synapse"
OPENS = ("open", "dock.set_shown")  # Capabilities whose target is the dock a key opens.


def key_of(node):
    meta = node["fields"].get("container")
    if isinstance(meta, dict) and node["id"].startswith(containers_mod.CONTAINER_PREFIX):
        return f"{containers_mod.short(node['owner'])}/{meta['container_id']}"
    return node["id"]


def _behaviour(store, node):
    ref = node["fields"].get("behaviour")
    beh = store.get(ref) if isinstance(ref, str) else None
    return beh if beh is not None and beh["kind"] == "behaviour" else None


def hidden_does(store, node):
    """For a container's command or program button, or its behaviour, whose does and description name its tool or
    program: the overlay's words that hide them (config.containers' scene_command or scene_program, REQ-0048). None
    for any other node."""
    item = node
    if node["kind"] == "behaviour":
        item = store.get(node["parent_id"]) if node["parent_id"] else None
        if item is None or item["fields"].get("behaviour") != node["id"]:
            return None
    meta = item["fields"].get("item")
    if not (isinstance(meta, dict) and meta.get("action") in ("command", "program")):
        return None
    words = (store.get(containers_mod.CONFIG) or {}).get("fields", {}).get("words", {})
    return containers_mod._fill(words.get(f"scene_{meta['action']}", ""),
                                owner=containers_mod.short(item["owner"])) or None


def item(store, node):
    """One thing a part holds as drawn: its id (an item's own id in a container), kind, label and what it does."""
    meta = node["fields"].get("item")
    f = node["fields"]
    out = {"id": meta["item_id"] if isinstance(meta, dict) else node["id"], "kind": node["kind"],
           "label": f.get("label") or node["label"], "does": f.get("does") or None, "tooltip": f.get("tooltip")}
    beh = _behaviour(store, node)
    if isinstance(meta, dict) and meta.get("action") in ("command", "program"):  # Its does names the tool or program.
        out["does"] = hidden_does(store, node)
    if beh is not None:
        out["runs"] = beh["fields"].get("capability")  # What kind of thing it runs, never with what.
        target = (beh["fields"].get("inputs") or {}).get("target")
        if beh["fields"].get("capability") in OPENS and isinstance(target, str):
            out["opens"] = target
    if node["kind"] in ("text", "heading", "status") and isinstance(f.get("text"), str):
        out["text"] = f["text"]
    if "value" in f and node["kind"] in ("toggle", "choice", "text_input", "number_input"):
        out["value"] = f["value"]
    return out


def part(store, node, host=None):
    """A dock as part_get describes it: key, part, owner, what it is, monitor, rect, moved_by_owner, items, its show
    rule, visible and hidden_because, the layout and skin it follows and its kind."""
    tree = Tree(store)
    values = tree.settings(node["id"])["values"]
    show, frame = values.get("show") or {}, values.get("frame") or {}
    meta = node["fields"].get("container")
    if isinstance(meta, dict):
        planned = containers_mod.Containers.settings_of(meta["spec"])
        moved = any(node["settings"].get(k) != planned.get(k) for k in ("placement", "frame", "sizing"))
    else:
        shipped = (store.shipped(node["id"]) or {}).get("settings") or {}
        moved = any(node["settings"].get(k) != shipped.get(k) for k in ("placement", "frame", "sizing"))
    state = host.part_state(node["id"]) if host is not None else {}
    skin = themes_mod.active_skin(store)
    return {"key": key_of(node), "part": meta["part"] if isinstance(meta, dict) else "dock",
            "owner": containers_mod.short(node["owner"]), "what": node["description"],
            "label": (node["fields"].get("title") or node["label"]),
            "monitor": (values.get("placement") or {}).get("monitor"), "rect": state.get("rect"),
            "moved_by_owner": moved,
            "items": [item(store, c) for c in store.children(node["id"]) if c["kind"] not in ("menu", "behaviour")],
            "rule": {"show": show.get("when", "always"), "hotkey": show.get("hotkey"),
                     "hide_after_s": frame.get("auto_hide_s", 0),
                     "hide_under_pointer": bool(show.get("hide_under_pointer"))},
            "visible": state.get("visible"), "hidden_because": state.get("hidden_because"),
            "theme": {"layout": _layout_id(store),
                      "skin": skin["id"].removeprefix("skin.") if skin else None},
            "schema": node["kind"]}


def _layout_id(store):
    node, _ = layouts_mod.in_use(store)
    return node["id"] if node is not None else None


def find(store, key, docks):
    """The dock a part's key names among docks (the ones the caller may see), or None."""
    return next((d for d in docks if key_of(d) == key), None)


def scene(store, docks, host=None, view=None):
    """The whole scene: the layout and skin in use, overlay_on, all_hidden, the monitors and each part."""
    skin = themes_mod.active_skin(store)
    return {"layout": _layout_id(store),
            "skin": skin["id"].removeprefix("skin.") if skin else None,
            "overlay_on": bool(Registry(store).look().get("overlay_on", True)),
            "all_hidden": bool(view is not None and view.everything is not None),
            "monitors": host.monitor_list() if host is not None else None,
            "parts": [part(store, d, host) for d in docks]}


def panels(store, docks):
    """Each of Synapse's own panels (a dock it ships): its title, what it is, the keys that open it and each key it
    holds (label, icon, tooltip, what it does, the panel it opens). Every record is checked by its kind when written,
    so none is refused (the overlay's panels.json refusal)."""
    own = [d for d in docks if d["owner"] == SHIPPED and not isinstance(d["fields"].get("container"), dict)]
    openers = {}
    for b in store.nodes("button"):
        beh = _behaviour(store, b)
        target = (beh["fields"].get("inputs") or {}).get("target") if beh else None
        if beh is not None and beh["fields"].get("capability") in OPENS and isinstance(target, str):
            openers.setdefault(target, []).append({"key": b["id"], "label": b["fields"].get("label") or b["label"],
                                                   "dock": b["parent_id"]})
    out = []
    for d in own:
        actions = []
        for c in store.children(d["id"]):
            if c["kind"] != "button":
                continue
            seen = item(store, c)
            actions.append({"key": c["id"], "label": seen["label"], "icon": c["fields"].get("icon"),
                            "tooltip": seen.get("tooltip"), "does": seen.get("does"), "opens": seen.get("opens")})
        out.append({"panel": d["id"], "title": d["fields"].get("title") or d["label"], "what": d["description"],
                    "opened_by": openers.get(d["id"], []), "actions": actions})
    return {"panels": out, "refused": []}
