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
  for the next, and with none left the figure is unknown. Shown while its card_shown setting is on. A card may also
  carry notes said while a source's value fits (T3 not connected), controls in its heading (Connect, Open T3, Check,
  Apply the filter), a detail of a row's item (a T3 thread, with Back), or be a logs card (Source, Lowest level,
  Search, Pause and the lines). The host keeps the panel's own state (each logs card's filter, frozen lines and a
  detail shown) and hands it to page() as ui.

The Sampler reads the sources on one thread of its own, below normal priority, only while the panel is open: each
when its refresh is due, at once when the panel opens. Two exceptions: the alert rules' sources (decision
monitor-alerts) and, while the status bars are on screen, the sources they show (core/bars.py), each read when due.
A source that fails is unknown with the reason (never healthy) until it answers; nothing it reads is stored. page()
is what the panel draws: the tabs the owner leaves on, each with its cards made from the last values, a card on the tab
and at the place its Cards line gives it (CardsPage, Settings, Monitor, Cards).
"""
from __future__ import annotations

import json
import string
import sys
import threading
import time

from . import readers
from .store import StaleRevision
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
    """Whether an item is one a tile, row or note takes: each field equal to its value, or at least its min."""
    for k, v in (where or {}).items():
        if isinstance(v, dict):
            n = _number(item.get(k))
            if n is None or n < v["min"]:
                return False
        elif item.get(k) != v:
            return False
    return True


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


def _tile(spec, item, optional=False):
    """A tile from its spec over an item; with optional, None when its value does not fit (a detail's Last progress
    only while the thread runs)."""
    value = fill(spec["value"], item)
    if value is None and optional:
        return None
    tile = {"label": fill(spec["label"], item) or UNKNOWN, "value": value or UNKNOWN}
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
    return [value] if _holds(value, spec.get("where")) else []


def _acts(specs):
    """The controls a card, row or detail draws: id, label, icon, and the tab a Logs control opens."""
    return [{k: a[k] for k in ("id", "label", "icon", "tab") if k in a} for a in specs or []]


def log_lines(spec, value, why, source, level, search):
    """The newest spec lines lines of the logs source's value from the chosen source (all: every one) at or above
    level that hold search (case ignored), as spec's words say a line (Synapse_Overlay monitor.py _log_lines)."""
    w = spec["words"]
    if value is None:
        return [fill(w["unknown"], {"why": why}) or w["loading"]] if why else [w["loading"]]
    floor = readers.LEVELS.index(level) if level in readers.LEVELS else 0
    needle, out = (search or "").lower(), []
    for name in value.get("sources") or []:
        if source not in ("all", name):
            continue
        out += [fill(w["unread"], u) or "" for u in value.get("unread") or [] if u.get("source") == name]
        out += [fill(w["line"], i) or "" for i in value.get("items") or [] if i.get("source") == name
                and readers.LEVELS.index(i.get("level", "info")) >= floor and needle in i.get("text", "").lower()]
    return out[-spec["lines"]:]


class Page:
    """The panel's content from the records and the sampler's last values (snapshot: {source id: {at, value, why}})."""

    def __init__(self, store, view_node, snapshot, now=None, ui=None):
        self.store, self.tree = store, Tree(store)
        self.words = view_node["fields"]["words"]
        self.records = view_node["fields"]["records"]
        self.snapshot = snapshot or {}
        self.now = time.time() if now is None else now
        self.ui = ui or {}  # The host's own panel state: each logs card's filter and frozen lines, a detail shown.
        self._placed = None  # Every card with its tab and order (placed()), read once a build.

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
        out = {"updated": updated, "tabs": [self._tab(t) for t in shown]}
        if self.ui.get("detail"):
            out["detail"] = self.detail(self.ui["detail"])
        return out

    def detail(self, picked):
        """A row's detail (Synapse_Overlay monitor.py _thread_detail): its card's detail spec over the item whose id was
        picked, read from the sampler's values now; gone when no item has that id any more."""
        card = self.store.get(picked.get("card") or "") if isinstance(picked.get("card"), str) else None
        f = (card or {}).get("fields") or {}
        spec = f.get("detail") if (card or {}).get("kind") == "monitor_card" else None
        out = {"card": picked.get("card"), "back": self.word("back")}
        value, _ = self._source(f["rows"]["source"]) if spec else (None, None)
        item = next((i for i in (value or {}).get("items") or [] if isinstance(i, dict)
                     and i.get("id") == picked.get("key")), None)
        if item is None:
            return {**out, "title": "", "blocks": [{"text": self.word("gone"), "tone": "hint"}]}
        tiles = [t for t in (_tile(t, item, optional=True) for t in spec.get("tiles") or []) if t]
        blocks = [{"tiles": tiles}] if tiles else []
        for note in spec.get("notes") or []:
            text = fill(note["text"], item)
            if text:
                blocks.append({"text": text, "tone": note.get("tone", "hint")})
        out.update(title=fill(spec["title"], item) or UNKNOWN, blocks=blocks)
        if spec.get("acts"):
            out["acts"] = _acts(spec["acts"])
        return out

    def _tab(self, tab):
        f = tab["fields"]
        out = {"id": tab["id"], "label": f["label"], "cards": []}
        count = f.get("count")
        if count:
            got = self.snapshot.get(count["source"]) or {}
            n = _number((got.get("value") or {}).get(count["field"]))
            if n is not None:
                out["count"] = int(n)
        for card in self.cards_on(tab["id"]):
            out["cards"].append(self._card(card))
        return out

    def cards_on(self, tab_id):
        """The cards shown on a tab (Synapse_Overlay monitor.py cards: monitor.json's cards merged with the Cards
        rows): each card whose card_tab names this tab (else the tab it sits under) while card_shown is on, by its
        card_order (else its own order), then id."""
        if self._placed is None:
            self._placed = placed(self.store, self.records)
        return [c for c, tab, _ in self._placed if tab == tab_id and self._shown(c["id"], "card_shown")]

    def _card(self, card):
        f = card["fields"]
        out = {"id": card["id"], "title": f["title"], "blocks": []}
        if f.get("sub"):
            out["sub"] = f["sub"]
        if f.get("acts"):
            out["acts"] = _acts(f["acts"])
        instead = False
        for note in f.get("notes") or []:  # Said while its source's value fits (T3 not connected), maybe instead.
            value, _ = self._source(note["source"])
            if value is not None and _holds(value, note.get("where")):
                out["blocks"].append({"text": fill(note["text"], value) or note["text"],
                                      "tone": note.get("tone", "hint")})
                if note.get("title"):
                    out["title"] = note["title"]
                instead = instead or bool(note.get("instead"))
        if instead or f["shape"] == "notes":
            return out
        if f["shape"] == "tiles":
            tiles, notes, said = [], [], set()
            for spec in f["tiles"]:
                made, note = self._tiles(spec, f["title"], said)
                tiles += made
                notes += [n for n in note if n not in notes]  # Two tile specs on one source say its reason once.
            if tiles:
                out["blocks"].append({"tiles": tiles[:TILES_MAX]})
            out["blocks"] += notes
            if not tiles and not notes and f.get("empty"):
                out["blocks"].append({"text": f["empty"], "tone": "hint"})
        elif f["shape"] == "logs":
            out["blocks"] += self._logs(card)
        else:
            out["blocks"] += self._rows(f["rows"], f["title"], f.get("empty"), f.get("unread"))
        return out

    def _logs(self, card):
        """The Logs card (Synapse_Overlay monitor.py _logs_card): its Source, Lowest level, Search and Pause as the
        filter applied last (the level back to the card's log_level setting once the owner changes that), then the
        lines, or those on screen when Pause was applied."""
        spec = card["fields"]["logs"]
        w = spec["words"]
        value, why = self._source(spec["source"])
        kept = (self.ui.get("filter") or {}).get(card["id"]) or {}
        default = self.tree.settings(card["id"])["values"].get("log_level") or readers.LEVELS[1]
        names = ["all"] + list((value or {}).get("sources") or [])
        source = kept.get("source") if kept.get("source") in names else "all"
        level = kept["level"] if kept.get("level") in readers.LEVELS and kept.get("default") == default else default
        most = spec["options_max"]
        offered = names[:most] if source in names[:most] else names[:most - 1] + [source]
        controls = {
            "source": {"label": w["source"], "value": source,
                       "options": [{"id": n, "label": w["all"] if n == "all" else n} for n in offered]},
            "level": {"label": w["level"], "value": level, "options": [dict(o) for o in spec["levels"]]},
            "search": {"label": w["search"], "value": kept.get("search", ""), "max": spec["search_max"]},
            "pause": {"label": w["pause"], "value": bool(kept.get("paused"))}}
        out = [{"logs": controls}]
        if len(names) > len(offered):
            out.append({"text": fill(w["more_sources"], {"n": len(names) - len(offered)}) or "", "tone": "hint"})
        frozen = (self.ui.get("frozen") or {}).get(card["id"])
        lines = frozen if kept.get("paused") and frozen is not None else log_lines(
            spec, value, why, source, level, kept.get("search", ""))
        out.append({"code": "\n".join(lines) if lines else w["none"]})
        return out

    def _source(self, source_id):
        """(value, None), (None, why) or (None, None) before its first read."""
        got = self.snapshot.get(source_id)
        if got is None:
            return None, None
        return got.get("value"), got.get("why")

    def _tiles(self, spec, title, said=None):
        value, why = self._source(spec["source"])
        if value is None:
            if spec.get("each"):  # A card of one tile per item: said once, in the card.
                text = self.word("unknown", title=title, why=why) if why else self.word("no_data_card")
                return [], [{"text": text, "tone": "warning" if why else "hint"}]
            label = fill(spec["label"], {}) or UNKNOWN
            if said is not None:  # Specs of one figure by its states (T3 ok or down): one unknown tile for them all.
                if (spec["source"], label) in said:
                    return [], []
                said.add((spec["source"], label))
            return [{"label": label, "value": UNKNOWN, "sub": why or self.word("no_data"),
                     "tone": "warning" if why else "hint"}], []
        made = [_tile(spec, item) for item in _items(spec, value)]
        note = fill(spec.get("note"), value)
        return made, [{"text": note, "tone": "hint"}] if note else []

    def _rows(self, spec, title, empty, unread=None):
        value, why = self._source(spec["source"])
        if value is None:
            text = self.word("unknown", title=title, why=why) if why else unread or self.word("no_data_card")
            return [{"text": text, "tone": "warning" if why else "hint"}]
        rows = []
        for item in _items({**spec, "each": True}, value):
            row = {"label": fill(spec["label"], item) or UNKNOWN}
            sub, state = fill(spec.get("sub"), item), fill(spec.get("state"), item)
            if sub:
                row["sub"] = sub
            if state:
                row["state"] = state
            tone = spec.get("tone") or _tone(spec, item)
            if tone:
                row["tone"] = tone
            acts = _acts([a for a in spec.get("acts", []) if item.get(a["when"]) is True
                          and isinstance(item.get("id"), str)])
            if acts:  # The item's own controls (Synapse_Overlay monitor.py _services_card), said with its id.
                row["acts"], row["key"] = acts, item["id"]
            rows.append(row)
        if not rows:
            return [{"text": fill(empty, value) or empty, "tone": "hint"}] if empty else []
        most = spec.get("max", ROWS_MAX)
        out = [{"rows": rows[:most]}]
        if len(rows) > most:
            out.append({"text": self.word("more", n=len(rows) - most), "tone": "hint"})
        return out


def page(store, view_node, snapshot, now=None, ui=None):
    return Page(store, view_node, snapshot, now, ui).build()


def _allowed(value, allowed):
    """Only the fields a source's agents_read names, and those fields of each of its items."""
    if not isinstance(value, dict):
        return None
    out = {k: value[k] for k in allowed.get("fields") or [] if k in value}
    if allowed.get("item_fields") and isinstance(value.get("items"), list):
        out["items"] = [{k: i[k] for k in allowed["item_fields"] if k in i}
                        for i in value["items"] if isinstance(i, dict)]
    return out


def listing(store, snapshot, failed=None, open_=False, hosts=(), setup=lambda name: None):
    """monitor_get (Synapse_Overlay monitor.py listing): whether the panel is open, when a source was last read (at)
    and why the sampler's last round failed, each source agents may read (its record's agents_read: when it was
    read, those fields of its last value, or why it is unknown; a source not read yet has all three null) and each
    linked host's state as its synapse-host gave it (or null with why) with what its last Set up said. Nothing is
    read here: only what was last read. Never a token, log line, process or thread title."""
    values = {}
    for src in store.nodes("monitor_source"):
        allowed = src["fields"].get("agents_read")
        if not allowed:
            continue
        got = snapshot.get(src["id"]) or {}
        values[src["id"]] = {"at": got.get("at"), "value": _allowed(got.get("value"), allowed), "why": got.get("why")}
    ats = [v["at"] for v in values.values() if v["at"] is not None]
    return {"open": bool(open_), "at": max(ats) if ats else None, "failed": failed[1] if failed else None,
            "values": values,
            "hosts": [{"name": name, "state": status["state"] if status else None,
                       "why": None if status else (str(why) if why else None),
                       "setup": setup(name)} for name, status, why in hosts]}


def placed(store, records):
    """[(card, its tab id, its order)] for every card of the records' tabs, by order then id: a card's card_tab
    setting when it names one of these tabs, else the tab it sits under; its card_order setting, else its own."""
    tree = Tree(store)
    tabs = [t["id"] for t in store.children(records) if t["kind"] == "monitor_tab"]
    out = []
    for tab_id in tabs:
        for card in store.children(tab_id):
            if card["kind"] != "monitor_card":
                continue
            values = tree.settings(card["id"])["values"]
            tab = values.get("card_tab") if values.get("card_tab") in tabs else tab_id
            order = values.get("card_order")
            out.append((card, tab, order if type(order) is int else card["order"]))
    return sorted(out, key=lambda x: (x[2], x[0]["id"]))


class CardsPage:
    """Settings, Monitor, Cards (Synapse_Overlay's monitor-cards rows: shown, tab and order per card), as the settings
    registry's live setting monitor_cards: a line per card, each with its tab, shown and order, which the owner's edit
    writes on the card itself as its card_tab, card_shown and card_order settings (a value the card has anyway is
    left unset). Lines come in the cards' own places (by tab, then order), so a line keeps its place as he edits."""

    def __init__(self, store):
        self.store, self.tree = store, Tree(store)

    def _records(self):
        """The store the stack monitor panel draws from (its monitor_view's records)."""
        views = self.store.nodes("monitor_view")
        return views[0]["fields"]["records"] if views else None

    def _cards(self, records):
        """[(card, its own tab)] in their own places."""
        tabs = [t for t in self.store.children(records) if t["kind"] == "monitor_tab"]
        return [(c, t) for t in tabs for c in self.store.children(t["id"]) if c["kind"] == "monitor_card"]

    def _range(self):
        """card_order's whole-number range, from the monitor_card kind's declaration."""
        decl = self.store.kinds.by_name["monitor_card"]["fields"]["declares_settings"]["card_order"]
        n = next(b for b in decl.get("anyOf", [decl]) if b.get("type") == "integer")
        return n["minimum"], n["maximum"]

    def rows(self, setting):
        f, w = setting["fields"], setting["fields"]["live_words"]
        records = self._records()
        row = {"setting": setting["id"], "label": f["title"], "kind": "items", "items": []}
        if f.get("help"):
            row["help"] = f["help"]
        tabs = [t for t in self.store.children(records) if t["kind"] == "monitor_tab"]
        options = [{"id": t["id"], "label": t["fields"]["label"]} for t in tabs]
        labels = {o["id"]: o["label"] for o in options}
        where = {c["id"]: (tab, order) for c, tab, order in placed(self.store, records)}
        low, high = self._range()
        for card, home in self._cards(records):
            tab, order = where[card["id"]]
            shown = self.tree.settings(card["id"])["values"].get("card_shown", True) is not False
            row["items"].append({
                "label": fill(w["row"], {"card": card["label"], "home": home["fields"]["label"]}) or card["label"],
                "text": fill(w["text"], {"tab": labels.get(tab, tab), "order": order,
                                         "shown": w["shown_on"] if shown else w["shown_off"]}) or "",
                "key": card["id"],
                "fields": [{"name": "tab", "label": w["tab"], "kind": "choice", "value": tab, "options": options},
                           {"name": "shown", "label": w["shown"], "kind": "toggle", "value": shown},
                           {"name": "order", "label": w["order"], "kind": "slider", "value": order,
                            "min": low, "max": high, "step": 1}]})
        if not row["items"]:
            row["help"] = w["none"]
        return [row]

    def apply(self, setting, message):
        """the owner's edit of a card's line: the line at that place with that label, its tab one of the stack
        monitor's tabs, shown on or off and order a whole number in card_order's range."""
        f, w = setting["fields"], setting["fields"]["live_words"]
        lines = self.rows(setting)[0]["items"]
        row, label, fields = message.get("row"), message.get("label"), message.get("fields")
        if message.get("op") != "edit" or type(row) is not int or not 0 <= row < len(lines) \
                or lines[row]["label"] != label:
            raise ValueError(w["list_changed"])
        if not isinstance(fields, dict) or not fields or set(fields) - {"tab", "shown", "order"}:
            raise ValueError(w["fields_only"])
        card_id = lines[row]["key"]
        tabs = [t["id"] for t in self.store.children(self._records()) if t["kind"] == "monitor_tab"]
        low, high = self._range()
        tab, shown, order = fields.get("tab"), fields.get("shown"), fields.get("order")
        if "tab" in fields and tab not in tabs:
            raise ValueError(fill(w["no_tab"], {"tab": str(tab)[:40]}) or w["no_tab"])
        if "shown" in fields and not isinstance(shown, bool):
            raise ValueError(w["not_shown"])
        if "order" in fields and (type(order) is not int or not low <= order <= high):
            raise ValueError(fill(w["bad_order"], {"min": low, "max": high}) or w["bad_order"])
        for _ in range(3):
            card = self.store.get(card_id)
            if card is None:
                raise ValueError(w["list_changed"])
            new = json.loads(json.dumps(card["settings"]))
            if "tab" in fields:
                self._put(new, "card_tab", None if tab == card["parent_id"] else tab)
            if "shown" in fields:
                self._put(new, "card_shown", None if shown else False)
            if "order" in fields:
                self._put(new, "card_order", None if order == card["order"] else order)
            if new == card["settings"]:
                return "saved"
            try:
                self.store.update(card_id, {"settings": new}, card["revision"])
                return "saved"
            except StaleRevision:
                continue
        raise ValueError(w["list_changed"])

    @staticmethod
    def _put(settings, key, value):
        """value set on the card, or the key left unset when value is None (the card's own)."""
        if value is None:
            settings.pop(key, None)
        else:
            settings[key] = value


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
    open), except the sources background() names (the alert rules' that are on, decision monitor-alerts) and the
    ones the status bars on screen read (set_shown, core/bars.py): those are read when due whether or not the panel
    shows, the bars' only while they are on screen. on_change is called after a read changed what the open panel or
    the bars on screen show, and when a round fails or the next succeeds; after(snapshot) after each step that read
    something (the alert rules' check). failed: (wall time, why) the last round failed, until one succeeds."""

    def __init__(self, store, ctx, on_change=lambda: None, clock=time.monotonic, wall=time.time,
                 background=lambda: set(), after=lambda snapshot: None):
        self.store, self.ctx, self.on_change = store, ctx, on_change
        self.background, self.after = background, after
        self.tree = Tree(store)
        self.clock, self.wall = clock, wall
        self.lock = threading.Lock()
        self.values = {}  # source id -> {"at": wall time, "value", "why"}
        self.read_at = {}  # source id -> clock time of its last read
        self.asked = set()  # On-demand sources the owner asked to read: each read once at the next step.
        self.active = False
        self.shown = set()  # The sources the status bars on screen read: read while they show (set_shown).
        self.failed = None  # (wall time, why) the last round failed, until a round succeeds.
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

    def set_shown(self, ids):
        """The sources the status bars on screen read now (bars.sources; none while the bars are not on screen):
        read when due whether or not the panel shows, one newly shown at once."""
        ids = set(ids)
        with self.lock:
            new = ids - self.shown
            for source_id in new:
                self.read_at.pop(source_id, None)
            self.shown = ids
        if new:
            self.wake.set()

    def read_now(self, source_id):
        """An on-demand source read at the next step (the Stray processes card's Check), only while the panel shows.
        Whether it will be read."""
        with self.lock:
            if self.active:
                self.asked.add(source_id)
            on = self.active
        if on:
            self.wake.set()
        return on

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

    def _background(self):
        try:
            return set(self.background())
        except Exception:  # noqa: BLE001 - rules that cannot be read leave nothing read in the background.
            return set()

    def step(self):
        """Read the sources that are due now (while the panel is shut, only the background ones); the seconds until
        the next is due."""
        now, waits, changed, read, moved = self.clock(), [], False, False, set()
        with self.lock:
            on, shown = self.active, set(self.shown)
        kept = None if on else self._background() | shown
        for src in self.sources():
            if kept is not None and src["id"] not in kept:
                continue
            if src["fields"].get("on_demand"):  # Read only when the owner asks (Check), never on the refresh.
                with self.lock:
                    if src["id"] not in self.asked:
                        continue
                    self.asked.discard(src["id"])
                every = None
            else:
                every = self.interval(src["id"])
                last = self.read_at.get(src["id"])
                if last is not None and now - last < every:
                    waits.append(every - (now - last))
                    continue
            f = src["fields"]
            read = True
            value, why = readers.read(f["reader"], self.ctx, f.get("options") or {})
            got = {"at": self.wall(), "value": value, "why": why}
            with self.lock:
                old = self.values.get(src["id"])
                self.values[src["id"]] = got
                self.read_at[src["id"]] = self.clock()
            if old is None or (old["value"], old["why"]) != (value, why):
                changed = True
                moved.add(src["id"])
            if every is not None:
                waits.append(every)
        with self.lock:  # Sources no longer in the records are dropped.
            ids = {s["id"] for s in self.sources()}
            for gone in [k for k in self.values if k not in ids]:
                self.values.pop(gone)
                self.read_at.pop(gone, None)
                changed = True
        if read or kept == set():  # Every rule off with the panel shut: the check still withdraws their alerts.
            try:
                self.after(self.snapshot())
            except Exception:  # noqa: BLE001 - a check that fails never ends the sampler; the next step tries again.
                pass
        if changed and (on or moved & shown):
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
            try:  # With the panel shut and every rule off nothing is read; the rules are looked at again each wait.
                wait, failed = self.step(), None
            except Exception as e:  # noqa: BLE001 - one failed round never ends the sampler; the next tries again.
                wait, failed = FALLBACK_S, (self.wall(), readers.one_line(f"{type(e).__name__}: {e}", 160))
            if (failed is None) != (self.failed is None):  # Said on the strip until a round succeeds (monitor.py).
                self.failed = failed
                self.on_change()
            elif failed is not None:
                self.failed = failed
            self.wake.wait(wait)
            self.wake.clear()
