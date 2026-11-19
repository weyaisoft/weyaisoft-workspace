"""the owner's cameras (docs/reference/overlay-buttons/cameras.md), ported from Synapse_Overlay's camera/cameras.py and the
Cameras menu of its control.py (_cameras, _camera_lines, _camera_act): the cameras list, the pick, camera windows and
the Cameras panel's lines.

The list (the cameras setting on the camera list node, kind camera_list, as the overlay's cameras setting; written only
by this module): every find_s seconds (its camera_timing) the finders (finders.py) list this PC's USB cameras and each
phone's or tablet's back and front cameras as the screens' adb discovery read them (core/screens), then each linked
host's cameras as the linked hosts' worker last read them (core/linked.py: "PS3 Eye on linux-host"), read through that
host's SSH tunnel. A camera already listed keeps its name and its place and is marked here now; one not found is kept,
marked gone; a new one is added named after its device and position (the camera list's names: "{device} back"), told
apart from a name in use by a number. The owner changes a camera's name, and only its name, in Settings, Cameras
(setting.cameras: the other fields read_only, two rows with one name refused, as the overlay's); finding keeps it,
and each camera window takes it as its title (setting_changed). The finding reads, merges and writes the list under the
store's lock, as Settings' change does, so neither undoes the other. At the cameras setting's maxItems rows gone ones are dropped first, oldest first; more cameras
than that are not listed. The setting is written only when it changes.

The pick (the camera_pick setting, "auto" or a camera id; only the Cameras panel's Automatic and Show on your screens
set it, no tool does): the owner's camera while it is here; else a phone's back camera, one on the cable first, then a
phone's front camera, then any camera not on a TV. Screens show the pick: a Camera tab on a phone or tablet (its
picture while the active capture mode has the camera capture on, core/modes.py; otherwise the tab says so) and on a
TV the camera panel drawn over what it shows (Screens.overlay, at the screen's corner), which that screen's Camera
switch on the Screens panel turns off; an x, where one shows, closes it until that switch changes.

Camera windows (REQ-0033): any listed camera opens in a window of its own, a dock made once per camera from the
template template.camera_window (id hud.camera.<12 hex of its id's SHA-256>, so where the owner moves it is kept per
camera), shown only while open (show.when opened), from its line on the Cameras panel (Open, Close) or an agent's
camera_window. A window starts with its camera on (the owner, 2026-11-11: "if i launch a camera it needs to fucking come
on"); Stop turns the camera off and keeps the window, Start turns it on again, Close (or its x) ends it. Windows live in
memory only and are not opened again after a restart. Its picture is the camera's stream on the tool server's loopback
port (stream.py) under a key only this run knows.

A camera runs only while something views it: a window that is on, whatever the mode, or a screen's tab or TV panel
while the active mode allows the camera (feeds.py). A phone whose camera runs counts as serving (Screens.serving).
Discovering a camera never turns it on.

Lock order: Cameras.lock, then the store's. The view is opened and shut only after Cameras.lock is let go, since its
listeners (the window host) take locks of their own and call back in here.
"""
from __future__ import annotations

import hashlib
import hmac
import itertools
import re
import secrets
import threading
import time

from ..linked import LinkedReader
from ..store import StaleRevision
from ..tree import Tree
from . import finders
from .feeds import Feeds
from .phone import SCRCPY, PhoneReader
from .ps3eye import Ps3EyeReader
from .readers import ReaderError, WebcamReader

NAME_MOST = 60  # The row's name maxLength: a device's name (at most 40), its position and a number fit whole.
OLD_NAME_MOST = 24  # What names were cut to before: a name cut so from its device's name is made whole (merge).
AUTO = "auto"
FIELDS = ("name", "id", "device", "position", "kind", "available")
TEMPLATE = "template.camera_window"
TV_PANEL = ("camera", "/camera/panel")  # The TV panel's name and page; its size is the screen list's tv_panel.
WINDOW = "hud.camera."  # A camera window's dock id: this and 12 hex of its camera id's SHA-256.
LABEL_MAX, STATUS_MAX, ROWS_MAX = 120, 160, 100  # Synapse_Overlay protocol LABEL_MAX, ROW_STATUS_MAX, LIST_ROWS_MAX.
NAME_REFUSED = re.compile(r"[^ -~ -￿]+")  # What the row's name pattern refuses (C1 controls, emoji).

whole_words = finders.whole_words


class CameraError(ValueError):
    """A camera act refused, in words the owner reads on the panel ("Not done: ...") or an agent gets back."""


def clip_name(text, most=NAME_MOST):
    """text as a name the cameras setting accepts: refused characters become spaces, runs of space one, at most most
    long and never cut inside a word; "Camera" when nothing is left."""
    return whole_words(" ".join(NAME_REFUSED.sub(" ", text).split()), most) or "Camera"


def unique_name(base, taken):
    """base clipped to NAME_MOST, numbered when its casefold is in taken."""
    name, n = clip_name(base), 2
    while name.casefold() in taken:
        suffix = f" {n}"
        name, n = clip_name(base, NAME_MOST - len(suffix)) + suffix, n + 1
    return name


def default_name(row, names):
    """A camera's name before it is told apart from another: its position's name with its device's filled in ("Galaxy
    S22+ back"). names: the camera list's names field ({position: "{device} back"})."""
    return names[row["position"]].replace("{device}", row["device"])


def cameras_most(store):
    """The cameras setting's maxItems, as the camera_list kind declares it."""
    return store.kinds.by_name["camera_list"]["fields"]["declares_settings"]["cameras"]["maxItems"]


def merge(rows, found, names, most):
    """The cameras setting after a finding (see the module's words). rows: the setting's rows; found: the finder's rows
    (all fields but name); names: the camera list's names field. A TV's row goes, as a TV has no camera, and a name cut
    to OLD_NAME_MOST from its device's name is made whole."""
    rows = [r for r in rows if r["kind"] != "tv"]
    by_id = {f["id"]: f for f in found}
    out = [{"name": r["name"], **by_id[r["id"]]} if r["id"] in by_id else {**r, "available": False} for r in rows]
    known, taken = {r["id"] for r in rows}, {r["name"].casefold() for r in rows}
    for r in out:
        whole = default_name(r, names)
        if len(r["name"]) == OLD_NAME_MOST < len(whole) and whole.startswith(r["name"]):
            taken.discard(r["name"].casefold())
            r["name"] = unique_name(whole, taken)
            taken.add(r["name"].casefold())
    for f in found:
        if f["id"] not in known:
            name = unique_name(default_name(f, names), taken)
            taken.add(name.casefold())
            known.add(f["id"])
            out.append({"name": name, **f})
    while len(out) > most:
        gone = next((i for i, r in enumerate(out) if not r["available"]), None)
        if gone is None:
            break
        del out[gone]
    return [{k: r[k] for k in FIELDS} for r in out[:most]]


def pick(rows, chosen, cabled):
    """The camera id screens show, or None. cabled(camera_id): whether its phone is on a USB cable."""
    rows = [r for r in rows if r["available"]]
    if chosen != AUTO and any(r["id"] == chosen for r in rows):
        return chosen

    def first(test):
        ids = [r["id"] for r in rows if test(r)]
        return sorted(ids, key=lambda i: not cabled(i))[0] if ids else None  # Stable: listed order otherwise.

    return (first(lambda r: r["kind"] == "phone" and r["position"] == "back")
            or first(lambda r: r["kind"] == "phone" and r["position"] == "front")
            or first(lambda r: r["kind"] != "tv"))


def window_key(camera_id):
    return WINDOW + hashlib.sha256(camera_id.encode("utf-8")).hexdigest()[:12]


def fill(text, **values):
    out = str(text)
    for k, v in values.items():
        out = out.replace("{" + k + "}", str(v))
    return out


def _cut(value, limit):
    value = str(value)
    return value if len(value) <= limit else value[:limit - 1] + "…"


class Cameras:
    """store; view (behaviours.View: a camera window is a dock shown while open); emit(line): one log line; screens:
    the screens service (core/screens: its devices, adb and page tokens), or None; linked: the linked hosts
    (core/linked.LinkedHosts), or None. find_usb, make_reader(info, sink),
    clock and allowed(): stand-ins in tests (allowed: whether the active mode allows the camera for a screen;
    build() passes Modes.allows("camera"), which fails closed; the default allows nothing)."""

    def __init__(self, store, view, emit=lambda line: None, find_usb=finders.usb_cameras, make_reader=None,
                 clock=time.monotonic, allowed=lambda: False, screens=None, linked=None):
        self.store, self.view, self.emit, self.clock = store, view, emit, clock
        self.screens, self.allowed, self.linked = screens, allowed, linked
        self.usb_found = []  # This PC's USB cameras as last found (one failed listing keeps them).
        self.epoch, self.pick_was, self.allowed_was = 0, None, False  # A screen's stream changes with these.
        self.tree = Tree(store)
        self.find_usb = find_usb
        self.make_reader = make_reader or self._reader
        self.lock = threading.RLock()
        self.key = secrets.token_bytes(32)  # This run's: a window's stream key is no good after a restart.
        self.found = {}  # camera id -> how a reader opens it (replaced whole, so a reader's start reads it unlocked)
        self.windows = {}  # window dock id -> {"id": camera id, "running", "n"}
        self.nonce = itertools.count(1)
        self.said = self.running_was = None
        self.left_out = 0  # Cameras found but not listed: the list is full of cameras here now.
        self.port = None  # The tool server's port, where a window's picture is served (stream.py).
        self.listeners = []  # Called when the list, the pick, a window or a running camera changes.
        self.feeds = Feeds(self._open_reader, allowed, self.timing, clock=clock, emit=emit)
        self.stopping = threading.Event()
        self.thread = None
        view.listeners.append(self._view_changed)
        if screens is not None:
            screens.camera = self.screen_view

    # The list and the pick ---------------------------------------------------------------------------------------------
    def holder(self):
        """The camera list node that keeps the cameras and the pick (the first, by id), or None."""
        nodes = sorted(self.store.nodes("camera_list"), key=lambda n: n["id"])
        return nodes[0] if nodes else None

    def values(self):
        """(rows, pick) as kept, or ([], auto) with no camera list."""
        node = self.holder()
        if node is None:
            return [], AUTO
        values = self.tree.settings(node["id"])["values"]
        return list(values.get("cameras") or []), values.get("camera_pick") or AUTO

    def capture(self):
        """camera_capture as the camera list itself sets it, else as its kind ships it: the capture the active mode must
        have on for a screen's picture (build() hands Modes.allows of it to the gate). Read from the list alone, never
        inherited: a dock above it must not change what the privacy gate checks (issue 329)."""
        node = self.holder()
        own = (node or {}).get("settings", {}).get("camera_capture")
        if isinstance(own, str) and own:
            return own
        return self.store.kinds.by_name["camera_list"]["fields"]["default_settings"]["camera_capture"]

    def timing(self):
        """camera_timing as the camera list has it, else as its kind ships it."""
        node = self.holder()
        if node is not None:
            return self.tree.settings(node["id"])["values"]["camera_timing"]
        return self.store.kinds.by_name["camera_list"]["fields"]["default_settings"]["camera_timing"]

    def _set(self, key, value):
        """One of the holder's own settings (cameras or camera_pick), checked by the camera_list kind's schema."""
        for _ in range(3):
            node = self.holder()
            if node is None:
                raise CameraError("there is no camera list")
            if node["settings"].get(key) == value:
                return False
            settings = {**node["settings"], key: value}
            try:
                self.store.update(node["id"], {"settings": settings}, node["revision"])
            except StaleRevision:
                continue
            return True
        raise CameraError("the camera list kept changing; try again")

    def refresh(self):
        """Find the cameras and keep the list to them (outside Cameras.lock: listing USB devices takes a while)."""
        said = None
        try:
            self.usb_found = self.find_usb()
        except OSError as e:  # Kept as last found: one failed listing does not mark this PC's cameras gone.
            said = f"USB cameras could not be listed: {e}"[:300]
        found = list(self.usb_found)
        if self.screens is not None:
            found += finders.android_cameras(self.screens.devices())
        if self.linked is not None:
            found += self.linked.cameras_found()
        changed, shut = False, []
        with self.lock:
            if found is not None:
                self.found = {f["row"]["id"]: f["open"] for f in found}
                with self.store.lock:  # Read, merged and written as one: a rename in Settings is never undone.
                    rows, _ = self.values()
                    node = self.holder()  # None: no list to keep (nothing is listed).
                    new = rows if node is None else merge(rows, [f["row"] for f in found], node["fields"]["names"],
                                                          cameras_most(self.store))
                    if new != rows:
                        try:
                            changed = self._set("cameras", new)
                        except Exception as e:  # noqa: BLE001 - said once; the list is tried again next time.
                            said = f"the cameras list could not be kept: {e}"[:300]
                left_out = len({f["row"]["id"] for f in found} - {r["id"] for r in new})
                if left_out != self.left_out:
                    self.left_out, changed = left_out, True
                if changed:
                    shut = self._list_changed()
                    self._retitle()
        for key in shut:
            self.view.close(key)
        if said != self.said:
            self.said = said
            if said:
                self.emit(f"cameras: finding failed: {said}")
        if changed:
            self._tell()

    def _list_changed(self):
        """The list changed: a window whose camera is no longer listed ends (returned, for its dock to be shut once
        Cameras.lock is let go); the others show the new rows."""
        rows = {r["id"] for r in self.values()[0]}
        gone = [k for k, w in self.windows.items() if w["id"] not in rows]
        for key in gone:
            self.windows.pop(key, None)
        return gone

    def _retitle(self):
        """Each camera window made so far takes its camera's name now as its title (a rename, Synapse_Overlay
        cameras.py _changed drawing each window again); its id, place and pick stay."""
        for r in self.values()[0]:
            for _ in range(3):
                dock = self.store.get(window_key(r["id"]))
                if dock is None or (dock["fields"].get("title") == r["name"] and dock["label"] == r["name"]):
                    break
                try:
                    self.store.update(dock["id"], {"fields": {**dock["fields"], "title": r["name"]},
                                                   "label": r["name"]}, dock["revision"])
                    break
                except StaleRevision:
                    continue

    # Settings, Cameras (Synapse_Overlay settings.py CAMERA_FIELDS and cameras.py row_view) ------------------------
    def setting_id(self):
        """The settings record that shows the cameras list (its target the camera list, its path cameras), or None."""
        node = self.holder()
        if node is None:
            return None
        return next((s["id"] for s in sorted(self.store.nodes("setting"), key=lambda s: s["id"])
                     if s["fields"].get("target") == node["id"] and s["fields"].get("path") == "cameras"), None)

    def row_view(self, row):
        """A camera's status under its row in Settings (its controls are the Cameras panel's): Connected or
        Disconnected, its window and whether it is on, in the camera list's words."""
        node = self.holder()
        words = (node or {}).get("fields", {}).get("words") or {}
        if not all(k in words for k in ("connected", "disconnected", "row_stopped")):
            return None
        with self.lock:
            w = self.windows.get(window_key(row["id"]))
            on = row["id"] in self.feeds.running()
        said = [words["connected"] if row.get("available") else words["disconnected"]]
        if w is not None:
            said.append(words["window_open"] + ("" if w["running"] else words["row_stopped"]))
        if on:
            said.append(words["camera_on"])
        return {"status": {"state": "running" if w is not None and w["running"] else "stopped",
                           "text": _cut(", ".join(said), STATUS_MAX)}}

    def setting_changed(self, setting_id):
        """Settings changed a setting (Registry.on_change): when it is the cameras list (a rename or a removed row),
        each window shows its camera's name now and a window whose camera is no longer listed ends."""
        if setting_id != self.setting_id():
            return
        with self.lock:
            shut = self._list_changed()
            self._retitle()
        for key in shut:
            self.view.close(key)
        self._tell()

    def _cabled(self, camera_id):
        serial = (self.found.get(camera_id) or {}).get("adb")
        return self.screens is not None and serial is not None and self.screens.cabled(serial)

    def picked(self):
        rows, chosen = self.values()
        return pick(rows, chosen, self._cabled)

    def set_pick(self, camera_id):
        """Automatic ("auto") or a camera here now as the one screens show (the Cameras panel's Automatic and Show on
        your screens). CameraError for a camera not listed or not here."""
        with self.lock:
            if camera_id != AUTO:
                row = self._rows().get(camera_id)
                if row is None:
                    raise CameraError(f"no camera {str(camera_id)[:72]}")
                if not row["available"]:
                    raise CameraError(f"camera {str(camera_id)[:72]} is not connected")
            changed = self._set("camera_pick", camera_id)
        if changed:
            self._tell()
        return "saved"

    def _rows(self):
        return {r["id"]: r for r in self.values()[0]}

    # Readers -----------------------------------------------------------------------------------------------------------
    def _open_reader(self, camera_id, sink):
        info = self.found.get(camera_id)
        if info is None:
            raise ReaderError("the camera is disconnected")
        return self.make_reader(info, sink)

    def _reader(self, info, sink):
        if "linked" in info:  # A linked host's camera, through its SSH tunnel (Synapse_Overlay cameras.py:253-254).
            if self.linked is None:
                raise ReaderError("linked hosts are not run here")
            linked = self.linked
            return LinkedReader(sink, lambda: linked.stream(info["linked"], info["camera"]), read_s=linked.read_s())
        if "dshow" in info:
            return WebcamReader(sink, info["dshow"])
        if "usb" in info:
            return Ps3EyeReader(sink, info["usb"], ports=info.get("ports"))
        if "adb" in info:  # A phone's or tablet's camera, through scrcpy-server over the screens' adb.
            d = self.screens.devices().get(info["adb"]) if self.screens is not None else None
            if d is None or self.screens.adb is None:
                raise ReaderError("the phone is not connected")
            jar = self.screens.tools / SCRCPY["file"]
            if not jar.is_file():
                raise ReaderError("scrcpy-server is not in runtime/tools (python scripts/get_screen_tools.py)")
            return PhoneReader(sink, self.screens.adb, d["transport"], info["facing"], jar)
        raise ReaderError("this camera cannot be read here")

    def stream_key(self, camera_id):
        return hmac.new(self.key, b"pc:" + camera_id.encode("utf-8"), hashlib.sha256).hexdigest()

    def src(self, camera_id, n):
        return f"http://127.0.0.1:{self.port}/camera/stream?c={camera_id}&k={self.stream_key(camera_id)}&n={n}"

    # Camera windows ----------------------------------------------------------------------------------------------------
    def window_of(self, camera_id):
        """camera_id's window: None when none is open, else running or stopped. CameraError for a camera not listed."""
        with self.lock:
            if camera_id not in self._rows():
                raise CameraError(f"no camera {str(camera_id)[:72]}")
            w = self.windows.get(window_key(camera_id))
            return None if w is None else "running" if w["running"] else "stopped"

    def name_of(self, camera_id):
        row = self._rows().get(camera_id)
        return row["name"] if row else str(camera_id)[:72]

    def here(self, camera_id):
        return bool((self._rows().get(camera_id) or {}).get("available"))

    def open(self, camera_id):
        """Open camera_id's window with its camera on (or turn on the one open). CameraError when it is not here."""
        with self.lock:
            row = self._rows().get(camera_id)
            if row is None or not row["available"]:
                raise CameraError(f"camera {str(camera_id)[:72]} is not connected")
            key = self._window_dock(camera_id, row["name"])
            w = self.windows.get(key)
            if w is None:
                self.windows[key] = {"id": camera_id, "running": True, "n": next(self.nonce)}
            elif not w["running"]:
                w["running"], w["n"] = True, next(self.nonce)
        self.view.open(key, beside=key)
        self._tell()
        return "running"

    def _window_dock(self, camera_id, name):
        """The camera's window dock, made from the template the first time, its title the camera's name now."""
        key = window_key(camera_id)
        dock = self.store.get(key)
        if dock is None:
            root = self.tree.create_from_template(TEMPLATE, key, None, "synapse", label=name)
            for node in self.tree.subtree(root["id"]):
                self.store.update(node["id"], {"fields": _fill(node["fields"], name, camera_id),
                                               "label": _fill(node["label"], name, camera_id),
                                               "description": _fill(node["description"], name, camera_id)},
                                  node["revision"])
        elif dock["fields"].get("title") != name or dock["label"] != name:  # Renamed since: its title follows.
            self.store.update(key, {"fields": {**dock["fields"], "title": name}, "label": name}, dock["revision"])
        return key

    def _view_changed(self, view, raised):
        """A camera window's x (or anything else) shut its dock: that window ends and its camera stops."""
        with self.lock:
            gone = [k for k in self.windows if not view.is_open(k)]
            for key in gone:
                self.windows.pop(key, None)
        if gone:
            self._tell()

    def window_act(self, camera_id, act):
        """Open, start, stop or close camera_id's window as the panel's Open and Close, the window's Start and Stop and
        its x do (camera_window; an agent's open and start only on the owner's Approve). Returns the window's state:
        running, stopped or closed. CameraError for a camera not listed, one not here (open), or no window (start,
        stop)."""
        state = self.window_of(camera_id)
        if act == "open":
            return self.open(camera_id)
        key = window_key(camera_id)
        with self.lock:
            state = self.window_of(camera_id)
            if act == "close":
                changed = self.windows.pop(key, None) is not None
            else:
                if state is None:
                    raise CameraError(f"no window is open for {self.name_of(camera_id)}: open it first")
                w = self.windows[key]
                changed = w["running"] != (act == "start")
                if changed:
                    w["running"] = act == "start"
                    if w["running"]:
                        w["n"] = next(self.nonce)
            out = "closed" if act == "close" else "running" if self.windows[key]["running"] else "stopped"
        if act == "close" and changed:
            self.view.close(key)
        if changed:
            self._tell()
        return out

    def window_still(self, camera_id, n):
        """Whether a window's stream (camera_id, its n) is still wanted: the window is open, on, and not restarted."""
        with self.lock:
            w = self.windows.get(window_key(camera_id))
            return w is not None and w["running"] and w["n"] == n

    def window_view(self, view_node):
        """What a camera window shows (its camera_view node's words): {name, state, text, src, running}. src is its
        stream on the tool server's port while the window is on and the camera here."""
        words = view_node["fields"]["words"]
        camera_id = view_node["fields"]["camera"]
        with self.lock:
            row = self._rows().get(camera_id)
            w = self.windows.get(window_key(camera_id))
            name, src = _cut(row["name"] if row else camera_id, LABEL_MAX), None
            if w is None or not w["running"]:
                state, text = "stopped", words["stopped"]
            elif row is None or not row["available"]:
                state, text = "failed", words["disconnected"]
            else:
                status, said = self.feeds.status(camera_id)
                state, text = ("failed", fill(words["error"], reason=said.removeprefix("Error: "))) \
                    if status == "failed" else ("running", words["live"])
                if self.port is not None:
                    src = self.src(camera_id, w["n"])
            return {"name": name, "state": state, "text": text[:300], "src": src,
                    "running": bool(w and w["running"])}

    # The Cameras panel's lines (control.py _camera_lines) ------------------------------------------------------------
    def lines(self, node):
        """The Cameras panel as its camera list node (words and acts) says it: {items, gone, empty}. items: Automatic
        first, then each camera here and the owner's own pick while its device is away, each {id, label, text, status,
        acts, current}; gone: the cameras not connected, {label, text}; empty: the hint when no camera is listed."""
        f = node["fields"]
        words, kinds = f["words"], f["kinds"]
        acts_by = {a["id"]: a for a in f["acts"]}
        with self.lock:
            rows, chosen = self.values()
            if not rows:
                return {"items": [], "gone": [], "empty": f["empty"]}
            running = set(self.feeds.running())
            names = {r["id"]: r["name"] for r in rows}
            own = chosen if chosen in names else AUTO  # One no longer listed shows as automatic.
            shown_id = self.picked()
            shown = names.get(shown_id)
            win = {r["id"]: self.windows.get(window_key(r["id"])) for r in rows}

        def what(r):  # Its type, and its device when its name does not already say it.
            named = r["device"].casefold() in r["name"].casefold()
            return kinds.get(r["kind"], r["kind"]) + ("" if named else fill(words["device"], device=r["device"]))

        def act(act_id, name):
            a = acts_by[act_id]
            out = {"id": act_id, "label": a["label"], "tip": _cut(fill(a["tip"], name=name), LABEL_MAX)}
            if a.get("icon"):
                out["icon"] = a["icon"]
            return out

        auto = {"id": AUTO, "label": words["automatic"], "status": None, "acts": [], "current": own == AUTO,
                "text": (fill(words["showing"], name=shown) if shown else words["none_connected"]) if own == AUTO
                else ""}
        if own != AUTO:
            auto["acts"] = [act("auto", words["automatic"])]
        items, gone = [auto], []
        for r in rows:
            if not r["available"] and r["id"] != own:
                gone.append({"label": _cut(r["name"], LABEL_MAX), "text": what(r)})
                continue
            item, said, w = {"id": r["id"], "label": _cut(r["name"], LABEL_MAX), "text": what(r), "status": None,
                             "acts": [], "current": r["id"] == own}, [], win[r["id"]]
            if not r["available"]:  # the owner's own pick, its device away: what shows meanwhile is said on its own line.
                said.append(fill(words["waiting"], device=r["device"] or r["name"]))
            elif r["id"] == shown_id:  # Automatic's line names it too, when it is Automatic's choice.
                said.append(words["on_screens"] + ("" if own in (AUTO, r["id"]) else words["for_now"]))
            if w is not None:
                said.append(words["window_open"] + ("" if w["running"] else words["window_stopped"]))
            if r["id"] in running:
                said.append(words["camera_on"])
            if said:
                text = ", ".join(said)
                item["status"] = {"state": "running" if r["id"] in running else "stopped",
                                  "text": _cut(text[0].upper() + text[1:], STATUS_MAX)}
            acts = [] if r["id"] == own or not r["available"] else [act("screen", r["name"])]
            if w is not None:
                acts.append(act("close", r["name"]))
            elif r["available"]:
                acts.append(act("open", r["name"]))
            item["acts"] = acts
            items.append(item)
        return {"items": items[:ROWS_MAX], "gone": gone[:ROWS_MAX], "empty": None}

    def act(self, node, camera_id, act_id):
        """A Cameras line's control, only one it offers now: Automatic's or a camera's Show on your screens (sets the
        pick), a camera's Open or Close (its window, as camera_window does). Returns its status (saved, opened,
        closed); CameraError when refused."""
        words = node["fields"]["words"]
        offered = {a["id"] for item in self.lines(node)["items"] if item["id"] == camera_id for a in item["acts"]}
        if act_id not in offered:
            raise CameraError(fill(words["not_offered"], act=str(act_id)[:20]))
        if act_id in ("auto", "screen"):
            return self.set_pick(AUTO if act_id == "auto" else camera_id)
        return {"running": "opened"}.get(self.window_act(camera_id, act_id), "closed")

    # Agent tools ----------------------------------------------------------------------------------------------------
    def listing(self):
        """cameras_list: each listed camera (id, name, kind, position, here now), its window (None, running or
        stopped) and whether it is on, the camera pick and the camera screens show now (shown). Never a stream address
        or device path."""
        with self.lock:
            running = set(self.feeds.running())
            rows, chosen = self.values()
            cameras = [{"id": r["id"], "name": r["name"], "kind": r["kind"], "position": r["position"],
                        "here": r["available"], "window": self.window_of(r["id"]), "on": r["id"] in running}
                       for r in rows]
            return {"cameras": cameras, "pick": chosen, "shown": self.picked()}

    # Screens (Synapse_Overlay cameras.py screen_view, screen_stream, screen_still, _screens) ----------------------
    def screen_view(self, serial, token):
        """What a screen's Camera tab or TV panel shows: {name, state, text, src} (src: its stream on this origin, which
        changes with the pick and the mode, so the page reconnects). Its words are the screen list's page words."""
        words = self.screens.page_words() if self.screens is not None else {}
        chosen = self.picked()
        with self.lock:
            row, allowed, epoch = self._rows().get(chosen), self.allowed_was, self.epoch
        if row is None:
            return {"name": None, "state": "stopped", "text": words.get("no_camera", ""), "src": None}
        if not allowed:
            return {"name": row["name"], "state": "off", "text": words.get("mode_off", ""), "src": None}
        status, said = self.feeds.status(chosen)
        return {"name": row["name"], "state": "failed" if status == "failed" else "running",
                "text": said if status == "failed" else words.get("live", ""),
                "src": f"/camera/stream?s={serial}&t={token}&n={epoch}"}

    def screen_stream(self, serial):
        """(camera id, epoch, fps) a screen's stream shows now, or None when it shows no camera."""
        chosen = self.picked()
        row = self.screens.row_of(serial) if self.screens is not None else None
        with self.lock:
            if chosen is None or not (row and row.get("show_camera")):
                return None
            return chosen, self.epoch, row.get("fps") or 30

    def screen_still(self, serial, camera_id, epoch):
        """Whether a screen's stream is still wanted: the same pick and mode, the screen still shows the camera, and
        (on a TV) the owner has not closed its panel."""
        row = self.screens.row_of(serial) if self.screens is not None else None
        with self.lock:
            if self.epoch != epoch or self.pick_was != camera_id:
                return False
        return bool(row and row.get("show_camera")) and (serial, TV_PANEL[0]) not in self.screens.panel_closed

    def _screens_tick(self):
        """Each TV that shows the camera wants its panel (unless the owner closed it); a phone whose camera runs serves."""
        screens = self.screens
        devices = screens.devices()
        node = screens.holder()
        size = (node or {}).get("fields", {}).get("tv_panel") or {}
        name, path = TV_PANEL
        listed = set()
        for r in screens.rows():
            serial, d = r["serial"], devices.get(r["serial"])
            listed.add(serial)
            if r.get("show_camera") and d is not None and d["kind"] == "tv" and size \
                    and (serial, name) not in screens.panel_closed:
                screens.overlay(serial, name, path, size["width"], size["height"])
            else:
                screens.overlay_off(serial, name)
        with screens.overlay_lock:
            wanted = list(screens.overlays)
        for serial in wanted:
            if serial not in listed:  # Its row was removed.
                screens.overlay_off(serial, name)
        serving = {}
        for camera_id in self.feeds.running():
            serial = (self.found.get(camera_id) or {}).get("adb")
            if serial in devices:
                serving[serial] = devices[serial]["transport"]
        screens.serving = serving

    # The tick and the end ----------------------------------------------------------------------------------------------
    def start(self):
        self.thread = threading.Thread(target=self._run, daemon=True, name="cameras")
        self.thread.start()

    def _run(self):
        due = 0.0
        while not self.stopping.is_set():
            try:
                self.tick(due)
            except Exception as e:  # noqa: BLE001 - logged; the next tick tries again.
                self.emit(f"cameras: tick failed: {type(e).__name__}: {e}"[:400])
            if self.clock() >= due:
                due = self.clock() + self.timing()["find_s"]
            self.stopping.wait(1.0)

    def tick(self, find_due=0.0):
        """About once a second: find cameras when due; stop cameras no window views; tell listeners when what runs
        changed (a window's picture says Live or why not)."""
        allowed = bool(self.feeds.tick())
        if self.clock() >= find_due:
            self.refresh()
        chosen = self.picked()
        with self.lock:
            if allowed != self.allowed_was or chosen != self.pick_was:  # Screens' pictures reconnect; windows' keep on.
                self.epoch += 1
            self.allowed_was, self.pick_was = allowed, chosen
        if self.screens is not None:
            self._screens_tick()
        running = self.feeds.running()
        statuses = tuple(self.feeds.status(c) for c in sorted({w["id"] for w in list(self.windows.values())}))
        if (running, statuses) != self.running_was:
            self.running_was = (running, statuses)
            self._tell()

    def _tell(self):
        for listener in list(self.listeners):
            listener()

    def close(self):
        """Synapse is stopping: every camera stops and every stream ends (before the server closes)."""
        self.stopping.set()
        self.feeds.close()


def _fill(value, name, camera_id):
    """A camera window's copy of the template with {name} and {camera} filled (as apps._fill_text fills {name})."""
    if isinstance(value, str):
        return value.replace("{name}", name).replace("{camera}", camera_id)
    if isinstance(value, dict):
        return {k: _fill(v, name, camera_id) for k, v in value.items()}
    if isinstance(value, list):
        return [_fill(v, name, camera_id) for v in value]
    return value


CAMERA = {"type": "string", "pattern": "^[A-Za-z0-9._-]{1,72}$"}


def capabilities(cameras=None):
    """camera.pick and camera.window, run by the Cameras panel's lines and a camera window's Start and Stop (the owner's
    clicks; an agent's camera_window goes through the tool, tools.py)."""
    from ..capabilities import Capability, CapabilityError

    def here(ctx):
        return [] if cameras is not None else ["cameras are not run here"]

    def run(work):
        def go(ctx):
            try:
                ctx.report("done", result={"status": work(ctx)})
            except CameraError as e:
                raise CapabilityError(str(e)) from None
        return go

    def camera(ctx):  # The camera named, else the camera of the window the element sits in (its Start and Stop).
        return ctx.inputs.get("camera") or ctx.element["fields"].get("camera")

    return [Capability("camera.pick", "Sets the camera screens show: auto (a phone's back camera first, then its "
                       "front, then any other) or a camera here now. Only the Cameras panel sets it.",
                       {"type": "object", "additionalProperties": False, "required": ["camera"],
                        "properties": {"camera": CAMERA}},
                       run(lambda ctx: cameras.set_pick(ctx.inputs["camera"])), prepare=here),
            Capability("camera.window", "Opens, starts, stops or closes a camera's own window: open and start turn "
                       "its camera on, stop turns it off and keeps the window, close ends it.",
                       {"type": "object", "additionalProperties": False, "required": ["act"],
                        "properties": {"camera": CAMERA, "act": {"enum": ["open", "start", "stop", "close"]}}},
                       run(lambda ctx: cameras.window_act(camera(ctx), ctx.inputs["act"])), prepare=here)]
