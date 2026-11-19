"""The screens service, ported from Synapse_Overlay's screens/screens.py (docs/reference/overlay-buttons/screens.md):
phones, tablets and TVs found over adb show the parts the owner turns on for them.

The list (the screens setting on the screen list node, kind screen_list, as the overlay's screens setting): one row per
screen, labelled by its name: its serial, which parts it shows as tabs, its Full screen, its text size, its tilt and a
camera frame rate. A screen found for the first time gets its row
once (text size 150% for a tablet, 100% otherwise, tilt 0, fps 30, nothing shown) and the known list (screens_known,
the overlay's store tables screens and screen_ids) remembers it, so a row the owner removes is not added again; a screen
found that already has a row is remembered too. Each screen's android_id is kept there, so another device giving its
serial is refused even while it is away.

The Screens panel (lines(), set_switch(): the overlay's control.py _screens and its click): one card per row with a
switch for each of the list node's switches, less those the screen does not have (a TV: Full screen, fields_off).

Tunnels (adb reverse, discovery.tunnel): only a screen that shows something (a part turned on, or an overlay panel
wanted over it) gets one, made before its page or a panel is opened; a screen that has shown nothing never reaches this
PC.

Opening a page: a screen is given its page (`am start` VIEW with the page's URL, through the tunnel to localhost) only
when it shows a part, is not polling the page now and is awake (it is never woken). That happens once when it has
never had the page, and once each time the owner turns on a part it did not show. A screen whose browser was given the
page, or has had it (page_shown, set at the am start or at its first poll), is never given another tab by a restart.

The page's token is an HMAC of the serial under a key sealed with DPAPI, so it is the same across restarts and names
one screen. state() carries only what the parts turned on show, and act() checks each tap against them when it arrives:
Theme (or Deck) puts a theme in use for everything; A- and A+ change the screen's own text size; Approvals only shows
what waits (answered on the PC); Capture shows the active mode and enabled captures, with controls on the PC.
The read-only Feed shows routed entries. Explanation reads the current routed quiz result. The voice_stop action
stops speech (REQ-0044).
pages.py serves them over the tool server's loopback port; screens reach it only through adb reverse.

adb is the pinned platform-tools in runtime/tools (scripts/get_screen_tools.py fetches and checks it). Without it the
service finds nothing, says so once in the log, and looks for it again each minute; it never downloads by itself.

Synapse Screen (app.py): a screen with no browser shows its page in Synapse_Overlay's app, installed when the screen
first needs it, under the same opening rules. Overlay panels (overlay() and overlay_off(): the camera on a TV) are drawn
only by the app at the corner the screen's row names (else its schema's default, bottom right), drawn again when that
corner changes, the screen comes back, the app's process changes or its overlay permission went; one no longer wanted is
removed, as is every panel when the service stops; panels an earlier run left are removed when the screen is first seen
in a run.

Full screen: a phone's or tablet's row has a Full screen switch; a TV has none, since its page is always full screen.
The switch puts the page in Synapse Screen, which hides the status and navigation bars when told, and keeps what it was
last told. Each change is sent once, when the screen is there, shows a part, is awake, and the app is ready; every later
opening carries the switch's value (a TV's: on).

Battery (battery.py): each phone or tablet serving something live (its page polling, or a camera reading from it) has
its battery read over adb every battery_interval seconds, never waking it, and posts its low and hot alerts as
attention items from synapse (alerts: battery.AttentionAlerts, set by the service build; LoggedAlerts without one),
withdrawn when they clear or when the service stops.

The camera (cameras/cameras.py): a phone or tablet whose row shows the camera has a Camera tab with the picked camera
(camera(serial, token) gives what it shows); a TV shows it as an overlay panel instead.

Lock order: Screens.lock, then the store's.
"""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets as pysecrets
import threading
import time
from pathlib import Path

from ..capabilities import CapabilityError
from ..feed import FeedError, fingerprint, screen_target
from ..permissions import OWNER
from ..store import StaleRevision
from ..themes import theme_in_use, use_theme
from ..tree import Tree
from . import adb as adbm
from .battery import Battery, LoggedAlerts
from .app import CORNERS, PANEL, SIZE_DP, ScreenApp, page_url
from .discovery import Discovery
from .quiz import PAIR_FIELDS, QuizError, explanation_of, hst_of

SHOW = ("show_deck", "show_capture", "show_theme", "show_approvals", "show_feed", "show_camera")
TABS = (*[field.removeprefix("show_") for field in SHOW[:-1]], "explanation")
KEY_SECRET = "screen-pages/key"
SERIAL = re.compile(r"[A-Za-z0-9._-]{1,64}")
TOKEN = re.compile(r"[0-9a-f]{64}")
STEP_S = 1  # The loop's step: screens_timing's least interval.
REMOTE = "remote"  # The row's Away from home switch (issue 335).
ATTENTION_MAX = 20  # The Attention view's items, as the Approvals tab's asks.


def tabs_of(row, kind=None):
    """The tabs a screen's row gives it; the camera is a tab on any screen but a TV (a TV shows it as a panel); a
    screen Away from home has the Attention view (issue 335)."""
    tabs = [t for t in TABS if row and row.get(f"show_{t}")]
    tabs = tabs + ["camera"] if row and row.get("show_camera") and kind != "tv" else tabs
    return tabs + ["attention"] if row and row.get(REMOTE) else tabs


def fill(text, **values):
    out = str(text)
    for k, v in values.items():
        out = out.replace("{" + k + "}", str(v))
    return out


class ScreenError(ValueError):
    """A screens change refused, in words the owner reads on the panel ("Not done: ...") or an agent gets back."""


class Refused(Exception):
    """A tap the page may not make: (HTTP status, reason)."""

    def __init__(self, status, reason):
        super().__init__(reason)
        self.status = status


class KnownIds:
    """discovery's ids, kept in the known list: each screen's android_id across restarts."""

    def __init__(self, screens):
        self.screens = screens

    def get(self, serial):
        return (self.screens.known().get(serial) or {}).get("android_id")

    def set(self, serial, android_id):
        self.screens.remember(serial, android_id=android_id)


class Screens:
    """store; permissions (the asks the Approvals tab shows); tools: runtime/tools (platform-tools, Synapse Screen);
    secrets: settings.Secrets (the page key); port: the tool server's. adb, clock, local_ips and probe: stand-ins for
    tests."""

    def __init__(self, store, permissions, tools, secrets, port=None, emit=lambda line: None, adb=None,
                 clock=time.time, local_ips=adbm.own_ips, probe=adbm.port_open):
        self.store, self.permissions, self.tree = store, permissions, Tree(store)
        self.tools, self.secrets, self.port, self.emit, self.clock = Path(tools), secrets, port, emit, clock
        self.local_ips, self.probe = local_ips, probe
        self.lock = threading.RLock()
        self.boot = int(time.time() * 1000)
        self.state_seq = 0
        self.key = None  # The page key, read or made at the first token (sealed for this Windows user).
        self.listeners = []  # Called when the screens found, the list or a screen's state changes.
        self.serving = {}  # serial -> transport of live services besides pages (a camera reader)
        self.polls = {}  # serial -> when its page last asked for its state
        self.opened = set()  # Serials given the page in this run.
        self.asleep = {}  # serial -> when it was last found asleep while waiting for its first page
        self.placed = set()  # Serials the owner turned a part on for since the last step.
        self.adb = self.discovery = self.app = self.battery = None
        self.alerts = None  # The battery alerts' seam (battery.AttentionAlerts); None: LoggedAlerts.
        self.attention = None  # core/attention.Attention: the Attention view's items (issue 335).
        self.remote_host = lambda: None  # This PC's tailnet "address:port" now (remote.RemoteServer.host), or None.
        self.remote_done = set()  # (serial, host) paired this run: a screen is given a new token once a run.
        self.remote_retry = {}  # serial -> when a pairing the app did not take is tried again
        self.remote_said = None
        rows = self._rows()
        self.held = {r["serial"]: set(self._tabs(r)) for r in rows}
        self.feed = self.modes = None
        self.quiz_results = None  # Services, for the routed result read.
        self.quiz_controls = None
        self.quiz_page_due = None
        self.quiz_page_bound = None
        self.camera = None  # cameras.Cameras.screen_view(serial, token)
        self.voice = None  # The speech queue (core/voice/speech.py): the Feed's Stop stops all speech.
        self.panel_closed = set()  # (serial, panel) the owner closed with its x, until the screen's camera setting changes
        self.camera_shown = {r["serial"]: bool(r.get("show_camera")) for r in rows}
        self.full_on = {r["serial"]: bool(r.get("full_screen")) for r in rows}
        self.full_due = set()  # Serials whose Full screen switch changed and is not yet sent
        self.refused = set()  # Serials whose row could not be added (said once).
        self.recorded = set()  # Serials with a row that the known list holds (checked once a run).
        self.said = None
        self.overlays = {}  # serial -> {panel: (url, w, h)} wanted over that screen (overlay(), overlay_off())
        self.drawn = {}  # serial -> {panel: (url, w, h, corner)} as last shown on that screen
        self.swept = set()  # App screens cleared of panels an earlier run left (once a run each)
        self.pids = {}  # serial -> the app's process id when its panels were drawn ("" while not known yet)
        self.pid_due = {}  # serial -> when its app's process id is read next
        self.overlay_lock = threading.Lock()
        self.look_after, self.missing = 0.0, False
        self.devices_was = None
        if adb is not None:
            self._ready(adb)
        self.stopping = threading.Event()
        self.thread = None

    # Start and stop ----------------------------------------------------------------------------------------------------
    def _ready(self, adb):
        self.adb = adb
        self.discovery = Discovery(adb, self.port, self.clock, self.local_ips, self.probe, self.emit,
                                   ids=KnownIds(self), timing=self.timing)
        self.app = ScreenApp(adb, self.tools, self.port, self.clock, self.timing, self.emit)
        self.battery = Battery(adb, self._name, self.clock)

    def start(self):
        self.thread = threading.Thread(target=self._run, daemon=True, name="screens")
        self.thread.start()
        return self

    def close(self):
        """Stop the loop, withdraw the battery alerts, remove the panels drawn and the reverse tunnels."""
        self.stopping.set()
        if self.thread is not None:
            self.thread.join(30)
        if self.battery is not None:
            self.battery.withdraw_all(self._alerts())
        if self.discovery is not None:
            with self.overlay_lock:
                drawn, self.drawn = self.drawn, {}
            for serial, panels in sorted(drawn.items()):  # Before the tunnels go.
                device = self.discovery.devices.get(serial)
                for panel in sorted(panels if device else ()):
                    self.app.hide(device["transport"], panel)
            self.discovery.shutdown()

    def _run(self):
        while not self.stopping.wait(STEP_S):
            try:
                self.step()
                self.said = None
            except Exception as e:  # noqa: BLE001 - said once per distinct reason; the next step tries again.
                reason = f"{type(e).__name__}: {e}"[:300]
                if reason != self.said:
                    self.emit({"screens": "step failed", "reason": reason})
                    self.said = reason

    def _need_adb(self):
        """Use platform-tools once it is in runtime/tools; until then, look again each minute."""
        if self.clock() < self.look_after:
            return False
        exe = adbm.adb_exe(self.tools)
        if not exe.is_file():
            self.look_after = self.clock() + self.timing()["adb_look_s"]
            if not self.missing:
                self.missing = True
                self.emit({"screens": "off: platform-tools is not in runtime/tools",
                           "fix": "python scripts/get_screen_tools.py"})
            return False
        self.missing = False
        self._ready(adbm.Adb(exe))
        return True

    # The loop ----------------------------------------------------------------------------------------------------------
    def step(self):
        """One pass: discovery, rows for new screens, opening, Full screen, panels, battery."""
        if self.discovery is None and not self._need_adb():
            return
        self.discovery.step()
        self._rows_for_new()
        for serial, d in sorted(self.discovery.devices.items()):  # Once a run each.
            self.app.kind(serial, d["transport"])
        self._sweep()
        self._rows_changed()
        with self.overlay_lock:
            panels = set(self.overlays)
        for serial in sorted(self.discovery.devices):  # Only a screen that shows something reaches this PC.
            if serial in panels or self._tabs(self._row(serial)[1]):
                self.discovery.tunnel(serial)
        self._open_due()
        self._full_due()
        self._remote_due()
        self._overlays_due()
        self.battery.step(self._serving(), self._values(), self._alerts())
        devices = {s: (d["kind"], d["name"], tuple(d["transports"])) for s, d in self.discovery.devices.items()}
        if devices != self.devices_was:  # A screen came or went: the panel (a TV's Full screen) and cameras redraw.
            self.devices_was = devices
            self._tell()

    # The list ----------------------------------------------------------------------------------------------------------
    def holder(self):
        """The screen list node that keeps the screens list and the screens known (the first, by id), or None."""
        nodes = sorted(self.store.nodes("screen_list"), key=lambda n: n["id"])
        return nodes[0] if nodes else None

    def timing(self):
        """screens_timing as the screen list has it, else as its kind ships it (polling_s, awake_every_s,
        pid_check_s, adb_look_s and discovery's intervals)."""
        node = self.holder()
        if node is not None:
            return self.tree.settings(node["id"])["values"]["screens_timing"]
        return self.store.kinds.by_name["screen_list"]["fields"]["default_settings"]["screens_timing"]

    def row_schema(self):
        """The schema of a screens row's fields, as the screen_list kind declares it: deck_grid's and overlay_corner's
        defaults and text_size's range come from here."""
        declared = self.store.kinds.by_name["screen_list"]["fields"]["declares_settings"]
        return declared["screens"]["items"]["properties"]

    def rows_most(self):
        """The screens setting's maxItems, as the screen_list kind declares it."""
        return self.store.kinds.by_name["screen_list"]["fields"]["declares_settings"]["screens"]["maxItems"]

    def _values(self):
        node = self.holder()
        return self.tree.settings(node["id"])["values"] if node is not None else {}

    def _rows(self):
        return [dict(r) for r in self._values().get("screens") or []]

    def known(self):
        """{serial: {serial, android_id, page_shown}} of every screen found."""
        return {k["serial"]: dict(k) for k in self._values().get("screens_known") or []}

    def _set(self, key, change):
        """One of the holder's own settings, worked out by change(old value) and checked by the screen_list kind's
        schema; a store that changed meanwhile is read again. Returns whether it changed."""
        for _ in range(3):
            node = self.holder()
            if node is None:
                raise ScreenError("there is no screens list")
            old = self.tree.settings(node["id"])["values"].get(key) or []
            new = change([dict(x) for x in old])
            if new == old:
                return False
            try:
                self.store.update(node["id"], {"settings": {**node["settings"], key: new}}, node["revision"])
            except StaleRevision:
                continue
            return True
        raise ScreenError("the screens list kept changing; try again")

    def _tabs(self, row):
        device = (self.discovery.devices.get(row["serial"]) if self.discovery is not None and row else None) or {}
        return tabs_of(row, device.get("kind"))

    def _row(self, serial):
        """(index, row) of serial's row in the screens setting, or (None, None)."""
        return next(((i, r) for i, r in enumerate(self._rows()) if r["serial"] == serial), (None, None))

    def _name(self, serial):
        row = self._row(serial)[1]
        device = self.discovery.devices.get(serial) if self.discovery else None
        return row["name"] if row else device["name"] if device else serial

    def _rows_for_new(self):
        rows = self._rows()
        known = self.known()
        for serial, d in sorted(self.discovery.devices.items()):
            if serial in {r["serial"] for r in rows}:
                if serial not in self.recorded:  # A row the owner added: removing it must not bring it back either.
                    self.remember(serial, listed=True)
                    self.recorded.add(serial)
                continue
            if serial in self.refused or (known.get(serial) or {}).get("listed"):
                continue  # Its row was added once, and the owner removed it.
            names = {r["name"].casefold() for r in rows}
            name, n = d["name"], 2
            while name.casefold() in names:  # Two screens with one name: the row label must tell them apart.
                suffix = f" {n}"
                name, n = d["name"][:40 - len(suffix)] + suffix, n + 1
            # Its show-on-screen choices start off (absent): the Screens panel sets them.
            row = {"name": name, "serial": serial, "text_size": 150 if d["kind"] == "tablet" else 100, "tilt": 0,
                   "fps": 30}
            try:
                if len(rows) >= self.rows_most():
                    raise ScreenError(f"the screens list holds {self.rows_most()} screens")
                self._set("screens", lambda old, row=row: old + [row])
            except Exception as e:  # noqa: BLE001 - the store's refusal or a full list: said once.
                self.refused.add(serial)
                self.emit({"screens": "row not added", "serial": serial, "reason": str(e)[:300]})
                continue
            self.remember(serial, listed=True)
            self.recorded.add(serial)
            rows.append(row)
            self._tell()

    def remember(self, serial, page_shown=False, android_id=None, listed=False):
        """The known list holds serial; listed: it has had its row (never added again); page_shown: it has been given
        the page; android_id: the one its transports must give."""
        def change(old):
            out, found = [], False
            for k in old:
                if k["serial"] == serial:
                    found = True
                    k = {**k, "page_shown": k["page_shown"] or page_shown, "listed": k["listed"] or listed,
                         "android_id": android_id if android_id is not None else k["android_id"]}
                out.append(k)
            if not found:
                out.append({"serial": serial, "android_id": android_id, "listed": listed, "page_shown": page_shown})
            return out
        self._set("screens_known", change)

    def _rows_changed(self):
        """The list as it is now against as last seen: a screen that now shows a part it did not is one the owner turned
        a part on for; a changed camera switch lets a closed TV panel show again; a changed Full screen is due."""
        with self.lock:
            rows = self._rows()
            now = {r["serial"]: set(self._tabs(r)) for r in rows}
            for serial, tabs in now.items():
                if tabs - self.held.get(serial, set()):
                    self.placed.add(serial)
            self.held = now
            shown = {r["serial"]: bool(r.get("show_camera")) for r in rows}
            for serial in {s for s, _ in self.panel_closed if shown.get(s) != self.camera_shown.get(s)}:
                self.panel_closed = {(s, p) for s, p in self.panel_closed if s != serial}
            self.camera_shown = shown
            full = {r["serial"]: bool(r.get("full_screen")) for r in rows}
            self.full_due |= {s for s in full if full[s] != self.full_on.get(s, False)}
            self.full_on = full

    # The Screens panel (control.py _screens and its click) --------------------------------------------------------
    def fields_off(self, row):
        """The panel's fields not drawn for row: Full screen on a TV (always full screen, no bars to hide). A screen not
        here now is drawn with it."""
        return {"full_screen"} if self._tv(row["serial"]) else set()

    def lines(self, node):
        """The Screens panel as its screen list node says it: {cards, empty}. cards: one per row, {name, serial,
        switches: [{field, label, help, on}]}, its switches the node's, less fields_off; empty: the hint with no row."""
        kind = self.store.kind("screen_list")
        props = kind["fields"]["declares_settings"]["screens"]["items"]["properties"]
        rows = self._rows()
        if not rows:
            return {"cards": [], "empty": node["fields"]["empty"]}
        cards = []
        for row in rows:
            off = self.fields_off(row)
            switches = [{"field": f, "label": props[f].get("title", f), "help": props[f].get("description"),
                         "on": bool(row.get(f))} for f in node["fields"]["switches"] if f in props and f not in off]
            cards.append({"name": row["name"], "serial": row["serial"], "switches": switches})
        return {"cards": cards, "empty": None}

    def set_switch(self, node, name, field, value):
        """One of a screen's switches (the panel's click, and an agent's screen_show_request on Approve): the screen
        named, a switch its card draws now, true or false. Returns "saved"; ScreenError in the node's words."""
        words = node["fields"]["words"]
        if type(value) is not bool:
            raise ScreenError(words["not_bool"])
        row = next((r for r in self._rows() if r["name"] == name), None)
        if row is None:
            raise ScreenError(words["changed"])
        if field not in node["fields"]["switches"] or field in self.fields_off(row):
            raise ScreenError(fill(words["not_here"], field=str(field)[:48]))

        def change(old):
            out = [dict(r) for r in old]
            hit = next((r for r in out if r["name"] == name and r["serial"] == row["serial"]), None)
            if hit is None:
                raise ScreenError(words["changed"])
            hit[field] = value
            return out
        self._set("screens", change)
        self._rows_changed()
        self._tell()
        return "saved"

    # Full screen ------------------------------------------------------------------------------------------------------
    def _tv(self, serial):
        device = (self.discovery.devices.get(serial) if self.discovery is not None else None) or {}
        return device.get("kind") == "tv"

    def full(self, serial):
        """Whether serial's page is shown full screen in the app: its row's switch; a TV's always."""
        return self._tv(serial) or bool((self._row(serial)[1] or {}).get("full_screen"))

    def _in_app(self, serial, uses):
        """Whether serial's page goes in Synapse Screen: it has no browser (or has the app), or Full screen or Away
        from home is on (only the app raises items sent to phone)."""
        return uses == "app" or uses == "browser" and (self.full(serial)
                                                      or bool((self._row(serial)[1] or {}).get(REMOTE)))

    def _full_due(self):
        """Send each changed Full screen switch once: open the page again in the app, full screen or not."""
        now = self.clock()
        with self.lock:
            due = sorted(self.full_due)
            seen = {s: self.full_on.get(s, False) for s in due}
        done = set()
        for serial in due:
            d = self.discovery.devices.get(serial)
            if d is None:
                continue  # Sent when it is back.
            if not self._tabs(self._row(serial)[1]) or self._tv(serial):
                done.add(serial)  # Nothing shown (its opening carries it), or a TV: always full.
                continue
            uses = self.app.kind(serial, d["transport"])
            if uses is None:
                continue
            if not self._in_app(serial, uses):
                done.add(serial)  # Off in its browser: nothing to undo.
                continue
            every = self.timing()["awake_every_s"]
            if now - self.asleep.get(serial, now - every) < every or not self.app.ready(serial, d["transport"]):
                continue
            if not adbm.awake(self.adb.shell(d["transport"], "dumpsys", "power")):
                self.asleep[serial] = now  # Never woken: sent once it is awake.
                continue
            done.add(serial)
            self.open_page(serial, d["transport"])
        with self.lock:  # One switched again meanwhile stays due.
            self.full_due -= {s for s in done if self.full_on.get(s, False) == seen[s]}

    def _serving(self):
        """{serial: transport} of the devices serving something live: a page polling from it, or a camera reader."""
        live = {s: d["transport"] for s, d in self.discovery.devices.items() if self.polling(s)}
        live.update({s: t for s, t in self.serving.items() if s in self.discovery.devices})
        return live

    def _alerts(self):
        if self.alerts is None:
            self.alerts = LoggedAlerts(self.emit)
        return self.alerts

    def polling(self, serial):
        last = self.polls.get(serial)
        return last is not None and self.clock() - last < self.timing()["polling_s"]

    def _page_shown(self, serial):
        return bool((self.known().get(serial) or {}).get("page_shown"))

    def _open_due(self):
        with self.lock:
            placed, self.placed = self.placed, set()
        now, every = self.clock(), self.timing()["awake_every_s"]
        for serial, d in sorted(self.discovery.devices.items()):
            row = self._row(serial)[1]
            binding = self._quiz_binding(serial, row)
            quiz_due = False
            if binding and binding != self.quiz_page_bound:
                if not self.quiz_page_due or self.quiz_page_due[0] != binding:
                    self.quiz_page_due = (binding, now + self.timing()["polling_s"])
                quiz_due = now >= self.quiz_page_due[1]
            if not self._tabs(row) or (self.polling(serial) and not quiz_due):
                continue
            first = serial not in self.opened and not self._page_shown(serial)
            if not (first or serial in placed or quiz_due):
                continue
            if serial not in placed and now - self.asleep.get(serial, now - every) < every:
                continue
            uses = self.app.kind(serial, d["transport"])
            if uses is None or self._in_app(serial, uses) and not self.app.ready(serial, d["transport"]):
                if serial in placed:  # Asked for again once the app or its check is ready.
                    with self.lock:
                        self.placed.add(serial)
                continue
            if not adbm.awake(self.adb.shell(d["transport"], "dumpsys", "power")):
                self.asleep[serial] = now  # Never woken; one that never had the page is looked at again later.
                continue
            self.open_page(serial, d["transport"])

    def open_page(self, serial, transport):
        self.discovery.tunnel(serial)  # Turned on since this step's tunnels were made, say.
        uses = self.app.uses.get(serial)
        url = self.url(serial)
        binding = self._quiz_binding(serial, self._row(serial)[1])
        if binding and self.discovery.ids.get(transport) != binding["android_id"]:
            binding = None
        if binding:
            # A new query forces the existing WebView to load a document and run its owner-proof bootstrap.
            # The marker grants nothing. The owner proof stays in the fragment.
            url += f"&owner_launch={pysecrets.token_hex(8)}#owner={self._quiz_proof(binding)}"
        if self._in_app(serial, uses):  # Its one window, never a browser tab.
            self.app.uses[serial] = "app"  # Full screen put it there: it stays.
            self.app.open_page(transport, url, self.full(serial))
        else:
            self.adb.shell(transport, "am", "start", "-a", "android.intent.action.VIEW", "-d", f"'{url}'")
            self.remember(serial, page_shown=True)  # A restart gives it no second tab, loaded yet or not.
        if binding:
            self.quiz_page_bound = binding
        self.opened.add(serial)
        self.emit({"screens": "page opened", "serial": serial})

    # Overlay panels ----------------------------------------------------------------------------------------------------
    def overlay(self, serial, panel, path, w, h):
        """Want panel (1 to 32 of a-z, 0-9 and -) drawn over serial's screen: the page at path on this service, given
        the screen's s and t, w by h dp. It is drawn by Synapse Screen only, so on a screen that has a browser nothing
        is drawn. ValueError when panel, path or size is not one this allows. Safe from any thread."""
        if not isinstance(serial, str) or not SERIAL.fullmatch(serial) or not isinstance(panel, str) \
                or not PANEL.fullmatch(panel):
            raise ValueError("serial is a screen's serial and panel 1 to 32 of a-z, 0-9 and -")
        low, high = SIZE_DP
        if any(type(n) is not int or not low <= n <= high for n in (w, h)):
            raise ValueError(f"w and h are whole numbers of dp from {low} to {high}")
        url = page_url(self.port, path)
        url += ("&" if "?" in url else "?") + f"s={serial}&t={self.token(serial)}"
        with self.overlay_lock:
            self.overlays.setdefault(serial, {})[panel] = (url, w, h)

    def overlay_off(self, serial, panel):
        """No longer want panel over serial's screen; it is removed at the next step. Safe from any thread."""
        with self.overlay_lock:
            wanted = self.overlays.get(serial, {})
            wanted.pop(panel, None)
            if not wanted:
                self.overlays.pop(serial, None)

    def _sweep(self):
        """Remove panels an earlier run left on each app screen first seen in this run with the app running, before
        this run opens a page or draws a panel there."""
        for serial, d in sorted(self.discovery.devices.items()):
            if serial not in self.swept and self.app.uses.get(serial) == "app":
                self.swept.add(serial)
                if self.app.running(d["transport"]):
                    self.app.hide_all(d["transport"])
                    self.emit({"screens": "panels from an earlier run removed", "serial": serial})

    def _overlays_due(self):
        """Draw each wanted panel where it is not drawn as wanted, and remove each drawn panel no longer wanted."""
        devices, pid_check_s = self.discovery.devices, self.timing()["pid_check_s"]
        default_corner = self.row_schema()["overlay_corner"]["default"]
        with self.overlay_lock:
            for serial in set(self.drawn) - set(devices):  # Gone: drawn again when it comes back.
                del self.drawn[serial]
            wanted = {s: dict(p) for s, p in self.overlays.items()}
        for serial in sorted(set(wanted) | set(self.drawn)):
            d = devices.get(serial)
            if d is None or self.app.kind(serial, d["transport"]) != "app":
                continue
            if wanted.get(serial) and not self.app.ready(serial, d["transport"]):
                continue
            transport = d["transport"]
            corner = (self._row(serial)[1] or {}).get("overlay_corner")
            corner = corner if corner in CORNERS else default_corner
            drawn = self.drawn.setdefault(serial, {})
            if drawn and self.clock() >= self.pid_due.get(serial, 0):
                self.pid_due[serial] = self.clock() + pid_check_s
                pid, was = self.app.running(transport), self.pids.get(serial, "")
                if not pid or was and pid != was:  # Killed or restarted (panels drawn keep it running): they went.
                    drawn.clear()
                    self.emit({"screens": "panels lost: drawn again", "serial": serial})
                elif not self.app.allowed(transport):  # The permission went since; Android hides the panels.
                    drawn.clear()
                    self.pids[serial] = pid
                    self.emit({"screens": "overlay permission went: panels drawn again", "serial": serial})
                else:
                    self.pids[serial] = pid
            due = [(panel, url, w, h) for panel, (url, w, h) in sorted(wanted.get(serial, {}).items())
                   if drawn.get(panel) != (url, w, h, corner)]
            gone = sorted(set(drawn) - set(wanted.get(serial, {})))
            if due and not self.app.permitted(serial, transport):
                due = []  # Not given again: tried again when ready() allows.
            for panel, url, w, h in due:
                self.discovery.tunnel(serial)
                self.app.show(transport, panel, url, corner, w, h)
                drawn[panel] = (url, w, h, corner)
                self.emit({"screens": "panel shown", "serial": serial, "panel": panel, "corner": corner})
            if due and not self.app.allowed(transport):  # Taken between the check and the draw: drawn again next.
                for panel, *_ in due:
                    drawn.pop(panel, None)
                self.emit({"screens": "overlay permission went during the draw: drawn again", "serial": serial})
            for panel in gone:
                self.app.hide(transport, panel)
                del drawn[panel]
                self.emit({"screens": "panel removed", "serial": serial, "panel": panel})
            if due or gone:
                self.pids[serial] = self.app.running(transport)
                self.pid_due[serial] = self.clock() + pid_check_s
            if not drawn:
                del self.drawn[serial]
                self.pids.pop(serial, None)

    def touch(self, serial):
        """Whether a panel's x can be reached on serial's screen: a touch screen this PC read, and not a TV."""
        device = (self.discovery.devices.get(serial) if self.discovery is not None else None) or {}
        return bool(device.get("touch")) and device.get("kind") != "tv"

    def devices(self):
        """{serial: device} found now (discovery's), or {} while screens are not run."""
        return dict(self.discovery.devices) if self.discovery is not None else {}

    def cabled(self, serial):
        """Whether serial is on a USB cable now."""
        d = self.devices().get(serial)
        return d is not None and any(not adbm.wireless(t) for t in d["transports"])

    # Tokens ------------------------------------------------------------------------------------------------------------
    def _page_key(self):
        if self.key is None:
            key = self.secrets.get(KEY_SECRET)
            if key is None:
                key = pysecrets.token_hex(32)
                self.secrets.set(KEY_SECRET, key)
            self.key = key.encode("ascii")
        return self.key

    def token(self, serial):
        return hmac.new(self._page_key(), serial.encode("ascii"), hashlib.sha256).hexdigest()

    def url(self, serial):
        return f"http://localhost:{self.port}/screen?s={serial}&t={self.token(serial)}"

    def check(self, serial, token):
        """serial when token is its page token, else None."""
        if not isinstance(serial, str) or not isinstance(token, str):
            return None
        if not SERIAL.fullmatch(serial) or not TOKEN.fullmatch(token):
            return None
        return serial if hmac.compare_digest(token, self.token(serial)) else None

    # Away from home over Tailscale (issue 335) ---------------------------------------------------------------------------
    def paired(self, serial):
        """Whether serial is paired for Tailscale now: its row's Away from home is on and Synapse Screen there was given
        a device token (its SHA-256 in the known list)."""
        row = self._row(serial)[1] if isinstance(serial, str) else None
        return bool(row and row.get(REMOTE) and (self.known().get(serial) or {}).get(REMOTE))

    def check_remote(self, serial, token):
        """serial when token is the device token Synapse Screen there was given and it is still paired, else None. Only
        the SHA-256 is kept; it is compared in constant time."""
        if not isinstance(serial, str) or not isinstance(token, str):
            return None
        if not SERIAL.fullmatch(serial) or not TOKEN.fullmatch(token) or not self.paired(serial):
            return None
        kept = self.known()[serial][REMOTE]["token_sha256"]
        return serial if hmac.compare_digest(hashlib.sha256(token.encode("ascii")).hexdigest(), kept) else None

    def _set_remote(self, serial, pairing):
        def change(old):
            return [{**k, REMOTE: pairing} if k["serial"] == serial else k for k in old]
        self._set("screens_known", change)

    def _remote_due(self):
        """Pair each screen whose Away from home is on, once a run while it is on adb (and again when this PC's tailnet
        address changes): Synapse Screen there gets a new device token and the address; only its SHA-256 is kept, so
        the token it had before is refused from then on. A screen whose switch went off, or whose row went, is unpaired
        at once (its token refused), and told so while it is on adb."""
        rows = {r["serial"]: r for r in self._rows()}
        for serial, k in sorted(self.known().items()):
            if k.get(REMOTE) and not (rows.get(serial) or {}).get(REMOTE):
                self._set_remote(serial, None)
                self.remote_done = {(s, h) for s, h in self.remote_done if s != serial}
                d = self.discovery.devices.get(serial)
                if d is not None and self.app.uses.get(serial) == "app":
                    self.app.unpair(d["transport"])
                self.emit({"screens": "unpaired from Tailscale", "serial": serial})
        host = self.remote_host()
        for serial, row in sorted(rows.items()):
            d = self.discovery.devices.get(serial)
            if (not row.get(REMOTE) or d is None or (serial, host) in self.remote_done
                    or self.clock() < self.remote_retry.get(serial, 0)):
                continue
            if host is None:
                if self.remote_said != "no address":
                    self.remote_said = "no address"
                    self.emit({"screens": "not paired: Tailscale has no address on this PC yet", "serial": serial})
                continue
            if self.app.kind(serial, d["transport"]) is None or not self.app.ready(serial, d["transport"]):
                continue
            token = pysecrets.token_hex(32)
            if not self.app.pair(d["transport"], f"http://{host}/", serial, token):
                self.emit({"screens": "not paired: Synapse Screen did not take it", "serial": serial})
                self.remote_retry[serial] = self.clock() + self.timing()["app_retry_s"]  # As a failed install.
                continue
            self._set_remote(serial, {"token_sha256": hashlib.sha256(token.encode("ascii")).hexdigest(),
                                      "host": host})
            self.remote_done.add((serial, host))
            self.remote_said = None
            self.emit({"screens": "paired for Tailscale", "serial": serial, "host": host})

    def remote_answers(self):
        """Answer from your phone (allow_remote_answers, the owner's, off by default), read at each request so turning it
        off stops bodies and answers at once."""
        return self.tree.settings("store.settings")["values"].get("allow_remote_answers") is True

    def attention_view(self, full=False):
        """The Attention view's items: the open ones, most urgent then oldest first, {title, from, urgency}; never the
        body or media. full (a paired screen over Tailscale with Answer from your phone on): as the PC panel shows
        each, within its limits: its id, kind, body, the choices it is answered with (a review's Approve and Reject),
        whether it takes a comment, and its media as {index, type} (images fetched one by one; a mock stays on the
        PC)."""
        if self.attention is None:
            return []
        from ..attention import agent_name, flat, panel_order
        words = self.attention.words() if full else None
        out = []
        for n in panel_order(self.attention.open_items())[:ATTENTION_MAX]:
            f = n["fields"]
            item = {"title": flat(f["title"])[:200], "from": agent_name(n["owner"])[:80], "urgency": f["urgency"]}
            if full:
                review = f["kind"] == "review"
                item.update(id=n["id"][len("attention."):], kind=f["kind"], body=f.get("body") or "",
                            choices=list(words["decide"]) if review else list(f.get("choices") or []),
                            allow_text=review or bool(f.get("allow_text")),
                            media=[] if f.get("media_gone") else [{"index": i, "type": m["type"]}
                                                                  for i, m in enumerate(f.get("media") or [])])
            out.append(item)
        return out

    def _answering(self, serial):
        if not self.remote_answers():
            raise Refused(403, "answering from the phone is off")
        if not self.paired(serial):
            raise Refused(403, "not a paired screen")

    def answer_remote(self, serial, body):
        """the owner's answer from serial's Attention view over Tailscale (the device token already checked): {action
        answer, id, n, comment} for an ask or review, {action dismiss, id} for a notify, through the PC panel's own
        answer() and dismiss(), recorded as surface phone from serial. Refused while Answer from your phone is off."""
        self._answering(serial)
        from ..attention import ITEM_ID
        item_id, action = body.get("id"), body.get("action")
        if not (isinstance(item_id, str) and ITEM_ID.match(item_id)) or action not in ("answer", "dismiss"):
            raise Refused(400, "id is an item's and action answer or dismiss")
        if action == "dismiss":
            outcome, said = self.attention.dismiss(item_id, surface="phone", device=serial)
        else:
            outcome, said = self.attention.answer(item_id, body.get("n"), body.get("comment") or "",
                                                  surface="phone", device=serial)
        if outcome == "gone":
            raise Refused(409, "that item is no longer open")
        if outcome == "refused":
            raise Refused(409, said)
        self.emit({"screens": "answered from the phone", "serial": serial, "item": item_id})
        return {"status": "answered", "choice": said}

    def media_remote(self, serial, item_id, index):
        """(bytes, type) of an open item's image for serial's Attention view, while Answer from your phone is on;
        never a mock (it stays on the PC, as its sandboxed page is the PC's)."""
        self._answering(serial)
        from ..attention import IMAGES
        node = self.attention.item(item_id) if self.attention is not None else None
        if node is None or node["fields"]["status"] != "open":
            raise Refused(404, "no such open item")
        media = self.attention.media(node)
        if not (isinstance(index, int) and 0 <= index < len(media)) or media[index]["type"] not in IMAGES:
            raise Refused(404, "no such image")
        return media[index]["data"], media[index]["type"]

    def _quiz_binding(self, serial, row):
        if self.quiz_controls is None or not row or not (row.get("show_deck") or row.get("show_explanation")):
            return None
        values = self.tree.settings("store.settings")["values"]
        saved = values["io_quiz_controls"]
        if (saved.get("serial") != serial or not all(saved.get(field) for field in
                ("android_id", "ta_service", "ic_secret"))):
            return None
        device = self.discovery.devices.get(serial) if self.discovery else None
        known_id = (self.known().get(serial) or {}).get("android_id")
        if (not device or device["kind"] != "tablet" or known_id != saved["android_id"]
                or self.discovery.ids.get(device["transport"]) != known_id):
            return None
        reader = values["io_explanation_source"].get("service")
        records = self.quiz_results.records(reader) if reader and self.quiz_results is not None else []
        reader_secret = records[0]["fields"].get("token_secret") if len(records) == 1 else None
        return {**saved, "reader_secret": reader_secret}

    def _quiz_proof(self, binding):
        message = ("quiz-owner:" + fingerprint(binding)).encode("ascii")
        return hmac.new(self._page_key(), message, hashlib.sha256).hexdigest()

    def _quiz_owner(self, serial, row, proof):
        binding = self._quiz_binding(serial, row)
        if (binding and isinstance(proof, str) and TOKEN.fullmatch(proof)
                and hmac.compare_digest(proof, self._quiz_proof(binding))):
            self.quiz_page_bound = binding
            return binding
        return None

    # What a page sees and does -----------------------------------------------------------------------------------------
    def polled(self, serial):
        """A page asked for its state: it is showing, and its browser has had the page."""
        self.polls[serial] = self.clock()
        if not self._page_shown(serial):
            self.remember(serial, page_shown=True)

    def page_words(self):
        node = self.holder()
        return dict(node["fields"]["page"]) if node is not None else {}

    def _themes(self):
        home = self.store.get("store.themes")
        nodes = [n for n in self.store.nodes("theme") if home and n["parent_id"] == home["id"]]
        return sorted(nodes, key=lambda n: (n["order"], n["id"]))

    def state(self, serial, feed_version=None, owner_proof=None, remote=False):
        """What the screen's page draws: only what its parts show. remote: asked over Tailscale with the screen's
        device token (pages.py remote mode), so its Attention view is full while Answer from your phone is on."""
        from ..drawing import theme_vars
        with self.store.lock:
            rows = self._rows()
            row = next((r for r in rows if r["serial"] == serial), None)
            tabs = self._tabs(row)
            if remote:  # Its camera is served only on loopback, and its src would carry the loopback page token.
                tabs = [t for t in tabs if t != "camera"]
            selection = self._quiz_selection(row, rows) if {"explanation", "feed"}.intersection(tabs) else None
            quiz_owner = self._quiz_owner(serial, row, owner_proof) if owner_proof else None
            self.state_seq += 1
            state_seq = self.state_seq
        device = self.discovery.devices.get(serial) if self.discovery else None
        words = self.page_words()
        theme = theme_in_use(self.store)
        out = {"boot": self.boot, "state_seq": state_seq,
               "name": row["name"] if row else device["name"] if device else serial, "listed": row is not None,
               "kind": device["kind"] if device else None, "tabs": tabs,
               "text_size": (row or {}).get("text_size") or (150 if device and device["kind"] == "tablet" else 100),
               "tilt": (row or {}).get("tilt") or 0,
               "deck_grid": (row or {}).get("deck_grid") or self.row_schema()["deck_grid"]["default"],
               # In the app the PC sets full screen (the page's own key cannot); in a browser, None: its key does.
               "full_screen": self.full(serial) if self.app is not None and self.app.uses.get(serial) == "app"
               else None,
               "style": {k: v for k, v in theme_vars(self.store, theme).items() if isinstance(v, str)},
               "battery": None, "words": words}
        if "deck" in tabs:
            out["clear_arm_s"] = self.timing()["deck_clear_arm_s"]
        if "deck" in tabs or "theme" in tabs:
            out["skins"] = [{"id": t["id"], "label": t["label"]} for t in self._themes()]
            out["skin"] = theme["id"]
        if "approvals" in tabs:
            asks = sorted(self.permissions.pending().values(), key=lambda a: a["expires"])[:20]
            out["approvals"] = [{"service": str(a["caller"])[:80],
                                 "words": str((a.get("words") or {}).get("where") or (a.get("words") or {}).get("what")
                                              or f"{a['action']} on {a['node_id']}")[:600]} for a in asks]
        if "feed" in tabs and self.feed is not None:
            name = out["name"]
            duplicate = sum(screen_target(saved["name"]) == screen_target(name) for saved in rows) > 1
            out["feed"] = self.feed.screen(name, out["kind"], same_name=duplicate, version=feed_version,
                                           layout_id=(row or {}).get("io_layout"), where=True)
        if selection and selection["key"] and "feed" in tabs:
            out["quiz_feed"] = {"key": selection["key"], "answer_id": selection["answer_id"]}
        if quiz_owner:
            out["quiz_controls"] = True
        if "explanation" in tabs:
            out["explanation"] = ({k: selection[k] for k in ("question", "answered", "key")}
                                  if selection is not None else None)
        if "attention" in tabs:
            full = remote and self.remote_answers() and self.paired(serial)
            out["attention"] = self.attention_view(full=full)
            out["attention_answers"] = full
            if full:
                out["attention_comment_max"] = self.attention.limits()["text_answer_max"]
        if "capture" in tabs and self.modes is not None:
            active = self.modes.active()
            out["capture"] = {"name": active["name"], "on": self.modes.labels(active["captures_on"])}
        if "camera" in tabs:
            out["camera"] = self.camera(serial, self.token(serial)) if self.camera is not None else {
                "name": None, "state": "stopped", "text": words.get("cameras_off", ""), "src": None}
        return out

    def _feed_place(self, serial):
        """(name, kind, same name as another screen) of serial's screen, as its Feed tab is drawn."""
        rows = self._rows()
        name = self._name(serial)
        device = self.discovery.devices.get(serial) if self.discovery else None
        duplicate = sum(screen_target(saved["name"]) == screen_target(name) for saved in rows) > 1
        return name, device["kind"] if device else None, duplicate

    def entry(self, serial, entry_id):
        """Full text: the whole of one entry this screen's Feed shows (GET /screen/entry), which records that the owner
        opened it (delivery.opened_full). Refused 403 when the Feed is not shown here, 404 when the entry is not."""
        if self.feed is None or "feed" not in self._tabs(self._row(serial)[1]):
            raise Refused(403, "the feed is not shown on this screen")
        name, kind, duplicate = self._feed_place(serial)
        found = self.feed.screen_full(name, kind, entry_id, same_name=duplicate)
        if found is None:
            raise Refused(404, "no such entry on this screen")
        self.feed.opened(entry_id)
        return {k: v for k, v in found.items() if k != "voice"}

    def set_layout(self, name, layout):
        """A screen's Feed layout (its row's io_layout; None: the default for its kind), as Settings' Screen layouts
        pick and screen_layout_set set it. "done" or "unchanged"; ScreenError when there is no such screen or
        layout."""
        from ..feed_views import config, fill, library
        words = (config(self.store) or {}).get("words") or {}
        if layout is not None and layout not in {i for i, _ in library(self.store).choices()}:
            raise ScreenError(fill(words.get("not_a_layout", "{id} is not a screen layout"), id=str(layout)[:40]))
        row = next((r for r in self._rows() if r["name"] == name), None)
        if row is None:
            raise ScreenError(words.get("screen_gone", "that screen is no longer listed"))
        if row.get("io_layout") == layout:
            return "unchanged"

        def change(old):
            out = [dict(r) for r in old]
            hit = next((r for r in out if r["name"] == name and r["serial"] == row["serial"]), None)
            if hit is None:
                raise ScreenError(words.get("screen_gone", "that screen is no longer listed"))
            if layout is None:
                hit.pop("io_layout", None)
            else:
                hit["io_layout"] = layout
            return out
        self._set("screens", change)
        self._tell()
        return "done"

    def _quiz_selection(self, row, rows):
        if not row or self.feed is None:
            return None
        target = screen_target(row["name"])
        if sum(screen_target(saved["name"]) == target for saved in rows) != 1:
            return None
        selection = self.feed.quiz_selection(row["name"])
        if selection is not None and selection["key"]:
            service = selection["service"]
            records = self.quiz_results.records(service) if self.quiz_results is not None else []
            record = records[0] if len(records) == 1 else None
            if (record and record["owner"] == OWNER and record["fields"].get("token_secret")
                    and record["fields"].get("token_variable")):
                selection["key"] = fingerprint([row["serial"], target, selection["key"], record])
                selection["record"] = record
            else:
                selection["key"] = None
        return selection

    def explanation(self, serial, key, view="explanation"):
        """Read the current routed quiz result. A page cannot supply a service name or TA IDs."""
        def current():
            with self.store.lock:
                rows = self._rows()
                row = next((saved for saved in rows if saved["serial"] == serial), None)
                if not row or not row.get("show_" + view):
                    raise Refused(403, "the " + view + " is not shown on this screen")
                selection = self._quiz_selection(row, rows)
                if not key or not selection or selection["key"] != key:
                    raise Refused(409, "the current question has changed")
                return selection

        return self._quiz_result(current(), current, view)

    def _quiz_result(self, selection, current, view):
        args = {name: selection[name] for name in PAIR_FIELDS}
        try:
            result = self.quiz_results.call(selection["service"], "quiz_result_get", args, owner=OWNER,
                                            credentialed_record=selection["record"])
        except (CapabilityError, OSError):
            current()
            raise Refused(503, "the explanation service is unavailable") from None
        current()  # Discard replies after a question, permission or route change.
        if (not isinstance(result, dict) or type(result.get("schema_version")) is not int
                or result["schema_version"] != 1 or any(result.get(name) != value for name, value in args.items())):
            return {"status": "unavailable"}
        if result.get("status") != "final":
            return {"status": "pending" if result.get("status") == "pending" else "unavailable"}
        limit = self.store.get("config.service")["fields"]["max_body"]
        if view == "feed":
            hst = hst_of(result.get("hst"), limit)
            return {"status": "final", **({"hst": hst} if hst else {})}
        return explanation_of(result, limit)

    def quiz(self, serial, proof, view, body=None):
        """Only the owner-authorised ADB page may read or dispatch these fixed Windows actions."""
        def current():
            with self.store.lock:
                rows = self._rows()
                row = next((item for item in rows if item["serial"] == serial), None)
                if not row or not row.get("show_" + view) or not (fresh := self._quiz_owner(serial, row, proof)):
                    raise Refused(403, "this screen is not authorised for Windows quiz controls")
                selection = self._quiz_selection(row, rows) if row.get("show_feed") else None
                return fresh, selection if selection and selection["key"] else None

        binding, selection = current()

        def same_binding():
            fresh, latest = current()
            if fresh != binding:
                raise Refused(409, "the Windows quiz controls changed")
            return latest

        def pair():
            latest = same_binding()
            return {field: latest[field] for field in PAIR_FIELDS} if latest else None

        def variant_available(mode):
            def same_result():
                latest = same_binding()
                if not latest or latest["key"] != selection["key"]:
                    raise Refused(409, "the current question has changed")
                return latest

            if not selection:
                return False
            try:
                result = self._quiz_result(selection, same_result, "explanation")
            except Refused as error:
                if error.status != 503:
                    raise
                return False
            return bool(result.get("modes", {}).get(mode))

        try:
            if body is None:
                snapshot = self.quiz_controls.snapshot(
                    binding, {field: selection[field] for field in PAIR_FIELDS} if selection else None,
                    view, variant_available)
                latest = same_binding()
                if (latest and latest["key"]) != (selection and selection["key"]):
                    raise Refused(409, "the current question has changed")
                return snapshot
            return self.quiz_controls.act(binding, body, pair)
        except QuizError as error:
            raise Refused(error.status, str(error)) from None

    def act(self, serial, body, owner_proof=None, remote=False):
        """One tap from the screen's page, checked against what the screen shows now. Returns the new state (remote:
        the tap came over Tailscale, so it is the tailnet state); Refused when the tap is not allowed or not valid."""
        action = body.get("action")
        row = self._row(serial)[1]
        tabs = self._tabs(row)
        words = self.page_words()
        try:
            if action == "text_size":
                step = body.get("step")
                if isinstance(step, bool) or step not in (-1, 1):
                    raise Refused(400, "step is -1 or 1")
                if row is None:
                    raise Refused(409, "this screen is not in the screens list")
                size_schema = self.row_schema()["text_size"]
                low, high, by = size_schema["minimum"], size_schema["maximum"], size_schema["multipleOf"]
                size = min(high, max(low, (row.get("text_size") or 100) + step * by))
                if size != row.get("text_size"):
                    def change(old, size=size):
                        out = [dict(r) for r in old]
                        for r in out:
                            if r["serial"] == serial:
                                r["text_size"] = size
                        return out
                    self._set("screens", change)
            elif action == "skin":
                if "theme" not in tabs and "deck" not in tabs:
                    raise Refused(403, "the theme is not shown on this screen")
                skin = body.get("skin_id")
                if not isinstance(skin, str) or skin not in {t["id"] for t in self._themes()}:
                    raise Refused(400, "skin_id is a theme's id")
                use_theme(self.store, skin)
            elif action == "capture":
                if "capture" not in tabs and "deck" not in tabs:
                    raise Refused(403, "capture is not shown on this screen")
                raise Refused(409, words.get("capture_off") or "capture modes are not here")
            elif action in ("voice_stop", "voice_read", "voice_pause", "voice_seek"):
                if "feed" not in tabs:
                    raise Refused(403, "the feed is not shown on this screen")
                if action == "voice_read" and self.feed is not None:  # Read aloud, or Full text's from here.
                    name, kind, duplicate = self._feed_place(serial)
                    try:
                        self.feed.read_aloud(name, kind, body.get("id"), body.get("from", 0), same_name=duplicate)
                    except FeedError as e:
                        raise Refused(e.status, str(e)) from None
                    return self.state(serial, owner_proof=owner_proof, remote=remote)
                if action != "voice_stop" or self.voice is None:
                    raise Refused(409, "the voice is off" if self.voice is None else "not here yet")
                self.voice.stop(f"screen {self._name(serial)}")  # Stops all speech, here and everywhere.
            elif action == "feed_clear":  # The Deck's Clear Feed, on the owner's bound tablet: both streams emptied.
                if not row or not row.get("show_deck") or not self._quiz_owner(serial, row, owner_proof):
                    raise Refused(403, "this screen is not authorised for Windows quiz controls")
                if self.feed is None:
                    raise Refused(409, "the Feed is not running")
                self.feed.clear_all()
            elif action == "overlay_close":  # A panel's x: not shown again until the camera switch changes.
                panel = body.get("panel")
                if not isinstance(panel, str) or not PANEL.fullmatch(panel):
                    raise Refused(400, "panel names an overlay panel")
                with self.lock:
                    self.panel_closed.add((serial, panel))
                self.overlay_off(serial, panel)
            else:
                raise Refused(400, "action is text_size, skin, capture, overlay_close, voice_stop, voice_read, "
                                   "voice_pause, voice_seek or feed_clear")
        except Refused:
            raise
        except Exception as e:  # noqa: BLE001 - the store's refusal, in its words.
            raise Refused(409, str(e)[:300]) from None
        return self.state(serial, owner_proof=owner_proof, remote=remote)

    # Agent tools ----------------------------------------------------------------------------------------------------
    def listing(self):
        """screens_list: each screen the owner has (name, serial), whether it is connected now (None when screens are not
        run here), its text size and tilt, and its six show switches."""
        devices = self.discovery.devices if self.discovery is not None else None
        return {"screens": [{"name": r["name"], "serial": r["serial"],
                             "connected": None if devices is None else r["serial"] in devices,
                             "text_size": r.get("text_size"), "tilt": r.get("tilt"),
                             "show": {f.removeprefix("show_"): bool(r.get(f)) for f in SHOW}}
                            for r in self._rows()]}

    def rows(self):
        """The screens list's rows as kept."""
        return self._rows()

    def row_of(self, serial):
        """serial's row in the screens list, or None."""
        return self._row(serial)[1]

    def row_named(self, name):
        return next((r for r in self._rows() if r["name"] == name), None)

    def _tell(self):
        for listener in list(self.listeners):
            listener()


def capabilities(screens=None):
    """screen.show, run by the Screens panel's switches (the owner's clicks; an agent's screen_show_request goes through
    the tool, tools.py)."""
    from ..capabilities import Capability, CapabilityError

    def here(ctx):
        if screens is None:
            return ["screens are not run here"]
        if ctx.element["kind"] != "screen_list":
            return ["screen.show runs on a screens list"]
        field = ctx.inputs["field"]
        if ctx.caller != OWNER and field not in SHOW:
            label = {"show_explanation": "Explanation", REMOTE: "Away from home"}.get(field, "Full screen")
            return [f"only the owner sets a screen's {label}, from the Screens panel"]
        return []

    def go(ctx):
        try:
            status = screens.set_switch(ctx.element, ctx.inputs["screen"], ctx.inputs["field"], ctx.inputs["on"])
        except ScreenError as e:
            raise CapabilityError(str(e)) from None
        ctx.report("done", result={"status": status})

    return [Capability("screen.show", "Turns one of a screen's switches on or off: a part it shows (deck, capture, "
                       "theme, approvals, feed, camera, explanation), but on a TV its Full screen, or Away from "
                       "home (Tailscale). Only the Screens panel sets Explanation, Full screen and Away from home.",
                       {"type": "object", "additionalProperties": False, "required": ["screen", "field", "on"],
                        "properties": {"screen": {"type": "string", "minLength": 1, "maxLength": 40},
                                       "field": {"enum": [*SHOW, "show_explanation", "full_screen", REMOTE]},
                                       "on": {"type": "boolean"}}},
                       go, prepare=here)]
