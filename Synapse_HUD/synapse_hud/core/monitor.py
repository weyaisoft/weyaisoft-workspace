"""The stack monitor panel (REQ-0033, REQ-0034) as records: what it shows and how often its sources are read, ported
from Synapse_Overlay's synapse_overlay/monitor/monitor.py and monitor.json (docs/reference/overlay-buttons/
stack-monitor.md).

Records, never code, in store.monitor:
- monitor_source: a code reader by name (readers.READERS) and its options; how often it is read is its
  monitor_refresh setting (2 to 60 s), set once on store.monitor for every source (Settings, Monitor: Refresh every)
  and on a source for its own.
- monitor_tab: a tab's label and the count beside it ({source, field}); shown while its tab_shown setting is on
  (Settings, Monitor: Tabs shown).
- monitor_card, under its tab in order: a title and either tiles or rows, each naming a source and saying its words as
  templates over that source's fields ("{pct:.0f}%"); a template with a field the source did not give is passed over
  for the next, and with none left the figure is unknown. Shown while its card_shown setting is on.

The Sampler reads the sources on one thread of its own, below normal priority, only while the panel is open: each
when its refresh is due, at once when the panel opens. A source that fails is unknown with the reason (never
healthy) until it answers; nothing it reads is stored. page() is what the panel draws: the tabs the owner leaves on, each
with its cards made from the last values.
"""
from __future__ import annotations

import string
import sys
import threading
import time

from . import readers
from .tree import Tree

KINDS = ("monitor_view", "monitor_tab", "monitor_card", "monitor_source")
UNKNOWN = "–"  # A figure's value while it is unknown (monitor.py UNKNOWN).
FALLBACK_S = 5  # Between reads when a source's refresh cannot be read (monitor-refresh's default).
TILES_MAX, ROWS_MAX = 24, 100  # As the overlay's panel draws at most (monitor.py tiles[:24], ROWS_MAX).


class _Format(string.Formatter):
    """str.format over plain field names only (no attribute or index lookups): monitor.py _Tip."""

    def get_field(self, field_name, args, kwargs):
        return kwargs[field_name], field_name


def fill(template, fields):
    """A template (or the first of a list that fits) with the source's fields; None when none fits. A field the
    source left out or gave as None never fits, so an unknown figure is never shown as a number."""
    if template is None:
        return None
    values = {k: v for k, v in fields.items() if v is not None}
    for t in [template] if isinstance(template, str) else template:
        try:
            return _Format().vformat(t, (), values)
        except (KeyError, ValueError, TypeError, IndexError):
            continue
    return None


def _number(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _holds(item, where):
    """Whether an item is one a tile or row spec takes ({field: value} all equal)."""
    return all(item.get(k) == v for k, v in (where or {}).items())


def _tone(spec, item):
    """warning while the spec's warn field is at or past its mark, else success when ok says so."""
    warn = spec.get("warn")
    if warn:
        v = _number(item.get(warn["field"]))
        if v is not None and v >= warn["at"]:
            return "warning"
    ok = spec.get("ok")
    if ok and item.get(ok["field"]) in ok["in"]:
        return "success"
    if ok and item.get(ok["field"]) is not None:
        return "warning"
    return None


def _tile(spec, item):
    tile = {"label": fill(spec["label"], item) or UNKNOWN, "value": fill(spec["value"], item) or UNKNOWN}
    sub = fill(spec.get("sub"), item)
    if sub:
        tile["sub"] = sub
    meter = _number(item.get(spec["meter"])) if spec.get("meter") else None
    if meter is not None:
        tile["progress"] = round(min(1.0, max(0.0, meter / 100)), 3)
    tone = _tone(spec, item)
    if tone:
        tile["tone"] = tone
    return tile


def _items(spec, value):
    """The items a spec draws from a source's value: each of its items (filtered by where), or the value itself."""
    if spec.get("each"):
        return [i for i in value.get("items") or [] if isinstance(i, dict) and _holds(i, spec.get("where"))]
    return [value]


class Page:
    """The panel's content from the records and the sampler's last values (snapshot: {source id: {at, value, why}})."""

    def __init__(self, store, view_node, snapshot, now=None):
        self.store, self.tree = store, Tree(store)
        self.words = view_node["fields"]["words"]
        self.records = view_node["fields"]["records"]
        self.snapshot = snapshot or {}
        self.now = time.time() if now is None else now

    def word(self, key, **fields):
        return fill(self.words.get(key, key), fields) or self.words.get(key, key)

    def _shown(self, node_id, setting):
        return self.tree.settings(node_id)["values"].get(setting, True) is not False

    def build(self):
        tabs = [t for t in self.store.children(self.records) if t["kind"] == "monitor_tab"]
        shown = [t for t in tabs if self._shown(t["id"], "tab_shown")]
        ats = [s["at"] for s in self.snapshot.values() if s.get("at")]
        updated = self.word("updated", time=readers.local_time(max(ats), self.now)) if ats else self.word("no_data")
        if not shown:
            return {"updated": updated, "tabs": [], "all_off": self.word("all_off")}
        return {"updated": updated, "tabs": [self._tab(t) for t in shown]}

    def _tab(self, tab):
        f = tab["fields"]
        out = {"id": tab["id"], "label": f["label"], "cards": []}
        count = f.get("count")
        if count:
            got = self.snapshot.get(count["source"]) or {}
            n = _number((got.get("value") or {}).get(count["field"]))
            if n is not None:
                out["count"] = int(n)
        for card in self.store.children(tab["id"]):
            if card["kind"] == "monitor_card" and self._shown(card["id"], "card_shown"):
                out["cards"].append(self._card(card))
        return out

    def _card(self, card):
        f = card["fields"]
        out = {"id": card["id"], "title": f["title"], "blocks": []}
        if f["shape"] == "tiles":
            tiles, notes = [], []
            for spec in f["tiles"]:
                made, note = self._tiles(spec, f["title"])
                tiles += made
                notes += [n for n in note if n not in notes]  # Two tile specs on one source say its reason once.
            if tiles:
                out["blocks"].append({"tiles": tiles[:TILES_MAX]})
            out["blocks"] += notes
            if not tiles and not notes and f.get("empty"):
                out["blocks"].append({"text": f["empty"], "tone": "hint"})
        else:
            out["blocks"] += self._rows(f["rows"], f["title"], f.get("empty"))
        return out

    def _source(self, source_id):
        """(value, None), (None, why) or (None, None) before its first read."""
        got = self.snapshot.get(source_id)
        if got is None:
            return None, None
        return got.get("value"), got.get("why")

    def _tiles(self, spec, title):
        value, why = self._source(spec["source"])
        if value is None:
            if spec.get("each"):  # A card of one tile per item: said once, in the card.
                text = self.word("unknown", title=title, why=why) if why else self.word("no_data_card")
                return [], [{"text": text, "tone": "warning" if why else "hint"}]
            return [{"label": fill(spec["label"], {}) or UNKNOWN, "value": UNKNOWN, "sub": why or self.word("no_data"),
                     "tone": "warning" if why else "hint"}], []
        made = [_tile(spec, item) for item in _items(spec, value)]
        note = fill(spec.get("note"), value)
        return made, [{"text": note, "tone": "hint"}] if note else []

    def _rows(self, spec, title, empty):
        value, why = self._source(spec["source"])
        if value is None:
            text = self.word("unknown", title=title, why=why) if why else self.word("no_data_card")
            return [{"text": text, "tone": "warning" if why else "hint"}]
        rows = []
        for item in _items({**spec, "each": True}, value):
            row = {"label": fill(spec["label"], item) or UNKNOWN}
            sub, state = fill(spec.get("sub"), item), fill(spec.get("state"), item)
            if sub:
                row["sub"] = sub
            if state:
                row["state"] = state
            tone = _tone(spec, item)
            if tone:
                row["tone"] = tone
            acts = [{k: a[k] for k in ("id", "label", "icon") if k in a} for a in spec.get("acts", [])
                    if item.get(a["when"]) is True and isinstance(item.get("id"), str)]
            if acts:  # The item's own controls (Synapse_Overlay monitor.py _services_card), said with its id.
                row["acts"], row["key"] = acts, item["id"]
            rows.append(row)
        if not rows:
            return [{"text": empty, "tone": "hint"}] if empty else []
        out = [{"rows": rows[:ROWS_MAX]}]
        if len(rows) > ROWS_MAX:
            out.append({"text": self.word("more", n=len(rows) - ROWS_MAX), "tone": "hint"})
        return out


def page(store, view_node, snapshot, now=None):
    return Page(store, view_node, snapshot, now).build()


def _below_normal():
    """This thread below normal priority, so reading never competes with the owner's own work (Windows only)."""
    if sys.platform == "win32":
        try:
            import ctypes
            k = ctypes.windll.kernel32
            k.GetCurrentThread.restype = ctypes.c_void_p
            k.SetThreadPriority.argtypes = [ctypes.c_void_p, ctypes.c_int]
            k.SetThreadPriority(k.GetCurrentThread(), -1)  # THREAD_PRIORITY_BELOW_NORMAL
        except (OSError, AttributeError):
            pass


class Sampler:
    """Reads each monitor_source when its refresh is due, on one thread of its own, only while active (the panel is
    open). on_change is called after a read changed what the panel shows."""

    def __init__(self, store, ctx, on_change=lambda: None, clock=time.monotonic, wall=time.time):
        self.store, self.ctx, self.on_change = store, ctx, on_change
        self.tree = Tree(store)
        self.clock, self.wall = clock, wall
        self.lock = threading.Lock()
        self.values = {}  # source id -> {"at": wall time, "value", "why"}
        self.read_at = {}  # source id -> clock time of its last read
        self.active = False
        self.wake, self.stopping = threading.Event(), threading.Event()
        self.thread = None

    def sources(self):
        return [s for s in self.store.nodes("monitor_source")]

    def interval(self, source_id):
        try:
            v = self.tree.settings(source_id)["values"].get("monitor_refresh")
        except Exception:  # noqa: BLE001 - a source that went is read no more; the next look drops it.
            return FALLBACK_S
        return v if _number(v) and v > 0 else FALLBACK_S

    def set_active(self, on):
        """On while the panel is open: every source is read at once when it opens, then as each falls due."""
        with self.lock:
            if on and not self.active:
                self.read_at.clear()
            changed, self.active = on != self.active, on
        if changed:
            self.wake.set()

    def due(self, reader):
        """The sources a reader feeds are read again now, not at their next refresh (the services runner's state
        changed, so the Services tab shows what the Services panel shows)."""
        ids = {s["id"] for s in self.sources() if s["fields"].get("reader") == reader}
        with self.lock:
            for source_id in ids:
                self.read_at.pop(source_id, None)
            on = self.active
        if on and ids:
            self.wake.set()

    def snapshot(self):
        with self.lock:
            return {k: dict(v) for k, v in self.values.items()}

    def step(self):
        """Read the sources that are due now; the seconds until the next is due."""
        now, waits, changed = self.clock(), [], False
        for src in self.sources():
            every = self.interval(src["id"])
            last = self.read_at.get(src["id"])
            if last is not None and now - last < every:
                waits.append(every - (now - last))
                continue
            f = src["fields"]
            value, why = readers.read(f["reader"], self.ctx, f.get("options") or {})
            got = {"at": self.wall(), "value": value, "why": why}
            with self.lock:
                old = self.values.get(src["id"])
                self.values[src["id"]] = got
                self.read_at[src["id"]] = self.clock()
            changed = changed or old is None or (old["value"], old["why"]) != (value, why)
            waits.append(every)
        with self.lock:  # Sources no longer in the records are dropped.
            ids = {s["id"] for s in self.sources()}
            for gone in [k for k in self.values if k not in ids]:
                self.values.pop(gone)
                self.read_at.pop(gone, None)
                changed = True
        if changed:
            self.on_change()
        return max(0.2, min(waits)) if waits else FALLBACK_S

    def start(self):
        self.thread = threading.Thread(target=self._loop, name="monitor-sampler", daemon=True)
        self.thread.start()

    def stop(self):
        self.stopping.set()
        self.wake.set()

    def _loop(self):
        _below_normal()
        readers.pc_cpu(self.ctx, {})  # psutil measures CPU use from its previous sample: this is the first.
        while not self.stopping.is_set():
            with self.lock:
                on = self.active
            if not on:
                self.wake.wait()
                self.wake.clear()
                continue
            try:
                wait = self.step()
            except Exception:  # noqa: BLE001 - one failed round never ends the sampler; the next tries again.
                wait = FALLBACK_S
            self.wake.wait(wait)
            self.wake.clear()
