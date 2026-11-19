"""Layouts (REQ-0027, REQ-0028), ported from Synapse_Overlay's layout.py, program_layouts.py and control.py's Layout
menu (docs/reference/overlay-buttons/layout.md).

A layout is a record of kind layout in store.layouts. Its fields hold, per dock id, the place the layout gives that dock
(docks: its placement, sizing and frame opacity, lock, clicks pass through and auto-hide, as the overlay's layout file
gives each part its region), the places the owner moved docks to while it was in use (frames, per screen and dock, as the
overlay keeps a frames file per layout keyed by screen and part: style.py FrameStore), and for one of his own: which
of his docks are open (docks_open), a theme to use with it (theme) and whether the lights follow that theme (lights:
without it the PC's lights keep the colours they show, the themes store's lights_theme, as the overlay's lights_skin).
The shipped layouts (owner synapse: Desk, Gaming, Quiet, Wide) come from data/seed; Save as new layout makes one of his
(owner owner). Shipped ones are never changed but for their frames.

Which layout is in use is the one setting `layout` on store.layouts (the overlay's layout setting): every switch, by
the owner's Use, by Save as new layout or by a program, sets it, and use() brings in that layout's places, open docks and
theme in the same transaction. A dock's live place stays where it always was (its own settings), so drawing and edit
mode's moves are unchanged: when a layout stops being in use, the owner's places are kept in its frames (capture), so
coming back to it brings them back and nothing he set is lost. A dock's screen is its own (the monitor its placement
names, as the overlay's part keeps its monitor): a layout never moves a dock to another screen, and its places on one
screen are kept apart from those on another, so a second monitor keeps its own. A plan keyed by an id prefix and .*
covers every dock whose id starts with it that the layout plans no place of its own for: hud.camera.* gives each camera
window (a dock per camera) the layout's camera-window place, as the overlay places every camera window at its
camera-window part, while each one's moves are kept in frames by its own id. A dock no layout plans (one he made) keeps
its place unless the layout has a frame for it on its screen.

When a dock shows (REQ-0043, Synapse_Overlay's layout rule: layout.rule and Hub.ruled): a layout's place for a dock may
carry show {when, hotkey, hide_under_pointer}. It is never written onto the dock: show_rules reads it from the layout in
use's docks plan (not its frames, which keep only where the owner moved docks), so another layout in use brings its own or
none, and Save as new layout copies it with the plan. The dock's own record wins key by key (core/autohide.rule_of, as
the overlay's plan frame wins over the rule). use() refuses a layout whose rules core/autohide's checks refuse.

Auto-switch (layout_auto, REQ-0028): a program button's layout_for setting {when: start|front, layout} makes its
program use that layout when it starts (the one before comes back when it ends, unless the owner chose another meanwhile)
or once it has been in front SETTLE_S; a program in front with no layout_for leaves the last layout, or uses
layout_fallback's after the same settle. With layout_auto off nothing switches. Switch holds that state; the window
host feeds it (program states from its scan, foreground windows from host/foreground.py).
"""
from __future__ import annotations

import json
import re
import threading
import time

from . import autohide
from .capabilities import NODE_ID, Capability, CapabilityError
from .store import RecordInvalid, StaleRevision
from .tree import Tree

STORE = "store.layouts"
KIND = "layout"
DEFAULT = "layout.desk"
SETTING, AUTO, FALLBACK, FOR = "layout", "layout_auto", "layout_fallback", "layout_for"
STAY = "_stay"  # layout_fallback's "Stay on the last layout" (no layout id starts with "_").
THEMES = "store.themes"
LIGHTS_THEME = "lights_theme"  # {theme, while}: what the PC's lights keep while another is in use (lights_skin).
PLACE_SETTINGS = ("placement", "sizing")  # A dock's place, whole (as dock.reset puts them back).
PLACE_FRAME = ("opacity", "locked", "click_through", "auto_hide_s")  # And these keys of its frame.
SETTLE_S = 0.5  # How long a program must be in front before its layout is used (REQ-0028).
OWN_ID = re.compile(r"^layout\.layout-(\d+)$")
OWNER = "owner"
PRIMARY = "primary"  # The screen of a dock whose placement names no monitor.


class LayoutError(ValueError):
    """A layout change refused, in the words the Layout panel says ("Not done: ...")."""


def _copy(value):
    return json.loads(json.dumps(value))


# Reading.

def records(store):
    """Every layout, the shipped ones first (in their order), then the owner's own (in the order he saved them)."""
    out = [n for n in store.children(STORE) if n["kind"] == KIND]
    return sorted(out, key=lambda n: (n["owner"] == OWNER, _own_n(n["id"]), n["order"]))


def _own_n(layout_id):
    m = OWN_ID.match(layout_id)
    return int(m.group(1)) if m else 0


def is_own(node):
    return node is not None and node["kind"] == KIND and node["owner"] == OWNER


def setting(store, name):
    """One of the layout settings on store.layouts, as the cascade gives it (its default when not set)."""
    if store.get(STORE) is None:
        return None
    return Tree(store).settings(STORE)["values"].get(name)


def in_use(store):
    """(the layout record in use, why it is not the one the setting names or None). One that is gone leaves Desk in
    use and says so, as the overlay's Layouts.current does."""
    named = setting(store, SETTING) or DEFAULT
    node = store.get(named)
    if node is not None and node["kind"] == KIND and node["parent_id"] == STORE:
        return node, None
    desk = store.get(DEFAULT)
    return desk, f"no layout {named}; Desk in use"


def docks(store):
    """The docks a layout places: every top-level dock."""
    return [n for n in store.children(None) if n["kind"] == "dock"]


def screen(settings):
    """The screen a dock is on, which its frames are kept under (Synapse_Overlay's FrameStore.key, style.py:568-574):
    the monitor its placement names (its device name, lower case), else the primary."""
    name = ((settings or {}).get("placement") or {}).get("monitor")
    return name.lower() if isinstance(name, str) and name else PRIMARY


def place_of(settings):
    """A dock's place from its own record's settings: placement (but its monitor, the dock's own) and sizing whole, and
    its frame's opacity, lock, clicks pass through and auto-hide; only what the record sets (the rest it inherits)."""
    out = {k: _copy(settings[k]) for k in PLACE_SETTINGS if k in settings}
    if isinstance(out.get("placement"), dict):
        out["placement"].pop("monitor", None)
    frame = {k: settings["frame"][k] for k in PLACE_FRAME if k in (settings.get("frame") or {})}
    if frame:
        out["frame"] = frame
    return out


def with_place(settings, place):
    """settings with its place replaced by place (keys place lacks are removed, so they inherit); the dock keeps its own
    monitor."""
    out = _copy(settings)
    monitor = (settings.get("placement") or {}).get("monitor")
    for k in PLACE_SETTINGS:
        if k in place:
            out[k] = _copy(place[k])
        else:
            out.pop(k, None)
    if monitor is not None:
        out["placement"] = {**(out.get("placement") or {}), "monitor": monitor}
    frame = dict(out.get("frame") or {})
    for k in PLACE_FRAME:
        if k in (place.get("frame") or {}):
            frame[k] = place["frame"][k]
        else:
            frame.pop(k, None)
    if frame:
        out["frame"] = frame
    else:
        out.pop("frame", None)
    return out


def show_rules(store):
    """dock id -> the show rule the layout in use plans for that dock ({when?, hotkey?, hide_under_pointer?}, or {})."""
    layout, _ = in_use(store)
    plan = (layout["fields"].get("docks") or {}) if layout is not None else {}
    return lambda dock_id: dict((planned(plan, dock_id) or {}).get("show") or {})


def place_problems(store, place):
    """Why a place cannot be a dock's (checked by the settings the dock kind declares), as 'path: rule'."""
    return store.kinds.settings_errors({k: v for k, v in place.items() if k in PLACE_SETTINGS + ("frame",)})


def planned(plan, dock_id):
    """The place a layout's docks plan gives a dock: the one keyed by its id, else the one keyed by the longest prefix
    of its id followed by .* (hud.camera.* for every camera window), else None."""
    if dock_id in plan:
        return plan[dock_id]
    families = [k for k in plan if k.endswith(".*") and dock_id.startswith(k[:-1])]
    return plan[max(families, key=len)] if families else None


def target(layout, dock_id, on=PRIMARY):
    """Where a layout puts a dock on screen `on`: the owner's place in it on that screen (frames), else its plan (docks),
    else None (left as it is)."""
    f = layout["fields"]
    return ((f.get("frames") or {}).get(on) or {}).get(dock_id) or planned(f.get("docks") or {}, dock_id)


def capture(store, layout):
    """The frames a layout keeps as the owner leaves it: its frames on every screen, with each dock's on the screen it is
    on now replaced by its place now where that differs from what the layout plans for it (or it plans none), else
    dropped. A dock gone since is dropped on every screen. A plan's show rule is not part of a place (place_of never
    has one), so it is left out of the comparison."""
    plan = layout["fields"].get("docks") or {}
    found = docks(store)
    alive = {d["id"] for d in found}
    out = {on: {k: v for k, v in kept.items() if k in alive}
           for on, kept in _copy(layout["fields"].get("frames") or {}).items()}
    for d in found:
        now, here = place_of(d["settings"]), out.setdefault(screen(d["settings"]), {})
        want = planned(plan, d["id"])
        if now != ({k: v for k, v in want.items() if k != "show"} if want is not None else None):
            here[d["id"]] = now
        else:
            here.pop(d["id"], None)
    return {on: kept for on, kept in out.items() if kept}


def open_docks(store):
    """{dock id: open} for each of the owner's docks the Docks list opens and closes (closable, not a panel a button
    opens), as the overlay's docks_open."""
    tree, out = Tree(store), {}
    for d in docks(store):
        show = tree.settings(d["id"])["values"].get("show") or {}
        if show.get("closable") and show.get("when") != "opened":
            out[d["id"]] = not show.get("held_hidden")
    return out


def theme_in_use_id(store):
    from .themes import theme_in_use
    return theme_in_use(store)["id"]


# Writing (each in one store transaction; a refusal changes nothing).

def _update(store, node_id, change):
    for _ in range(3):
        node = store.get(node_id)
        try:
            return store.update(node_id, change(node), node["revision"])
        except StaleRevision:
            continue
    raise LayoutError(f"{node_id} kept changing; nothing changed")


def _set_fields(store, layout_id, **fields):
    """Change fields of a layout (None removes one)."""
    def change(node):
        f = _copy(node["fields"])
        for k, v in fields.items():
            if v is None:
                f.pop(k, None)
            else:
                f[k] = v
        return {"fields": f}
    return _update(store, layout_id, change)


def _set_setting(store, node_id, name, value):
    def change(node):
        s = _copy(node["settings"])
        if value is None:
            s.pop(name, None)
        else:
            s[name] = value
        return {"settings": s}
    return _update(store, node_id, change)


def _keep_frames(store, layout):
    frames = capture(store, layout)
    if frames != (layout["fields"].get("frames") or {}):
        _set_fields(store, layout["id"], frames=frames or None)


def use(store, layout_id, log=lambda line: None):
    """Make layout_id the layout in use, as the overlay's registry.set("layout") and LayoutSwitch.used do: the owner's
    places in the layout being left are kept in its frames, then every dock goes where the new one puts it, his docks
    open or close as one of his own keeps them, and its theme is used if it names one that is there. Returns whether
    anything changed; LayoutError when layout_id is not a layout (nothing changes)."""
    with store.tx():
        new = store.get(layout_id) if isinstance(layout_id, str) else None
        if new is None or new["kind"] != KIND or new["parent_id"] != STORE:
            raise LayoutError(f"Layout: {str(layout_id)[:60]} is not one of its options now")
        old, _ = in_use(store)
        if old is not None and old["id"] == new["id"] and setting(store, SETTING) == new["id"]:
            return False
        if old is not None and old["id"] != new["id"]:
            _keep_frames(store, old)
        refused_before = _refused(store)
        for d in docks(store):
            place = target(new, d["id"], screen(d["settings"]))
            if place is None:
                continue
            why = place_problems(store, place)
            if why:
                raise LayoutError(f"{new['label']}: the place it gives {d['label'] or d['id']} is not usable "
                                  f"({why[0]})")
            why = autohide.place_problem(autohide.config(store), d["id"], d["label"] or d["id"], place)
            if why:  # The Control dock and the bell's dock always show (Synapse_Overlay layout.py:105-106).
                raise LayoutError(f"{new['label']}: {why}")
            settings = with_place(d["settings"], place)
            if settings != d["settings"]:
                _update(store, d["id"], lambda node, p=place: {"settings": with_place(node["settings"], p)})
        if is_own(new) and new["fields"].get("docks_open"):
            now = open_docks(store)
            for dock_id, shown in new["fields"]["docks_open"].items():
                if dock_id in now and now[dock_id] != shown:
                    _update(store, dock_id, lambda node, s=shown: {"settings": {
                        **node["settings"], "show": {**(node["settings"].get("show") or {}), "held_hidden": not s}}})
        _set_setting(store, STORE, SETTING, new["id"])
        new_refusals = [why for d, why in _refused(store).items() if refused_before.get(d) != why]
        if new_refusals:  # Its show rules pass the checks (Synapse_Overlay: a layout failing them is not used).
            raise LayoutError(f"{new['label']}: {new_refusals[0]}")
        _theme_and_lights(store, new, log)
    return True


def _refused(store):
    """{dock id: why its auto-hide rule is refused} with the layout in use now (core/autohide.rules)."""
    from .hotkeys import Rules
    return autohide.rules(store, autohide.config(store), Rules.load(store))[1]


def _theme_and_lights(store, layout, log):
    """A layout's theme coming into use, and the PC's lights with it (the overlay's LayoutSwitch._theme,
    program_layouts.py:102-114, and Styles.set_skin and follow_lights, style.py:307-322): a theme it names that is there
    and is not the one in use is used, and the lights follow it only when its lights switch is on, else they keep the
    colours they show (lights_theme: the theme they kept already, else the one in use until now, kept while the new
    one is in use); with no other theme to use, its lights switch on makes the lights follow the theme in use again."""
    theme, lights = layout["fields"].get("theme"), layout["fields"].get("lights") is True
    current = theme_in_use_id(store)
    if theme and theme != current:
        found = store.get(theme)
        if found is None or found["kind"] != "theme":
            log(f"layout {layout['id']}: its theme {theme} is not there; the theme in use stays")
            return
        from .lighting.lights import kept_theme
        held = kept_theme(store)
        kept = None if lights else (held["id"] if held else current)
        _set_setting(store, THEMES, "theme", theme)
        _set_setting(store, THEMES, LIGHTS_THEME, {"theme": kept, "while": theme} if kept and kept != theme else None)
    elif lights:
        _set_setting(store, THEMES, LIGHTS_THEME, None)


def _setting_of(store, node_id, name):
    node = store.get(node_id)
    return (node or {}).get("settings", {}).get(name)


def new_id(store):
    """(id, name) for Save as new layout: layout.layout-<n> and "Layout <n>", n the lowest no layout has yet."""
    taken = {n["id"] for n in store.children(STORE)}
    n = next(n for n in range(1, len(taken) + 2) if f"layout.layout-{n}" not in taken)
    return f"layout.layout-{n}", f"Layout {n}"


def save_new(store):
    """Save as new layout (the overlay's LayoutSwitch.save_new): the layout in use as a new one of the owner's, with every
    dock's place now, which of his docks are open and where agents may move the bell (bell_places), then in use.
    Returns its id."""
    with store.tx():
        current, _ = in_use(store)
        layout_id, name = new_id(store)
        fields = {k: _copy(v) for k, v in (current["fields"] if current else {}).items()
                  if k in ("docks", "bell_places", "theme", "lights")}
        fields.setdefault("docks", {})
        frames = capture(store, {"fields": {**fields, "frames": (current["fields"].get("frames") if current else None)}})
        if frames:
            fields["frames"] = frames
        opened = open_docks(store)
        if opened:
            fields["docks_open"] = opened
        if current is not None:
            _keep_frames(store, current)
        last = max([n["order"] for n in store.children(STORE)] or [0])
        try:
            store.create({"id": layout_id, "parent_id": STORE, "kind": KIND, "label": name,
                          "description": "One of the owner's saved layouts.", "order": last + 1, "owner": OWNER,
                          "lifetime": None, "fields": fields, "settings": {}, "permissions": []})
        except RecordInvalid as e:
            raise LayoutError(f"the layout could not be kept ({e.errors[0] if e.errors else 'refused'})") from None
        _set_setting(store, STORE, SETTING, layout_id)
    return layout_id


def _own(store, layout_id):
    node = store.get(layout_id) if isinstance(layout_id, str) else None
    if not is_own(node):
        raise LayoutError(f"{str(layout_id)[:60]} is not one of your saved layouts")
    return node


def set_theme(store, layout_id, theme_id):
    """One of the owner's layouts' theme: theme_id, or None to keep the theme in use."""
    with store.tx():
        _own(store, layout_id)
        if theme_id is not None:
            found = store.get(theme_id)
            if found is None or found["kind"] != "theme":
                raise LayoutError(f"{str(theme_id)[:60]} is not a theme")
        _set_fields(store, layout_id, theme=theme_id)


def set_lights(store, layout_id, on):
    """One of the owner's layouts' lights follow the theme switch (the overlay's LayoutSwitch.set_lights): kept on the
    layout, and turned on for the layout in use the PC's lights follow the theme in use now (lights_theme let go)."""
    if not isinstance(on, bool):
        raise LayoutError("that switch is only on or off")
    with store.tx():
        _own(store, layout_id)
        _set_fields(store, layout_id, lights=True if on else None)
        if on and setting(store, SETTING) == layout_id:
            _set_setting(store, THEMES, LIGHTS_THEME, None)


def dock_shown(store, dock_id, shown):
    """the owner opened or closed one of his docks: kept in the layout in use when it is one of his own (the overlay's
    LayoutSwitch.dock_shown)."""
    current, why = in_use(store)
    if why or not is_own(current):
        return
    opened = dict(current["fields"].get("docks_open") or {})
    if opened.get(dock_id) is not shown:
        opened[dock_id] = shown
        _set_fields(store, current["id"], docks_open=opened)


def set_program(store, button_id, when):
    """A program button's Layout option (the overlay's slot op layout-off, layout-start, layout-front): off removes
    it; start or front keep it with the layout in use now."""
    node = store.get(button_id)
    if node is None or node["kind"] != "button":
        raise LayoutError(f"{str(button_id)[:60]} is not a button")
    if Tree(store).locked(button_id):
        raise LayoutError(f"{node['label'] or button_id} is in a locked dock: unlock it to change its layout")
    current, _ = in_use(store)
    _set_setting(store, button_id, FOR, None if when == "off" else {"when": when, "layout": current["id"]})


# The Layout panel (control.py _layout and _layout_themes), as plain data the page draws.

def page(store, words):
    """The Layout panel's groups: Saved layouts (each layout, the one in use marked, Use on the others; Save as new
    layout; Auto-switch layouts) and, when the owner has layouts of his own, Layout themes (each one's theme with Use the
    theme in use and Keep current theme, and its lights switch). Each line carries the layout id it names (ids), which
    the page is not given; a click names its line by control, index and label."""
    current, why = in_use(store)
    lays = records(store)
    w = lambda key, **kw: _fill(words.get(key, key), **kw)  # noqa: E731
    if not lays:
        return {"hint": w("none"), "groups": [], "warning": why}
    used = current["id"] if current else None
    items = []
    for n in lays:
        item = {"id": n["id"], "label": n["label"] or n["id"], "text": w("in_use") if n["id"] == used else ""}
        if n["id"] == used:
            item["current"] = True
        else:
            item["acts"] = [{"id": "use", "label": w("use")}]
        items.append(item)
    rows = [{"control": "layout.list", "kind": "items", "label": w("saved"), "items": items},
            {"control": "layout.new", "kind": "items", "label": w("save_new"),
             "items": [{"id": None, "label": w("save_new"), "text": "", "acts": [{"id": "save", "label": w("save")}]}]},
            {"control": "layout.auto", "kind": "toggle", "label": w("auto"), "value": setting(store, AUTO) is True}]
    groups = [{"id": "layout", "label": w("saved"), "rows": rows}]
    own = [n for n in lays if is_own(n)]
    if own:
        themes = {t["id"]: t["label"] for t in store.nodes("theme")}
        active = theme_in_use_id(store)
        lines, toggles = [], []
        for i, n in enumerate(own):
            f = n["fields"]
            theme = f.get("theme")
            text = (w("theme_is", theme=themes.get(theme, theme)) if theme else w("theme_keeps")) + \
                (w("lights_follow_it") if f.get("lights") else "")
            acts = ([{"id": "set", "label": w("use_theme", theme=themes.get(active, active))}] if theme != active
                    else []) + ([{"id": "keep", "label": w("keep_theme")}] if theme else [])
            lines.append({"id": n["id"], "label": n["label"], "text": text, "acts": acts})
            toggles.append({"control": f"layout.lights.{i}", "kind": "toggle", "id": n["id"],
                            "label": w("lights", name=n["label"]), "value": f.get("lights") is True})
        groups.append({"id": "layout-themes", "label": w("themes_group"),
                       "rows": [{"control": "layout.themes", "kind": "items", "label": w("themes"), "items": lines},
                                *toggles]})
    return {"groups": groups, "warning": why}


def _fill(text, **kw):
    for k, v in kw.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def shown(page_data):
    """The page as the page is given it: without the layout ids its lines name."""
    out = _copy(page_data)
    for g in out["groups"]:
        for r in g["rows"]:
            r.pop("id", None)
            for it in r.get("items") or []:
                it.pop("id", None)
    return out


def has(page_data, control):
    """Whether the page draws a control of that id."""
    return any(r["control"] == control for g in page_data["groups"] for r in g["rows"])


def find(page_data, control, index, label):
    """(row, item or None) a click names: its control, and for a line its index and label as drawn; None when that
    line is no longer there with that label (the overlay's "the list changed; try again")."""
    for g in page_data["groups"]:
        for r in g["rows"]:
            if r["control"] != control:
                continue
            if r["kind"] == "toggle":
                return (r, None) if label is None or r["label"] == label else None
            items = r.get("items") or []
            if isinstance(index, int) and not isinstance(index, bool) and 0 <= index < len(items) \
                    and items[index]["label"] == label:
                return r, items[index]
            return None
    return None


# Capabilities: what the Layout panel's lines and a program button's Layout option run.

def _use(ctx):
    changed = use(ctx.store, ctx.inputs["layout"], log=lambda line: None)
    ctx.report("done", result={"layout": ctx.inputs["layout"], "changed": changed})


def _save(ctx):
    ctx.report("done", result={"layout": save_new(ctx.store)})


def _theme(ctx):
    theme = theme_in_use_id(ctx.store) if ctx.inputs["mode"] == "set" else None
    set_theme(ctx.store, ctx.inputs["layout"], theme)
    ctx.report("done", result={"layout": ctx.inputs["layout"], "theme": theme})


def _lights(ctx):
    on = ctx.inputs.get("on")
    if on is None:  # No value given: turned over.
        node = ctx.store.get(ctx.inputs["layout"])
        on = not ((node or {}).get("fields") or {}).get("lights")
    set_lights(ctx.store, ctx.inputs["layout"], on)
    ctx.report("done", result={"layout": ctx.inputs["layout"], "lights": on})


def _auto(ctx):
    on = ctx.inputs.get("on")
    if on is None:  # No value given: turned over.
        on = setting(ctx.store, AUTO) is not True
    _set_setting(ctx.store, STORE, AUTO, on)
    ctx.report("done", result={"layout_auto": on})


def _program(ctx):
    set_program(ctx.store, ctx.inputs["target"], ctx.inputs["when"])
    ctx.report("done", result={"target": ctx.inputs["target"], "when": ctx.inputs["when"]})


LAYOUT_ID = {"type": "string", "pattern": "^layout\\.[a-z0-9][a-z0-9_-]{0,62}$"}
_ON_STORE = lambda inputs, element: [STORE]  # noqa: E731 - the layouts store's rules are checked too.

CAPABILITIES = (
    Capability("layout.use", "Makes a layout the one in use: the owner's places in the one left are kept in it, the docks "
               "go where the new one puts them, his docks open or close as his own layout keeps them, and its theme "
               "is used.", {"type": "object", "additionalProperties": False, "required": ["layout"],
                            "properties": {"layout": LAYOUT_ID}}, _use, targets=_ON_STORE),
    Capability("layout.save", "Saves the layout in use, every dock's place now and which docks are open, as a new "
               "layout of the owner's, then uses it.", {"type": "object", "additionalProperties": False,
                                                     "properties": {}}, _save, targets=_ON_STORE),
    Capability("layout.theme", "One of the owner's saved layouts' theme: the theme in use now (set), or none so it keeps "
               "the current theme (keep).", {"type": "object", "additionalProperties": False,
                                             "required": ["layout", "mode"],
                                             "properties": {"layout": LAYOUT_ID, "mode": {"enum": ["set", "keep"]}}},
               _theme, targets=_ON_STORE),
    Capability("layout.lights", "One of the owner's saved layouts' lights follow the theme switch (on, off, or turned over "
               "when not given).",
               {"type": "object", "additionalProperties": False, "required": ["layout"],
                "properties": {"layout": LAYOUT_ID, "on": {"type": "boolean"}}}, _lights, targets=_ON_STORE),
    Capability("layout.auto", "Auto-switch layouts on or off (turned over when not given): off, no program switches "
               "the layout.",
               {"type": "object", "additionalProperties": False,
                "properties": {"on": {"type": "boolean"}}}, _auto, targets=_ON_STORE),
    Capability("layout.program", "A program button's Layout: off, or use the layout in use now when its program starts "
               "or once it is in front.", {"type": "object", "additionalProperties": False,
                                           "required": ["target", "when"],
                                           "properties": {"target": NODE_ID, "when": {"enum": ["off", "start",
                                                                                               "front"]}}},
               _program, targets=lambda inputs, element: [inputs["target"]]),
)


def capabilities():
    return list(CAPABILITIES)


# Auto-switch (program_layouts.py LayoutSwitch 5c, 5d).

class Switch:
    """Switches the layout for programs (REQ-0028). use(layout id) is layouts.use on the store; clock: monotonic."""

    def __init__(self, store, log=lambda line: None, clock=time.monotonic):
        self.store, self.log, self.clock = store, log, clock
        self.lock = threading.Lock()
        self.pending = None  # (layout id, when it is used): a program in front, until it has settled.
        self.back = {}  # button id -> (the layout before its program started, its own), while it runs.

    def _paused(self):
        return setting(self.store, AUTO) is not True

    def _use(self, layout_id):
        current, _ = in_use(self.store)
        if current is not None and layout_id == current["id"]:
            return
        try:
            use(self.store, layout_id, log=self.log)
            self.log(f"layout: {layout_id} in use for a program")
        except (LayoutError, RecordInvalid) as e:  # Removed since the program was given it, say.
            self.log(f"layout: a program's layout {str(layout_id)[:60]} could not be used: {e}")

    def target(self, button):
        """The layout a program in front uses: its button's own when its layout_for is front; none when it is start;
        else layout_fallback's, unless that is Stay (the last layout stays)."""
        if button is not None:
            found = Tree(self.store).settings(button)["values"].get(FOR) or {}
            if found.get("when"):
                return found.get("layout") if found["when"] == "front" else None
        fallback = setting(self.store, FALLBACK)
        return None if not fallback or fallback == STAY else fallback

    def front(self, button):
        """A program's window came to the front (button: the program button whose program it is, or None): its layout,
        if any, is used once it has stayed in front SETTLE_S; one with none in front meanwhile cancels it."""
        layout = None if self._paused() else self.target(button)
        with self.lock:
            self.pending = (layout, self.clock() + SETTLE_S) if layout is not None else None

    def wait_s(self):
        with self.lock:
            return None if self.pending is None else max(0.0, self.pending[1] - self.clock())

    def poll(self):
        with self.lock:
            if self.pending is None or self.clock() < self.pending[1]:
                return
            layout, self.pending = self.pending[0], None
        if not self._paused():
            self._use(layout)

    def program(self, button, started):
        """A program button's program started or ended (the host's scan) and its layout_for is start: its layout is
        used while it runs, and the one before comes back when it ends, unless the owner chose another meanwhile."""
        found = Tree(self.store).settings(button)["values"].get(FOR) or {}
        if started:
            if found.get("when") != "start" or not found.get("layout"):
                return
            before, _ = in_use(self.store)
            if before is not None and found["layout"] != before["id"] and not self._paused():
                self.back[button] = (before["id"], found["layout"])
                self._use(found["layout"])
            return
        before, own = self.back.pop(button, (None, None))
        current, _ = in_use(self.store)
        if before is not None and current is not None and current["id"] == own and not self._paused():
            self._use(before)
