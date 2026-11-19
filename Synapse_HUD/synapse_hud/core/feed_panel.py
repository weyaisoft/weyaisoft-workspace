"""The PC's feed panel (docs/reference/overlay-buttons/feed.md, The PC feed panel), ported from Synapse_Overlay
feed.py's FeedPanel. The dock config.feed's panel names (hud.feed, show when opened) opens beside its dock when an
entry is first routed to the PC and is drawn again on each change while open; the owner's x closes it until the next new
entry routed to the PC. Its body (feed_view nodes naming config.feed) takes the window host's values: the io_pc_layout's
panes, each a section of rows, newest first, at most limits.rows_most per pane. A row is the entry's summary when it is
longer than its view's summary_over and has one, else its text (limits.line_most characters); under it sender, kind
and local time, and the question it answers; a partial entry is marked live. It has no buttons. Every word and limit is
config.feed's."""
from __future__ import annotations

from datetime import datetime

from . import feed_views
from .feed import PC


def _clip(text, most):
    text = " ".join(str(text or "").split())
    return text if len(text) <= most else text[:most - 1] + "…"


def _clock(posted):
    try:
        return datetime.fromisoformat(posted.replace("Z", "+00:00")).astimezone().strftime("%H:%M")
    except (AttributeError, ValueError):
        return ""


def row(e, view, cfg):
    """One entry as a row of the panel (Synapse_Overlay feed.py _row)."""
    limits, words = cfg["limits"], cfg["words"]
    long = 0 < view["summary_over"] < e["chars"]
    text = e["summary"] if long and e["summary"] else e["text"]
    sub = " · ".join(x for x in (e["from"], e["kind"].capitalize(), _clock(e["posted"])) if x)
    if e.get("question"):
        sub += feed_views.fill(words["panel_answers"], question=e["question"]["text"])
    out = {"id": e["id"], "label": _clip(text, limits["line_most"]) or e["kind"],
           "sub": _clip(sub, limits["note_most"])}
    if e.get("partial"):
        out["state"] = words["panel_live"]
    return out


class FeedPanel:
    """view: behaviours.View (the panel opens and closes in it); feed: the Feed; redraw: called when what it shows may
    have changed."""

    def __init__(self, store, view, feed, redraw=lambda: None):
        self.store, self.view, self.feed, self.redraw = store, view, feed, redraw
        self.opened = False  # Opened here and not closed since: a close while so is the owner's x.
        feed.on_place.append(self.placed)
        view.listeners.append(self._view_changed)

    def _cfg(self):
        return feed_views.config(self.store)

    def values(self):
        """{feed_view node id: {sub, panes: [{label, rows, empty}]}} for the panel's body while it is open."""
        cfg = self._cfg()
        if cfg is None or not self.view.is_open(cfg["panel"]["dock"]):
            return {}
        shown = self.feed.pc_view()
        most = cfg["limits"]["rows_most"]
        panes = [{"label": p["view"]["label"], "empty": cfg["words"]["panel_empty"],
                  "rows": [row(e, p["view"], cfg) for e in reversed(p["entries"][-most:])]} for p in shown["panes"]]
        body = {"sub": shown.get("label") or shown.get("note") or "", "panes": panes}
        return {n["id"]: body for n in self.store.nodes("feed_view") if n["fields"].get("config") == feed_views.CONFIG}

    def placed(self, targets, new):
        """The Feed placed or changed an entry on targets: a new one routed to the PC opens the panel."""
        cfg = self._cfg()
        if cfg is None or PC not in targets:
            return
        if new and not self.opened:
            self.opened = True
            self.view.open(cfg["panel"]["dock"], cfg["panel"]["beside"])
        self.redraw()

    def _view_changed(self, view, raised):
        """The panel closed while open and nothing here closed it: the owner's x, until the next new entry."""
        cfg = self._cfg()
        if cfg is not None and self.opened and not view.is_open(cfg["panel"]["dock"]):
            self.opened = False
