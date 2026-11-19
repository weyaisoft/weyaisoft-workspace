"""Synapse's own hotkeys (REQ-0032), ported from Synapse_Overlay's hotkeys.py and its host's hotkey thread
(docs/reference/overlay-buttons/hotkeys.md). No window code.

Everything that can be data is the hotkeys record (kind hotkeys, config.hotkeys): the actions and what each runs, the
key names and their Windows codes, the modifiers in written order, the keys refused, the overlay's mutex, the retry
time and the words. The owner's keys are the setting it names (setting.hotkeys: {action: key} on store.settings, its
defaults the declaring kind's). A key is its modifiers in the record's order, then one key, joined by "+", and names
at least one of needs_one_of, so a plain letter is never one.

Rules.problem says why a set of keys cannot be Synapse's (the first reason, as the overlay's problem): not every action,
not a key, a key Windows or every program needs, a key that types a character on one of this PC's keyboard layouts
(AltGr: Ctrl+Alt+E is e-acute on a UK keyboard), two actions on one key, or a key a dock's show rule already has.

Holder decides which keys are held, as the overlay's _register_own_keys: let go of each changed key, try every new
one, hold the old key again for each refused one unless another action now holds it, say the refused ones once, and
try them again on retry() so closing the other program is enough. While the owner waits on a key in Settings (paused)
every key is let go so the press reaches the page; while Synapse_Overlay's service holds its mutex (blocked) none is
held, so the overlay's keys are never taken (ARC-0011, ARC-0015). The Windows calls are passed in (register, unregister:
synapse_hud/host/win32.py), so tests never hold a real key.

Holder also holds the docks' own keys (a dock shown on its hotkey, core/autohide.py), as the overlay's host holds its
layout keys (host.py:1634-1660): each key a shown dock names is held under an id of its own from DOCK_IDENT, a key no
dock names any more is let go, a refused one is said once with the others and tried again on retry(); none is held
while paused or blocked. A press of one reaches the action DOCK_KEY + its name.
"""
from __future__ import annotations

import threading

KIND = "hotkeys"
DOCK_KEY = "dock:"  # A dock's own key's action: this and the key's name (core/autohide.py flips its docks).
DOCK_IDENT = 100  # A dock key's hotkey id: this and up (Synapse's own actions keep 1 to 4; overlay LAYOUT_KEY_BASE).


def _fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


class Rules:
    """The hotkeys record read once: names, codes, the refusals and the words."""

    def __init__(self, record, titles=None, defaults=None):
        f = record["fields"]
        self.id = record["id"]
        self.setting = f["setting"]
        self.actions = [dict(a) for a in f["actions"]]
        self.order = [a["id"] for a in self.actions]
        self.by_action = {a["id"]: a for a in self.actions}
        self.modifiers = [m["name"] for m in f["modifiers"]]
        self.bits = {m["name"]: m["bit"] for m in f["modifiers"]}
        self.events = [[m["name"], m["event"]] for m in f["modifiers"]]
        self.modifier_vks = {vk: m["name"] for m in f["modifiers"] for vk in m["vks"]}  # Raw Input's codes for each.
        self.needs = set(f["needs_one_of"])
        self.keys = {k["name"]: k["vk"] for k in f["keys"]}
        self.codes = {c: k["name"] for k in f["keys"] for c in k["codes"]}
        self.name_max = f["name_max"]
        self.reserved = set(f["reserved"])
        self.altgr = set(f["altgr"])
        self.layout_modifiers = list(f["layout_modifiers"])
        self.overlay_mutex = f["overlay_mutex"]
        self.retry_s = f["retry_s"]
        self.words = dict(f["words"])
        self.titles = dict(titles or {})  # action -> its title in Settings (the setting record's field words)
        self.defaults = dict(defaults or {})  # action -> its default key (the declaring kind's default_settings)

    @classmethod
    def load(cls, store):
        """The rules from the store's hotkeys record, or None when there is none."""
        record = next(iter(store.nodes(KIND)), None)
        if record is None:
            return None
        setting = store.get(record["fields"]["setting"])
        words = ((setting or {}).get("fields") or {}).get("fields") or {}
        titles = {a: (words.get(a) or {}).get("title") or a for a in (x["id"] for x in record["fields"]["actions"])}
        defaults = {}
        if setting is not None:
            path = setting["fields"]["path"]
            kind = store.kinds.settings.get(path)
            if kind:
                defaults = dict((store.kinds.by_name[kind]["fields"].get("default_settings") or {}).get(path) or {})
        return cls(record, titles, defaults)

    def title(self, action):
        return self.titles.get(action, action)

    def word(self, which, **values):
        return _fill(self.words[which], **values)

    # A key's name.

    def parse(self, name):
        """(modifier bits, virtual-key code) of a key written as the record writes one, or None for anything else."""
        if not isinstance(name, str) or not name or len(name) > self.name_max:
            return None
        *mods, key = name.split("+")
        if key not in self.keys or len(set(mods)) != len(mods) or any(m not in self.bits for m in mods) \
                or mods != sorted(mods, key=self.modifiers.index) or not set(mods) & self.needs:
            return None
        bits = 0
        for m in mods:
            bits |= self.bits[m]
        return bits, self.keys[key]

    def modifiers_of(self, bits):
        """The modifiers a key's bits (RegisterHotKey's, as WM_HOTKEY's lParam gives them) name, in written order."""
        return [m for m in self.modifiers if bits & self.bits[m]]

    def is_altgr(self, name):
        """Whether the key is pressed with exactly the AltGr modifiers (Shift aside): only those can type."""
        if self.parse(name) is None:
            return False
        mods = set(name.split("+")[:-1]) - {"Shift"}
        return mods == self.altgr

    def layout_name(self, key):
        """A dock show rule's hotkey as a key name: one key alone is pressed with layout_modifiers (Synapse_Overlay's
        Ctrl+Alt+<letter>); a whole name is taken as it is."""
        if not isinstance(key, str) or not key:
            return None
        if "+" in key:
            return key
        return "+".join([*self.layout_modifiers, key.upper() if len(key) == 1 else key])

    # Refusals.

    def problem(self, keys, dock_keys=None, typed=None):
        """Why keys ({action: name}, every action) cannot be Synapse's hotkeys, or None: the first reason, in the
        order Synapse_Overlay's problem() looks (hotkeys.py:79-103). dock_keys: {key name: the dock it shows}; typed:
        name -> the character it types on this PC's keyboard layouts, or None (types_character; a test gives its own,
        a key already saved is read with no_typing)."""
        typed = typed or (lambda name: types_character(self, name))
        if not isinstance(keys, dict) or set(keys) != set(self.order):
            return self.word("not_all", actions=", ".join(self.order))
        seen = {}
        for action in self.order:
            name = keys[action]
            if self.parse(name) is None:
                return self.word("not_a_key", name=str(name)[:self.name_max])
            if name in self.reserved:
                return self.word("reserved", name=name)
            char = typed(name) if self.is_altgr(name) else None
            if char:
                return self.word("types", name=name, char=char)
            if name in seen:
                return self.word("both", name=name, first=self.title(seen[name]).lower(),
                                 second=self.title(action).lower())
            seen[name] = action
            if dock_keys and name in dock_keys:
                return self.word("layout", name=name, what=dock_keys[name])
        return None

    # The note under Settings' Hotkeys group.

    def note(self, state):
        """What Settings says under its Hotkeys group, or None (hotkeys.held_note): the overlay holding its mutex, or
        which keys another program holds and what each action is on now. Said only once the keys set have been tried
        (state from Holder.state()), so a change just made never shows as refused while it is being taken."""
        if state.get("blocked"):
            return self.word("overlay")
        want, held = state.get("want"), state.get("held")
        if not isinstance(want, dict) or state.get("tried") != want or state.get("paused"):
            return None
        off = [a for a in self.order if held.get(a) != want.get(a)]
        if not off:
            return None
        parts = [self.word("still_on", action=self.title(a), key=held[a]) if a in held
                 else self.word("no_key", action=self.title(a)) for a in off]
        return self.word("held", keys=", ".join(want[a] for a in off if a in want), actions="; ".join(parts))


def no_typing(name):
    """typed= for keys already checked against the owner's keyboard when he set them (hotkeys.NO_TYPING): a keyboard
    added later never makes his saved keys, or the defaults, unusable."""
    return None


def types_character(rules, name):
    """The character an AltGr key types on one of this PC's keyboard layouts, or None (hotkeys.py:47-76): for each
    layout, ToUnicodeEx with Ctrl and Alt down (Shift too if named), flag 4 so a half-typed dead key is left as it was.
    Reads only; presses nothing. None off Windows."""
    parsed = rules.parse(name)
    if parsed is None or not rules.is_altgr(name):
        return None
    try:
        import ctypes
        import ctypes.wintypes as wt
        u32 = ctypes.WinDLL("user32")
    except (ImportError, OSError, AttributeError):
        return None
    u32.GetKeyboardLayoutList.restype = ctypes.c_int
    u32.GetKeyboardLayoutList.argtypes = [ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)]
    u32.MapVirtualKeyExW.restype = wt.UINT
    u32.MapVirtualKeyExW.argtypes = [wt.UINT, wt.UINT, ctypes.c_void_p]
    u32.ToUnicodeEx.restype = ctypes.c_int
    u32.ToUnicodeEx.argtypes = [wt.UINT, wt.UINT, ctypes.POINTER(ctypes.c_ubyte), wt.LPWSTR, ctypes.c_int, wt.UINT,
                                ctypes.c_void_p]
    count = u32.GetKeyboardLayoutList(0, None)
    layouts = (ctypes.c_void_p * max(count, 1))()
    count = u32.GetKeyboardLayoutList(count, layouts)
    state = (ctypes.c_ubyte * 256)()
    state[0x11] = state[0x12] = 0x80  # VK_CONTROL and VK_MENU down: AltGr.
    if "Shift" in name.split("+")[:-1]:
        state[0x10] = 0x80
    for hkl in layouts[:count]:
        out = ctypes.create_unicode_buffer(8)
        n = u32.ToUnicodeEx(parsed[1], u32.MapVirtualKeyExW(parsed[1], 0, hkl), state, out, 8, 4, hkl)
        if n < 0 or (n > 0 and out.value[:1] >= " " and out.value[:1] != "\x7f"):
            return out.value[:1] or rules.word("dead_key")
    return None


def keys_now(store, rules):
    """the owner's keys as the setting has them ({action: key}); the defaults when they are not usable as they stand (a
    value written some other way), as the overlay falls back to its defaults (settings.py:2265-2280). A dock's show
    rule given one of them since does not take it: that dock's rule is refused (core/autohide.check, as the overlay's
    layout check refuses a part key that is one of its own). (keys, why not his) with why None when they are his."""
    from .tree import Tree
    setting = store.get(rules.setting)
    keys = None
    if setting is not None:
        path = setting["fields"]["path"]
        keys = Tree(store).settings(setting["fields"]["target"])["values"].get(path)
    own = keys if rules.problem(keys, None, typed=no_typing) is None else rules.defaults
    # A dock naming one of the keys has its rule refused (core/autohide.check), so it takes none of them.
    docks = {k: v for k, v in dock_keys(store, rules).items() if k not in own.values()}
    why = rules.problem(keys, docks, typed=no_typing)
    return (dict(keys), None) if why is None else (dict(rules.defaults), why)


def named_keys(store):
    """{key id: the owner's key} for every key whose tooltip names a hotkey (each action's named_on), so texts that name a
    key name his (REQ-0032)."""
    rules = Rules.load(store)
    if rules is None:
        return {}
    keys, _ = keys_now(store, rules)
    return {node_id: keys[a["id"]] for a in rules.actions for node_id in a["named_on"] if keys.get(a["id"])}


def dock_keys(store, rules):
    """{key name: the dock it shows} for every hotkey a dock's show rule names (the first dock naming it), then every
    one a layout's place gives a dock ("<dock> in <layout>"), as the overlay's Layouts.keys gives each Ctrl+Alt+<letter>
    every usable layout gives a part. No Synapse hotkey may take one."""
    from .layouts import records
    out = {}
    for dock in sorted(store.nodes("dock"), key=lambda n: n["id"]):
        name = rules.layout_name(((dock["settings"] or {}).get("show") or {}).get("hotkey"))
        if name and name not in out:
            out[name] = dock["label"]
    for layout in records(store):
        for dock_id, place in (layout["fields"].get("docks") or {}).items():
            name = rules.layout_name(((place or {}).get("show") or {}).get("hotkey"))
            if name and name not in out:
                dock = store.get(dock_id)
                out[name] = f"{(dock or {}).get('label') or dock_id} in {layout['label'] or layout['id']}"
    return out


class Holder:
    """Which of Synapse's keys Windows holds for it. Every method but state() runs on the hotkey thread only (win32
    Hotkeys); set_want and pause are said to it from other threads under the lock and applied by apply()."""

    def __init__(self, rules, register, unregister, blocked=lambda: False, log=lambda line: None,
                 on_change=lambda: None):
        self.rules = rules
        self.register, self.unregister = register, unregister  # (ident, bits, vk) -> bool; (ident) -> None
        self.blocked_now = blocked  # () -> whether Synapse_Overlay's service holds its mutex
        self.log, self.on_change = log, on_change
        self.lock = threading.Lock()
        self.want = None  # {action: key}: what the owner set (None: not said yet)
        self.paused = None  # The window waiting on a key in Settings, or None
        self.held = {}  # {action: key} Windows holds for Synapse now
        self.tried = None  # The want last tried (the note says nothing until it is the one set)
        self.blocked = False
        self.said = ()  # The refused keys last said (said once, not at every retry)
        self.dock_want = set()  # The docks' own keys wanted (key names)
        self.dock_held = {}  # key name -> its id, held for Synapse now
        self.dock_ids = {}  # key name -> its id, kept for the process's life so a press names the key it was held for

    def ident(self, action):
        return self.rules.order.index(action) + 1

    def action(self, ident):
        """The action a WM_HOTKEY's id is (a dock's key: DOCK_KEY and its name), or None."""
        if isinstance(ident, int) and 1 <= ident <= len(self.rules.order):
            return self.rules.order[ident - 1]
        with self.lock:
            name = next((k for k, i in self.dock_ids.items() if i == ident), None)
        return DOCK_KEY + name if name is not None else None

    def dock_ident(self, name):
        with self.lock:
            if name not in self.dock_ids:
                self.dock_ids[name] = DOCK_IDENT + len(self.dock_ids)
            return self.dock_ids[name]

    def set_dock_want(self, names):
        """The keys the shown docks name now; True when they changed (apply() then holds them)."""
        names = set(names)
        with self.lock:
            if names == self.dock_want:
                return False
            self.dock_want = names
            return True

    def set_want(self, keys):
        """the owner's keys as the setting has them now; True when they changed (apply() then holds them)."""
        with self.lock:
            if keys == self.want:
                return False
            self.want = dict(keys)
            return True

    def pause(self, owner, on):
        """A Settings window waits on a key (on) or no longer does: every key is let go meanwhile. True when it
        changed. Only the window that paused it can end it, or a pause from any window ends a pause on another."""
        with self.lock:
            if (on and self.paused == owner) or (not on and self.paused != owner):
                return False
            self.paused = owner if on else None
            return True

    def state(self):
        with self.lock:
            return {"want": dict(self.want) if self.want is not None else None, "held": dict(self.held),
                    "tried": dict(self.tried) if self.tried is not None else None,
                    "paused": self.paused is not None, "blocked": self.blocked, "docks": sorted(self.dock_held)}

    def apply(self):
        """Hold what is wanted now (the overlay's _register_own_keys, host.py:2060-2091): let go of each action whose
        key changes, try every new key (one may be another action's old key, freed above), then hold the old key again
        for each refused one unless an action now holds it. Returns the actions refused."""
        blocked = bool(self.blocked_now())
        with self.lock:
            paused = self.paused is not None
            want = {} if paused or blocked or self.want is None else dict(self.want)
            dock_want = set() if paused or blocked else set(self.dock_want)
            held, dock_held = dict(self.held), dict(self.dock_held)
            was_blocked, self.blocked = self.blocked, blocked
        changed = [a for a in self.rules.order if want.get(a) != held.get(a)]
        for action in changed:
            if action in held:
                self.unregister(self.ident(action))
                held.pop(action)
        failed = []
        for action in [a for a in changed if a in want]:
            parsed = self.rules.parse(want[action])
            if parsed is not None and self.register(self.ident(action), *parsed):
                held[action] = want[action]
            else:
                failed.append(action)
        old = self.state()["held"]
        for action in failed:
            key = old.get(action)
            if key is not None and key not in held.values() and \
                    self.register(self.ident(action), *self.rules.parse(key)):
                held[action] = key
        for name in [n for n in dock_held if n not in dock_want]:  # A key no shown dock names: let go.
            self.unregister(dock_held.pop(name))
        dock_failed = []
        for name in sorted(dock_want - set(dock_held)):
            parsed, ident = self.rules.parse(name), self.dock_ident(name)
            if parsed is not None and name not in held.values() and self.register(ident, *parsed):
                dock_held[name] = ident
            else:
                dock_failed.append(name)
        refused = tuple(want[a] for a in failed) + tuple(dock_failed)
        with self.lock:
            self.held, self.dock_held = held, dock_held
            said, self.said = self.said, refused
            if not paused and not blocked and self.want is not None:
                self.tried = dict(self.want)
        if refused and refused != said:  # Once, not at every try again.
            self.log(self.rules.word("taken", keys=", ".join(refused)))
        if blocked != was_blocked:
            self.log("hotkeys: " + ("Synapse_Overlay holds its mutex; every key let go" if blocked
                                    else "Synapse_Overlay's mutex is free; holding the owner's keys"))
        self.on_change()
        return failed

    def retry(self):
        """On the thread's timer: look at the overlay's mutex again, and try again each key another program held, so
        closing that program (or the overlay) is enough. Nothing while a window waits on a key."""
        blocked = bool(self.blocked_now())
        with self.lock:
            due = self.paused is None and (blocked != self.blocked or (not blocked and (
                (self.want is not None and self.held != self.want) or set(self.dock_held) != self.dock_want)))
        if due:
            self.apply()
        return due

    def release(self):
        """Let go of every key (the thread is ending)."""
        with self.lock:
            held, self.held = dict(self.held), {}
            docks, self.dock_held = dict(self.dock_held), {}
        for action in held:
            self.unregister(self.ident(action))
        for ident in docks.values():
            self.unregister(ident)
