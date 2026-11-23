"""The Lights key, its panel and the PC's lights (docs/reference/overlay-buttons/lights.md), ported from Synapse_Overlay's
lighting package, control.py's Lights menu and agent_tools.py: the panel's rows from the light list's schema, a click
there and its refusals, the agents' lights_get and lights_set, the lights worker over its routes (listing, painting,
off, brightness, a device let go, follow off giving the lights back, the state file), the attention alerts over the
theme (lighting_alerts and its Settings row), the theme a layout keeps for the lights, and the routes' own checks.
The devices are stand-ins (the hardware boundary: iCUE's SDK, OpenRGB's server); the store, behaviours, permissions,
tools and window host are the real ones, on temp databases."""
import json
import shutil
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from synapse_hud.core import layouts
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.lighting import drivers, keeper, plan
from synapse_hud.core.lighting import lights as L
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.store import SEED, Store
from synapse_hud.core.themes import use_theme
from synapse_hud.service.tools import Refused, Tools

LIST = "hud.lights.list"
# The light list kind's shipped defaults: the routes' zone map, OpenRGB's port and LED count, the lights' timing.
SHIPPED = json.loads((SEED / "kinds" / "light_list.json").read_text(encoding="utf-8"))["fields"]["default_settings"]
AGENT = "agent:test"
KEY = "icue-000000000001"
GPU = "openrgb-000000000002"


class FakeRoute:
    """A route's driver (iCUE through the keeper, or OpenRGB): what it lists, and what it was told."""

    def __init__(self, route, devices, refuse=()):
        self.route, self.devices, self.refuse, self.told = route, devices, set(refuse), []

    def open(self):
        self.told.append(("open",))

    def find(self):
        return [dict(d) for d in self.devices]

    def paint(self, key, zones):
        if key in self.refuse:
            raise drivers.DriverError("iCUE would not hand it over (5)")
        self.told.append(("paint", key, zones))

    def let_go(self, key):
        self.told.append(("let_go", key))

    def close(self):
        self.told.append(("close",))

    def paints(self):
        return [t for t in self.told if t[0] == "paint"]


class FakeKeptIcue(FakeRoute):
    """The iCUE route through the lighting keeper: leave keeps the keeper's session (keeper.KeptIcue.leave)."""

    def leave(self):
        self.told.append(("leave",))


class FakeOpenRgb(FakeRoute):
    """The OpenRGB route, which can rescan: back (when set) is what its detection finds again."""

    back = None

    def rescan(self):
        self.told.append(("rescan",))
        if self.back is not None:
            self.devices = self.back


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-lights-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed(SEED)
        self.permissions = Permissions(self.store)
        self.hud = Behaviours(self.store, self.permissions, framework_registry())
        self.words = self.store.get(LIST)["fields"]["words"]

    def values(self):
        return L.values(self.store)


class PanelTests(Base):
    def test_the_lights_key_opens_and_shuts_its_panel(self):
        """KEY lights: left click -> open_or_shut_menu("lights"); a second press shuts it (cog.py:569-580)."""
        self.assertEqual(self.hud.run(OWNER, "hud.control.lights")["state"], "done")
        self.assertTrue(self.hud.view.is_open("hud.lights"))
        self.hud.run(OWNER, "hud.control.lights")
        self.assertFalse(self.hud.view.is_open("hud.lights"))

    def test_the_card_has_three_rows_from_their_schema_and_none_says_not_set_up(self):
        """control.py _lights: PC lights, two switches and Brightness 5 to 100 step 5 in %, each with its value."""
        page = L.page(self.store, self.store.get(LIST))
        self.assertEqual(page["groups"][0]["label"], "PC lights")
        rows = page["groups"][0]["rows"]
        self.assertEqual([(r["control"], r["kind"], r["label"], r["value"]) for r in rows],
                         [("lighting_follow", "toggle", "Lights follow the theme", False),
                          ("lighting_off", "toggle", "Lights off", False),
                          ("lighting_brightness", "slider", "Brightness", 100)])
        self.assertEqual({k: rows[2][k] for k in ("min", "max", "step", "unit")},
                         {"min": 5, "max": 100, "step": 5, "unit": "%"})
        self.assertEqual(rows[0]["help"], "Alerts too. Off: iCUE takes the lights back.")
        self.assertNotIn("help", rows[2])
        bare = self.store.get(LIST)
        bare = {**bare, "fields": {**bare["fields"], "rows": []}}
        self.assertEqual(L.page(self.store, bare), {"hint": "The lights are not set up.", "groups": []})

    def test_a_row_sets_its_setting_at_once_and_a_refusal_says_why(self):
        """click: set through the registry (type and range checked); a refusal shows as "<title>: <reason>"."""
        run = self.hud.run(OWNER, "hud.lights.list.set", given={"setting": "lighting_brightness", "value": 35})
        self.assertEqual(run["state"], "done", run)
        self.assertEqual(self.values()["lighting_brightness"], 35)
        run = self.hud.run(OWNER, "hud.lights.list.set", given={"setting": "lighting_brightness", "value": 42})
        self.assertEqual((run["state"], run["error"]), ("failed", "Brightness: 42 is not a multiple of 5"))
        run = self.hud.run(OWNER, "hud.lights.list.set", given={"setting": "lighting_brightness", "value": 0})
        self.assertEqual(run["state"], "failed")
        self.assertEqual(self.values()["lighting_brightness"], 35)

    def test_agents_may_not_run_the_panels_behaviour(self):
        """Only the owner's clicks run the panel's rows; an agent goes through lights_set."""
        run = self.hud.run(AGENT, "hud.lights.list.set", given={"setting": "lighting_off", "value": True})
        self.assertEqual(run["state"], "failed")
        self.assertIs(self.values()["lighting_off"], False)


class AgentTests(Base):
    def setUp(self):
        super().setUp()
        self.tools = Tools(self.store, self.permissions, self.hud)

    def test_lights_get_says_follow_off_brightness_and_each_device(self):
        L._set_settings(self.store, LIST, {"lighting_devices": [
            {"name": "K95", "id": KEY, "route": "icue", "zone": "keyboard", "on": True, "available": True}]})
        got = self.tools.call(AGENT, "lights_get", {})
        self.assertEqual(got, {"answer": "allow", "follow": False, "off": False, "brightness": 100, "devices": [
            {"name": "K95", "route": "icue", "zone": "keyboard", "on": True, "here": True, "state": None,
             "text": None}]})

    def test_lights_set_acts_at_once_with_no_ask_and_the_same_checks(self):
        """DEC-0009: lights_set sets at once, through the same registry calls, no ask."""
        done = self.tools.call(AGENT, "lights_set", {"off": True, "brightness": 60})
        self.assertEqual((done["answer"], done["set"], done["off"], done["brightness"]),
                         ("allow", {"off": True, "brightness": 60}, True, 60))
        self.assertEqual(self.permissions.pending(), {})
        with self.assertRaises(Refused) as e:
            self.tools.call(AGENT, "lights_set", {"brightness": 42})
        self.assertEqual(e.exception.code, "bad_args")
        with self.assertRaises(Refused):
            self.tools.call(AGENT, "lights_set", {})
        self.assertEqual(self.values()["lighting_brightness"], 60)


class WorkerTests(Base):
    def setUp(self):
        super().setUp()
        self.icue = FakeKeptIcue("icue", [{"id": KEY, "name": "K95 RGB PLATINUM", "zone": "keyboard"}])
        self.rgb = FakeRoute("openrgb", [{"id": GPU, "name": "AORUS RX 7900 XTX", "zone": "gpu", "fixed": None}])
        self.now = [1000.0]
        self.lights = L.Lights(self.store, self.tmp / "lighting", emit=lambda line: None,
                               make_routes=lambda v, stopping: {"icue": self.icue, "openrgb": self.rgb},
                               windows=lambda: False, clock=lambda: self.now[0],
                               state_path=self.tmp / "lighting" / "state.json", icue_running=lambda: False)
        self.addCleanup(self.lights.close)

    def step(self, n=1):
        for _ in range(n):
            self.lights.step()
            for r in self.lights.routes.values():
                if r.thread is not None:
                    r.thread.join()

    def accent(self, k=1.0):
        from synapse_hud.core.drawing import palette
        from synapse_hud.core.themes import theme_in_use
        theme = theme_in_use(self.store)
        skin = next(s for s in self.store.nodes("skin") if s["fields"]["theme"] == theme["id"])
        return plan.scale(plan.rgb(palette(self.store, theme, skin, "panel")["accent"]), k)

    def state(self):
        return json.loads((self.tmp / "lighting" / "state.json").read_text(encoding="utf-8"))

    def test_follow_off_opens_no_route_and_drives_nothing(self):
        self.step(3)
        self.assertEqual((self.icue.told, self.rgb.told), ([], []))
        self.assertEqual(self.state()["routes"]["icue"], {"state": "closed", "why": None})

    def test_follow_on_lists_the_devices_and_paints_each_with_the_theme_once(self):
        """follow on: open both routes, list their devices into lighting_devices, paint each from the skin in use, only
        when the colours change (lights.py:304-368)."""
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        self.assertEqual([(r["id"], r["name"], r["on"], r["available"]) for r in self.values()["lighting_devices"]],
                         [(KEY, "K95 RGB PLATINUM", True, True), (GPU, "AORUS RX 7900 XTX", True, True)])
        self.assertEqual(len(self.icue.paints()), 1)
        self.assertEqual(self.icue.paints()[0][2]["keyboard"], self.accent())
        self.assertEqual(self.rgb.paints()[0][2]["gpu"], self.accent())
        doc = self.state()
        self.assertEqual([(d["controller"], d["state"], d["text"], d["colour"]) for d in doc["devices"]],
                         [("synapse", "running", "On", plan.hex_colour(self.accent()))] * 2)
        self.assertEqual(L.state_errors(doc, L.devices_most(self.store)), [])

    def test_the_state_file_takes_its_devices_limit_from_the_lighting_devices_setting(self):
        """Issue 200: state.schema.json holds no devices limit; the setting's maxItems decides what the file may hold."""
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        doc = self.state()
        self.assertNotIn("maxItems", json.loads(L.STATE_SCHEMA.read_text(encoding="utf-8"))["properties"]["devices"])
        self.store.kinds.by_name[L.KIND]["fields"]["declares_settings"]["lighting_devices"]["maxItems"] = 14
        most = L.devices_most(self.store)
        self.assertEqual(most, 14)
        self.assertEqual(L.state_errors({**doc, "devices": doc["devices"][:1] * 13}, most), [])
        self.assertEqual(L.state_errors({**doc, "devices": doc["devices"][:1] * 14}, most), [])
        self.assertTrue(L.state_errors({**doc, "devices": doc["devices"][:1] * 15}, most))

    def test_brightness_scales_and_off_paints_black(self):
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        L.set_values(self.store, {"lighting_brightness": 50})
        self.step()
        self.assertEqual(self.icue.paints()[-1][2]["keyboard"], self.accent(0.5))
        L.set_values(self.store, {"lighting_off": True})
        self.step()
        self.assertEqual(set(self.icue.paints()[-1][2].values()), {(0, 0, 0)})
        self.assertEqual(self.lights.status[KEY], ("running", "Lights off"))
        self.assertEqual(self.state()["devices"][0]["pattern"], "off")

    def test_a_device_switched_off_is_let_go_and_one_refusing_waits(self):
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        rows = self.values()["lighting_devices"]
        L._set_settings(self.store, LIST, {"lighting_devices": [{**rows[0], "on": False}, rows[1]]})
        self.step()
        self.assertIn(("let_go", KEY), self.icue.told)
        self.assertEqual(self.lights.status[KEY], ("stopped", "Not controlled"))
        self.rgb.refuse.add(GPU)
        L.set_values(self.store, {"lighting_brightness": 40})
        self.step()
        self.assertEqual(self.lights.status[GPU], ("failed", "Refused: iCUE would not hand it over (5)"))

    def test_a_changed_lighting_breathe_applies_at_the_next_frame_and_one_out_of_range_is_refused(self):
        """The theme's breathe comes from the light list's lighting_breathe (the overlay's THEME_BREATHE_S 6 s and
        THEME_LOW 0.35 as shipped); a change in data is painted at the next frame; low above 1 is refused."""
        from synapse_hud.core.store import RecordInvalid
        from synapse_hud.core.themes import theme_in_use
        theme = theme_in_use(self.store)
        self.store.update(theme["id"], {"fields": {**theme["fields"], "lighting": {"effect": "breathe"}}},
                          theme["revision"])
        self.assertEqual(self.values()["lighting_breathe"], {"period_s": 6, "low": 0.35})
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)  # now 1000: 1000 / 6 breaths in, 0.35 + 0.65 * 0.75 of full.
        self.assertEqual(self.icue.paints()[-1][2]["keyboard"], self.accent(0.35 + 0.65 * 0.75))
        L._set_settings(self.store, LIST, {"lighting_breathe": {"period_s": 4, "low": 0.5}})
        self.step()  # 1000 / 4 is a whole number of breaths: the dimmest point, low.
        self.assertEqual(self.icue.paints()[-1][2]["keyboard"], self.accent(0.5))
        with self.assertRaises(RecordInvalid) as e:
            L._set_settings(self.store, LIST, {"lighting_breathe": {"period_s": 4, "low": 1.5}})
        self.assertIn("settings/lighting_breathe/low", "; ".join(e.exception.errors))

    def test_follow_off_closes_both_routes_so_icue_takes_its_devices_back(self):
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        L.set_values(self.store, {"lighting_follow": False})
        self.step()
        self.assertEqual((self.icue.told[-1], self.rgb.told[-1]), (("close",), ("close",)))
        doc = self.state()
        self.assertEqual([(d["controller"], d["text"]) for d in doc["devices"]],
                         [("device", "Connected, not following the theme"), ("device", "Connected, not following the theme")])

    def test_an_unplugged_device_stays_marked_disconnected(self):
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        self.rgb.devices = []
        self.now[0] += self.values()["lighting_timing"]["find_s"]
        self.step()
        self.assertEqual([r["available"] for r in self.values()["lighting_devices"]], [True, False])
        self.assertEqual(self.lights.status[GPU], ("stopped", "Disconnected"))

    def rescan_route(self):
        """WorkerTests with an OpenRGB route that can rescan, its GPU listed once and then missed."""
        gpu = list(self.rgb.devices)
        self.rgb = FakeOpenRgb("openrgb", gpu)
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        self.rgb.devices = []
        return gpu

    def rescans(self):
        return self.rgb.told.count(("rescan",))

    def test_a_device_openrgb_missed_is_found_by_a_rescan_and_painted_again(self):
        """The 22 November 2026 start: OpenRGB's detection missed the board and the GPU, and nothing asked again."""
        gpu = self.rescan_route()
        timing = self.values()["lighting_timing"]
        self.assertEqual((timing["rescan_s"], timing["rescans"]), (20, 3))
        painted = len(self.rgb.paints())
        self.now[0] += timing["find_s"]
        self.rgb.back = gpu
        self.step()  # Missed, so it asks for a rescan...
        self.assertEqual(self.rescans(), 1)
        self.now[0] += timing["soon_s"]
        self.step()  # ...and lists again soon: the GPU is back and painted anew.
        self.assertTrue(self.values()["lighting_devices"][1]["available"])
        self.assertEqual(len(self.rgb.paints()), painted + 1)
        self.assertEqual(self.lights.status[GPU][0], "running")
        self.now[0] += timing["find_s"]
        self.step()
        self.assertEqual(self.rescans(), 1)  # Nothing missing: no more.

    def test_rescans_stop_at_their_limit_and_wait_rescan_s_between(self):
        self.rescan_route()
        timing = self.values()["lighting_timing"]
        self.now[0] += timing["find_s"]  # 1030: past rescan_s since it opened at 1000.
        self.step()
        self.now[0] += timing["soon_s"]  # 1032: listed soon, still missing, but rescan_s has not passed.
        self.step()
        self.assertEqual(self.rescans(), 1)
        self.now[0] = 1030 + timing["rescan_s"]  # Listed soon again: rescan_s after the first.
        self.step()
        self.assertEqual(self.rescans(), 2)
        for _ in range(6):
            self.now[0] += timing["find_s"]
            self.step()
        self.assertEqual(self.rescans(), 3)

    def test_no_rescan_for_a_device_owner_has_off_or_when_set_to_zero(self):
        self.rescan_route()
        rows = self.values()["lighting_devices"]
        L._set_settings(self.store, LIST, {"lighting_devices": [rows[0], {**rows[1], "on": False}]})
        self.now[0] += self.values()["lighting_timing"]["find_s"]
        self.step()
        self.assertEqual(self.rescans(), 0)
        L._set_settings(self.store, LIST, {"lighting_devices": rows,
                                           "lighting_timing": {**SHIPPED["lighting_timing"], "rescans": 0}})
        self.now[0] += self.values()["lighting_timing"]["find_s"]
        self.step()
        self.assertEqual(self.rescans(), 0)

    def test_after_a_rescan_the_devices_still_listed_wait_for_the_next_listing_to_be_painted(self):
        """A rescan empties OpenRGB's list and makes each device anew, so the devices it still listed are not painted
        through their old objects in the step that asked; the next listing paints them, Direct mode set again."""
        board = {"id": "openrgb-000000000003", "name": "ProArt Z790", "zone": "case", "fixed": None}
        self.rgb.devices = [*self.rgb.devices, dict(board)]
        found = self.rescan_route()
        self.rgb.devices = [dict(board)]  # The GPU is missed; the board is still listed.
        timing = self.values()["lighting_timing"]
        self.now[0] += timing["find_s"]
        self.rgb.back = found
        self.step()
        told = self.rgb.told
        self.assertEqual(told[-1], ("rescan",))  # Nothing painted after it in that step.
        self.now[0] += timing["soon_s"]
        self.step()
        self.assertEqual(sorted(t[1] for t in told[told.index(("rescan",)) + 1:] if t[0] == "paint"),
                         [GPU, board["id"]])
        self.assertEqual(self.lights.status[board["id"]][0], "running")

    def test_openrgbs_rescan_sends_packet_140(self):
        sent = []
        route = drivers.OpenRgb("OpenRGB.exe", [], self.tmp, 6744, 30, {}, "case", {}, lambda: {})
        route.client = SimpleNamespace(comms=SimpleNamespace(send_header=lambda *a: sent.append(a)))
        route.ready = {GPU}
        route.rescan()
        self.assertEqual((sent, route.ready), ([(0, 140, 0)], set()))

    def test_a_stop_leaves_icue_with_the_keeper_and_ends_openrgb(self):
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        self.lights.stopping = True
        self.lights._close_routes()
        self.lights._record_stopped()
        self.assertEqual((self.icue.told[-1], self.rgb.told[-1]), (("leave",), ("close",)))
        self.assertEqual([d["text"] for d in self.state()["devices"]],
                         ["Synapse stopped; last colour kept", "Synapse stopped"])

    def test_a_layout_without_its_lights_switch_keeps_the_lights_colours(self):
        """program_layouts._theme and Styles.set_skin(lights=False) / follow_lights (archive REQ-0054)."""
        mine = layouts.save_new(self.store)
        layouts.set_theme(self.store, mine, "theme.nord")
        before = layouts.theme_in_use_id(self.store)
        layouts.use(self.store, "layout.desk")
        layouts.use(self.store, mine)
        self.assertEqual(layouts.theme_in_use_id(self.store), "theme.nord")
        self.assertEqual(L.source(self.store, "panel")["theme"], before)  # The lights keep what they showed.
        self.assertTrue(L.source(self.store, "panel")["kept"])
        layouts.set_lights(self.store, mine, True)  # On for the layout in use: they follow it now.
        self.assertEqual(L.source(self.store, "panel")["theme"], "theme.nord")
        layouts.set_lights(self.store, mine, False)
        layouts.use(self.store, "layout.desk")
        layouts.set_theme(self.store, mine, "theme.gruvbox")
        layouts.use(self.store, mine)
        self.assertEqual(L.source(self.store, "panel")["theme"], "theme.nord")
        use_theme(self.store, "theme.aurora")  # The theme switched any other way: the lights follow it.
        self.assertEqual(L.source(self.store, "panel")["theme"], "theme.aurora")
        layouts.use(self.store, "layout.desk")
        layouts.use(self.store, mine)  # Gruvbox in use, the lights keep Aurora's.
        self.assertEqual(L.source(self.store, "panel")["theme"], "theme.aurora")
        home = self.store.get("store.themes")  # The Settings window's Theme writes the setting itself.
        self.store.update("store.themes", {"settings": {**home["settings"], "theme": "theme.ember"}},
                          home["revision"])
        self.assertEqual(L.source(self.store, "panel")["theme"], "theme.ember")

    def test_the_lights_paint_the_kept_theme(self):
        mine = layouts.save_new(self.store)
        layouts.set_theme(self.store, mine, "theme.nord")
        layouts.use(self.store, "layout.desk")
        kept = self.accent()
        layouts.use(self.store, mine)
        L.set_values(self.store, {"lighting_follow": True})
        self.step(3)
        self.assertEqual(self.icue.paints()[-1][2]["keyboard"], kept)
        self.assertEqual(self.state()["theme"]["kept"], True)


LOOK = SHIPPED["lighting_alert_look"]
PALETTE = {"accent": "#102030", "warn": "#c08000", "bad": "#c00000", "info": "#0060c0"}
ALL_OFF = dict.fromkeys(("fyi", "needs_you", "urgent", "ask", "review"), "off")


def item(kind, urgency="needs_you", created=0.0):
    return {"kind": kind, "urgency": urgency, "created": created}


class AlertPlanTests(unittest.TestCase):
    """Synapse_Overlay plan.alert and plan.frame: an unseen open item's type colour on every zone, the most urgent of
    two, blink and breathe, reduce motion, brightness and lights off. The colours, rank and timings are
    lighting_alert_look's (data)."""

    def test_each_type_lights_only_when_its_setting_is_not_off(self):
        self.assertEqual(SHIPPED["lighting_alerts"], ALL_OFF)  # Overlay's default: every type off.
        items = [item("notify", "fyi"), item("ask"), item("review")]
        self.assertIsNone(plan.alert(items, ALL_OFF, LOOK))
        for got, kind, urgency, colour in (("fyi", "notify", "fyi", "info"),
                                           ("needs_you", "notify", "needs_you", "warn"),
                                           ("urgent", "notify", "urgent", "bad"), ("ask", "ask", "needs_you", "warn"),
                                           ("review", "review", "needs_you", "info")):
            effects = {**ALL_OFF, got: "blink"}
            self.assertEqual(plan.alert([item(kind, urgency)], effects, LOOK), ("blink", colour), got)
            self.assertIsNone(plan.alert([item(kind, urgency)], {**effects, got: "off"}, LOOK))

    def test_the_more_urgent_wins_then_ask_review_notice_then_the_newest(self):
        on = dict.fromkeys(ALL_OFF, "breathe")
        self.assertEqual(plan.alert([item("ask", "fyi"), item("notify", "urgent")], on, LOOK), ("breathe", "bad"))
        self.assertEqual(plan.alert([item("review"), item("notify"), item("ask")], on, LOOK)[1], "warn")  # The ask.
        self.assertEqual(plan.alert([item("notify"), item("review")], on, LOOK)[1], "info")  # Review over notice.
        newest = {**on, "ask": "blink", "review": "off"}
        self.assertEqual(plan.alert([item("ask", "fyi", 1.0), item("ask", "fyi", 2.0)], newest, LOOK),
                         ("blink", "warn"))
        rank = {**LOOK, "rank": {"urgency": ["urgent", "needs_you", "fyi"], "kind": ["notify", "review", "ask"]}}
        self.assertEqual(plan.alert([item("review"), item("notify")], on, rank)[1], "warn")  # The rank is data.

    def test_blink_breathe_reduce_motion_brightness_and_lights_off(self):
        src = {"palette": PALETTE, "lighting": None}
        breathe = SHIPPED["lighting_breathe"]
        warn = plan.rgb(PALETTE["warn"])
        zones, moving = plan.frame(src, ("blink", "warn"), 1.0, False, False, 0.1, breathe, LOOK)
        self.assertEqual((set(zones.values()), moving), ({warn}, True))  # On for blink_s ...
        zones, _ = plan.frame(src, ("blink", "warn"), 1.0, False, False, LOOK["blink_s"] + 0.1, breathe, LOOK)
        self.assertEqual(set(zones.values()), {(0, 0, 0)})  # ... then off as long.
        low = LOOK["breathe"]["low"]
        zones, _ = plan.frame(src, ("blink", "warn"), 1.0, False, True, 0.0, breathe, LOOK)  # Reduce: blink breathes.
        self.assertEqual(set(zones.values()), {plan.scale(warn, low)})
        self.assertEqual(plan.describe(src, ("blink", "warn"), 1.0, False, True)[1], "breathe")
        zones, _ = plan.frame(src, ("blink", "warn"), 0.5, False, False, 0.1, breathe, LOOK)
        self.assertEqual(set(zones.values()), {plan.scale(warn, 0.5)})  # Brightness scales it.
        zones, moving = plan.frame(src, ("blink", "warn"), 1.0, True, False, 0.1, breathe, LOOK)
        self.assertEqual((set(zones.values()), moving), ({(0, 0, 0)}, False))  # Lights off: black, alert included.
        self.assertEqual(plan.describe(src, ("blink", "warn"), 1.0, True, False)[1], "off")
        quick = {**LOOK, "blink_s": 0.05}  # The blink is data: at 0.075 s a 0.05 s blink is in its off half.
        zones, _ = plan.frame(src, ("blink", "warn"), 1.0, False, False, 0.075, breathe, quick)
        self.assertEqual(set(zones.values()), {(0, 0, 0)})


class AlertWorkerTests(Base):
    """The lights worker with real attention items: an unseen open item lights every zone until the owner sees or answers
    it; the state file says the alert; the Settings window's Lighting group sets lighting_alerts with its checks."""

    def setUp(self):
        super().setUp()
        from synapse_hud.core.attention import Attention
        self.icue = FakeKeptIcue("icue", [{"id": KEY, "name": "K95 RGB PLATINUM", "zone": "keyboard"}])
        self.now = [1000.1]
        self.lights = L.Lights(self.store, self.tmp / "lighting", emit=lambda line: None,
                               make_routes=lambda v, stopping: {"icue": self.icue}, windows=lambda: False,
                               clock=lambda: self.now[0], state_path=self.tmp / "lighting" / "state.json",
                               icue_running=lambda: False)
        self.addCleanup(self.lights.close)
        self.attention = Attention(self.store, clock=lambda: 1_800_000_000.0)
        L.set_values(self.store, {"lighting_follow": True})

    def step(self, n=1):
        for _ in range(n):
            self.lights.step()
            for r in self.lights.routes.values():
                if r.thread is not None:
                    r.thread.join()

    def colour(self, name):
        return plan.rgb(L.source(self.store, "panel")["palette"][name])

    def state(self):
        return json.loads((self.tmp / "lighting" / "state.json").read_text(encoding="utf-8"))

    def test_an_unseen_item_lights_every_zone_until_seen_and_answered_items_drop_out(self):
        L._set_settings(self.store, LIST, {"lighting_alerts": {**ALL_OFF, "needs_you": "blink", "ask": "breathe"}})
        self.step(3)
        theme = self.icue.paints()[-1][2]["keyboard"]
        notice = self.attention.post("agent:alpha", {"kind": "notify", "title": "Build failed"})
        self.step()
        self.assertEqual(set(self.icue.paints()[-1][2].values()), {self.colour("warn")})  # now 1000.1: blink on.
        doc = self.state()
        self.assertEqual(doc["alert"], {"effect": "blink", "colour": "warn",
                                        "hex": plan.hex_colour(self.colour("warn"))})
        self.assertEqual(doc["devices"][0]["pattern"], "blink")
        self.assertEqual(L.state_errors(doc, L.devices_most(self.store)), [])
        self.attention.mark_seen([notice["id"]])  # The panel showed it: the theme comes back.
        self.step()
        self.assertEqual(self.icue.paints()[-1][2]["keyboard"], theme)
        self.assertIsNone(self.state()["alert"])
        ask = self.attention.post("agent:alpha", {"kind": "ask", "title": "Which?", "choices": ["a", "b"]})
        self.step()
        self.assertEqual(self.state()["alert"]["effect"], "breathe")
        self.attention.answer(ask["id"], 0)  # Answered: no longer open, so no longer alerting.
        self.step()
        self.assertEqual(self.icue.paints()[-1][2]["keyboard"], theme)

    def test_lights_off_paints_black_alerts_included_and_brightness_scales_the_alert(self):
        L._set_settings(self.store, LIST, {"lighting_alerts": {**ALL_OFF, "urgent": "blink"}})
        self.attention.post("agent:alpha", {"kind": "notify", "title": "Disk full", "urgency": "urgent"})
        L.set_values(self.store, {"lighting_brightness": 50})
        self.step(3)
        self.assertEqual(self.icue.paints()[-1][2]["keyboard"], plan.scale(self.colour("bad"), 0.5))
        L.set_values(self.store, {"lighting_off": True})
        self.step()
        self.assertEqual(set(self.icue.paints()[-1][2].values()), {(0, 0, 0)})
        self.assertIsNone(self.state()["alert"])

    def test_the_lighting_group_row_sets_each_type_and_refuses_a_value_off_its_list(self):
        from synapse_hud.core.settings import Registry, SettingsError
        reg = Registry(self.store, secrets=SimpleNamespace(has=lambda key: False))
        group = next(g for g in reg.page()["groups"] if g["id"] == "settings.lighting")
        self.assertEqual([(r["label"], r["value"]) for r in group["rows"]],
                         [("Alerts: FYI", "off"), ("Alerts: Needs you", "off"), ("Alerts: Urgent", "off"),
                          ("Alerts: Questions", "off"), ("Alerts: Reviews", "off")])
        self.assertEqual([o["label"] for o in group["rows"][0]["options"]], ["Off", "Breathe", "Blink"])
        reg.apply("setting.lighting_alerts", {"op": "set", "field": "urgent", "value": "blink"})
        self.assertEqual(self.values()["lighting_alerts"], {**ALL_OFF, "urgent": "blink"})
        with self.assertRaises(SettingsError):
            reg.apply("setting.lighting_alerts", {"op": "set", "field": "urgent", "value": "flash"})
        self.assertEqual(self.values()["lighting_alerts"]["urgent"], "blink")


class PanelClickTests(Base):
    """the owner's real clicks on the Lights panel, through the window host (raw input stood in)."""

    def setUp(self):
        super().setUp()
        from synapse_hud.core.answers import Answers
        from synapse_hud.host import win32
        from synapse_hud.host.host import Host
        self.now = [100.0]
        self.host = Host(self.store, self.permissions, self.hud, Answers(self.permissions), clock=lambda: self.now[0])
        self.host.clicks = win32.Clicks(clock=lambda: self.now[0], ticks=lambda: round(self.now[0] * 1000))
        for target, value in (("rect", lambda hwnd: [400, 200, 600, 500]), ("scale", lambda hwnd: 1.0),
                              ("root", lambda hwnd: hwnd)):
            patcher = mock.patch(f"synapse_hud.host.host.win32.{target}", side_effect=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch("synapse_hud.host.host.CATCH_UP_S", 0)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.window = SimpleNamespace(hwnd=1, press=None, mark=None, turns=threading.Condition(), turn=0, ask=False,
                                      node_id="hud.lights", frame=None, model=None, shown_n=0)

    def click(self, message, real=True):
        self.window.model = self.host.model_for(self.window)
        self.now[0] += 5
        self.host.clicks.record(not real, 500, 250, ["down"], hit=1)
        self.host.on_message(self.window, {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50})
        self.now[0] += 0.1
        self.host.clicks.record(not real, 500, 250, ["up"])
        self.now[0] += 0.1
        self.host.on_message(self.window, {"node": LIST, "act": "set", **message, "type": "act", "pointer": True,
                                           "x": 100, "y": 50})

    def notice(self):
        return (self.host.model_for(self.window).get("lights") or {}).get("notice")

    def test_a_switch_and_the_slider_apply_at_once_and_a_refusal_is_said(self):
        self.click({"control": "lighting_follow", "label": "Lights follow the theme", "value": True})
        self.assertIs(self.values()["lighting_follow"], True)
        self.assertIsNone(self.notice())
        self.click({"control": "lighting_brightness", "label": "Brightness", "value": 45})
        self.assertEqual(self.values()["lighting_brightness"], 45)
        self.click({"control": "lighting_brightness", "label": "Brightness", "value": 47})
        self.assertEqual(self.notice(), "Not done: Brightness: 47 is not a multiple of 5")
        self.click({"control": "lighting_off", "label": "Lights off", "value": "on"})
        self.assertEqual(self.notice(), "Not done: that switch is only on or off")
        self.click({"control": "lighting_devices", "label": "Devices", "value": []})
        self.assertEqual(self.notice(), "Not done: that control is no longer in this menu")

    def test_only_owner_real_click_acts(self):
        self.click({"control": "lighting_off", "label": "Lights off", "value": True}, real=False)
        self.assertIs(self.values()["lighting_off"], False)


class RouteTests(unittest.TestCase):
    def test_merge_keeps_names_marks_gone_and_numbers_a_twin(self):
        rows = L.merge([], [{"id": KEY, "name": "K95", "route": "icue", "zone": "keyboard"}], 12)
        rows = L.merge(rows, [{"id": GPU, "name": "K95", "route": "openrgb", "zone": "gpu"}], 12)
        self.assertEqual([(r["name"], r["available"]) for r in rows], [("K95", False), ("K95 2", True)])

    def test_the_most_devices_listed_follows_the_lighting_devices_setting_maxitems(self):
        store = Store(Path(tempfile.mkdtemp(prefix="hud-lights-")) / "hud.db")
        self.addCleanup(store.close)
        store.load_seed(SEED)
        self.assertEqual(L.devices_most(store), 12)
        store.kinds.by_name[L.KIND]["fields"]["declares_settings"]["lighting_devices"]["maxItems"] = 2
        most = L.devices_most(store)
        self.assertEqual(most, 2)
        found = [{"id": f"d{n}", "name": f"D{n}", "route": "icue", "zone": "keyboard"} for n in range(4)]
        self.assertEqual(len(L.merge([], found, most)), 2)

    def test_openrgb_detectors_never_name_corsair_and_its_exe_must_be_openrgb_1_1(self):
        digest, known = drivers.known_detectors()
        allowed, refused = drivers.allowed_detectors(["Corsair Peripheral", "Debug Controllers", "Nope"], known)
        self.assertEqual(allowed, ["Debug Controllers"])
        self.assertEqual([r[0] for r in refused], ["Corsair Peripheral", "Nope"])
        tmp = Path(tempfile.mkdtemp(prefix="hud-orgb-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        exe = tmp / "OpenRGB.exe"
        exe.write_bytes(b"not openrgb")
        with self.assertRaises(drivers.DriverError) as e:
            drivers.OpenRgb(str(exe), ["Debug Controllers"], tmp / "cfg", SHIPPED["lighting_openrgb_port"],
                            SHIPPED["lighting_argb_leds"], SHIPPED["lighting_zones"]["openrgb"],
                            SHIPPED["lighting_zones"]["other"], {},
                            lambda: SHIPPED["lighting_timing"]).open()
        self.assertIn("not OpenRGB 1.1", str(e.exception))
        path = drivers.write_config(tmp / "cfg", ["Debug Controllers"], known)
        on = [k for k, v in json.loads(path.read_text())["Detectors"]["detectors"].items() if v]
        self.assertEqual(on, ["Debug Controllers"])

    def test_icue_takes_a_device_only_when_first_painted_and_gives_it_back(self):
        import cuesdk

        class Sdk:
            def __init__(self):
                self.calls = []

            def connect(self, cb):
                cb(SimpleNamespace(state=cuesdk.CorsairSessionState.CSS_Connected))
                return cuesdk.CorsairError(0)

            def get_devices(self, f):
                return [SimpleNamespace(type=cuesdk.CorsairDeviceType(1), device_id="{k}", serial="S1",
                                        model="K95 RGB PLATINUM")], cuesdk.CorsairError(0)

            def get_led_positions(self, device_id):
                return [SimpleNamespace(id=1), SimpleNamespace(id=(1 << 16) | 2)], cuesdk.CorsairError(0)

            def request_control(self, device_id, level):
                self.calls.append("take")
                return cuesdk.CorsairError(0)

            def set_led_colors(self, device_id, colours):
                self.calls.append([(c.id, c.r) for c in colours])
                return cuesdk.CorsairError(0)

            def release_control(self, device_id):
                self.calls.append("give")

            def disconnect(self):
                self.calls.append("disconnect")

        sdk = Sdk()
        icue = drivers.Icue(make_sdk=lambda: sdk)
        icue.open()
        found = icue.find(SHIPPED["lighting_zones"]["icue"], SHIPPED["lighting_zones"]["other"])
        self.assertEqual([(d["name"], d["zone"]) for d in found], [("K95 RGB PLATINUM", "keyboard")])
        zones = dict.fromkeys(plan.ZONES, (9, 9, 9))
        zones["keyboard_accent"] = (7, 7, 7)
        icue.paint(found[0]["id"], zones)
        icue.paint(found[0]["id"], zones)
        icue.let_go(found[0]["id"])
        icue.close()
        self.assertEqual(sdk.calls, ["take", [(1, 9), ((1 << 16) | 2, 7)], [(1, 9), ((1 << 16) | 2, 7)], "give",
                                     "disconnect"])

    def test_a_blank_openrgb_path_uses_the_bundled_copy_when_it_is_there(self):
        """lights.py openrgb_exe: the owner's path, else the bundled copy in <runtime>/tools, else not set."""
        tmp = Path(tempfile.mkdtemp(prefix="hud-orgb-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        bundled = tmp / "tools" / "OpenRGB_1.1" / "OpenRGB.exe"
        lights = L.Lights.__new__(L.Lights)
        lights.bundled_openrgb = bundled
        self.assertEqual(lights.openrgb_exe({"lighting_openrgb": ""}), "")
        bundled.parent.mkdir(parents=True)
        bundled.write_bytes(b"x")
        self.assertEqual(lights.openrgb_exe({"lighting_openrgb": ""}), str(bundled))
        self.assertEqual(lights.openrgb_exe({"lighting_openrgb": "C:\\Tools\\OpenRGB.exe"}), "C:\\Tools\\OpenRGB.exe")

    def test_the_keeper_has_its_own_pipe_and_refuses_what_is_not_a_request(self):
        self.assertTrue(keeper.pipe_name("x").startswith("\\\\.\\pipe\\SynapseHUD.LightingKeeper."))
        k = keeper.Keeper(driver=SimpleNamespace(open=lambda: None))
        self.assertEqual(k.reply(b'{"op": "paint", "key": "x"}'),
                         {"ok": False, "error": "refused: paint takes ['key', 'zones']"})
        self.assertEqual(k.reply(b'{"op": "find", "types": {"CDT_Mouse": "mouse"}, "other": "case"}'),
                         {"ok": False, "error": "iCUE is not open in the lighting keeper"})
        self.assertEqual(k.reply(b'{"op": "find", "types": {"CDT_Mouse": "lamp"}, "other": "case"}'),
                         {"ok": False, "error": "refused: types are not {iCUE type: zone}"})

    def test_the_routes_take_their_zone_map_port_leds_and_fixed_colours_from_the_light_list(self):
        """lights.py _routes: the shipped values (the overlay's ICUE_ZONES, OPENRGB_ZONES, PORT 6744, ARGB_LEDS 120 and
        FIXED_COLOUR) reach the routes, and a value changed in data reaches them instead."""
        tmp = Path(tempfile.mkdtemp(prefix="hud-orgb-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        lights = L.Lights.__new__(L.Lights)
        lights.folder, lights.bundled_openrgb = tmp, None
        v = {**SHIPPED, "lighting_openrgb": "C:\\Tools\\OpenRGB.exe"}
        routes = lights._routes(v, lambda: False)
        rgb, icue = routes["openrgb"], routes["icue"]
        self.assertEqual((rgb.port, rgb.argb_leds, rgb.fixed), (6744, 120, {"Razer Deathadder Essential V2": "green"}))
        self.assertEqual((rgb.types["GPU"], rgb.other), ("gpu", "case"))
        self.assertEqual((icue.types, icue.other), ({"CDT_Keyboard": "keyboard", "CDT_Headset": "headset",
                                                     "CDT_Mouse": "mouse"}, "case"))
        v["lighting_openrgb_port"], v["lighting_argb_leds"] = 6750, 60
        v["lighting_fixed_colours"] = [{"name": "Desk strip", "colour": "white"}]
        rgb = lights._routes(v, lambda: False)["openrgb"]
        self.assertEqual((rgb.port, rgb.argb_leds, rgb.fixed), (6750, 60, {"Desk strip": "white"}))

    def test_the_keeper_starts_hidden(self):
        seen = {}

        def popen(cmd, **kw):
            seen.update(kw, cmd=cmd)
            return SimpleNamespace(poll=lambda: None)

        keeper.launch(Path(tempfile.gettempdir()), popen=popen)
        self.assertTrue(seen["creationflags"] & drivers.CREATE_NO_WINDOW)
        self.assertEqual(seen["startupinfo"].wShowWindow, 0)
        self.assertEqual(seen["cmd"][1:3], ["-m", "synapse_hud.core.lighting.keeper"])


if __name__ == "__main__":
    unittest.main()
