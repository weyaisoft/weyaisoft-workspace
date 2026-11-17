"""The stack monitor's alert rules (decision monitor-alerts), ported from Synapse_Overlay's monitor.py (rules, _alerts,
_adopt, _claim, _alert_lines; docs/reference/overlay-buttons/stack-monitor.md). No window code.

A rule is a monitor_alert record in store.monitor: a figure of one monitor_source's last value, for each thing the
source lists (or the value itself), compared with a threshold. The owner's rows in the monitor_alerts setting switch a
rule off or change its threshold and urgency; a rule with no row keeps its record's defaults.

check() runs after each sampler step, whether or not the panel shows: the sampler reads the sources of the rules that
are on (background()) in the background, and every other source only while the panel shows (decision
stack-monitor-panel). A rule that holds for a thing posts one notify item as Synapse through the attention store, so
it reaches the bell as any item does; it is withdrawn when the condition clears, the thing goes or the rule is switched
off. A figure that is unknown (its source failed, or the thing's own figure is unknown) changes nothing. An item
the owner dismissed stays closed until its condition clears and holds again. Items still open from before a restart are
taken back by their titles, each matched to its thing at the first check that reads that rule's figure; one whose thing
is gone, or whose rule is off, is withdrawn then.

The words (an item's title and body, the rules' signs and urgencies) are the options of the monitor_source whose
reader is synapse.alerts; an item's limits are the attention_item kind's.
"""
from __future__ import annotations

import threading

from . import attention as attention_mod
from .monitor import _holds, _number, fill
from .readers import one_line
from .tree import Tree

KIND = "monitor_alert"
SYNAPSE = attention_mod.SYNAPSE  # Alerts are Synapse's own attention items (Synapse_Overlay monitor.py PRINCIPAL).
COMPARE = {"lt": lambda v, t: v < t, "le": lambda v, t: v <= t, "gt": lambda v, t: v > t, "ge": lambda v, t: v >= t}
READER = "synapse.alerts"


def _figure(value):
    """A figure as a number: true counts as 1, false as 0; anything else not a number is unknown (None)."""
    if isinstance(value, bool):
        return int(value)
    return _number(value)


class Alerts:
    def __init__(self, store, attention, log=lambda line: None):
        self.store, self.attention, self.log = store, attention, log
        self.tree = Tree(store)
        self.lock = threading.Lock()
        self.incidents = {}  # (rule id, thing) -> the open item's id
        self.names = {}  # (rule id, thing) -> the thing's name when its item was posted
        self.adopted = None  # item id -> (rule id, title): open from before a restart (None: not looked at yet)

    # What the rules are.

    def words(self):
        src = next((s for s in self.store.nodes("monitor_source") if s["fields"].get("reader") == READER), None)
        return ((src or {}).get("fields", {}).get("options") or {}).get("alert_words") or {}

    def _limits(self):
        kind = self.store.kinds.by_name.get(attention_mod.KIND) or {}
        props = (kind.get("fields", {}).get("schema") or {}).get("properties", {})
        return props.get("title", {}).get("maxLength", 120), props.get("body", {}).get("maxLength", 4000)

    def all_rules(self):
        return sorted(self.store.nodes(KIND), key=lambda n: (n["order"], n["id"]))

    def rules(self):
        """The rules switched on, each its record's fields with the owner's row (threshold, urgency) laid over them."""
        records = self.all_rules()
        if not records:
            return []
        try:
            rows = self.tree.settings(records[0]["id"])["values"].get("monitor_alerts") or []
        except Exception:  # noqa: BLE001 - settings that cannot be read leave every rule at its defaults.
            rows = []
        by_rule = {r.get("rule"): r for r in rows if isinstance(r, dict)}
        out = []
        for rec in records:
            row = by_rule.get(rec["id"], {})
            if row.get("on", True):
                f = rec["fields"]
                out.append({**f, "id": rec["id"], "threshold": row.get("threshold", f["threshold"]),
                            "urgency": row.get("urgency", f["urgency"])})
        return out

    def background(self):
        """The sources the rules that are on read: the sampler reads these whether or not the panel shows."""
        if self.attention is None:
            return set()
        return {r["source"] for r in self.rules()}

    # Checking.

    def _title(self, rule, name):
        most = self._limits()[0]
        text = fill(self.words().get("title", "{rule}: {entity}"), {"rule": rule["title"], "entity": name})
        return one_line(text or rule["title"], most) or rule["title"][:most]

    def _figures(self, rule, snapshot):
        """{thing: (figure or None, its name)} from the rule's source's last value, or None when the rule's figure is
        unknown (its source not read yet, failed, or not in the shape the rule reads)."""
        got = snapshot.get(rule["source"]) or {}
        value = got.get("value")
        if not isinstance(value, dict) or not _holds(value, rule.get("where")):
            return None
        if not rule.get("each"):
            name = rule.get("entity") or rule["title"]
            return {name: (_figure(value.get(rule["value"])), name)}
        out = {}
        for item in value.get("items") or []:
            if not isinstance(item, dict) or not _holds(item, rule.get("item_where")):
                continue
            key = item.get(rule.get("key") or "name")
            if not isinstance(key, (str, int)) or isinstance(key, bool):
                continue
            key = str(key)
            name = item.get(rule.get("label") or rule.get("key") or "name")
            name = str(name) if isinstance(name, (str, int)) and str(name) else key
            unknown = rule.get("unknown_when") and _holds(item, rule["unknown_when"])
            figure = None if unknown else _figure(item.get(rule["value"]))
            if key in out and out[key][0] is not None and figure is None:
                continue  # A thing listed twice (a provider on two threads): a known figure wins.
            out[key] = (figure, name)
        return out

    def _adopt(self):
        """Synapse's alert items still open from before a restart, kept by their rule and title until _claim matches
        each to its thing (Synapse_Overlay monitor.py _adopt)."""
        self.adopted = {}
        records = self.all_rules()
        for node in self.attention.open_items():
            if node["owner"] != SYNAPSE:
                continue
            title = node["fields"].get("title", "")
            for rec in records:
                if title.startswith(self._title(rec["fields"], "")):
                    self.adopted[node["id"][len(attention_mod.PREFIX):]] = (rec["id"], title)
                    break

    def _claim(self, rule, figures):
        for thing, (_, name) in figures.items() if self.adopted else ():
            key = (rule["id"], thing)
            if key in self.incidents:
                continue
            title = self._title(rule, name)
            found = next((i for i, (rid, t) in self.adopted.items() if rid == rule["id"] and t == title), None)
            if found is not None:
                del self.adopted[found]
                self.incidents[key], self.names[key] = found, name

    def check(self, snapshot):
        """Each rule that is on, against the sampler's last values: a new incident posts one item, a cleared one (or
        one whose thing or rule went) is withdrawn; an unknown figure leaves its incidents be. Whether the open alerts
        changed."""
        if self.attention is None:
            return False
        with self.lock:
            if self.adopted is None:
                self._adopt()
            before = (dict(self.incidents), dict(self.adopted))
            active, unread = {}, set()
            for rule in self.rules():
                figures = self._figures(rule, snapshot)
                if figures is None:
                    active.update({k: None for k in self.incidents if k[0] == rule["id"]})
                    unread.add(rule["id"])
                    continue
                self._claim(rule, figures)
                for thing, (figure, name) in figures.items():
                    key = (rule["id"], thing)
                    if figure is None:  # Unknown, never cleared: an open incident stays open.
                        if key in self.incidents:
                            active[key] = None
                    elif COMPARE[rule["comparison"]](figure, rule["threshold"]):
                        active[key] = (rule, figure, name)
            withdraw = [self.incidents.pop(k) for k in [k for k in self.incidents if k not in active]]
            for key in [k for k in self.names if k not in self.incidents]:
                del self.names[key]
            for item_id in [i for i, (rid, _) in self.adopted.items() if rid not in unread]:
                del self.adopted[item_id]  # Its thing is gone, or its rule is switched off.
                withdraw.append(item_id)
            for item_id in withdraw:
                try:
                    self.attention.withdraw(SYNAPSE, item_id)
                except attention_mod.AttentionError:
                    pass  # the owner dismissed it, or it expired.
            for key, found in active.items():
                if key in self.incidents or found is None:
                    continue
                rule, figure, name = found
                item = self._post(rule, figure, name)
                if item is not None:
                    self.incidents[key], self.names[key] = item, name
            return before != (self.incidents, self.adopted)

    def _post(self, rule, figure, name):
        w, (_, body_most) = self.words(), self._limits()
        unit = f" {rule['unit']}" if rule["unit"] else ""
        body = fill(w.get("body", "{rule}: {entity}"),
                    {"rule": rule["title"], "entity": name, "value": figure, "unit": unit, "threshold": rule["threshold"],
                     "sign": (w.get("signs") or {}).get(rule["comparison"], rule["comparison"]), "clears": rule["clears"]})
        try:
            item = self.attention.post(SYNAPSE, {"kind": "notify", "title": self._title(rule, name),
                                                 "body": (body or rule["title"])[:body_most],
                                                 "urgency": rule["urgency"]})
        except Exception as e:  # noqa: BLE001 - tried again at the next check; the sampler never stops for it.
            self.log(f"alert {rule['id']}: not posted ({type(e).__name__})")
            return None
        return item["id"]

    # What the panel shows (the synapse.alerts and synapse.alert_rules readers).

    def open_alerts(self):
        """Each open alert as {title (its rule's), about (the thing)}; ones from before a restart say so."""
        w = self.words()
        with self.lock:
            titles = {r["id"]: r["fields"]["title"] for r in self.all_rules()}
            out = [{"title": titles.get(rule, rule), "about": self.names.get((rule, thing), thing)}
                   for rule, thing in self.incidents]
            out += [{"title": titles.get(rid, title), "about": w.get("restarted", "")}
                    for rid, title in (self.adopted or {}).values()]
        return out

    def active_rules(self):
        """Each rule that is on: {title, urgency (its word), limit (\"<sign> <threshold> <unit>\")}."""
        w = self.words()
        out = []
        for rule in self.rules():
            unit = f" {rule['unit']}" if rule["unit"] else ""
            limit = fill(w.get("limit", "{sign} {threshold}{unit}"),
                         {"sign": (w.get("signs") or {}).get(rule["comparison"], rule["comparison"]),
                          "threshold": rule["threshold"], "unit": unit})
            out.append({"title": rule["title"], "urgency": (w.get("urgency") or {}).get(rule["urgency"],
                                                                                          rule["urgency"]),
                        "limit": limit or ""})
        return out
