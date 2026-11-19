"""Per-dock auto-hide (REQ-0003, REQ-0043), ported from Synapse_Overlay's host (autohide_loop, drawn, hidden_why,
rule_allows, set_edit, toggle_key) and layout.py's checks (docs/reference/overlay-buttons/auto-hide.md). No window
code: the window host feeds it the pointer, each dock's place and the clock.

A dock's rule is its own settings: frame.auto_hide_s (0 or 5 to 3600: hidden once the pointer has been away from its
place that long), show.when hover (shown only while the pointer is over its place, gone hover_hide_s after it leaves
unless it gives its own auto_hide_s), show.when hotkey with show.hotkey (shown only while its own key has it on; one
letter is Ctrl+Alt+<letter>, as hotkeys.Rules.layout_name writes it) and show.hide_under_pointer (hidden while the
pointer is over its place, only while it lets clicks through and edit mode is off); show.when needs_owner shows it
only while an open attention item needs the owner (Synapse_Overlay's show needed). A layout brings auto_hide_s with a
dock's place (layouts.PLACE_FRAME), and its place for the dock may carry show {when, hotkey, hide_under_pointer}
(layouts.show_rules, Synapse_Overlay's layout rule): each of those the dock's own record does not set itself comes from
the layout in use (the overlay's plan frame wins over the rule key by key). Everything else is config.auto_hide (kind
auto_hide): the tick, the hover time, the docks that always show, the docks that let clicks through and the words.

The checks (Synapse_Overlay layout.py:101-119), each refusing a dock's rule (it then shows as if always, and the host
says why once): an always dock (the Control dock, the bell's dock) given any rule; show hotkey without a hotkey or a
hotkey without show hotkey; a hotkey that is one of Synapse's own keys, already shows another dock (the first by id
keeps it), types a character on this PC's keyboard or is not a key; hide_under_pointer on a dock that does not let
clicks through, or shown on hover.

Tracker keeps each dock's state, as the overlay's part keeps last_seen, autohidden and under: a dock shown afresh (a
button opened it, an agent showed it) or changed (its records) counts as seen now, so it shows again for its time; a
hover dock starts hidden until the pointer comes; edit mode shows every auto-hidden dock and keeps them seen; a
dock's key flips it on or off, and a key no dock names any more is turned off.
"""
from __future__ import annotations

import math
import threading

from . import hotkeys as hotkeys_mod
from .tree import Tree

CONFIG = "config.auto_hide"
ALWAYS, HOVER, HOTKEY, NEEDS = "always", "hover", "hotkey", "needs_owner"
SHOW_RULE = ("when", "hotkey", "hide_under_pointer")  # What a layout's place may give a dock's show.
REASONS = ("hover", "timer", "hotkey", "under_pointer")  # Why an auto-hiding dock is hidden (Host.why_not).


def fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def config(store):
    """config.auto_hide's fields, or None when the store has none (no dock auto-hides then)."""
    node = store.get(CONFIG)
    return node["fields"] if node is not None else None


def rule_of(values, hk=None, own_show=None, layout_show=None):
    """A dock's rule from its settings values: {show, hotkey (the key's name), auto_hide_s, hide_under_pointer,
    click_through, closed (the owner closed it)}. layout_show: the layout in use's show rule for it, under own_show (what
    the dock's own record sets in show), key by key (Synapse_Overlay Hub.ruled: the plan's frame wins)."""
    show, frame = dict(values.get("show") or {}), values.get("frame") or {}
    for k in SHOW_RULE:
        if k in (layout_show or {}) and k not in (own_show or {}):
            show[k] = layout_show[k]
    key = show.get("hotkey") or None
    return {"show": show.get("when") or ALWAYS,
            "hotkey": (hk.layout_name(key) if hk is not None else key) if key else None,
            "auto_hide_s": int(frame.get("auto_hide_s") or 0),
            "hide_under_pointer": bool(show.get("hide_under_pointer")),
            "click_through": bool(frame.get("click_through")),
            "closed": bool(show.get("held_hidden") and not show.get("with_attention"))}


def tracked(rule):
    """Whether the pointer is looked at for this rule (the overlay's autohide_loop's parts)."""
    return bool(rule and (rule["auto_hide_s"] or rule["show"] == HOVER or rule["hide_under_pointer"]))


def own_keys(store, hk):
    """{action: key} Synapse holds or will hold: the owner's keys when they pass every check but a dock's (a dock never
    takes one of his keys: the dock's rule is refused instead, as the overlay's layout check refuses a part key that
    is one of its own), else the defaults."""
    setting = store.get(hk.setting)
    keys = None
    if setting is not None:
        keys = Tree(store).settings(setting["fields"]["target"])["values"].get(setting["fields"]["path"])
    if hk.problem(keys, None, typed=hotkeys_mod.no_typing) is None:
        return dict(keys)
    return dict(hk.defaults)


def check(cfg, dock_id, label, rule, hk=None, own=None, seen=None, typed=None):
    """Why a dock's rule is refused, in config.auto_hide's words, or None. own: {action: key} (own_keys); seen: {key
    name: dock label} of the docks before it (it is added to when the key is kept); typed: key name -> the character it
    types on this PC, or None."""
    w = lambda which, **kw: fill(cfg["words"][which], dock=label, **kw)  # noqa: E731
    if dock_id in cfg["always"] and (rule["show"] != ALWAYS or rule["auto_hide_s"] or rule["hide_under_pointer"]):
        return w("always")
    if (rule["show"] == HOTKEY) != bool(rule["hotkey"]):
        return w("pair")
    key = rule["hotkey"]
    if key:
        if hk is None or hk.parse(key) is None:
            return w("not_a_key", key=key)
        action = next((a for a, k in (own or {}).items() if k == key), None)
        if action is not None:
            return w("own", key=key, action=hk.title(action).lower())
        if seen is not None and key in seen:
            return w("taken", key=key, other=seen[key])
        char = typed(key) if typed is not None and hk.is_altgr(key) else None
        if char:
            return w("types", key=key, char=char)
        if seen is not None:
            seen[key] = label
    if rule["hide_under_pointer"] and (dock_id not in cfg["click_through"] or rule["show"] == HOVER):
        return w("under_pointer")
    return None


def rules(store, cfg, hk=None, typed=None):
    """({dock id: its rule, or None while refused}, {dock id: why refused}) for every top-level dock, checked in id
    order (the first dock naming a key keeps it, as the overlay's first part does), with the layout in use's show
    rules."""
    from .layouts import show_rules
    if cfg is None:
        return {}, {}
    plan = show_rules(store)
    if hk is not None and typed is None:
        typed = lambda name: hotkeys_mod.types_character(hk, name)  # noqa: E731
    tree = Tree(store)
    own = own_keys(store, hk) if hk is not None else {}
    seen, out, refused = {}, {}, {}
    for dock in sorted((n for n in store.children(None) if n["kind"] == "dock"), key=lambda n: n["id"]):
        rule = rule_of(tree.settings(dock["id"])["values"], hk, (dock["settings"] or {}).get("show"),
                       plan(dock["id"]))
        why = check(cfg, dock["id"], dock["label"] or dock["id"], rule, hk, own, seen, typed)
        out[dock["id"]] = None if why else rule
        if why:
            refused[dock["id"]] = why
    return out, refused


def place_problem(cfg, dock_id, label, place):
    """Why a layout's place cannot be given to a dock (an always dock given auto_hide_s), or None."""
    if cfg is None or dock_id not in cfg["always"]:
        return None
    if ((place or {}).get("frame") or {}).get("auto_hide_s"):
        return fill(cfg["words"]["always"], dock=label)
    return None


def inside(point, rect):
    if not point or not rect:
        return False
    x, y = point
    return rect[0] <= x < rect[0] + rect[2] and rect[1] <= y < rect[1] + rect[3]


class Tracker:
    """Each auto-hiding dock's state and the docks' keys turned on, shared by the host's drawing and pointer threads."""

    def __init__(self):
        self.lock = threading.Lock()
        self.docks = {}  # dock id -> {"seen": when the pointer was last over it, "hidden", "under"}
        self.keys_on = set()  # The docks' own keys turned on (key names).

    def _state(self, dock_id, rule, now):
        st = self.docks.get(dock_id)
        if st is None:  # Drawn for the first time: a hover dock waits for the pointer (the overlay's drawn()).
            hover = rule["show"] == HOVER
            st = self.docks[dock_id] = {"seen": -math.inf if hover else now, "hidden": hover, "under": False}
        return st

    def seen(self, dock_id, rule, now):
        """The dock shown afresh or changed (the overlay's drawn() on a redraw): a timed dock shows again for its
        time; a hover dock keeps waiting for the pointer."""
        if not rule or rule["show"] == HOVER:
            return
        with self.lock:
            st = self._state(dock_id, rule, now)
            st["seen"], st["hidden"] = now, False

    def edit_on(self, now):
        """Edit mode came on: every auto-hidden dock shows (the overlay's set_edit)."""
        with self.lock:
            for st in self.docks.values():
                st["seen"], st["hidden"] = now, False

    def tick(self, now, pointer, docks, edit, hover_s):
        """One look at the pointer (the overlay's autohide_loop): docks {id: (rule, rect or None, a field focused)}.
        Returns the ids whose hidden or under changed."""
        changed = []
        with self.lock:
            for dock_id in [d for d in self.docks if d not in docks]:
                del self.docks[dock_id]
            for dock_id, (rule, rect, focused) in docks.items():
                st = self._state(dock_id, rule, now)
                was = (st["hidden"], st["under"])
                over = inside(pointer, rect)
                if rule["auto_hide_s"] or rule["show"] == HOVER:
                    if over or focused or edit:
                        st["seen"] = now
                    st["hidden"] = now - st["seen"] >= (rule["auto_hide_s"] or hover_s)
                else:
                    st["hidden"] = False
                st["under"] = bool(rule["hide_under_pointer"] and rule["click_through"] and over and not edit)
                if (st["hidden"], st["under"]) != was:
                    changed.append(dock_id)
        return changed

    def reason(self, dock_id, rule, now, edit):
        """Why the dock's rule hides it now ("hover", "timer", "hotkey", "under_pointer"), or None (the overlay's
        hidden_why after the pin, and rule_allows): edit mode shows them all."""
        if not rule or edit:
            return None
        with self.lock:
            st = self.docks.get(dock_id)
            if st is None and tracked(rule):
                st = self._state(dock_id, rule, now)
            if st is not None and st["hidden"] and (rule["auto_hide_s"] or rule["show"] == HOVER):
                return "hover" if rule["show"] == HOVER else "timer"
            if rule["show"] == HOTKEY and rule["hotkey"] not in self.keys_on:
                return "hotkey"
            if st is not None and st["under"] and rule["hide_under_pointer"] and rule["click_through"]:
                return "under_pointer"
        return None

    def toggle(self, key):
        """A dock's key pressed: the docks it shows come on, or go (the overlay's toggle_key). Returns whether on."""
        with self.lock:
            self.keys_on ^= {key}
            return key in self.keys_on

    def keep_keys(self, keys):
        """Keys no shown dock names any more are turned off (the overlay's STATE["keys"] &= want)."""
        with self.lock:
            self.keys_on &= set(keys)
