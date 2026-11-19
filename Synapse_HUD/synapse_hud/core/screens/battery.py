"""A phone's or tablet's battery while it serves something live, and its low and hot alerts, ported from
Synapse_Overlay's screens/battery.py (docs/reference/overlay-buttons/screens.md).

step(serving, values, alerts) reads `dumpsys battery` (adb only: no key event, nothing that wakes the screen) for each
device in serving ({serial: transport}: a page polling from it, or a camera reader on it) whose last reading is
battery_interval seconds old; a device serving nothing is never read, and its reading and alerts go. values are the
screen list's settings (battery_interval, battery_low, battery_low_alert, battery_hot, battery_hot_alert,
battery_clear, battery_words).

Alerts: low (level at or under battery_low and not charging) and hot (temp_c at or over battery_hot) each post one
attention item and withdraw it when it clears (low: charging, or battery_clear.low_points or more over battery_low;
hot: battery_clear.hot_degrees or more under battery_hot, so a reading moving across the line does not post and
withdraw at every read), when its on setting is off, or when the device stops serving. They go through an alerts
seam: post(alert_id, title, text) and withdraw(alert_id). AttentionAlerts posts each as a notify (needs_you) from the
synapse principal and keeps alert -> item in the screen list's battery_alerts, so one built at start first withdraws
any item a stop left open: a restart while still low leaves one open item, not two. LoggedAlerts (each post and
withdraw to the log) stands in where there are no attention items.
"""
from __future__ import annotations

import time

from ..attention import KIND as ITEM_KIND
from ..attention import SYNAPSE, AttentionError
from . import adb as adbm

ALERTS = "battery_alerts"


def fill(text, **values):
    out = str(text)
    for k, v in values.items():
        out = out.replace("{" + k + "}", str(v))
    return out


class LoggedAlerts:
    """The alert seam without attention items: each post and withdraw goes to the log."""

    def __init__(self, emit=print):
        self.emit = emit

    def post(self, alert_id, title, text):
        self.emit({"screens": "battery alert", "id": alert_id, "title": title})

    def withdraw(self, alert_id):
        self.emit({"screens": "battery alert cleared", "id": alert_id})


class AttentionAlerts:
    """The alert seam on the attention items (core/attention.py); screens: screens.Screens (its list keeps
    battery_alerts)."""

    def __init__(self, attention, screens):
        self.attention, self.screens = attention, screens
        for row in self._rows():
            self._close(row["alert_id"], row["item_id"])

    def _rows(self):
        return [dict(r) for r in self.screens._values().get(ALERTS) or []]

    def _limits(self):
        kind = self.screens.store.kinds.by_name.get(ITEM_KIND) or {}
        props = (kind.get("fields", {}).get("schema") or {}).get("properties", {})
        return props.get("title", {}).get("maxLength", 120), props.get("body", {}).get("maxLength", 4000)

    def post(self, alert_id, title, text):
        title_most, body_most = self._limits()
        item = {"kind": "notify", "title": title.strip()[:title_most].strip(), "body": text[:body_most],
                "urgency": "needs_you"}
        item_id = self.attention.post(SYNAPSE, item)["id"]
        self.screens._set(ALERTS, lambda old: [r for r in old if r["alert_id"] != alert_id]
                          + [{"alert_id": alert_id, "item_id": item_id}])

    def withdraw(self, alert_id):
        row = next((r for r in self._rows() if r["alert_id"] == alert_id), None)
        if row is not None:
            self._close(alert_id, row["item_id"])

    def _close(self, alert_id, item_id):
        try:
            self.attention.withdraw(SYNAPSE, item_id)
        except AttentionError:  # the owner dismissed it, or it expired: nothing open to withdraw.
            pass
        self.screens._set(ALERTS, lambda old: [r for r in old if r["alert_id"] != alert_id])


class Battery:
    def __init__(self, adb, names, clock=time.time):
        """names: callable(serial) -> the screen's name, for the alerts' words."""
        self.adb, self.names, self.clock = adb, names, clock
        self.readings = {}  # serial -> {level, charging, temp_c, at}
        self.posted = set()  # alert ids up now

    def step(self, serving, values, alerts):
        now = self.clock()
        for serial in set(self.readings) - set(serving):
            del self.readings[serial]
        for serial, transport in serving.items():
            last = self.readings.get(serial)
            if last is not None and now - last["at"] < values["battery_interval"]:
                continue
            reading = adbm.parse_battery(self.adb.shell(transport, "dumpsys", "battery"))
            if reading is not None:
                self.readings[serial] = {**reading, "at": now}
            elif last is not None:
                last["at"] = now  # Unreadable this time: keep the last reading, try again after the interval.
        self._alerts(values, alerts)

    def _alerts(self, values, alerts):
        want, clear, words = {}, values["battery_clear"], values["battery_words"]
        for serial, r in self.readings.items():
            name, low, hot = self.names(serial), f"battery-low:{serial}", f"battery-hot:{serial}"
            is_low = (r["level"] < values["battery_low"] + clear["low_points"] if low in self.posted
                      else r["level"] <= values["battery_low"])
            is_hot = r["temp_c"] is not None and (
                r["temp_c"] > values["battery_hot"] - clear["hot_degrees"] if hot in self.posted
                else r["temp_c"] >= values["battery_hot"])
            if values["battery_low_alert"] and is_low and not r["charging"]:
                want[low] = (fill(words["low_title"], name=name, level=r["level"]),
                             fill(words["low_body"], name=name, level=r["level"]))
            if values["battery_hot_alert"] and is_hot:
                temp = f"{r['temp_c']:.1f}"
                want[hot] = (fill(words["hot_title"], name=name, temp=temp), fill(words["hot_body"], name=name,
                                                                                    temp=temp))
        for alert_id in sorted(self.posted - set(want)):
            alerts.withdraw(alert_id)
            self.posted.discard(alert_id)
        for alert_id in sorted(set(want) - self.posted):
            alerts.post(alert_id, *want[alert_id])
            self.posted.add(alert_id)

    def withdraw_all(self, alerts):
        for alert_id in sorted(self.posted):
            alerts.withdraw(alert_id)
        self.posted.clear()
