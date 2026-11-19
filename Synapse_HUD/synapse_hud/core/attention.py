"""Attention items (REQ-0017) and what the bell and the attention panel read of them (REQ-0018, REQ-0019), ported from
Synapse_Overlay's attention.py (docs/reference/overlay-buttons/bell.md). No window code.

An item is a record of the attention_item kind in the sealed store.attention: one thing an agent needs the owner to see
(notify), decide (ask) or review (review). Synapse gives its id; its owner is the principal whose token posted it (the
"from"); agents never see the store, and the item kind has no generic tools, so the attention tools are the only way
an agent reaches an item, and only its own. The limits and fixed words are the store's settings (attention_limits,
attention_words, declared by the item kind); the owner's own (default expiry, closing FYIs, how long media is kept, quiet
hours) are the settings window's Attention group (store.settings).

- post: a new item, checked against the tool's input schema (data) and here against the limits: an expiry in the
  future and at most expires_max_days ahead (default_expiry hours when none), media decoded and checked by type (an
  image must start as a PNG, JPEG or WebP does, a mock must be UTF-8), media_max_bytes in all, kept as asset records
  under the item (files named by their content, never by a path a caller gives). The thread the caller's identity
  claims (providers.py) is kept with it, with the token it was posted with, so the owner's answer goes back there.
- get (waiting up to wait_max_s while it is open), list (the caller's newest list_max) and withdraw (an open item
  closes withdrawn; nothing is sent). No tool answers, dismisses or expires an item.
- the owner answers only in the attention panel, by his real click (the window host checks it): answer() for an ask's
  choice or a review's Approve or Reject (a comment needed to reject), dismiss() for a notify. An answered ask or
  review with a thread queues its answer line there (listeners: the providers); one that expires queues the expired
  line; a notify or a withdrawn item sends nothing.
- sweep(): items past their expiry end expired; with fyi_auto_dismiss above 0 an open FYI older than that is dismissed
  (a notify, surface auto) or expires (an ask or review); media goes media_kept_days after an item closes.
- escalate() (Synapse_Overlay's escalation, issue 335): an open needs_you or urgent item older than escalate_after
  minutes (0: never) is sent once to the screen escalation_route names while it is paired over Tailscale (during quiet
  hours only an urgent one): notices() gives Synapse Screen there {id, from, title, urgency}, never the body or media,
  and notices_taken() marks them sent once it has shown them (core/screens/remote.py).
- seen: the panel records when it first showed an item (mark_seen); the bell's come-back timer waits only for unseen
  ones, and only unseen open items light the PC's alerts (alerting, lighting/plan.py).
- show() (attention_show, Synapse_Overlay attention.show): the poster of an open ask or review, or of any open item that
  needs the owner or is urgent, calls him to it while his agents_call switch is on. bell moves the bell's dock to one of
  the layout in use's bell_places (bell_placement: one gap in from that edge or corner), on a named monitor if given;
  open brings up the attention panel on the item, unless he has it open on another one (busy). The calls are kept
  oldest first; the newest standing one with a place has the bell (call), and when its item closes the one before takes
  over. The bell goes home when the item is no longer open, when the owner opens the bell (bell_pressed), when the switch
  goes off, or when the layout in use has no such place (called). A place the owner gave the bell himself wins
  (kept_by_owner: its dock's own place differs from the one the layout in use plans for it, or, on another monitor,
  the layout keeps one of his there), and the reply says kept_by_owner. The refusals are attention_call_words. The
  window host reads bell_at() to place the bell and take_open_on() as the panel opens; the panel's selection is ui.

Where it differs from the overlay (a HUD decision, not a copy): an ask that asks for a grant (grant_for) is the HUD's
own permission ask on the trusted ask surface, so attention items carry no grant_for. The answer line is the
overlay's ("[Synapse] item ID: CHOICE", attention_words).
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import re
import secrets
import threading
import time
import unicodedata
from datetime import datetime, timezone

from .permissions import OWNER
from .settings import Registry
from .store import NotFound, StaleRevision
from .tree import Tree

STORE = "store.attention"
KIND = "attention_item"
PREFIX = "attention."
SYNAPSE = "synapse"  # Synapse's own items: the stack monitor's alerts (core/alerts.py; Synapse_Overlay's PRINCIPAL).
ITEM_ID = re.compile(r"^[0-9a-f]{16}$")
STATUSES = ("open", "answered", "withdrawn", "expired")
URGENCY_ORDER = {"urgent": 0, "needs_you": 1, "fyi": 2}
DAY_S = 86_400
IMAGES = ("image/png", "image/jpeg", "image/webp")
BIDI_CONTROLS = frozenset("‪‫‬‭‮⁦⁧⁨⁩")


class AttentionError(ValueError):
    """A request refused, in plain words."""


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def flat(text):
    """One line: control characters and bidi embeddings, overrides and isolates dropped, every run of white space one
    space (Synapse_Overlay attention._flat)."""
    return " ".join("".join(c for c in str(text) if c.isspace() or not (
        unicodedata.category(c) == "Cc" or c in BIDI_CONTROLS)).split())


def looks_like(kind, data):
    if kind == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if kind == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if kind == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


def quiet(spec, now):
    """Whether now (the PC's local time, UK time on the owner's PC) is inside quiet hours "HH:MM-HH:MM" ("" for none)."""
    if not spec:
        return False
    (sh, sm), (eh, em) = (map(int, part.split(":")) for part in spec.split("-"))
    start, end = sh * 60 + sm, eh * 60 + em
    local = datetime.fromtimestamp(now)
    minute = local.hour * 60 + local.minute
    if start == end:
        return False
    return start <= minute < end if start < end else (minute >= start or minute < end)


def bell_off(now, latest, unseen, hide_after_min, back_every_min):
    """Whether the bell's timers hide its dock now (Synapse_Overlay autohide.bell_off): hide_after_min after the latest
    notification (created at latest); while one is unseen it comes back every back_every_min for hide_after_min. 0 is
    never for each."""
    if not hide_after_min or latest is None:
        return False
    age, shown, gone = now - latest, hide_after_min * 60, back_every_min * 60
    if age < shown:
        return False
    if not (back_every_min and unseen):
        return True
    return age % (shown + gone) >= shown


def alerting(store):
    """The open items the panel has not shown, for the PC's lights (lighting/plan.alert): [{"kind", "urgency",
    "created"}] (Synapse_Overlay attention.alerting). seen_at is kept on the item, so it outlasts a restart; an item no
    longer open drops out."""
    return [{"kind": n["fields"]["kind"], "urgency": n["fields"]["urgency"], "created": n["fields"]["created_at"]}
            for n in store.children(STORE) if n["kind"] == KIND and n["fields"]["status"] == "open"
            and n["fields"].get("seen_at") is None]


def panel_of(store):
    """(attention list id, its panel dock id, the bell: the button whose behaviour opens that dock) or None."""
    tree = Tree(store)
    buttons = store.nodes("button")
    for n in sorted(store.nodes("attention_list"), key=lambda n: n["id"]):
        try:
            panel = tree.path(n["id"])[0]["id"]
        except (NotFound, KeyError):
            continue
        for b in sorted(buttons, key=lambda b: b["id"]):
            ref = b["fields"].get("behaviour")
            beh = store.get(ref) if ref else None
            if beh and beh["kind"] == "behaviour" and beh["fields"].get("capability") == "open" \
                    and (beh["fields"].get("inputs") or {}).get("target") == panel:
                return n["id"], panel, b["id"]
    return None


def bell_placement(place, grid, monitor=None):
    """The bell dock's placement at an agent's place (Synapse_Overlay layout.bell_at): anchored at that edge, corner or
    the centre, one grid gap in (centred on the other axis). On the top or bottom edge, where the layout grid's group
    sits in grid.corner (the control dock and the parts always shown beside it), it goes in the row past the group's
    first, so it never covers them; in the group's own corner it lines up with the group. grid: the dock's grid setting
    (cell, frame, gap, inset, corner); monitor: the one it goes on (None: the dock's own)."""
    gap = grid.get("gap", 0)
    dx = dy = gap
    corner = grid.get("corner", "")
    edge = place.split("_")[0]
    if edge in ("top", "bottom") and corner.startswith(edge):
        dy = max(dy, grid.get("inset", 0) + grid.get("cell", 0) + grid.get("frame", 0) + gap)
        if corner == place:
            dx = max(dx, grid.get("inset", 0))
    out = {"anchor": place,
           "offset_x": 0 if place in ("top", "bottom", "centre") else -dx if place.endswith("right") else dx,
           "offset_y": 0 if place in ("left", "right", "centre") else -dy if place.startswith("bottom") else dy}
    if monitor:
        out["monitor"] = monitor
    return out


def agent_name(caller):
    return caller.partition(":")[2] or caller


class Attention:
    def __init__(self, store, clock=time.time):
        self.store, self.clock = store, clock
        self.tree = Tree(store)
        self.secret = secrets.token_bytes(32)  # This run's: a mock's address is no good after a restart.
        self.port = None  # The tool server's, which serves each HTML mock as its own page (attention_pages.py).
        self.registry = Registry(store)
        self.changed = threading.Condition()
        self.listeners = []  # Called with (item record, line) for each answer line to queue (the providers).
        self.sweep_lock = threading.Lock()
        # attention_show (show): the calls, oldest first, {id, poster, place (None: the bell stays), monitor, kept};
        # the item the panel opens on next (open_on); the panel's selection and notice per attention list id (ui, the
        # window host's); the view the panel opens in (panel_view, Tools sets it); and a callable giving this PC's
        # monitors, [{name, primary}] (monitors, the window host sets it).
        self.calls = []
        self.open_on = None
        self.ui = {}
        self.panel_view = None
        self.monitors = None
        self.call_lock = threading.RLock()
        store.listeners.append(self._wake)

    def _wake(self):
        with self.changed:
            self.changed.notify_all()

    # Settings.

    def limits(self):
        return self.tree.settings(STORE)["values"]["attention_limits"]

    def words(self):
        return self.tree.settings(STORE)["values"]["attention_words"]

    def look(self):
        return self.registry.look()

    def call_words(self):
        return self.tree.settings(STORE)["values"]["attention_call_words"]

    # Reading.

    def items(self, status=None):
        out = [n for n in self.store.children(STORE) if n["kind"] == KIND]
        if status is not None:
            out = [n for n in out if n["fields"]["status"] == status]
        return sorted(out, key=lambda n: (n["fields"]["created_at"], n["id"]))

    def open_items(self):
        return self.items("open")

    def item(self, item_id):
        node = self.store.get(PREFIX + item_id) if isinstance(item_id, str) and ITEM_ID.match(item_id) else None
        return node if node is not None and node["kind"] == KIND else None

    def needs(self):
        """Whether an open item needs the owner (needs_you or urgent)."""
        return any(n["fields"]["urgency"] != "fyi" for n in self.open_items())

    def media(self, node):
        """The item's media as {media_id, type, data} in its order, while it is kept."""
        out = []
        for m in node["fields"].get("media") or []:
            a = self.store.get(f"{node['id']}.media.{m['media_id']}")
            if a is None:
                continue
            try:
                out.append({"media_id": m["media_id"], "type": m["type"],
                            "data": self.store.file_path(a["fields"]["source"]["file"]).read_bytes()})
            except OSError:
                continue
        return out

    # An HTML mock as its own page (core/attention_pages.py, on the tool server).

    def mock_key(self, item_id, index):
        """This run's key for an item's mock: an HMAC of the item id and the media index under this run's secret."""
        return hmac.new(self.secret, f"{item_id}:{index}".encode("ascii"), hashlib.sha256).hexdigest()

    def mock_src(self, item_id, index):
        """Where the dock page frames the item's mock (the tool server's own port), or None before it is up."""
        if self.port is None:
            return None
        return (f"http://127.0.0.1:{self.port}/attention/mock?i={item_id}&m={index}"
                f"&k={self.mock_key(item_id, index)}")

    def mock_page(self, item_id, index):
        """The mock's HTML while its item is open, else None: its address dies when the item closes."""
        node = self.item(item_id)
        if node is None or node["fields"]["status"] != "open":
            return None
        media = self.media(node)
        if not 0 <= index < len(media) or media[index]["type"] != "text/html":
            return None
        return media[index]["data"]

    # The tools (the caller's own items only).

    def post(self, caller, args, reply=None, token=None):
        """A new item from caller: {id, status, expires_at}. reply: {provider, target, title} the caller's identity
        claims, kept with the token (its SHA-256) it was posted with."""
        if not (caller in (OWNER, SYNAPSE) or caller.startswith(("agent:", "provider:"))):
            raise AttentionError(f"{caller} may not post attention items")
        limits, now = self.limits(), self.clock()
        expires = self._expiry(args.get("expires_at"), now, limits)
        media, total = [], 0
        for n, m in enumerate(args.get("media") or []):
            try:
                data = base64.b64decode(m["data"], validate=True)
            except (binascii.Error, ValueError):
                raise AttentionError(f"media[{n}]: data is not base64") from None
            total += len(data)
            if total > limits["media_max_bytes"]:
                raise AttentionError(f"media: more than {limits['media_max_bytes']} bytes in all")
            if not looks_like(m["type"], data):
                raise AttentionError(f"media[{n}]: the data is not {m['type']}")
            media.append((m["type"], data))
        item_id = secrets.token_hex(8)
        node_id = PREFIX + item_id
        fields = {k: args[k] for k in ("kind", "title", "body", "choices", "allow_text") if k in args}
        stored = [{"media_id": secrets.token_hex(4), "type": kind, "bytes": len(data)} for kind, data in media]
        fields.update(urgency=args.get("urgency", "needs_you"), status="open", created_at=now, expires_at=expires,
                      closed_at=None, seen_at=None, answer=None, media=stored, reply=reply, token_sha256=token,
                      delivery=None)
        files = [self.store.add_file(data) for _, data in media]  # Named by content; an unused one goes at the next start.
        with self.store.tx():
            self.store.create({"id": node_id, "parent_id": STORE, "kind": KIND, "label": args["title"][:200],
                               "description": f"An attention item from {agent_name(caller)}.", "order": 0,
                               "owner": caller, "lifetime": None, "fields": fields, "settings": {}, "permissions": []})
            for m, sha in zip(stored, files):
                self.store.create({"id": f"{node_id}.media.{m['media_id']}", "parent_id": node_id, "kind": "asset",
                                   "label": m["media_id"], "description": f"Media {m['media_id']} of item {item_id}.",
                                   "order": 0, "owner": caller, "lifetime": None,
                                   "fields": {"asset_type": "attention_media",
                                              "source": {"file": sha, "media_type": m["type"]}},
                                   "settings": {}, "permissions": []})
        return {"id": item_id, "status": "open", "expires_at": iso(expires)}

    def _expiry(self, given, now, limits):
        if given is None:
            return now + self.look()["default_expiry"] * 3600
        try:
            at = datetime.fromisoformat(given.replace("Z", "+00:00")).timestamp()
        except ValueError:
            raise AttentionError("expires_at: not a date and time") from None
        if at <= now:
            raise AttentionError("expires_at: already past")
        if at > now + limits["expires_max_days"] * DAY_S:
            raise AttentionError(f"expires_at: more than {limits['expires_max_days']} days ahead")
        return at

    def _own(self, caller, item_id, open_only=False):
        if not isinstance(item_id, str) or not ITEM_ID.match(item_id):
            raise AttentionError("id is 16 lower-case hex digits")
        node = self.item(item_id)
        if node is None or node["owner"] != caller or (open_only and node["fields"]["status"] != "open"):
            raise AttentionError(f"no {'open ' if open_only else ''}item {item_id} of yours")
        return node

    def get(self, caller, item_id, wait_s=0):
        """One of the caller's items with its answer, waiting up to wait_s while it is open."""
        self._own(caller, item_id)
        deadline = time.monotonic() + wait_s
        while True:
            self.sweep()
            node = self._own(caller, item_id)
            left = deadline - time.monotonic()
            if node["fields"]["status"] != "open" or left <= 0:
                return self.view(node)
            with self.changed:
                self.changed.wait(min(left, 1.0))

    def list(self, caller, status=None):
        self.sweep()
        mine = [n for n in self.items(status) if n["owner"] == caller]
        mine.sort(key=lambda n: (n["fields"]["created_at"], n["id"]), reverse=True)
        return {"items": [self.view(n) for n in mine[:self.limits()["list_max"]]]}

    def withdraw(self, caller, item_id):
        node = self._own(caller, item_id, open_only=True)
        if not self._close(node, "withdrawn"):
            raise AttentionError(f"no open item {item_id} of yours")
        return {"id": item_id, "status": "withdrawn"}

    # attention_show: an agent calls the owner to its own item.

    def show(self, caller, item_id, bell=None, monitor=None, open=False):  # noqa: A002 - the tool's own name.
        """bell: one of the layout in use's bell_places; monitor: where (None: where the bell is); open: bring up the
        attention panel on the item. {id, bell (the place or kept_by_owner), panel (open or busy)}."""
        w = self.call_words()
        if bell is None and not open:
            raise AttentionError(w["nothing"])
        if not self.look().get("agents_call"):
            raise AttentionError(w["off"])
        places = self.places()
        if bell is not None and bell not in places:
            raise AttentionError(w["places"].replace("{places}", ", ".join(places)) if places else w["no_places"])
        if monitor is not None:
            monitor = next((m["name"] for m in self._monitors() if m["name"].lower() == monitor.lower()),
                           None) or self._no_monitor(w, monitor)
        node = self._own(caller, item_id, open_only=True)
        if node["fields"]["kind"] == "notify" and node["fields"]["urgency"] == "fyi":
            raise AttentionError(w["fyi"])
        out = {"id": item_id}
        with self.call_lock:
            kept = bell is not None and self.kept_by_owner(monitor)
            mine = next((c for c in self.calls if c["id"] == item_id), None)
            if bell is not None:
                out["bell"] = "kept_by_owner" if kept else bell  # A place the owner gave the bell himself wins.
                if mine is not None:
                    self.calls.remove(mine)
                self.calls.append({"id": item_id, "poster": caller, "place": None if kept else bell,
                                   "monitor": monitor, "kept": kept})
            elif mine is not None:  # open only: the bell stays where this item's call put it.
                mine["monitor"] = mine["monitor"] if monitor is None else monitor
            elif monitor is not None:  # open only, on a named monitor: the panel comes up there.
                self.calls.append({"id": item_id, "poster": caller, "place": None, "monitor": monitor, "kept": False})
            opening = self._open_panel(item_id, w) if open else None
            if open:
                out["panel"] = "busy" if opening is None else "open"
        if opening is not None:  # Outside the lock: the view's listeners take the window host's.
            self.panel_view.open(*opening)
        self._wake()
        return out

    def _monitors(self):
        return self.monitors() if self.monitors else []

    @staticmethod
    def _no_monitor(w, monitor):
        raise AttentionError(w["no_monitor"].replace("{monitor}", str(monitor)[:80]))

    def _open_panel(self, item_id, w):
        """(panel dock id, bell id) to open the panel beside, the item chosen in it or to be (open_on); None: busy."""
        found = panel_of(self.store)
        if found is None or self.panel_view is None:
            raise AttentionError(w["no_panel"])
        list_id, panel, bell = found
        ui = self.ui.setdefault(list_id, {"selected": None, "notice": None})
        if self.panel_view.is_open(panel):
            if ui["selected"] not in (None, item_id):
                return None  # the owner is reading another item: this one is listed for him.
            ui.update(selected=item_id, notice=None)
        else:
            self.open_on = item_id  # The window host opens it on this item (take_open_on).
        return panel, bell

    def places(self):
        """Where an agent may put the bell in the layout in use (its bell_places), [] for none."""
        from .layouts import in_use
        layout, _ = in_use(self.store)
        return list(((layout or {}).get("fields") or {}).get("bell_places") or [])

    @property
    def call(self):
        """The call that has the bell: the newest standing one with a place, or kept by the owner's own place for the
        bell; None: the bell is at home."""
        return next((c for c in reversed(self.calls) if c["place"] is not None or c.get("kept")), None)

    def called(self):
        """The call that has the bell, after dropping those that no longer stand: their item is no longer open, the
        switch is off, or the layout in use has no such place."""
        with self.call_lock:
            if self.calls:
                on, places = self.look().get("agents_call"), self.places()
                open_ids = {n["id"][len(PREFIX):] for n in self.open_items()}
                self.calls = [c for c in self.calls if on and c["id"] in open_ids
                              and (c["place"] is None or c["place"] in places)]
            return self.call

    def bell_at(self):
        """(place, monitor or None) where the window host draws the bell's dock now, or None: at home."""
        with self.call_lock:
            call = self.called()
            if call is None or call["place"] is None or self.kept_by_owner(call["monitor"]):
                return None
            return call["place"], call["monitor"]

    def call_key(self):
        """What of the calls changes where the bell goes (the window host draws again when it changes)."""
        with self.call_lock:
            return self.bell_at(), self.open_on

    def bell_pressed(self, opening):
        """the owner pressed the bell (opening: its panel was shut, so it opens): the bell goes home, every call dropped,
        and a bell an agent moved opens on the item it was called with."""
        with self.call_lock:
            call = self.called()
            if opening and call is not None:
                self.open_on = call["id"]
            elif not opening:
                self.open_on = None
            self.calls = []

    def take_open_on(self):
        """The item the panel opens on as it opens (an agent's open, or the bell it moved), once; else None."""
        with self.call_lock:
            item_id, self.open_on = self.open_on, None
        return item_id

    def kept_by_owner(self, monitor=None):
        """Whether the owner gave the bell's dock a place himself on the monitor a call draws it on: on its own screen,
        its own place differs from the one the layout in use plans for it; on another, the layout keeps one of his
        there (its frames). A dock naming no monitor is on the primary, and its frames there are kept under "primary", so
        a call naming the primary by its device name is on that screen either way."""
        from . import layouts
        found = panel_of(self.store)
        layout, _ = layouts.in_use(self.store)
        if found is None or layout is None:
            return False
        try:
            dock_id = self.tree.path(found[2])[0]["id"]
        except (NotFound, KeyError):
            return False
        node = self.store.get(dock_id)
        screen = layouts.screen(self.tree.settings(dock_id)["values"])
        on = {monitor.lower() if monitor else screen}
        if any(m["primary"] and m["name"].lower() in on for m in self._monitors()):
            on.add(layouts.PRIMARY)  # The primary by its device name is also the screen frames keep as "primary".
        f = layout["fields"]
        if screen not in on:
            return any(((f.get("frames") or {}).get(name) or {}).get(dock_id) for name in on)
        plan = layouts.planned(f.get("docks") or {}, dock_id)
        now = layouts.place_of(node["settings"]).get("placement")
        if plan is None or now is None:
            return False
        want = dict(plan.get("placement") or {})
        want.pop("monitor", None)
        return now != want

    def view(self, node):
        """An item as the tools return it: plain data and media ids (never the token it was posted with)."""
        f = node["fields"]
        out = {"id": node["id"][len(PREFIX):], "kind": f["kind"], "from": agent_name(node["owner"]),
               "status": f["status"], "title": f["title"], "urgency": f["urgency"],
               **{k: f[k] for k in ("body", "choices", "allow_text") if k in f},
               "expires_at": iso(f["expires_at"]), "created_at": iso(f["created_at"]),
               "media": [] if f.get("media_gone") else [dict(m) for m in f.get("media") or []]}
        if f.get("media_gone"):
            out["media_deleted"] = True
        if f.get("closed_at") is not None:
            out["closed_at"] = iso(f["closed_at"])
        if f.get("answer"):
            a = f["answer"]
            out["answer"] = {"choice": a["choice"], "text": a["text"], "answered_at": iso(a["answered_at"]),
                             "surface": a["surface"]}
        if f.get("reply"):
            out["reply_title"] = f["reply"].get("title")
        if f.get("delivery"):
            d = f["delivery"]
            out["delivery"] = {"state": d["state"], **({"at": iso(d["at"])} if "at" in d else {}),
                               **({"why": d["why"]} if "why" in d else {})}
        return out

    # the owner, in the attention panel (the window host calls these after his real click).

    def answer(self, item_id, n, comment="", surface="panel", device=None):
        """the owner's choice n on an ask or review: ("answered", choice), ("refused", the panel's words) or ("gone",
        None) when it is no longer open. surface phone, device its serial: answered from a screen paired as Away from
        home (issue 335), every check the same."""
        node, words = self.item(item_id), self.words()
        if node is None or node["fields"]["status"] != "open":
            return "gone", None
        f = node["fields"]
        if f["kind"] == "notify":
            return "refused", "only a notify is dismissed; answer this one"
        decide = f["kind"] == "review"
        choices = words["decide"] if decide else f.get("choices") or []
        if not isinstance(n, int) or isinstance(n, bool) or not 0 <= n < len(choices):
            return "refused", "that choice is not on this item"
        text = comment if isinstance(comment, str) else ""
        if len(text) > self.limits()["text_answer_max"]:
            return "refused", f"a comment is at most {self.limits()['text_answer_max']} characters"
        if text.strip() and not decide and not f.get("allow_text"):
            return "refused", "this ask takes no comment"
        if decide and n == 1 and not flat(text):  # Reject needs a comment (REQ-0017).
            return "refused", words["reject_needs_comment"]
        choice = choices[n]
        if not self._close(node, "answered", {"choice": choice, "text": text.strip(), "answered_at": self.clock(),
                                              "surface": surface, **({"device": device} if device else {})}):
            return "gone", None
        return "answered", choice

    def dismiss(self, item_id, surface="panel", device=None):
        node = self.item(item_id)
        if node is None or node["fields"]["status"] != "open":
            return "gone", None
        if node["fields"]["kind"] != "notify":
            return "refused", "only a notify is dismissed; answer this one"
        if not self._close(node, "answered", {"choice": self.words()["dismissed"], "text": "",
                                              "answered_at": self.clock(), "surface": surface,
                                              **({"device": device} if device else {})}):
            return "gone", None
        return "answered", self.words()["dismissed"]

    def mark_seen(self, item_ids):
        """The panel showed these items: each unseen one is seen from now (it no longer brings the bell back)."""
        now = self.clock()
        for item_id in item_ids:
            for _ in range(3):
                node = self.item(item_id)
                if node is None or node["fields"].get("seen_at") is not None:
                    break
                try:
                    self.store.update(node["id"], {"fields": {**node["fields"], "seen_at": now}}, node["revision"])
                    break
                except StaleRevision:
                    continue

    # Closing, and the answer line.

    def _close(self, node, status, answer=None):
        """Close an open item (answered, withdrawn or expired) once; False when it was no longer open. An answered ask
        or review with a thread, or one that expired, queues its line (never a notify or a withdrawn item)."""
        for _ in range(3):
            node = self.store.get(node["id"])
            if node is None or node["fields"]["status"] != "open":
                return False
            f = dict(node["fields"])
            f.update(status=status, closed_at=self.clock(), answer=answer)
            line = self._line(node, status, answer)
            if line is not None:
                f["delivery"] = {"state": "pending", "line": line}  # Kept, so a restart still sends it (resend).
            try:
                done = self.store.update(node["id"], {"fields": f}, node["revision"])
            except StaleRevision:
                continue
            if line is not None:
                for listener in list(self.listeners):
                    listener(done, line)
            return True
        return False

    def resend(self):
        """At start (service build), after the listeners are set: each line still pending is queued again, as the
        overlay's delivery worker picks up the rows that still hold one; one whose send timed out asks first."""
        for node in self.items():
            d = node["fields"].get("delivery") or {}
            if d.get("state") == "pending" and d.get("line"):
                for listener in list(self.listeners):
                    listener(node, d["line"], unsure=bool(d.get("unsure")))

    def _line(self, node, status, answer):
        f, words = node["fields"], self.words()
        if not f.get("reply") or f["kind"] == "notify" or status not in ("answered", "expired"):
            return None
        fill = {"id": node["id"][len(PREFIX):], "agent": agent_name(node["owner"])}
        if status == "expired":
            return words["expired_line"].format(**fill)
        line = words["line"].format(**fill, choice=flat(answer["choice"]))
        if flat(answer["text"]):
            line += words["comment"].format(comment=flat(answer["text"]))
        return line

    def delivered(self, item_id, state, why=None):
        """The providers' outcome for an item's line: sent, failed or dropped; unsure (a send timed out) stays pending,
        marked so whether it arrived is asked first, after a restart too (held stays pending as it is)."""
        for _ in range(3):
            node = self.item(item_id)
            if node is None:
                return
            old = node["fields"].get("delivery") or {}
            if state == "unsure":
                if old.get("state") != "pending" or old.get("unsure"):
                    return
                d = {**old, "unsure": True}
            else:
                d = {"state": state, "at": self.clock(), **({"why": str(why)[:300]} if why else {})}
            try:
                self.store.update(node["id"], {"fields": {**node["fields"], "delivery": d}}, node["revision"])
                return
            except StaleRevision:
                continue

    # Time.

    def sweep(self):
        """Expiry, closing FYIs after fyi_auto_dismiss, and media gone media_kept_days after an item closed."""
        if not self.sweep_lock.acquire(blocking=False):
            return  # Another thread is sweeping now.
        try:
            now, look = self.clock(), self.look()
            auto = look["fyi_auto_dismiss"]
            for node in self.open_items():
                f = node["fields"]
                if f["expires_at"] <= now:
                    self._close(node, "expired")
                elif auto > 0 and f["urgency"] == "fyi" and f["created_at"] <= now - auto:
                    if f["kind"] == "notify":
                        self._close(node, "answered", {"choice": self.words()["dismissed"], "text": "",
                                                       "answered_at": now, "surface": "auto"})
                    else:
                        self._close(node, "expired")
            kept = look["media_kept_days"] * DAY_S
            for node in self.items():
                f = node["fields"]
                if f["status"] == "open" or f.get("media_gone") or not f.get("media") or f["closed_at"] > now - kept:
                    continue
                with self.store.tx():
                    for child in self.store.children(node["id"]):
                        self.store.delete(child["id"], child["revision"])
                    current = self.store.get(node["id"])
                    self.store.update(node["id"], {"fields": {**current["fields"], "media_gone": True}},
                                      current["revision"])
        except (NotFound, StaleRevision):
            pass  # Changed meanwhile: the next sweep looks again.
        finally:
            self.sweep_lock.release()

    # Send to phone (Synapse_Overlay attention._escalate; issue 335).

    def escalate(self, paired=lambda serial: False, now=None):
        """Each open needs_you or urgent item older than escalate_after minutes (above 0) is sent once to the screen
        escalation_route names, while that screen is paired (paired(serial)); during quiet hours only an urgent one. An
        item skipped for quiet hours or an unpaired route stays due. Returns the ids sent this time."""
        now = self.clock() if now is None else now
        look = self.look()
        after, route = look.get("escalate_after", 0), look.get("escalation_route", "")
        if after <= 0 or not route or not paired(route):
            return []
        hush = quiet(look.get("quiet_hours", ""), now)
        sent = []
        for node in self.open_items():
            for _ in range(3):
                f = node["fields"]
                if (f["status"] != "open" or f.get("escalated") or f["urgency"] == "fyi"
                        or (hush and f["urgency"] != "urgent") or f["created_at"] > now - after * 60):
                    break
                try:
                    self.store.update(node["id"], {"fields": {**f, "escalated": {"at": now, "to": route,
                                                                                  "state": "pending"}}},
                                      node["revision"])
                    sent.append(node["id"][len(PREFIX):])
                    break
                except StaleRevision:
                    node = self.store.get(node["id"])
                    if node is None:
                        break
        return sent

    def notices(self, serial):
        """What Synapse Screen on serial is told of the items sent to it and not yet taken: {id, from, title, urgency}
        for each open one, oldest first. Never the body or media."""
        return [{"id": n["id"][len(PREFIX):], "from": agent_name(n["owner"]), "title": flat(n["fields"]["title"]),
                 "urgency": n["fields"]["urgency"]}
                for n in self.open_items()
                if (n["fields"].get("escalated") or {}).get("to") == serial
                and n["fields"]["escalated"]["state"] == "pending"]

    def notices_taken(self, serial, ids):
        """Synapse Screen on serial has shown these: they are sent. Returns how many changed."""
        done = 0
        for item_id in ids if isinstance(ids, list) else []:
            for _ in range(3):
                node = self.item(item_id)
                e = (node["fields"].get("escalated") or {}) if node else {}
                if e.get("to") != serial or e.get("state") != "pending":
                    break
                try:
                    self.store.update(node["id"], {"fields": {**node["fields"], "escalated": {**e, "state": "sent"}}},
                                      node["revision"])
                    done += 1
                    break
                except StaleRevision:
                    continue
        return done

    def bell(self, now=None):
        """What the bell shows now: {count, loud (open needs_you and urgent ids), urgent, quiet, latest (created of the
        newest item, any status), unseen (an open one not yet shown)}."""
        now = self.clock() if now is None else now
        everything = self.items()
        open_ = [n for n in everything if n["fields"]["status"] == "open"]
        return {"count": len(open_),
                "loud": {n["id"] for n in open_ if n["fields"]["urgency"] != "fyi"},
                "urgent": any(n["fields"]["urgency"] == "urgent" for n in open_),
                "needs_you": any(n["fields"]["urgency"] == "needs_you" for n in open_),
                "quiet": quiet(self.look().get("quiet_hours", ""), now),
                "latest": max((n["fields"]["created_at"] for n in everything), default=None),
                "unseen": any(n["fields"].get("seen_at") is None for n in open_)}

    def timers_off(self, now=None):
        """Whether the bell's timers hide its dock now (bell_hide_after, bell_back_every)."""
        now = self.clock() if now is None else now
        look, b = self.look(), self.bell(now)
        return bell_off(now, b["latest"], b["unseen"], look["bell_hide_after"], look["bell_back_every"])


def panel_order(nodes):
    """Open items as the panel lists them: urgent, needs_you, fyi, then oldest first."""
    return sorted(nodes, key=lambda n: (URGENCY_ORDER[n["fields"]["urgency"]], n["fields"]["created_at"], n["id"]))

