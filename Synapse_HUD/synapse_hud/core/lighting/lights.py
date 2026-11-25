"""The PC's lights following the theme and the attention alerts, ported from Synapse_Overlay's lighting/lights.py
(docs/reference/overlay-buttons/lights.md): one worker thread of its own, never holding the store's lock or the window
host's while it talks to a device (the store is read and written in short calls between device calls, as the overlay
reads its registry under the hub's lock and lets it go before any device call).

The settings are the light list's (kind light_list, hud.lights.list): lighting_follow, lighting_off,
lighting_brightness, lighting_devices, lighting_openrgb and lighting_openrgb_detectors, as the overlay's lighting-*
settings. Only the Lights panel (the owner's clicks) and lights_set change the first three. lighting_alerts (a row in the
Settings window's Lighting group) and lighting_alert_look say what an attention item the owner has not seen puts on every
zone (plan.alert, from core/attention.py alerting).

lighting_follow off (the default): no route is open; turning it off closes both, so iCUE has its devices back and
Synapse's OpenRGB ends. The iCUE route runs through the lighting keeper (keeper.py), which outlives the HUD: at the HUD's
stop that route is only left, so the Corsair devices keep their last colours through a restart. On: each route opens on
its own thread (iCUE may take seconds to answer, OpenRGB longer), and every find_s seconds the open routes list their
devices into lighting_devices, kept as cameras are (a device already listed keeps its name and whether the owner has it
on; one not found stays, marked gone; a new one is added on). A route that failed is opened again at the next finding.
A route that opened under settle_s ago and listed nothing or more than before is listed again soon_s later, since
OpenRGB answers before its detection has found every device. An open OpenRGB route that did not list a device the owner has
on asks OpenRGB to detect again, at a listing at least rescan_s after it opened and after its last rescan, at most
rescans times (its detection at start can miss a device another program held then, as Armoury Crate the board's
controller); its devices are painted again once it lists again. Those times, idle_s and fps are the light list's
lighting_timing; the routes' zone map, OpenRGB's port, its ARGB headers' LED count and the devices that show one colour
are its lighting_zones, lighting_openrgb_port, lighting_argb_leds and lighting_fixed_colours (a change to any of them
opens the routes again).

Each device that is on and here is painted with plan.frame's colours only when they change (sending the same colour
again makes a second writer take turns with it, which flickers); idle_s or 1/fps seconds later the frame is worked out
again (fps while the theme breathes or an alert shows). The colours are the theme in use's, or the theme a
layout kept for the lights (the themes store's lights_theme, the overlay's lights_skin), its palette as the skin's part
named by the light list's skin_part changes it. A device that refuses is left until the next finding, its status saying
why; the others still paint. Switching a device off lets it go (iCUE takes it back).

Whenever what the lights do changes (not each animation frame), <runtime>/lighting/state.json says it (state.schema.json,
the overlay's overlay-lighting-state.v1 with the HUD's theme): per device its colour, pattern, who controls it and its
status; per route its state and why. A Corsair device Synapse is not painting is iCUE's while iCUE runs, else its own
(the process list says, read at most every find_s; iCUE is never asked). When the worker stops, the file says every
device is given back, but an iCUE device the keeper still lights, which it says keeps its last colour.

What each status says is the light list's words (fields.words and fields.routes).
"""
from __future__ import annotations

import ctypes
import json
import os
import re
import threading
import time
from datetime import datetime
from pathlib import Path

import psutil
from jsonschema import Draft202012Validator

from ..attention import alerting
from ..kinds import rule
from ..settings import Registry
from ..store import RecordInvalid, StaleRevision
from ..themes import STORE_ID as THEMES, theme_in_use
from ..tree import Tree
from . import plan
from .drivers import OpenRgb
from .keeper import KeptIcue

KIND = "light_list"
NAME_MOST = 24
FIELDS = ("name", "id", "route", "zone", "on", "available")
SPI_GETCLIENTAREAANIMATION = 0x1042
ROUTES = ("icue", "openrgb")
ROUTE_CLOSE_S = 70  # How long a stop waits for a route still opening (OpenRGB's start gives up within it once stopping).
CLOSE_S = ROUTE_CLOSE_S * len(ROUTES) + 30  # A stop waits for the worker as long as closing every route can take.
LET_GO = {"icue": "icue", "openrgb": "device"}  # Who has a device's lights when Synapse is not painting it.
ICUE_EXE = "icue.exe"
REPLACE_TRIES, REPLACE_WAIT_S = 5, 0.05  # A reader holds the state file for a moment (Windows refuses the replace).
STATE_SCHEMA = Path(__file__).with_name("state.schema.json")
SETTINGS = ("lighting_follow", "lighting_off", "lighting_brightness")


class LightsError(ValueError):
    """A lighting change refused, in the words the Lights panel says ("Not done: ...")."""


def icue_running():
    """Whether iCUE's own program runs, from the process list (iCUE is not asked)."""
    return any((p.info["name"] or "").casefold() == ICUE_EXE for p in psutil.process_iter(["name"]))


def _replace(tmp, path, sleep=time.sleep):
    """os.replace, tried again while Windows refuses it because a reader has path open (PermissionError)."""
    for n in range(REPLACE_TRIES):
        try:
            return os.replace(tmp, path)
        except PermissionError:
            if n == REPLACE_TRIES - 1:
                raise
            sleep(REPLACE_WAIT_S)


def windows_reduce_motion():
    """Whether Windows has animation effects off (Settings, Accessibility, Visual effects)."""
    on = ctypes.c_int(1)
    if not ctypes.windll.user32.SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, ctypes.byref(on), 0):
        return False
    return not on.value


def reduce_motion(setting, windows=windows_reduce_motion):
    return setting == "always" or (setting == "follow_windows" and windows())


def fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def _name(text, taken):
    base = " ".join(re.sub(r"[^ -~]", " ", text).split())[:NAME_MOST].strip() or "Device"
    name, n = base, 2
    while name.casefold() in taken:
        suffix = f" {n}"
        name, n = base[:NAME_MOST - len(suffix)].strip() + suffix, n + 1
    return name


def devices_most(store):
    """The lighting_devices setting's maxItems, as the light_list kind declares it."""
    return store.kinds.by_name[KIND]["fields"]["declares_settings"]["lighting_devices"]["maxItems"]


def merge(rows, found, most):
    """lighting_devices after a finding, at most `most` rows (devices_most). found: [{id, name, route, zone}] from every
    route that is open."""
    by_id = {f["id"]: f for f in found}
    out = [{**r, "route": by_id[r["id"]]["route"], "zone": by_id[r["id"]]["zone"], "available": True}
           if r["id"] in by_id else {**r, "available": False} for r in rows]
    known, taken = {r["id"] for r in rows}, {r["name"].casefold() for r in rows}
    for f in found:
        if f["id"] not in known:
            name = _name(f["name"], taken)
            taken.add(name.casefold())
            known.add(f["id"])
            out.append({"name": name, "id": f["id"], "route": f["route"], "zone": f["zone"], "on": True,
                        "available": True})
    while len(out) > most:
        gone = next((i for i, r in enumerate(out) if not r["available"]), None)
        if gone is None:
            break
        del out[gone]
    return [{k: r[k] for k in FIELDS} for r in out[:most]]


# The store: the light list, its values, the theme the lights show --------------------------------------------------

def holder(store):
    """The light list node that keeps the lighting settings (the first, by id), or None."""
    nodes = sorted(store.nodes(KIND), key=lambda n: n["id"])
    return nodes[0] if nodes else None


def values(store, node=None):
    """The lighting settings as the light list keeps them (its kind's defaults where not set), or None with no list."""
    node = node or holder(store)
    return Tree(store).settings(node["id"])["values"] if node is not None else None


def kept_theme(store):
    """The theme the lights keep while another is in use (the themes store's lights_theme), or None: it holds only
    while the theme it was kept for is still the one in use, so the theme switched any other way (the Settings window,
    say) has the lights follow it, as the overlay's set_skin lets lights_skin go."""
    home = store.get(THEMES)
    kept = (home or {}).get("settings", {}).get("lights_theme")
    if not isinstance(kept, dict) or kept.get("while") != theme_in_use(store)["id"]:
        return None
    found = store.get(kept.get("theme"))
    return found if found is not None and found["kind"] == "theme" else None


def source(store, part):
    """What the lights follow (the overlay's Styles.lighting): {"palette": the theme's palette as its skin's part
    changes it, "lighting": the theme's lighting block or None, "theme": its id, "kept": whether a layout kept it}."""
    from ..drawing import palette
    kept = kept_theme(store)
    theme = kept or theme_in_use(store)
    skin = next((s for s in store.nodes("skin") if s["fields"].get("theme") == theme["id"]), None)
    return {"palette": palette(store, theme, skin, part), "lighting": theme["fields"].get("lighting"),
            "theme": theme["id"], "kept": kept is not None}


def _set_settings(store, node_id, changes):
    """Some of the light list's own settings at once, checked by the light_list kind's schema."""
    for _ in range(3):
        node = store.get(node_id)
        if node is None:
            raise LightsError("the lights are not set up")
        settings = {**node["settings"], **changes}
        if settings == node["settings"]:
            return False
        try:
            store.update(node_id, {"settings": settings}, node["revision"])
        except StaleRevision:
            continue
        return True
    raise LightsError("the lights kept changing; nothing changed")


def set_values(store, wanted):
    """Set any of lighting_follow, lighting_off and lighting_brightness, each through the light list's schema (type,
    range and step checked), as the overlay's registry.set; a refusal is '<title>: <reason>' and changes nothing."""
    node = holder(store)
    if node is None:
        raise LightsError("the lights are not set up")
    unknown = sorted(set(wanted) - set(SETTINGS))
    if unknown or not wanted:
        raise LightsError(f"name one or more of {', '.join(SETTINGS)}")
    try:
        return _set_settings(store, node["id"], dict(wanted))
    except RecordInvalid as e:
        titles = {r["setting"]: r["title"] for r in node["fields"].get("rows") or []}
        for err in e.errors:
            for name in wanted:
                if err.startswith(f"settings/{name}"):
                    _, _, why = err.partition(": ")
                    raise LightsError(f"{titles.get(name, name)}: {why[:300]}") from None
        raise LightsError("; ".join(e.errors)[:300]) from None


# The Lights panel (control.py _lights): the PC lights card, a row per setting from its schema ------------------------

def page(store, node):
    """The Lights panel: the card (heading and one row per setting the list declares: its title, help line and kind
    from its schema, with its value), or the hint when none of them is declared."""
    from ..settings import kind_of
    f = node["fields"]
    declared = store.kinds.by_name[KIND]["fields"]["declares_settings"] if KIND in store.kinds.by_name else {}
    now = values(store, node) or {}
    rows = []
    for r in f.get("rows") or []:
        schema = declared.get(r["setting"])
        if schema is None or store.kinds.settings.get(r["setting"]) != KIND:
            continue
        row = {"control": r["setting"], "kind": kind_of(schema), "label": r["title"]}
        if r.get("help"):
            row["help"] = r["help"]
        value = now.get(r["setting"])
        if row["kind"] == "toggle":
            row["value"] = bool(value)
        elif row["kind"] == "slider":
            row.update(value=value if value is not None else schema.get("minimum", 0),
                       min=schema.get("minimum", 0), max=schema.get("maximum", 100), step=schema.get("multipleOf", 1))
            if r.get("unit"):
                row["unit"] = r["unit"]
        else:
            continue  # The three lighting settings are switches and a slider only.
        rows.append(row)
    if not rows:
        return {"hint": f["hint"], "groups": []}
    return {"groups": [{"id": "lights", "label": f["heading"], "rows": rows}]}


def find_row(page_data, control):
    """The row a click names, or None when the panel no longer draws it."""
    return next((r for g in page_data["groups"] for r in g["rows"] if r["control"] == control), None)


def capabilities(lights=None):
    """lights.set: what a row of the Lights panel runs on the owner's click (an agent's lights_set goes through the tool,
    tools.py, with its own permission)."""
    from ..capabilities import Capability, CapabilityError

    def run(ctx):
        name, value = ctx.inputs["setting"], ctx.inputs["value"]
        try:
            changed = set_values(ctx.store, {name: value})
        except LightsError as e:
            raise CapabilityError(str(e)) from None
        if lights is not None:
            lights.wake.set()
        ctx.report("done", result={"setting": name, "value": value, "changed": changed})

    return [Capability("lights.set", "Sets one of the PC's lights settings at once: lighting_follow (the lights follow "
                       "the theme; off gives iCUE the lights back), lighting_off (every light Synapse controls off) or "
                       "lighting_brightness (5 to 100, step 5).",
                       {"type": "object", "additionalProperties": False, "required": ["setting", "value"],
                        "properties": {"setting": {"enum": list(SETTINGS)}, "value": {}}}, run)]


# The worker ----------------------------------------------------------------------------------------------------------

class _Route:
    """A route and its state: closed, opening (on its own thread), open or failed (with why)."""

    def __init__(self, driver):
        self.driver, self.state, self.why, self.thread = driver, "closed", None, None
        self.opened, self.count = None, 0  # When it last opened (clock), how many devices it last listed.
        self.rescans, self.rescan_due = 0, 0.0  # Rescans asked since it opened, and when the next may be.
        self.relist = False  # Rescanned and not listed since: its devices' old objects are not painted.


def failure(route):
    """Why a route that is not open last failed, or None."""
    return route.why if route is not None and route.state != "open" else None


class Lights:
    """The lights worker over the store. folder: <runtime>/lighting (the keeper's folder, OpenRGB's config in its
    openrgb folder); state_path: <runtime>/lighting/state.json, or None to write none; bundled_openrgb: an OpenRGB.exe
    shipped in <runtime>/tools, used while lighting_openrgb is empty, as the overlay's. make_routes(values, stopping)
    -> {name: driver}, windows(), icue_running() and clock: stand-ins in tests."""

    def __init__(self, store, folder, emit=print, make_routes=None, windows=windows_reduce_motion,
                 clock=time.monotonic, state_path=None, icue_running=icue_running, bundled_openrgb=None):
        self.store, self.folder, self.emit, self.windows, self.clock = store, Path(folder), emit, windows, clock
        self.make_routes = make_routes or self._routes
        self.bundled_openrgb = bundled_openrgb
        self.routes = {}  # name -> _Route, while follow is on
        self.refused = {}  # device id -> why, until the next finding (not a soon listing)
        self.retry_due = 0.0  # When the refused devices are tried again: at most every find_s.
        self.painted = {}  # device id -> the zones last painted
        self.kept = {}  # device id -> the zones the keeper still shows, once the worker stopped
        self.fixed = {}  # device id -> the one colour its LEDs show, in words, as its route listed it
        self.status = {}  # device id -> (state, text), what its status says
        self.lock = threading.Lock()  # Only around status, read by lights_get from the tool server's threads.
        self.find_due = 0.0
        self.wake = threading.Event()
        self.stopping = self.closing = False
        self.route_key = None  # What opened the routes (OpenRGB.exe and detectors); None while follow is off.
        self.worker = None
        self.said = None
        self.state_path, self.recorded, self.record_said = state_path, None, None
        self.written, self.check_due, self.record_due = None, 0.0, 0.0
        self.icue_running, self.icue_seen = icue_running, None  # (when to look again, whether iCUE ran)
        self.timing = self._timing()  # lighting_timing as last read (each step reads it again).
        store.listeners.append(self.wake.set)  # Any write (a setting changed, the theme switched): look again now.

    def _timing_now(self):
        """lighting_timing as the worker last read it, for the routes to read at each wait."""
        return self.timing

    def _timing(self):
        """lighting_timing as the light list has it, else as its kind ships it (no light list: nothing is driven)."""
        node = holder(self.store)
        if node is not None:
            return values(self.store, node)["lighting_timing"]
        return self.store.kinds.by_name[KIND]["fields"]["default_settings"]["lighting_timing"]

    def openrgb_exe(self, v):
        """The OpenRGB.exe to run: the owner's lighting_openrgb, else the bundled copy when it is there, else "" (OpenRGB
        not used). Either way OpenRgb.open refuses any build but OpenRGB 1.1 and runs only the allowed detectors."""
        if v.get("lighting_openrgb"):
            return v["lighting_openrgb"]
        b = self.bundled_openrgb
        return str(b) if b is not None and Path(b).is_file() else ""

    def _routes(self, v, stopping):
        zones = v["lighting_zones"]
        routes = {"icue": KeptIcue(self.folder, zones["icue"], zones["other"], self._timing_now)}
        exe = self.openrgb_exe(v)
        if exe:
            names = [r["name"] for r in v["lighting_openrgb_detectors"]]
            routes["openrgb"] = OpenRgb(exe, names, self.folder / "openrgb", v["lighting_openrgb_port"],
                                        v["lighting_argb_leds"], zones["openrgb"], zones["other"],
                                        {f["name"]: f["colour"] for f in v["lighting_fixed_colours"]},
                                        self._timing_now, stopping=stopping)
        return routes

    # Start and stop ---------------------------------------------------------------------------------------------------
    def start(self):
        self.worker = threading.Thread(target=self._run, daemon=True, name="lighting")
        self.worker.start()

    def close(self):
        """Synapse is stopping: Synapse's OpenRGB ends; the iCUE route is left, so the keeper keeps its colours."""
        self.stopping = True
        self.wake.set()
        if self.worker is not None:
            self.worker.join(CLOSE_S)
            if self.worker.is_alive():  # Said, so a log with no stopped state shows why.
                self.emit({"lighting": "stop not finished", "reason": f"the worker still ran {CLOSE_S} s on"})
        else:
            self._close_routes()
            self._record_stopped()
        try:
            self.store.listeners.remove(self.wake.set)
        except ValueError:
            pass

    def _run(self):
        try:
            while not self.stopping:
                try:
                    moving = self.step()
                except Exception as e:  # noqa: BLE001 - said once per distinct reason; the next step tries again.
                    moving, reason = False, f"{type(e).__name__}: {e}"[:300]
                    if reason != self.said:
                        self.said = reason
                        self.emit({"lighting": "step failed", "reason": reason})
                self.wake.wait(1 / self.timing["fps"] if moving else self.timing["idle_s"])
                self.wake.clear()
        finally:
            self._close_routes()
            self._record_stopped()

    # What is set now ----------------------------------------------------------------------------------------------------
    def _now(self):
        """(light list node, its values with motion_reduce, its words) as the store has them now, or (None, None, None)."""
        node = holder(self.store)
        if node is None:
            return None, None, None
        v = dict(values(self.store, node))
        self.timing = v["lighting_timing"]
        v["motion_reduce"] = Registry(self.store).look().get("motion_reduce")
        return node, v, {**node["fields"]["words"], "routes": node["fields"]["routes"]}

    # Routes -----------------------------------------------------------------------------------------------------------
    def _open(self, route, words):
        try:
            route.driver.open()
            route.state, route.why = "open", None
        except Exception as e:  # noqa: BLE001 - a route that cannot open is said in its devices' statuses.
            route.state, route.why = "failed", f"{words['routes'][route.driver.route]}: {e}"[:200]

    def _close_route(self, route):
        if route.thread is not None:
            route.thread.join(ROUTE_CLOSE_S)
        mine = {k: z for k, z in self.painted.items() if k.startswith(route.driver.route + "-")}
        for key in mine:
            del self.painted[key]
        try:
            if self.stopping and hasattr(route.driver, "leave"):  # The keeper goes on lighting them.
                route.driver.leave()
                self.kept.update(mine)
            else:
                route.driver.close()
        except Exception as e:  # noqa: BLE001 - closing goes on for the other route.
            self.emit({"lighting": "close failed", "route": route.driver.route, "reason": f"{e}"[:300]})
        route.state = "closed"

    def _close_routes(self):
        routes, self.routes, self.closing = self.routes, {}, True  # A route still opening gives up.
        try:
            for route in routes.values():
                self._close_route(route)
        finally:
            self.painted, self.refused, self.closing = {}, {}, False

    def _find(self, node, v, words, now):
        """Open the routes not open (each on its own thread), list the open ones' devices and keep the list. Returns
        whether a route just opened is still settling (listed nothing, or more than last time), to be listed soon."""
        if not self.routes:
            self.routes = {n: _Route(d) for n, d in
                           self.make_routes(v, lambda: self.stopping or self.closing).items()}
        found, soon = [], False
        if now >= self.retry_due:  # A soon listing keeps the refusals: each try of a refused device costs (iCUE).
            self.refused, self.retry_due = {}, now + self.timing["find_s"]
        for route in self.routes.values():
            if route.state in ("closed", "failed"):
                route.state = "opening"
                route.thread = threading.Thread(target=self._open, args=(route, words), daemon=True,
                                                name=f"lighting-{route.driver.route}")
                route.thread.start()
            elif route.state == "open":
                try:
                    listed = route.driver.find()
                    route.relist = False
                    found += [{**d, "route": route.driver.route} for d in listed]
                    self.fixed.update({d["id"]: d.get("fixed") for d in found})
                    if route.opened is not None and now - route.opened < self.timing["settle_s"] and \
                            (not listed or len(listed) > route.count):
                        soon = True
                    route.count = len(listed)
                    if self._rescan(route, v["lighting_devices"], listed, now):
                        soon = True
                except Exception as e:  # noqa: BLE001 - the route closes and opens again at the next finding.
                    self._close_route(route)
                    route.state, route.why = "failed", f"{words['routes'][route.driver.route]}: {e}"[:200]
        rows = v["lighting_devices"]
        new = merge(rows, found, devices_most(self.store))
        if new != rows:
            try:
                _set_settings(self.store, node["id"], {"lighting_devices": new})
            except (RecordInvalid, LightsError) as e:
                self.emit({"lighting": "devices not kept", "reason": f"{e}"[:300]})
        return soon

    def _rescan(self, route, rows, listed, now):
        """A route that can rescan (OpenRGB) and did not list a device the owner has on asks for a rescan, at most
        lighting_timing's rescans times since it opened, at a listing at least rescan_s after it opened and after its
        last rescan (listings come find_s apart, soon_s while it settles). Each of its devices is painted again once the
        route lists again, as detection empties OpenRGB's list and makes each one anew (an old device object's index
        may then be another device's). Returns whether it asked."""
        if not hasattr(route.driver, "rescan") or route.rescans >= self.timing["rescans"] or now < route.rescan_due:
            return False
        here = {d["id"] for d in listed}
        missing = [r["name"] for r in rows if r["route"] == route.driver.route and r["on"] and r["id"] not in here]
        if not missing:
            return False
        route.driver.rescan()
        route.rescans, route.relist = route.rescans + 1, True
        route.rescan_due, route.opened, route.count = now + self.timing["rescan_s"], now, 0  # Listed soon, as opened.
        for key in [k for k in self.painted if k.startswith(route.driver.route + "-")]:
            del self.painted[key]
        self.emit({"lighting": "rescan", "route": route.driver.route, "missing": missing[:8], "try": route.rescans})
        return True

    # Painting ---------------------------------------------------------------------------------------------------------
    def step(self):
        """Work out the frame and paint what changed; returns whether an effect is moving (the theme's breathe or an
        alert)."""
        node, v, words = self._now()
        if node is None:  # No light list: nothing is driven.
            if self.routes:
                self._close_routes()
            self._say({})
            return False
        reduce = reduce_motion(v["motion_reduce"], self.windows)
        if not v["lighting_follow"]:
            if self.routes:
                self._close_routes()
            self.route_key = None  # Turned on again: every route opens and lists at once.
            self._say({})
            self._record(node, v, words, {}, reduce)
            return False
        key = json.dumps([self.openrgb_exe(v), v["lighting_openrgb_detectors"], v["lighting_zones"],
                          v["lighting_openrgb_port"], v["lighting_argb_leds"], v["lighting_fixed_colours"]],
                         sort_keys=True)
        if key != self.route_key:  # What opens the routes changed (or follow just came on): built again below.
            if self.routes:
                self._close_routes()
            self.route_key, self.find_due, self.retry_due = key, 0.0, 0.0
        now = self.clock()
        for r in self.routes.values():
            if r.state == "open" and r.thread is not None:  # Just opened: its devices are listed now.
                r.thread.join()
                r.thread, r.opened, r.count, self.find_due = None, now, 0, 0.0
                r.rescans, r.rescan_due, r.relist = 0, now + self.timing["rescan_s"], False
        if now >= self.find_due:
            self.find_due = now + self.timing["find_s"]
            if self._find(node, v, words, now):  # min: a setting changed meanwhile keeps its finding now.
                self.find_due = min(self.find_due, now + self.timing["soon_s"])
            node, v, words = self._now()
            if node is None:
                return False
        src = source(self.store, node["fields"].get("skin_part"))
        shown = plan.alert(alerting(self.store), v["lighting_alerts"], v["lighting_alert_look"])
        zones, moving = plan.frame(src, shown, v["lighting_brightness"] / 100, v["lighting_off"], reduce, now,
                                   v["lighting_breathe"], v["lighting_alert_look"])
        routes_word = words["routes"]
        status = {}
        for row in v["lighting_devices"]:
            key, route = row["id"], self.routes.get(row["route"])
            why = failure(route)  # Kept while it tries again, so it does not flick back to Connecting.
            if not row["available"]:  # Its route failing is why it is gone, when it is.
                if why:
                    status[key] = ("failed", why)
                elif route is not None and route.thread is not None:  # Opening, or opened and not yet listed.
                    status[key] = ("starting", fill(words["reconnecting"], route=routes_word[row["route"]]))
                else:
                    status[key] = ("stopped", words["disconnected"])
            elif not row["on"]:
                self._let_go(route, key)
                status[key] = ("stopped", words["not_controlled"])
            elif route is None or route.state != "open":
                status[key] = ("failed", why) if why else \
                    ("starting", fill(words["connecting"], route=routes_word[row["route"]]))
            elif key in self.refused:
                status[key] = ("failed", self.refused[key])
            else:
                if not route.relist and self.painted.get(key) != zones:  # Rescanned: painted once listed again.
                    try:
                        route.driver.paint(key, zones)
                        self.painted[key] = zones
                    except Exception as e:  # noqa: BLE001 - this device waits for the next finding; others paint.
                        self.refused[key] = fill(words["refused_device"], reason=e)[:80]
                        self.painted.pop(key, None)
                        status[key] = ("failed", self.refused[key])
                        self._release(route, key)  # iCUE may have handed it over before refusing the colours.
                        continue
                fixed = self.fixed.get(key)
                status[key] = ("running", words["lights_off"] if v["lighting_off"] else
                               fill(words["on_fixed"], fixed=fixed) if fixed else words["on"])
        self._say(status)
        self._record(node, v, words, status, reduce, src, shown)
        return moving

    def _let_go(self, route, key):
        if key in self.painted and route is not None and route.state == "open":
            del self.painted[key]
            self._release(route, key)

    def _release(self, route, key):
        try:
            route.driver.let_go(key)
        except Exception as e:  # noqa: BLE001 - said; the device stays left alone.
            self.emit({"lighting": "let go failed", "device": key, "reason": f"{e}"[:300]})

    def _say(self, status):
        with self.lock:
            self.status = status

    def device_status(self, row, v, words):
        """A device's status as the overlay's cog row says it (row_view): {state, text}."""
        if not v["lighting_follow"]:
            state, text = "stopped", words["not_following"] if row["available"] else words["disconnected"]
        else:
            with self.lock:
                state, text = self.status.get(row["id"], ("stopped", words["connected"] if row["available"]
                                                          else words["disconnected"]))
        return {"state": state, "text": text}

    # The state file -------------------------------------------------------------------------------------------------
    def state(self, v, words, status, reduce, src=None, shown=None):
        """The lighting state (state.schema.json) without written, checked and pid. shown: plan.alert's answer."""
        src = src or source(self.store, (holder(self.store) or {"fields": {}})["fields"].get("skin_part"))
        zones, pattern = plan.describe(src, shown, v["lighting_brightness"] / 100, v["lighting_off"], reduce)
        _, effect = plan.theme_zones(src)
        routes = {}
        for name in ROUTES:
            r = self.routes.get(name)
            st, why = (r.state, r.why) if r is not None else ("closed", None)  # Read once: its thread sets both.
            if name == "openrgb" and not self.openrgb_exe(v):
                routes[name] = {"state": "not_set", "why": words["not_set"]}
            else:
                routes[name] = {"state": st, "why": why if st != "open" else None}
        routes["openrgb"]["looks_for"] = [d["name"] for d in v["lighting_openrgb_detectors"]]
        devices = []
        for row in v["lighting_devices"]:
            here = words["connected"] if v["lighting_follow"] else words["not_following"]
            state, text = status.get(row["id"]) or ("stopped", here if row["available"] else words["disconnected"])
            kept = self.kept.get(row["id"]) if text == words["stopped"] else None
            text = words["kept"] if kept else text
            lit = state == "running" or bool(kept)
            # Gone only when its open route listed devices without it; a route down can't say, and the device is
            # back with its own software.
            gone = not row["available"] and routes[row["route"]]["state"] == "open"
            given = LET_GO[row["route"]]
            if given == "icue" and not self._icue_here(routes["icue"]["state"]):
                given = "device"  # No iCUE to take it back: the device shows its own lighting.
            devices.append({"id": row["id"], "name": row["name"], "route": row["route"], "zone": row["zone"],
                            "on": row["on"], "here": row["available"],
                            "controller": "synapse" if lit else None if gone else given,
                            "colour": plan.hex_colour(tuple((kept or zones)[row["zone"]])) if lit else None,
                            "pattern": "static" if kept else pattern if lit else None,
                            "fixed_colour": self.fixed.get(row["id"]),
                            "state": state, "text": text})
        alert = None
        if shown is not None and not v["lighting_off"] and v["lighting_follow"]:
            alert = {"effect": pattern, "colour": shown[1], "hex": plan.hex_colour(zones[plan.ZONES[0]])}
        return {"schema_version": 1, "follow": v["lighting_follow"], "off": v["lighting_off"],
                "brightness": v["lighting_brightness"], "reduce_motion": reduce,
                "theme": {"id": src["theme"], "kept": src["kept"], "block": bool(src.get("lighting")),
                          "effect": effect},
                "alert": alert, "routes": routes, "devices": devices}

    def _icue_here(self, route_state):
        """Whether iCUE runs: yes while its route is open, else the process list, looked at most every find_s."""
        if route_state == "open":
            return True
        now = self.clock()
        if self.icue_seen is None or now >= self.icue_seen[0]:
            try:
                here = bool(self.icue_running())
            except Exception:  # noqa: BLE001 - psutil failing: said as iCUE's.
                here = True
            self.icue_seen = (now + self.timing["find_s"], here)
        return self.icue_seen[1]

    def _record_stopped(self):
        """The worker stopped and every route is closed: the file says each device is given back, not painted."""
        try:
            node, v, words = self._now()
            if node is None:
                return
            status = {r["id"]: ("stopped", words["stopped"]) for r in v["lighting_devices"] if r["available"]}
            self._record(node, v, words, status, reduce_motion(v["motion_reduce"], self.windows), force=True)
        except Exception as e:  # noqa: BLE001 - stopping goes on; the file's checked shows it stale.
            self.emit({"lighting": "state not written", "reason": f"{type(e).__name__}: {e}"[:300]})

    def _record(self, node, v, words, status, reduce, src=None, shown=None, force=False):
        """Write the state file when the state changed, and every find_s even when it has not, so checked says the
        worker is still alive. One that cannot be built, fails its schema or cannot be written is said once per reason,
        the old file is removed so nothing reads it as current, and it is tried again find_s later, not at each frame;
        force, at a stop, tries now."""
        if self.state_path is None or (not force and self.recorded is None and self.clock() < self.record_due):
            return
        try:
            doc = self.state(v, words, status, reduce, src, shown)
            if doc == self.recorded and self.clock() < self.check_due:
                return
            now = datetime.now().astimezone().isoformat(timespec="seconds")
            written = self.written if doc == self.recorded else now
            full = {**doc, "written": written, "checked": now, "pid": os.getpid()}
            errors = state_errors(full, devices_most(self.store))
            if errors:
                raise ValueError(errors[0])
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.state_path.with_name(self.state_path.name + ".tmp")
            tmp.write_text(json.dumps(full, indent=1) + "\n", encoding="utf-8", newline="\n")
            _replace(tmp, self.state_path)
        except Exception as e:  # noqa: BLE001 - said once per reason; the lights go on painting.
            reason = f"{type(e).__name__}: {e}"[:300]
            if reason != self.record_said:
                self.record_said = reason
                self.emit({"lighting": "state not written", "reason": reason})
            self.recorded, self.record_due = None, self.clock() + self.timing["find_s"]
            try:
                self.state_path.unlink(missing_ok=True)
            except OSError:
                pass  # A folder or a locked file in its place: the reader finds it stale by checked.
            return
        self.recorded, self.written, self.record_said = doc, written, None
        self.check_due = self.clock() + self.timing["find_s"]


_STATE_VALIDATORS = {}


def state_errors(doc, most):
    """'path: rule' for a lighting state document against state.schema.json, with at most `most` devices (devices_most:
    the schema holds no limit of its own)."""
    if most not in _STATE_VALIDATORS:
        schema = json.loads(STATE_SCHEMA.read_text(encoding="utf-8"))
        schema["properties"]["devices"]["maxItems"] = most
        _STATE_VALIDATORS[most] = Draft202012Validator(schema)
    return [f"{'/'.join(map(str, e.absolute_path)) or '(document)'}: {rule(e)}"
            for e in sorted(_STATE_VALIDATORS[most].iter_errors(doc), key=lambda e: list(map(str, e.absolute_path)))]


def describe(store, lights=None):
    """lights_get's answer: follow, off, brightness and each device (name, route, zone, on, here) with its status as
    the lights worker says it (state and text; null when no worker runs here)."""
    node = holder(store)
    if node is None:
        raise LightsError("the lights are not set up")
    v = values(store, node)
    words = node["fields"]["words"]
    devices = []
    for row in v["lighting_devices"]:
        status = lights.device_status(row, v, words) if lights is not None else {"state": None, "text": None}
        devices.append({"name": row["name"], "route": row["route"], "zone": row["zone"], "on": row["on"],
                        "here": row["available"], "state": status["state"], "text": status["text"]})
    return {"follow": v["lighting_follow"], "off": v["lighting_off"], "brightness": v["lighting_brightness"],
            "devices": devices}
