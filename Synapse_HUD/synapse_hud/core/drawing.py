"""What a page is handed to draw a dock (ARC-0010, REQ-0014): its records, the theme in use as theme tokens, the looks
and the view. One function, model(), feeds both the live window and the render tool, so they draw from the same data
with the same page code (synapse_hud/pages/draw.js).

Everything that can change is a record: which function draws a kind (the kind's `render`), how it looks (style
records in store.styles: CSS values and named looks pointing at theme tokens), the map from a theme record to theme
tokens (style.theme, applied with the theme's skin), menus (menu and menu entry nodes) and icons (asset records).
This module only reads records and turns their values into plain CSS values; it writes nothing.

Nothing a client wrote is ever drawn as HTML or script: text goes to the page as text, an SVG icon is parsed here into
a tree of allowed shapes and attributes (anything else makes the icon missing, so the button shows its first letter),
image files go as data URLs of an allowed image type, and URL assets are never fetched. Every CSS value comes from the
checked value forms of the style kind (numbers, theme tokens, token mixes, pixels, plain strings with no url or
markup), never raw CSS.
"""
from __future__ import annotations

import base64
import json
import re
import xml.etree.ElementTree as ET

from . import bars as bars_page
from . import hotkeys
from . import monitor as monitor_page
from .settings import Registry
from .store import NotFound
from .themes import theme_in_use, trusted_look
from .tree import Tree

STYLES = "store.styles"
OWN = ("synapse", "owner")  # Docks of Synapse's and the owner's own; any other owner's dock is one an agent shows.
LOOK_SENT = ("motion_reduce", "motion_menus", "motion_panels")  # Look values the page itself works with (motion).
SETTINGS_ICONS = ("icon.edit", "icon.add", "icon.trash", "icon.check", "icon.close", "icon.clear", "icon.restart",
                  "icon.cog")  # The settings window's row controls (Synapse_Overlay panel.html ICONS).
VIEW = {"states": {}, "values": {}, "force": {}, "edit": False, "menu": None, "tooltip": None, "still": False}
SVG_NS = "{http://www.w3.org/2000/svg}"
SVG_TAGS = {"svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"}
SVG_ATTRS = {"viewBox", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height",
             "points", "transform", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "opacity",
             "fill-rule", "clip-rule", "fill-opacity", "stroke-opacity", "stroke-dasharray"}
SVG_VALUE = re.compile(r"^[A-Za-z0-9 #.,\-+()%]*$")
IMAGE_TYPES = {"image/png", "image/jpeg", "image/webp", "image/gif"}
SAFE = re.compile(r"^[A-Za-z0-9 #%.,/()+\-_\"']*$")
UNSAFE = re.compile(r"(?i)url|expression|image|attr|var\(")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
VAR = re.compile(r"^[a-z][a-z0-9-]{0,47}$")
TOKEN = re.compile(r"^[a-z][a-z0-9_]{0,31}$")
FLAG = re.compile(r"^[a-z]{1,16}$")
FLAG_VALUE = re.compile(r"^[a-z0-9_]{1,32}$")


class StyleError(ValueError):
    """A style value that cannot become a CSS value, in plain words."""


def model(store, root_id, view=None, theme=None):
    """Everything the page needs to draw root_id (a dock) and what it holds, in the view given: states, values and
    forced looks per node, edit mode, the open menu and tooltip, still (no animation, for renders) and omit (node ids
    left out with what they hold). theme: a theme
    record's id to draw in instead of the theme in use (the render tool's themes); nothing is written. Built in two
    parts: the base (base(): everything but the menus, which neither edit mode nor the buttons' states change) and the
    menus laid over it (with_menus()), so a kept base (Models) needs only its menus built again for those."""
    view = dict(view or {})
    return with_menus(store, base(store, root_id, view, theme), view)


def base(store, root_id, view=None, theme=None):
    """The part of model() that edit mode and the buttons' states never change: the nodes drawn with their settings,
    the styles, theme tokens, the icons they and the styles name, and the settings, layout, lights and monitor pages.
    with_menus() makes the model from it."""
    tree = Tree(store, memo=True)  # One build reads each node's cascade once.
    root = store.get(root_id)
    if root is None:
        raise NotFound(f"no node {root_id!r}")
    kinds = store.kinds.by_name
    view = dict(view or {})
    snapshot = view.pop("monitor", None)  # The stack monitor's last values: made into its page below, not sent raw.
    monitor_state = view.pop("monitor_state", None)  # Its filters, frozen lines and a detail: read by the page build.
    failed = view.pop("monitor_failed", None)  # Why the sampler's last round failed: the status bars say so.
    notes = view.pop("notes", None)  # {settings group id: a line under it} (the hotkeys' note): into the settings page.
    registry = Registry(store, displays=view.pop("displays", None))
    registry.extras = dict(view.pop("row_extras", None) or {})  # A list's rows' status and controls (core/linked.py).
    registry.live_rows = dict(view.pop("live", None) or {})  # Live settings' rows as the host worked them out (modes).
    speakers = list(view.pop("speakers", None) or [])  # Windows' outputs now: options_live speakers (REQ-0044).
    registry.speakers = lambda: speakers
    # Windows' text size (win32.text_scale, a percentage): the host's and the render tool's look at it now; 100
    # where none is given.
    text_scale = view.pop("text_scale", None) or 100
    look = registry.look()
    styles = _styles(store, look, text_scale)
    trusted = view.pop("trusted", False)  # The trusted ask surface: built-in looks only (themes.trusted_look).
    if trusted:
        theme, skin = trusted_look(store)
    elif theme is None:
        theme = theme_in_use(store)
    else:
        found = store.get(theme)
        if found is None or found["kind"] != "theme":
            raise NotFound(f"no theme {theme!r}")
        theme = found
    part = (styles.get(root["kind"], {}).get("options") or {}).get("skin_part")
    if not trusted:
        skin = next((s for s in store.nodes("skin") if s["fields"].get("theme") == theme["id"]), None)

    omit = set(view.get("omit") or ())  # Not drawn, nor what they hold (keys Hide everything hides).
    drawn, order = {}, [root]
    agents = root["kind"] == "dock" and root["owner"] not in OWN  # A dock an agent shows (REQ-0031 look settings).
    while order:
        node = order.pop(0)
        kind = kinds.get(node["kind"])
        if not kind or not kind["fields"].get("render") or node["kind"] == "menu" or node["id"] in omit:
            continue
        resolved = tree.settings(node["id"])
        settings = resolved["values"]
        if agents and look:
            settings = _agent_look(settings, resolved["sources"], look)
        kids = [c for c in store.children(node["id"])]
        drawn[node["id"]] = {"id": node["id"], "kind": node["kind"], "label": node["label"],
                             "description": node["description"], "parent_id": node["parent_id"],
                             "fields": node["fields"], "settings": settings, "children": []}
        if node["id"] != root_id and node["parent_id"] in drawn:
            drawn[node["parent_id"]]["children"].append(node["id"])
        order += kids

    named = hotkeys.named_keys(store)  # A key whose tooltip names a hotkey names the owner's key (REQ-0032).
    for node_id in set(named) & set(drawn):
        drawn[node_id]["fields"] = {**drawn[node_id]["fields"], "hotkey": named[node_id]}
    frame = theme_vars(store, theme, skin, part)
    for name, style in sorted(styles.items()):
        for var, value in style["vars"].items():
            frame.setdefault("--" + var, value)
    icons = set()
    for n in drawn.values():
        f = n["fields"]
        icons.add(f.get("icon"))
        icons.update((s or {}).get("icon") for s in (f.get("states") or {}).values())
        acts = f.get("acts")  # A service, camera or camera window list's controls; a layout list's is a map, no icons.
        icons.update(a.get("icon") for a in (acts if isinstance(acts, list) else []) if isinstance(a, dict))
    names = {n["kind"] for n in drawn.values()}
    plus = root["kind"] == "dock" and len(drawn) == 1 and empty_key(store, tree, root_id)
    if plus:
        names.add("button")  # Its + key is drawn in the button style's looks (the accent icon of every dock key).
    out = {"root": root_id, "drawn": drawn, "names": names, "icons": icons, "vars": frame,
           "styles": {name: {"looks": styles[name]["looks"], "options": styles[name]["options"]}
                      for name in names | {"menu"} if name in styles},
           "kinds": {k: {"render": kinds[k]["fields"]["render"]} for k in sorted(names)},
           "look": {k: look[k] for k in LOOK_SENT if k in look},
           "theme": {"id": theme["id"], "label": theme["label"], "light": bool(theme["fields"].get("light")),
                     "skin": skin["id"] if skin else None, "flags": theme_flags(store, theme)},
           "late": [], "pages": {}, "drawables": {},  # late: the pages' icons, added after the rest in this order.
           "tree": tree,  # Its cascades, read again by the menus (the store has not changed while the base is kept).
           "menus": {}}  # (node id, edit mode, the node's state) -> its menu: all of the view a menu reads (menu()).
    if plus:
        out["pages"]["empty_key"] = True  # Drawn as its + key (style.dock options.empty_key), out of edit mode too.
    views = [n for n in drawn.values() if n["kind"] == "settings_view"]
    if views:  # The settings window: every group and row from the registry (REQ-0031), its icons with the rest.
        page = registry.page((view.get("notice") or {}).get("text"), notes)
        out["late"] += [g["icon"] for g in page["groups"]]
        row_icons = {a.get("icon") for g in page["groups"] for r in g["rows"] if r["kind"] == "list"
                     for row in r["rows"] for a in row.get("acts") or []}
        row_icons |= {a.get("icon") for g in page["groups"] for r in g["rows"] for a in r.get("acts") or []}
        row_icons |= {x for g in page["groups"] for r in g["rows"] if r["kind"] == "items"  # A live list's lines.
                      for it in r["items"] for x in [it.get("icon"), *(a.get("icon") for a in it.get("acts") or [])]}
        out["late"] += [*SETTINGS_ICONS, *sorted(i for i in row_icons if isinstance(i, str))]
        out["pages"]["settings"] = page
    lists = [n for n in drawn.values() if n["kind"] == "layout_list"]
    if lists:  # The Layout panel: its groups from the layouts store, its line controls' icons with the rest.
        from . import layouts
        node = lists[0]
        data = layouts.shown(layouts.page(store, node["fields"]["words"]))
        notice = (view.get("notice") or {}).get("text")
        if notice:
            data["notice"] = notice
        out["pages"]["layouts"] = data
        out["late"] += list((styles.get("layout_list", {}).get("options") or {}).get("icons", {}).values())
    for n in drawn.values():  # The launcher: every icon its entries may show (its entries come in the view's values).
        if n["kind"] == "launcher":
            from . import launcher
            out["late"] += launcher.icons(n)
    lights = [n for n in drawn.values() if n["kind"] == "light_list"]
    if lights:  # The Lights panel: its card from the lighting settings the list keeps (lighting/lights.py page).
        from .lighting import lights as lights_mod
        data = lights_mod.page(store, store.get(lights[0]["id"]))
        notice = (view.get("notice") or {}).get("text")
        if notice:
            data["notice"] = notice
        out["pages"]["lights"] = data
    monitors = [n for n in drawn.values() if n["kind"] == "monitor_view"]
    if monitors:  # The stack monitor panel: its tabs and cards from store.monitor and the sampler's values (REQ-0033).
        mp = out["pages"]["monitor"] = monitor_page.page(store, store.get(monitors[0]["id"]), snapshot or {},
                                                         ui=monitor_state)
        row_icons = {a.get("icon") for t in mp["tabs"] for c in t["cards"] for b in c["blocks"]
                     for r in b.get("rows", []) for a in r.get("acts", [])}  # Its rows' controls (Restart, Unload).
        row_icons |= {a.get("icon") for t in mp["tabs"] for c in t["cards"] for a in c.get("acts", [])}  # Headings'.
        row_icons |= {a.get("icon") for a in (mp.get("detail") or {}).get("acts", [])} | (
            {"icon.back"} if mp.get("detail") else set())  # A detail's Open T3, and its Back.
        out["late"] += sorted(i for i in row_icons if isinstance(i, str))
    strips = [n for n in drawn.values() if n["kind"] == "monitor_bars"]
    if strips:  # The status bars: this PC's strip and a bar per linked host, from store.monitor (REQ-0024).
        out["pages"]["bars"] = bars_page.page(store, store.get(strips[0]["id"]), snapshot or {}, failed)
    return out


def with_menus(store, kept, view=None):
    """The model: a base() with the menus of the nodes it draws in view (edit mode and the buttons' states decide which
    entries a menu offers), the menu style and the icons those menus bring, and view. Each icon is read once per base
    (kept["drawables"]), the cascades the base read are read from its tree (kept["tree"]), and a node's menu is built
    once per edit mode and state of that node (kept["menus"]), so building the menus again reads only what was not
    read before."""
    full_view = {**json.loads(json.dumps(VIEW)), **(view or {})}
    tree, kept_menus = kept["tree"], kept["menus"]
    edit, states = bool(full_view.get("edit")), full_view.get("states") or {}
    # The Start menu's apps (an open Add an app list) and the menus' note lines, as the window host has them now.
    shared = json.dumps([(full_view.get("apps") or {}).get("n"), full_view.get("menu_notes")], sort_keys=True)
    menus = {}
    for nid in kept["drawn"]:
        key = (nid, edit, json.dumps(states.get(nid), sort_keys=True), shared)
        if key not in kept_menus:
            kept_menus[key] = menu(store, tree, nid, full_view)
        if kept_menus[key]:
            menus[nid] = kept_menus[key]
    out_styles = {name: kept["styles"][name]
                  for name in sorted(kept["names"] | ({"menu"} if menus else set())) if name in kept["styles"]}
    icons = set(kept["icons"])
    for m in menus.values():
        icons.update(e.get("icon") for s in m["sections"] for e in s["entries"])
    for style in out_styles.values():
        icons.update(_option_icons(style["options"]))
    drawables, problems, assets = kept["drawables"], [], {}

    def read(asset_id):
        if asset_id not in drawables:
            drawables[asset_id] = asset(store, asset_id)
        return drawables[asset_id]
    for asset_id in sorted(i for i in icons if i):
        drawable = read(asset_id)
        if drawable is None:
            problems.append(f"{asset_id}: missing or not drawable; its first letter is shown")
        else:
            assets[asset_id] = drawable
    for icon_id in kept["late"]:
        if isinstance(icon_id, str) and icon_id not in assets:
            drawable = read(icon_id)
            if drawable is not None:
                assets[icon_id] = drawable
    out = {"root": kept["root"], "nodes": kept["drawn"], "kinds": kept["kinds"], "styles": out_styles,
           "vars": kept["vars"], "assets": assets, "menus": menus, "look": kept["look"], "theme": kept["theme"],
           "view": full_view, "problems": problems}
    out.update(kept["pages"])
    return out


# The view parts model() builds from; the rest of the view (frame, open, close, values, focus, ...) it only hands on.
READS = ("omit", "states", "edit", "notice", "monitor", "monitor_state", "monitor_failed", "displays", "row_extras",
         "speakers", "notes", "live", "text_scale", "apps", "menu_notes")
# Read by the build, never handed to the page as they are.
BUILT_ONLY = ("monitor", "monitor_state", "monitor_failed", "displays", "row_extras", "speakers", "notes", "live",
              "text_scale", "apps", "menu_notes")
# The view parts only the menus are built from (with_menus); base() reads none.
MENU_READS = ("states", "edit", "apps", "menu_notes")


class Models:
    """Each dock's model kept while nothing it is built from changed (Synapse_Overlay draws a part again only when its
    content changed; docs/reference/overlay-buttons/update-path.md): the store (its generation counts every committed
    write), epoch (what the caller changed outside the store, such as a secret) and the view parts model() reads
    (READS). The rest of the view is laid over the kept model as it is now. built counts the models built, by root;
    based counts the bases built (base()): a change to MENU_READS alone builds only the menus over the kept base."""

    def __init__(self, store):
        self.store, self.kept, self.built, self.registry = store, {}, {}, None
        self.bases, self.based = {}, {}  # root -> (its key, base()); root -> how many bases were built

    def model(self, root_id, view, epoch=0):
        view = dict(view or {})
        generation = self.store.generation  # Read before building: a write during the build makes the next one new.
        parts = {k: view.get(k) for k in READS}
        if parts["row_extras"]:  # Each list row's status read now, not the callables that read it.
            parts["row_extras"] = self._said(parts["row_extras"])
        key = json.dumps([generation, epoch, parts], sort_keys=True, separators=(",", ":"), default=str)
        kept = self.kept.get(root_id)
        if kept is None or kept[0] != key:
            reads = {k: view[k] for k in READS if k in view}
            # Edit mode and the buttons' states change only the menus (MENU_READS): the kept base is used again.
            base_key = json.dumps([generation, epoch, {k: v for k, v in parts.items() if k not in MENU_READS}],
                                  sort_keys=True, separators=(",", ":"), default=str)
            held = self.bases.get(root_id)
            if held is None or held[0] != base_key:
                held = (base_key, base(self.store, root_id, reads))
                self.bases[root_id] = held
                self.based[root_id] = self.based.get(root_id, 0) + 1
            kept = (key, with_menus(self.store, held[1], reads))
            self.kept[root_id] = kept
            self.built[root_id] = self.built.get(root_id, 0) + 1
        out = dict(kept[1])
        out["view"] = {**json.loads(json.dumps(VIEW)), **{k: v for k, v in view.items() if k not in BUILT_ONLY}}
        return out

    def _said(self, extras):
        """What each list setting's row extras say for its rows now (a run service's status, a linked host's link and
        Set up): state outside the store, so a change to it builds the settings window again."""
        if self.registry is None:
            self.registry = Registry(self.store)
        out = {}
        for setting_id in sorted(extras):
            setting = self.store.get(setting_id)
            value = self.registry.value(setting) if setting and self.registry.problem(setting) is None else None
            if isinstance(value, list):
                out[setting_id] = [extras[setting_id](r) for r in value]
            else:  # Any other setting's own status and controls (the Voice page's), said once.
                out[setting_id] = [extras[setting_id](None)] if setting is not None else []
        return out


def shown_docks(store):
    """The docks drawn as windows: top-level dock nodes (templates sit in a store and are not drawn)."""
    return [n for n in store.children(None) if n["kind"] == "dock"]


# Menus.

def menu(store, tree, node_id, view=None):
    """A node's menu (REQ-0006): its kind's default menu, then the menus held by each ancestor of the same kind (so a
    dock's additions reach the docks inside it), then its own; each layer adds sections and entries and its omit list
    leaves out inherited entries. Entries show the current value of the setting they change; {label} and {dock} in
    titles, labels and confirmations are the node's label and its parent's; a picker that picks nodes carries its list
    as options (picks()). What an entry says of when it is offered is kept, as Synapse_Overlay's slot menu does
    (docks.py blocks, panel.html offered): unlocked_only leaves it out while the node is a locked dock or in one,
    edit_only while edit mode is off, states unless the node's state in view (a program button's open or idle) is one
    of them, and not_at while the node is first or last among its parent's nodes of its kind. None when the node has
    no menu."""
    view = view or {}
    state, edit = (view.get("states") or {}).get(node_id), bool(view.get("edit"))
    node = store.get(node_id)
    layers = _layers(store, tree, node)
    if not layers:
        return None
    parent = store.get(node["parent_id"]) if node["parent_id"] else None
    words = {"{label}": node["label"], "{dock}": parent["label"] if parent else ""}

    def fill(text):
        if isinstance(text, dict):  # A close warning: its title, words and buttons.
            return {k: fill(v) for k, v in text.items()}
        for k, v in words.items():
            text = text.replace(k, v)
        return text

    same = None  # The node's parent's nodes of its kind, in order, read once if an entry asks (not_at).

    def at_end(end):
        nonlocal same
        if same is None:
            same = [c["id"] for c in store.children(node["parent_id"]) if c["kind"] == node["kind"]] \
                if node["parent_id"] else [node_id]
        return same[0 if end == "first" else -1] == node_id

    script = None  # Whether the node's own behaviour starts a script, read once if an entry asks (no_script).

    def starts_script():
        nonlocal script
        if script is None:
            script = _starts_script(store, node)
        return script

    def full():  # Its dock holds as many keys as its keys_max setting (not_full).
        return tree.room(tree.path(node_id)[0]["id"])[0] == 0  # As every way a key is added (Tree.room).

    sections, entries = {}, {}
    for layer in layers:
        for s in layer["fields"].get("sections", []):
            sections[s["id"]] = s["label"]
        for gone in layer["fields"].get("omit", []):
            entries.pop(gone, None)
        for e in store.children(layer["id"]):
            if e["kind"] == "menu_entry":
                entries[e["id"]] = e
    values = tree.settings(node_id)["values"]
    locked = bool((values.get("frame") or {}).get("locked"))
    # The node's own sections come first, then the ones it inherits (REQ-0014's approved menu).
    first = [s["id"] for layer in reversed(layers) for s in layer["fields"].get("sections", [])]
    grouped = {sid: [] for sid in dict.fromkeys(first)}
    for e in entries.values():
        f = dict(e["fields"])
        if locked and f.get("unlocked_only"):
            continue  # A locked dock offers only what Synapse_Overlay's lock allows.
        if (f.get("edit_only") and not edit) or ("states" in f and state not in f["states"]) \
                or (f.get("not_at") and at_end(f["not_at"])) or (f.get("no_script") and starts_script()) \
                or (f.get("not_full") and full()):
            continue
        sid = f.get("section") if f.get("section") in sections else None
        item = {"id": e["id"], **{k: v for k, v in f.items() if k != "section"}, "label": fill(f["label"])}
        if isinstance(f.get("confirm"), dict):  # A close warning: a script's own words (script_text) on a script.
            said = dict(f["confirm"])
            script_words = said.pop("script_text", None)
            if script_words and starts_script():
                said["text"] = script_words
            item["confirm"] = fill(said)
        elif f.get("confirm"):
            item["confirm"] = fill(f["confirm"])
        if "setting" in f:
            item["value"] = _at(values, f["setting"])
            if "values" in f:  # A toggle over a setting that is not true or false: on when it holds the on value.
                item["value"] = item["value"] == f["values"]["on"]
            v = item["value"]
            if f["entry_type"] == "slider" and isinstance(v, (int, float)) and not isinstance(v, bool):
                item["shown"] = _num(v * f.get("scale", 1)) + f.get("unit", "")  # What the mockup shows: 90%.
        elif "marks" in f:  # Run by a behaviour with an option: the option its setting holds is the one shown.
            item["value"] = _at(values, f["marks"])
            if item["value"] is None and f.get("marks_unset"):
                item["value"] = f["marks_unset"]  # Nothing held: Layout reads Off.
            if f["entry_type"] == "picker":  # A picker's line says it in words (Layout  Off ›).
                item["value"] = next((o["label"] for o in f.get("options") or [] if o["id"] == item["value"]),
                                     item["value"])
        elif f.get("shows"):
            item["value"] = fill(item.pop("shows"))
        if "picks" in f:
            item["options"] = picks(store, tree, node, item.pop("picks"))
        elif "apps" in f:  # The Start menu's apps, read by the window host when the list opens (view.apps).
            listing = view.get("apps") or {}
            state = listing.get("state") if listing.get("state") in ("loading", "ready", "failed") else "loading"
            item["options"] = list(listing.get("list") or []) if state == "ready" else []
            item["listing"] = {"state": state, "reason": str(listing.get("reason") or "")}
        grouped.setdefault(sid, []).append(item)
    out = [{"id": sid, "label": sections.get(sid, ""), "entries": grouped[sid]} for sid in grouped if grouped[sid]]
    if not out:
        return None  # Nothing offered: a right-click opens nothing (the bell and Mute keys omit every entry).
    menu_out = {"title": fill(layers[-1]["fields"]["title"]), "sections": out}
    # A key's right-click menu (the button kind's menu says so, so every key has one: the owner, issue 325, keeping
    # REQ-0006); the page opens no other menu on a right-click (Synapse_Overlay panel.html:4253).
    if any(layer["fields"].get("right_click") for layer in layers):
        menu_out["right_click"] = True
    note = (view.get("menu_notes") or {}).get(node_id)
    if isinstance(note, str) and note:  # What a run from this menu is doing or said (Synapse_Overlay's dock note).
        menu_out["note"] = note
    return menu_out


def _layers(store, tree, node):
    """The menu records a node's menu is laid from, in order: its kind's default menu, then the menus held by each
    ancestor of the same kind, then its own."""
    kind = store.kinds.by_name.get(node["kind"])
    layers = []
    default = kind["fields"].get("default_menu") if kind else None
    if default and store.get(default) is not None:
        layers.append(store.get(default))
    for holder in tree.path(node["id"]):
        if holder["kind"] == node["kind"]:
            layers += [c for c in store.children(holder["id"]) if c["kind"] == "menu"]
    return layers


def _starts_script(store, node):
    """Whether the node's own behaviour starts a script (a .ps1, .bat, .cmd or .py: programs.SCRIPTS), which has no
    window to bring to the front."""
    from .programs import is_script  # Here, not at the top: drawing is read by the render tool too.
    ref = (node.get("fields") or {}).get("behaviour")
    behaviour = store.get(ref) if isinstance(ref, str) else None
    inputs = ((behaviour or {}).get("fields") or {}).get("inputs")
    return isinstance(inputs, dict) and isinstance(inputs.get("program"), str) and is_script(inputs)


def empty_key(store, tree, dock_id):
    """Whether a top-level dock is drawn as its one empty-dock key (Synapse_Overlay panel.html buildUserDock): it
    holds nothing drawn and its menu has an Add an app list (one of the owner's docks), locked or not; the page draws a +
    on an unlocked one, a blank key on a locked one."""
    dock = store.get(dock_id)
    if dock is None or dock["kind"] != "dock" or dock["parent_id"] is not None:
        return False
    kinds = store.kinds.by_name
    if any(c["kind"] != "menu" and (kinds.get(c["kind"]) or {}).get("fields", {}).get("render")
           for c in store.children(dock_id)):
        return False
    return any(e["kind"] == "menu_entry" and "apps" in e["fields"]
               for layer in _layers(store, tree, dock) for e in store.children(layer["id"]))


def picks(store, tree, node, spec):
    """A picker's list ({"id", "label"}) from its picks record: every node of spec.kind in the owner's docks (each
    top-level dock and what it holds, shown, hidden or empty alike; templates and sealed stores are in no dock) that
    `node` may move under by its kinds' placement rules and that is not locked, leaving out its own parent and anything
    inside it, in the order the docks draw. With top_level: every top-level node of the kind instead (the docks list),
    those whose setting `only` is true, each with "state": state.on when its setting state.setting is true, else
    state.off; a node
    for which `unless` holds is left out (_holds)."""
    kind = spec["kind"]
    if spec.get("top_level"):
        rows = []
        for n in store.children(None):
            if n["kind"] != kind:
                continue
            values = tree.settings(n["id"])["values"]
            if spec.get("only") and not _at(values, spec["only"]):
                continue
            if spec.get("unless") and _holds(values, spec["unless"]):
                continue
            row = {"id": n["id"], "label": n["label"] or n["id"]}
            if spec.get("state"):
                row["state"] = spec["state"]["on" if _at(values, spec["state"]["setting"]) else "off"]
            rows.append(row)
        return rows
    out = []
    for n in store.nodes(kind):
        if n["id"] == node["parent_id"] or store.kinds.placement_errors(node, n) or tree.locked(n["id"]):
            continue  # A locked dock (or a place in one) takes nothing, so it is not offered (capabilities._move).
        if spec.get("unless") and _holds(tree.settings(n["id"])["values"], spec["unless"]):
            continue
        path = tree.path(n["id"])
        top = path[0]
        if top["parent_id"] is None and top["kind"] == "dock" and node["id"] not in [p["id"] for p in path]:
            out.append(([(p["order"], p["id"]) for p in path], {"id": n["id"], "label": n["label"] or n["id"]}))
    return [item for _, item in sorted(out, key=lambda pair: pair[0])]


def _holds(values, test):
    """Whether a setting (dotted) is true, or with "=value" has that value (as draw.js whenHolds)."""
    path, eq, want = test.partition("=")
    have = _at(values, path)
    return str(have) == want if eq else bool(have)


def _at(values, dotted):
    here = values
    for part in dotted.split("."):
        if not isinstance(here, dict) or part not in here:
            return None
        here = here[part]
    return here


# Assets.

def asset(store, asset_id):
    """An asset as the page draws it: {"svg": tree} or {"image": data URL}; None when it is missing or not drawable."""
    node = store.get(asset_id)
    if node is None or node["kind"] != "asset":
        return None
    source = node["fields"].get("source") or {}
    if "svg" in source:
        tree = svg_tree(source["svg"])
        return {"svg": tree} if tree else None
    if "file" in source and source.get("media_type") in IMAGE_TYPES:
        try:
            data = store.file_path(source["file"]).read_bytes()
        except OSError:
            return None
        return {"image": f"data:{source['media_type']};base64,{base64.b64encode(data).decode('ascii')}"}
    return None  # A URL is never fetched by a page.


def svg_tree(text):
    """An SVG icon as {"tag", "attrs", "children"} with only allowed shapes and attributes, or None when it holds
    anything else (script, style, links, images, foreign content, event attributes, entities)."""
    body = re.sub(r"^\s*<\?xml[^>]*\?>", "", text)
    if "<!" in body or "<?" in body:  # No doctype, entity, comment, CDATA or processing instruction.
        return None
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        return None

    def walk(el):
        tag = el.tag[len(SVG_NS):] if el.tag.startswith(SVG_NS) else el.tag
        if tag not in SVG_TAGS or (el.text or "").strip() or (el.tail or "").strip() and el is not root:
            raise ValueError(tag)
        attrs = {}
        for k, v in el.attrib.items():
            if k == "xmlns":
                continue
            if k not in SVG_ATTRS or not SVG_VALUE.match(v) or "url" in v.lower():
                raise ValueError(k)
            attrs[k] = v
        return {"tag": tag, "attrs": attrs, "children": [walk(c) for c in el]}

    try:
        tree = walk(root)
    except ValueError:
        return None
    return tree if tree["tag"] == "svg" else None


# Styles and theme tokens.

def _agent_look(settings, sources, look):
    """A node in a dock an agent shows: what it shows (icons, labels or both) and its frame's opacity are the look
    settings dock_shows and dock_opacity wherever neither it nor a dock above it sets its own (Synapse_Overlay: "For
    docks an assistant shows", schemas/overlay-settings.v1.schema.json:399-401)."""
    out = dict(settings)
    if "dock_shows" in look and str(sources.get("item_style", "")).startswith("kind."):
        out["item_style"] = look["dock_shows"]
    if "dock_opacity" in look and str(sources.get("frame.opacity", "")).startswith("kind."):
        out["frame"] = {**(settings.get("frame") or {}), "opacity": look["dock_opacity"] / 100}
    return out


def _styles(store, look=None, text_scale=100):
    """{kind name: {"vars": {name: css}, "looks": {look: {"vars", "flags"}}, "options"}} from store.styles; look
    values ({look: name}) and text sizes ({text: px}) are worked out from the look settings, and text sizes from
    Windows' text size too (text_scale, a percentage)."""
    out, ctx = {}, {"$look": look or {}, "$text_scale": text_scale}
    for rec in store.children(STYLES):
        f = rec["fields"]
        if rec["kind"] != "style" or f["applies_to"] == ["theme"]:
            continue  # The theme map is read by theme_vars().
        done = {"vars": {k: css(v, ctx) for k, v in f["vars"].items()},
                "looks": {name: _look(look_) for name, look_ in f["looks"].items()},
                "options": _options(f["options"], ctx)}
        for kind in f["applies_to"]:
            if kind != "theme":
                out[kind] = done
    return out


def _options(value, ctx):
    """A style's options with each look value ({look: name}) put in (the menu's gap from menu_gap)."""
    if isinstance(value, dict):
        if set(value) == {"look"}:
            return _eval(value, ctx)
        return {k: _options(v, ctx) for k, v in value.items()}
    if isinstance(value, list):
        return [_options(v, ctx) for v in value]
    return value


def _look(look):
    vars_, flags = {}, []
    for k, v in look.items():
        if v is True:
            flags.append(k)
        elif v is not False:
            vars_["--k-" + k] = css(v)
    return {"vars": vars_, "flags": flags}


def _skinned(store, theme, skin=None, part=None):
    """(style.theme, the theme record's fields with its skin's colours for a part in its palette, that part's skin
    values): the skin's colours replace the palette keys they stand for, and, for a theme imported from a v1 file, the
    keys derived from them (the old overlay's TOKEN_PALETTE_V1 rule)."""
    rec = store.get("style.theme")
    if rec is None:
        raise NotFound("no style.theme record")
    opts = rec["fields"]["options"].get("skin", {})
    doc = json.loads(json.dumps(theme["fields"]))
    over = ((skin or {}).get("fields", {}).get("parts") or {}).get(part) or {} if part else {}
    v1 = _test(doc, opts["v1_when"]) if opts.get("v1_when") else False
    for token, colour in (over.get("tokens") or {}).items():
        keys = list(opts.get("tokens_to_palette", {}).get(token, []))
        if v1:
            keys += opts.get("tokens_to_palette_v1", {}).get(token, [])
        for key in keys:
            doc["palette"][key] = colour
    return rec, doc, over


def palette(store, theme, skin=None, part=None):
    """A theme record's palette as its skin's part changes it (what the PC's lights take their colours from, as the old
    overlay's Styles.lighting reads the palette of the panel part)."""
    return _skinned(store, theme, skin, part)[1]["palette"]


def theme_vars(store, theme, skin=None, part=None):
    """The theme tokens (--t-*) for a theme record with its skin's changes for a part, worked out from style.theme:
    the skin's colours replace the palette keys they stand for (and, for a theme imported from a v1 file, the keys
    derived from them: the old overlay's TOKEN_PALETTE_V1 rule), its radius and edge replace the shape's, its colours
    then stand as the tokens themselves, and its opacity for the part is a token of its own."""
    rec, doc, over = _skinned(store, theme, skin, part)
    f, opts = rec["fields"], rec["fields"]["options"].get("skin", {})
    tokens = over.get("tokens") or {}
    for key, dotted in (opts.get("values") or {}).items():
        if key in over:
            _set(doc, dotted, over[key])
    out = {"--" + k: css(v, doc) for k, v in f["vars"].items()}
    for token, colour in tokens.items():
        var = (opts.get("token_vars") or {}).get(token)
        if var:
            out["--" + var] = css(colour, doc)
    if opts.get("opacity_var"):
        out["--" + opts["opacity_var"]] = css(over.get("opacity", 1), doc)
    return out


def theme_flags(store, theme):
    """The theme effects drawn as switches on the frame (style.theme options.flags: name -> value form), each a
    boolean or a plain word such as the border style or the corner (the page sets them as data-t-<name>)."""
    rec = store.get("style.theme")
    out = {}
    for name, form in ((rec["fields"]["options"].get("flags") or {}) if rec else {}).items():
        v = _eval(form, theme["fields"])
        if not FLAG.match(name) or not (isinstance(v, bool) or isinstance(v, str) and FLAG_VALUE.match(v)):
            raise StyleError(f"not a theme switch: {name}={str(v)[:40]!r}")
        out[name] = v
    return out


def css(value, doc=None):
    """A style value as a CSS value. doc is the theme record's fields, for the forms that read it."""
    v = _eval(value, doc)
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, (int, float)):
        return _num(v)
    if not isinstance(v, str) or not SAFE.match(v) or UNSAFE.search(v.replace("var(--", "")):
        raise StyleError(f"not a plain CSS value: {str(v)[:80]!r}")
    return v


def _eval(value, doc):
    if not isinstance(value, dict):
        return value
    if "token" in value:
        if not TOKEN.match(value["token"]):
            raise StyleError(f"not a token name: {value['token']!r}")
        return f"var(--t-{value['token'].replace('_', '-')})"
    if "mix" in value:
        name, pct = value["mix"]
        if not TOKEN.match(name):
            raise StyleError(f"not a token name: {name!r}")
        return f"color-mix(in srgb, var(--t-{name.replace('_', '-')}) {_num(pct)}%, transparent)"
    if "look" in value:
        looks = (doc or {}).get("$look") or {}
        if value["look"] not in looks:
            raise StyleError(f"no look setting {value['look']!r}")
        return looks[value["look"]]
    if "text" in value:
        # The Text size setting times Windows' text size, as Synapse_Overlay's text is its text size setting times
        # what WebView2 adds for Windows' text size there (panel.html --fs). Only text grows: each page stays pinned
        # to its window's scale (Window.pin_scale), so a dock never outgrows its window.
        scale = ((doc or {}).get("$look") or {}).get("text_size", 100) * ((doc or {}).get("$text_scale") or 100) / 100
        return f"{_num(round(value['text'] * scale / 100, 2))}px"
    if "px" in value:
        n = _eval(value["px"], doc)
        if not isinstance(n, (int, float)) or isinstance(n, bool):
            raise StyleError("px needs a number")
        return f"{_num(n)}px"
    if "path" in value:
        got = _get(doc, value["path"])
        if got is _MISSING:
            if "else" in value:
                return _eval(value["else"], doc)
            raise StyleError(f"the theme has no {value['path']}")
        return got
    if "font" in value:
        name = _get(doc, value["font"])
        if not isinstance(name, str) or not re.match(r"^[A-Za-z0-9 ]{1,60}$", name):
            raise StyleError(f"not a font name: {name!r}")
        tail = [t for t in value.get("then", []) if t != name]
        return ", ".join([f'"{name}"'] + [f'"{t}"' if " " in t else t for t in tail])
    if "blend" in value:
        top, under, amount = (_eval(value["blend"][0], doc), _eval(value["blend"][1], doc), value["blend"][2])
        if not (isinstance(top, str) and HEX.match(top) and isinstance(under, str) and HEX.match(under)):
            raise StyleError("blend needs two #rrggbb colours")
        return _hex(_mix(_rgb(top), _rgb(under), amount))
    if "legible" in value:
        fg, bg, want, toward = (_eval(value["legible"][0], doc), _eval(value["legible"][1], doc),
                                value["legible"][2], _eval(value["legible"][3], doc))
        if not all(isinstance(c, str) and HEX.match(c) for c in (fg, bg, toward)):
            raise StyleError("legible needs three #rrggbb colours")
        for step in range(21):  # The fewest twentieths toward the fourth colour that reach the ratio.
            c = _hex(_mix(_rgb(toward), _rgb(fg), step / 20))
            if _ratio(_rgb(c), _rgb(bg)) >= want:
                return c
        return toward.lower()
    if "pick" in value:
        key, table = value["pick"]
        got = _get(doc, key)
        if got not in table:
            raise StyleError(f"no value for {key} = {got!r}")
        return table[got]
    if "cases" in value:
        for case in value["cases"]:
            if all(_test(doc, t) for t in case.get("when", [])):
                return _eval(case["then"], doc)
        raise StyleError("no case holds")
    raise StyleError(f"unknown value form: {sorted(value)}")


_MISSING = object()


def _get(doc, dotted):
    here = doc
    for part in dotted.split("."):
        if not isinstance(here, dict) or part not in here:
            return _MISSING
        here = here[part]
    return here


def _set(doc, dotted, value):
    parts = dotted.split(".")
    here = doc
    for part in parts[:-1]:
        here = here.setdefault(part, {})
    here[parts[-1]] = value


def _test(doc, test):
    got = _get(doc or {}, test["path"])
    if "present" in test and (got is not _MISSING) != test["present"]:
        return False
    if "in" in test and got not in test["in"]:
        return False
    if "is" in test and got != test["is"]:
        return False
    return True


def _rgb(hex_):
    n = int(hex_[1:], 16)
    return n >> 16, (n >> 8) & 255, n & 255


def _mix(top, under, amount):
    return [round(x * amount + y * (1 - amount)) for x, y in zip(top, under)]


def _hex(rgb):
    return "#" + "".join(f"{v:02x}" for v in rgb)


def _ratio(a, b):
    """The WCAG contrast ratio of two colours."""
    def lum(c):
        lin = [v / 255 / 12.92 if v / 255 <= 0.04045 else ((v / 255 + 0.055) / 1.055) ** 2.4 for v in c]
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
    x, y = lum(a), lum(b)
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)


def _num(n):
    return str(int(n)) if float(n).is_integer() else f"{n:.4f}".rstrip("0").rstrip(".")


def _option_icons(options):
    """Asset ids a style's options name (keys icon, icon_on or ending in _icon)."""
    found = set()
    if isinstance(options, dict):
        for k, v in options.items():
            if isinstance(v, str) and (k in ("icon", "icon_on") or k.endswith("_icon")):
                found.add(v)
            else:
                found |= _option_icons(v)
    elif isinstance(options, list):
        for v in options:
            found |= _option_icons(v)
    return found
