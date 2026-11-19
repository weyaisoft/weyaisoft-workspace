"""The stack monitor's status bars (REQ-0024), ported from Synapse_Overlay's synapse_overlay/monitor/monitor.py (bars,
_bars, _readouts, _host_blocks, _bar) and monitor.json (items, bar_readouts, bars, host_bar).

Records, never code, in store.monitor:
- monitor_readout: a readout a bar may show (T3, Agents, CPU, RAM, VRAM per graphics card, the bell, and the ones a
  bar draws besides: refresh failed, a host's name and state, why a host did not answer): its label, its value box's
  width in characters, and per place it is read from (pc: a monitor_source's last value; host: a linked host's
  synapse-host answer) its value's path, format, tips and tone rules. FORMATS says how each format is drawn.
- monitor_bar: this PC's strip (of pc: its readouts, shown while the monitor_strip setting, Strip shows, leaves each
  on) and the bar made for every linked hosts row (of host: the same readouts as that host's synapse-host last
  answered, or unknown with the reason). They stack in one dock (hud.bars), this PC's strip nearest its corner.

page() is what the dock draws, from the sampler's last values (core/monitor.py Sampler): the bars read nothing
themselves. sources() names the sources the bars shown now read, which the window host hands the sampler while the
bars' dock is on screen, so those sources are read only while the strip shows (decision monitor-alerts: every other
source reads only while something showing it is on screen).
"""
from __future__ import annotations

import string

from . import readers
from .monitor import fill
from .tree import Tree

KINDS = ("monitor_bars", "monitor_bar", "monitor_readout")
SAMPLER = "sampler"  # A pc block's source naming the sampler's own state ({failed: why its last round failed}).
_EMPTY = "\0"  # An empty field while a tip is formatted: it takes one of the spaces around it away.


def clip(text, limit):
    text = str(text)
    return text if len(text) <= limit else text[:limit - 1] + "…"


class _Tip(string.Formatter):
    """str.format over plain field names only (no attribute or index lookups): monitor.py _Tip."""

    def get_field(self, field_name, args, kwargs):
        return kwargs[field_name], field_name


def tip_text(tip, fields, unknown):
    """A record's tip (a template, the first of a list whose fields all have a value, or one/other by the count n)
    with its fields filled; an empty field takes one space with it. A template no field set fits never stops a bar
    being drawn: the next is tried, and with none left the tip is the readout's label and value (monitor.py
    tip_text)."""
    if isinstance(tip, dict):
        tip = tip["one"] if fields.get("n") == 1 else tip["other"]
    values = {k: _EMPTY if v == "" else v for k, v in fields.items()}
    for template in [tip] if isinstance(tip, str) else tip:
        try:
            text = _Tip().vformat(template, (), values)
        except (KeyError, ValueError, TypeError, IndexError):
            continue
        return text.replace(f" {_EMPTY} ", " ").replace(_EMPTY, "")
    said = [str(fields[k]) for k in ("label", "value") if fields.get(k) not in (None, "")]
    return ": ".join(said) or unknown


def _number(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _word(value, raw, src, limits):
    word = str(value).split(" ")[0]
    return [{"text": src.get("words", {}).get(word, word), "word": word, "fields": {"value": value, "word": word}}]


def _percent(value, raw, src, limits):
    n = _number(value)
    if n is None:
        return []
    pct = f"{n:.0f}%"
    return [{"text": pct, "progress": n / 100, "fields": {"value": pct, "pct": pct}}]


def _share(value, raw, src, limits):
    used, total = (value.get("used_mb"), value.get("total_mb")) if isinstance(value, dict) else (None, None)
    if used is None or not total:
        return []
    pct = f"{used / total * 100:.0f}%"
    return [{"text": pct, "progress": used / total,
             "fields": {"value": pct, "pct": pct, "used_gb": used / 1024, "total_gb": total / 1024}}]


def _card(g):
    """(used GB, total GB, share) of a graphics card as this PC's GPUs source gives it (used_mb, total_gb, used_pct)
    or a synapse-host gives it (used_mb, total_mb); None when it is the integrated one or its use is unknown."""
    if not isinstance(g, dict) or g.get("integrated") or g.get("used_mb") is None:
        return None
    total_gb = g["total_mb"] / 1024 if g.get("total_mb") else g.get("total_gb")
    if not total_gb:
        return None
    used_gb = g["used_mb"] / 1024
    return used_gb, total_gb, min(1.0, used_gb / total_gb)


def _cards(value, raw, src, limits):
    found = [(g, c) for g, c in ((g, _card(g)) for g in value) if c] if isinstance(value, list) else []
    out = []
    for g, (used_gb, total_gb, share) in found:
        short = str(g.get("name") or "")
        for word in src.get("drop", ()):
            short = short.replace(word, "")
        out.append({"text": f"{share * 100:.0f}%", "progress": share,
                    "label": clip(short.strip() or g.get("name"), limits["label"]) if len(found) > 1 else None,
                    "fields": {"name": g.get("name"), "used_gb": used_gb, "total_gb": total_gb}})
    return out


def _clause(value, raw, src, limits):
    return [{"text": str(value).rsplit(": ", 1)[-1].split(" (", 1)[0].strip() or value, "fields": {"value": value}}]


# Each format: (value, its raw fields, the block, the limits) -> the readouts it gives, [] when it cannot be read.
FORMATS = {
    "word": _word,
    "present": lambda value, raw, src, limits: [{"text": src["text"], "fields": {}}],
    "count": lambda value, raw, src, limits: [{"text": str(value), "number": _number(value), "fields": {"n": value}}],
    "count_plus": lambda value, raw, src, limits: [{"text": str(value) + (
        f"+{raw['queued']}" if raw.get("queued") not in (None, 0, "0", "") else ""), "fields": {"running": value}}],
    "percent": _percent,
    "share": _share,
    "cards": _cards,
    "clause": _clause,
}


def tone(rules, known, unreachable=False, missing=None, word=None, number=None):
    """The tone of the first rule that holds (monitor.py tone), or None."""
    for r in rules:
        w = r["when"]
        if (w == "unknown" and not known) or (w == "known" and known) or (w == "unreachable" and unreachable) or (
                w == "reported" and missing in r.get("parts", ())) or (
                w == "word" and known and word in r.get("words", ())) or (
                w == "above" and known and number is not None and number > r["value"]):
            return r["tone"]
    return None


def _walk(node, path):
    for part in path.split("."):
        node = node.get(part) if isinstance(node, dict) else None
        if node is None:
            return None, part
    return node, None


class Bars:
    """The bars of a monitor_bars node from its records and the sampler's last values (snapshot: {source id: {at,
    value, why}}); failed: why the sampler's last round failed, or None."""

    def __init__(self, store, view_node, snapshot=None, failed=None):
        self.store, self.tree = store, Tree(store)
        f = view_node["fields"]
        self.words, self.limits, self.records = f["words"], f["limits"], f["records"]
        self.snapshot, self.failed = snapshot or {}, failed
        kids = self.store.children(self.records)
        self.readouts = {n["id"]: n for n in kids if n["kind"] == "monitor_readout"}
        self.bar_records = [n for n in kids if n["kind"] == "monitor_bar"]

    # Which bars show ----------------------------------------------------------------------------------------------
    def _rows(self, bar):
        """The linked hosts' names, in their rows' order, from the setting the bar names (its target and path)."""
        setting = self.store.get(bar["fields"].get("rows") or "")
        if setting is None or setting["kind"] != "setting" or "target" not in setting["fields"]:
            return []
        f = setting["fields"]
        if self.store.get(f["target"]) is None:
            return []
        rows = self.tree.settings(f["target"])["values"].get(f["path"]) or []
        return [r["name"] for r in rows if isinstance(r, dict) and isinstance(r.get("name"), str)]

    def shown(self):
        """[(bar record, its readout ids, the host or None)] for each bar shown now, in the order they stack: this
        PC's strip while Strip shows leaves one of its readouts on, then one per linked hosts row (monitor.py _bars)."""
        strip = self.tree.settings(self.records)["values"].get("monitor_strip") or {}
        out = []
        for bar in self.bar_records:
            f = bar["fields"]
            items = [i for i in f["items"] if i in self.readouts]
            if f["of"] == "pc":
                items = [i for i in items if strip.get(self.readouts[i]["fields"].get("key"), True) is not False]
                if items:
                    out.append((bar, items, None))
            else:
                out += [(bar, items, host) for host in self._rows(bar)]
        return out

    def sources(self):
        """The monitor sources the bars shown now read: each shown readout's on this PC's strip, and the linked hosts'
        answers while a host has a bar."""
        out = set()
        for bar, items, host in self.shown():
            if host is not None:
                if bar["fields"].get("hosts"):
                    out.add(bar["fields"]["hosts"])
                continue
            for i in items:
                src = (self.readouts[i]["fields"].get("pc") or {}).get("source")
                if src and src != SAMPLER:
                    out.add(src)
        return out

    # Reading one readout ------------------------------------------------------------------------------------------
    def _readout(self, label, text, slot, tip, progress=None, tone_=None):
        """A bar readout: its value box is slot characters wide whatever the value, so the bar keeps its size as
        numbers change; tip says it in full on hover (monitor.py _readout)."""
        b = {"label": label, "text": clip(text, slot), "slot": slot, "tip": clip(tip, self.limits["tip"])}
        if progress is not None:
            b["progress"] = min(1.0, max(0.0, round(progress, 3)))
        if tone_:
            b["tone"] = tone_
        return b

    def _readouts(self, rec, place, get, label, ctx, unreachable=False):
        """One readout record read from place (pc or host) through get (path -> (value, why it would be unknown, the
        part synapse-host gave its own reason for leaving out)): one readout, or one per graphics card for cards;
        unknown with the reason when there is no value (monitor.py _readouts)."""
        f = rec["fields"]
        src, slot, unknown = f[place], f["slot"], self.words["unknown"]
        value, why, missing = get(src["value"])
        raw = {k: get(x["from"])[0] for k, x in src.get("fields", {}).items()}
        fields = {**ctx, "label": label, "why": why}
        for k, x in src.get("fields", {}).items():
            v = raw[k]
            v = x.get("default") if v is None or v == "" else readers.duration(v) if x.get("as") == "duration" else v
            if v is not None:
                fields[k] = v
        read = [] if value is None or value == "" else FORMATS[src["format"]](value, raw, src, self.limits)
        if not read:
            return [self._readout(label, unknown, slot, tip_text(src["unknown_tip"], fields, unknown),
                                  tone_=tone(src["tones"], False, unreachable, missing))]
        return [self._readout(r.get("label") or label, r["text"], slot,
                              tip_text(src["tip"], {**fields, **r["fields"]}, unknown),
                              r.get("progress") if src.get("progress") else None,
                              tone(src["tones"], True, unreachable, None, r.get("word"), r.get("number")))
                for r in read]

    @staticmethod
    def _label(rec, name):
        """Its bar's name where its record says names_bar, else its own label (monitor.py _label)."""
        f = rec["fields"]
        return (name or f.get("label")) if f.get("names_bar") else f.get("label")

    def _pc_get(self, src):
        """get for a this-PC block: a path in its source's last value, or in the sampler's own state."""
        no_data = self.words["no_data"]
        if src.get("source") == SAMPLER:
            value, why = {"failed": self.failed}, None
        else:
            got = self.snapshot.get(src.get("source"))
            value, why = (got.get("value"), got.get("why")) if got else (None, None)
            if value is not None and not isinstance(value, dict):
                value, why = None, why or self.words["no_data"]
            if value is not None and not all(value.get(k) == v for k, v in (src.get("known") or {}).items()):
                spec = src.get("why") or {}
                template = (spec.get("words") or {}).get(str(value.get(spec.get("from"))))
                value, why = None, fill(template, value)

        def get(path):
            if value is None:
                return None, why or no_data, None
            return _walk(value, path)[0], why or no_data, None
        return get

    # A bar --------------------------------------------------------------------------------------------------------
    def _host_blocks(self, bar, host, items):
        """A linked host's bar from what its synapse-host last answered: its name and state where named (never
        healthy unless synapse-host answered ok), then each readout; a host that did not answer says why in its last
        readout. A part synapse-host left out is unknown with its own reason, else the bar's missing words for that
        part (monitor.py _host_blocks)."""
        f = bar["fields"]
        got = (self.snapshot.get(f.get("hosts")) or {}).get("value") or {}
        entry = next((h for h in got.get("items") or [] if h.get("name") == host), None)
        status, why = (entry.get("status"), entry.get("why")) if entry is not None else (None, self.words["no_data"])
        why = readers.one_line(str(why or self.words["no_reason"]), self.limits["why"])
        res = (status or {}).get("resources") or {}
        whys = res.get("why") or {}

        def reason(part):
            words = f["missing"]["parts"].get(part, f["missing"]["other"])
            return whys.get(part) or tip_text(words, {"host": host, "version": status.get("version") or ""}, "")

        def get_for(where):
            def get(path):
                if where == "reason":
                    return why, why, None
                if status is None:
                    return None, why, None
                node, gone = _walk(status if where == "status" else res, path)
                if gone is not None:
                    return None, reason(gone), gone if gone in whys else None
                return node, reason(path.rsplit(".", 1)[-1]), None
            return get

        ctx, unreachable = {"host": host}, status is None
        out = []
        head = self.readouts.get(f.get("host") or "")
        if f.get("named") and head is not None and "host" in head["fields"]:
            out += self._readouts(head, "host", get_for(head["fields"]["host"].get("in", "resources")),
                                  clip(host, self.limits["label"]), ctx, unreachable)
        name = (f.get("names") or {}).get(host) or host
        for i in items:
            rec = self.readouts[i]
            if "host" in rec["fields"]:
                out += self._readouts(rec, "host", get_for(rec["fields"]["host"].get("in", "resources")),
                                      self._label(rec, name), ctx, unreachable)
        tail = self.readouts.get(f.get("why") or "")
        if status is None and tail is not None and "host" in tail["fields"]:
            out += self._readouts(tail, "host", get_for(tail["fields"]["host"].get("in", "reason")),
                                  tail["fields"].get("label"), ctx, unreachable)
        return out

    def _pc_blocks(self, bar, items):
        f = bar["fields"]
        out = []
        for i in items:
            rec = self.readouts[i]
            if "pc" in rec["fields"]:
                out += self._readouts(rec, "pc", self._pc_get(rec["fields"]["pc"]), self._label(rec, f.get("name")), {})
        failed = self.readouts.get(f.get("failed") or "")
        if self.failed and failed is not None and "pc" in failed["fields"]:
            out[:0] = self._readouts(failed, "pc", self._pc_get(failed["fields"]["pc"]), failed["fields"].get("label"),
                                     {})
        return out

    def page(self):
        bars = []
        for bar, items, host in self.shown():
            blocks = self._pc_blocks(bar, items) if host is None else self._host_blocks(bar, host, items)
            out = {"id": bar["id"] if host is None else f"{bar['id']}:{host}", "readouts": blocks}
            if host is not None:
                out["host"] = host
            bars.append(out)
        return {"label": self.words["bars"], "bars": bars}


def page(store, view_node, snapshot, failed=None):
    return Bars(store, view_node, snapshot, failed).page()


def sources(store, view_node):
    return Bars(store, view_node).sources()


def shown(store, view_node):
    return bool(Bars(store, view_node).shown())
