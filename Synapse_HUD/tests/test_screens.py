"""The Screens panel and the screens service (docs/reference/overlay-buttons/screens.md), ported from Synapse_Overlay's
screens package and control.py: screens found over adb and given their row once, the panel's cards and switches (no
Full screen on a TV), opening a screen's page once, Full screen through Synapse Screen, the page's state and taps, the
agents' screens_list and screen_show_request, the phones' and tablets' cameras, and their battery's low and hot
alerts (posted and withdrawn with their clear margins, the Settings window's Screens rows). adb is a stand-in (the
device boundary); the store, behaviours, permissions, tool server and window host are the real ones, on temp
databases."""
import hashlib
import json
import shutil
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from urllib.parse import parse_qs, urlsplit

from synapse_hud.core.behaviours import Behaviours, View
from synapse_hud.core.cameras.cameras import Cameras
from synapse_hud.core.capabilities import CHANGE_SETTING, CapabilityError, framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.screens import adb as adbm
from synapse_hud.core.screens.app import APK, INFO
from synapse_hud.core.screens.battery import AttentionAlerts, Battery
from synapse_hud.core.screens.pages import ScreenPages
from synapse_hud.core.screens.screens import ScreenError, Screens, capabilities
from synapse_hud.core.store import Store
from synapse_hud.core.themes import theme_in_use
from synapse_hud.service.tools import Refused, Tools

LIST = "hud.screens.list"
PORT = 8850
AGENT = "agent:test"
PHONE_FEATURES = "feature:android.hardware.camera\nfeature:android.hardware.camera.front\n" \
                 "feature:android.hardware.touchscreen\n"
TV_FEATURES = "feature:android.software.leanback\nfeature:android.hardware.camera\n"


class Device:
    def __init__(self, serial, android_id, name, features, size, density="420", model="M1", browser=True):
        self.serial, self.android_id, self.name, self.features = serial, android_id, name, features
        self.size, self.density, self.model, self.browser = size, density, model, browser
        self.power, self.app_version, self.appops = "Awake", None, False
        self.battery = ""  # What dumpsys battery prints.


class FakeAdb:
    """adb and the devices it reaches (the hardware boundary): answers each command as adb would; calls keep argv."""

    def __init__(self):
        self.transports = {}  # transport -> Device
        self.calls = []
        # What am prints (stdout and stderr) when the PC starts Synapse Screen's NoticeService (issue 335 pairing).
        self.notice_reply = "Starting service: Intent { cmp=com.synapse.screen/.NoticeService (has extras) }\n"

    def run(self, argv, timeout, both=False):
        args = list(argv[1:])
        self.calls.append(args)
        if args[:1] == ["devices"]:
            return "List of devices attached\n" + "".join(
                f"{t}\tdevice model:{d.model}\n" for t, d in self.transports.items())
        if args[:1] == ["mdns"]:
            return ""
        if args[:1] == ["-s"]:
            d, rest = self.transports.get(args[1]), args[2:]
            if d is None:
                return ""
            if rest[:1] == ["install"]:
                d.app_version = self.version
                return "Performing Streamed Install\nSuccess\n"
            if rest[:1] != ["shell"]:
                return ""
            cmd = rest[1:]
            answers = {("getprop", "ro.serialno"): d.serial,
                       ("settings", "get", "secure", "android_id"): d.android_id,
                       ("pm", "list", "features"): d.features,
                       ("wm", "size"): f"Physical size: {d.size}", ("wm", "density"): f"Physical density: {d.density}",
                       ("settings", "get", "global", "device_name"): d.name,
                       ("dumpsys", "power"): f"mWakefulness={d.power}",
                       ("dumpsys", "battery"): d.battery,
                       ("dumpsys", "package", "com.synapse.screen"):
                           f"    versionName={d.app_version}\n" if d.app_version else "",
                       ("appops", "get", "com.synapse.screen", "SYSTEM_ALERT_WINDOW"):
                           "SYSTEM_ALERT_WINDOW: allow" if d.appops else "SYSTEM_ALERT_WINDOW: default",
                       ("pidof", "com.synapse.screen"): "4242"}
            if tuple(cmd) in answers:
                return answers[tuple(cmd)]
            if cmd[:2] == ["cmd", "package"]:
                return "com.android.chrome/com.google.android.apps.chrome.IntentDispatcher" if d.browser \
                    else "No activity found"
            if cmd[:3] == ["appops", "set", "com.synapse.screen"]:
                d.appops = True
            if cmd[:4] == ["am", "start-foreground-service", "-n", "com.synapse.screen/.NoticeService"]:
                return self.notice_reply
            return ""
        return ""

    def of(self, *head):
        return [c for c in self.calls if c[:len(head)] == list(head)]


class MemSecrets:
    def __init__(self):
        self.kept = {}

    def get(self, key):
        return self.kept.get(key)

    def set(self, key, text):
        self.kept[key] = text


class ScreensBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):  # The seed loaded once; each test works on its own copy of that database.
        cls.seeded = Path(tempfile.mkdtemp())
        store = Store(cls.seeded / "hud.db", assets=cls.seeded / "assets")
        store.load_seed()
        store.close()

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.seeded, ignore_errors=True)

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        shutil.copytree(self.seeded, self.dir, dirs_exist_ok=True)
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.fake = FakeAdb()
        self.phone = Device("R3CT001", "aaaa1111", "Galaxy S22+", PHONE_FEATURES, "1080x2340")
        self.tablet = Device("G0W0001", "bbbb2222", "Fire Tablet", PHONE_FEATURES, "1200x1920", density="240")
        self.tv = Device("TV00001", "cccc3333", "Living room TV", TV_FEATURES, "1920x1080", density="320",
                         browser=False)
        self.fake.transports = {"R3CT001": self.phone, "G0W0001": self.tablet, "192.0.2.50:5555": self.tv}
        self.secrets = MemSecrets()
        self.now = [1000.0]
        self.permissions = Permissions(self.store)
        self.screens = self.make()
        self.view = View()
        self.cams = Cameras(self.store, self.view, find_usb=lambda: [], screens=self.screens)
        self.behaviours = Behaviours(self.store, self.permissions,
                                     framework_registry(cameras=self.cams, screens=self.screens), view=self.view)
        self.addCleanup(self.close)

    def make(self):
        return Screens(self.store, self.permissions, self.dir / "tools", self.secrets, port=PORT,
                       adb=adbm.Adb("adb.exe", run=self.fake.run), clock=lambda: self.now[0],
                       local_ips=lambda: [], probe=lambda host: False)

    def close(self):
        self.cams.close()
        self.store.close()
        shutil.rmtree(self.dir, ignore_errors=True)

    def step(self, n=1):
        for _ in range(n):
            self.screens.step()
            self.now[0] += 5

    def rows(self):
        return {r["serial"]: r for r in self.screens.rows()}

    def node(self):
        return self.store.get(LIST)

    def set(self, serial, field, on):
        return self.screens.set_switch(self.node(), self.rows()[serial]["name"], field, on)


class FoundTests(ScreensBase):
    def test_each_screen_found_gets_its_row_once_and_a_tv_no_full_screen(self):
        self.assertEqual(self.screens.lines(self.node()),
                         {"cards": [], "empty": "No screens yet. Phones and tablets appear here when adb finds them."})
        self.step()
        rows = self.rows()
        self.assertEqual({s: (r["name"], r["text_size"], r["tilt"], r["fps"]) for s, r in rows.items()},
                         {"R3CT001": ("Galaxy S22+", 100, 0, 30), "G0W0001": ("Fire Tablet", 150, 0, 30),
                          "TV00001": ("Living room TV", 100, 0, 30)})
        self.assertFalse(any(k.startswith("show_") or k == "full_screen" for r in rows.values() for k in r))
        cards = {c["name"]: c for c in self.screens.lines(self.node())["cards"]}
        self.assertEqual([s["field"] for s in cards["Galaxy S22+"]["switches"]],
                         ["show_deck", "show_capture", "show_theme", "show_approvals", "show_feed", "show_explanation",
                          "show_camera", "full_screen", "remote"])
        self.assertNotIn("full_screen", [s["field"] for s in cards["Living room TV"]["switches"]])
        deck = cards["Galaxy S22+"]["switches"][0]
        self.assertEqual((deck["label"], deck["help"], deck["on"]),
                         ("Deck", "Big keys: captures, theme and full screen.", False))
        self.assertEqual(self.fake.of("-s", "R3CT001", "reverse"), [])  # Nothing shown: no tunnel, no page.
        self.assertEqual(self.fake.of("-s", "R3CT001", "shell", "am"), [])

    def test_a_row_owner_removed_is_not_added_again(self):
        self.step()
        self.screens._set("screens", lambda old: [r for r in old if r["serial"] != "G0W0001"])
        self.step(2)
        self.assertNotIn("G0W0001", self.rows())
        self.assertEqual(self.make().known()["G0W0001"]["android_id"], "bbbb2222")

    def test_two_screens_of_one_name_are_told_apart(self):
        self.tablet.name = "Galaxy S22+"
        self.step()
        self.assertEqual((self.rows()["G0W0001"]["name"], self.rows()["R3CT001"]["name"]), ("Galaxy S22+", "Galaxy S22+ 2"))

    def test_another_device_giving_a_screens_serial_is_refused(self):
        self.step()
        impostor = Device("R3CT001", "ffff9999", "Evil", PHONE_FEATURES, "1080x2340")
        self.fake.transports["10.0.0.9:5555"] = impostor
        self.step()
        self.assertEqual(self.screens.devices()["R3CT001"]["transports"], ["R3CT001"])

    def test_without_platform_tools_nothing_is_found_and_it_says_so_once(self):
        said = []
        screens = Screens(self.store, self.permissions, self.dir / "tools", self.secrets, port=PORT,
                          emit=said.append, clock=lambda: self.now[0])
        screens.step()
        screens.step()
        self.assertEqual(said, [{"screens": "off: platform-tools is not in runtime/tools",
                                 "fix": "python scripts/get_screen_tools.py"}])
        self.assertEqual(screens.listing()["screens"], [])


class MostTests(ScreensBase):
    def test_the_most_screens_listed_follows_the_screens_setting_maxitems(self):
        declared = self.store.kinds.by_name["screen_list"]["fields"]["declares_settings"]["screens"]
        self.assertEqual(self.screens.rows_most(), 10)
        declared["maxItems"] = 2
        self.assertEqual(self.screens.rows_most(), 2)
        said = []
        self.screens.emit = said.append
        self.step()
        self.assertEqual(len(self.rows()), 2)
        self.assertEqual([s["reason"] for s in said if s.get("screens") == "row not added"],
                         ["the screens list holds 2 screens"])


class SwitchTests(ScreensBase):
    def setUp(self):
        super().setUp()
        self.step()

    def test_the_screens_key_opens_and_shuts_its_panel(self):
        self.behaviours.run(OWNER, "hud.control.screens")
        self.assertTrue(self.view.is_open("hud.screens"))
        self.behaviours.run(OWNER, "hud.control.screens")
        self.assertFalse(self.view.is_open("hud.screens"))

    def test_a_switch_saves_and_refusals_are_the_overlays(self):
        self.assertEqual(self.set("R3CT001", "show_theme", True), "saved")
        self.assertTrue(self.rows()["R3CT001"]["show_theme"])
        self.assertEqual(self.set("R3CT001", "show_theme", False), "saved")
        self.assertFalse(self.rows()["R3CT001"]["show_theme"])
        with self.assertRaisesRegex(ScreenError, "^full_screen is not set here$"):
            self.set("TV00001", "full_screen", True)
        with self.assertRaisesRegex(ScreenError, "only on or off"):
            self.set("R3CT001", "show_deck", "yes")
        with self.assertRaisesRegex(ScreenError, "the list changed; try again"):
            self.screens.set_switch(self.node(), "Gone phone", "show_deck", True)

    def test_turning_a_part_on_opens_its_page_once_and_a_restart_never_again(self):
        self.set("R3CT001", "show_theme", True)
        self.step()
        token = self.screens.token("R3CT001")
        self.assertEqual(self.fake.of("-s", "R3CT001", "reverse"), [["-s", "R3CT001", "reverse", "tcp:8850", "tcp:8850"]])
        self.assertEqual(self.fake.of("-s", "R3CT001", "shell", "am"),
                         [["-s", "R3CT001", "shell", "am", "start", "-a", "android.intent.action.VIEW", "-d",
                           f"'http://localhost:8850/screen?s=R3CT001&t={token}'"]])
        self.step(2)
        self.assertEqual(len(self.fake.of("-s", "R3CT001", "shell", "am")), 1)
        self.assertTrue(self.screens.known()["R3CT001"]["page_shown"])
        again = self.make()  # A restart: the browser has had the page, so no second tab.
        again.step()
        self.assertEqual(len(self.fake.of("-s", "R3CT001", "shell", "am")), 1)
        self.assertEqual(again.token("R3CT001"), token)  # The same link across restarts.
        self.set("R3CT001", "show_deck", True)  # A part it did not show: given the page once more.
        self.step(2)
        self.assertEqual(len(self.fake.of("-s", "R3CT001", "shell", "am")), 2)

    def test_a_screen_asleep_is_never_woken(self):
        self.phone.power = "Asleep"
        self.set("R3CT001", "show_theme", True)
        self.step()
        self.assertEqual(self.fake.of("-s", "R3CT001", "shell", "am"), [])
        self.phone.power = "Awake"
        self.now[0] += 20
        self.step()
        self.assertEqual(len(self.fake.of("-s", "R3CT001", "shell", "am")), 1)

    def test_full_screen_puts_the_page_in_synapse_screen_once_it_is_built(self):
        self.set("R3CT001", "show_theme", True)
        self.step()
        self.set("R3CT001", "full_screen", True)
        self.step()
        self.assertEqual(self.screens.app.problem, "Synapse Screen is not built for Synapse_HUD")
        self.assertEqual(self.fake.of("-s", "R3CT001", "install"), [])
        tools = self.dir / "tools"
        tools.mkdir(exist_ok=True)
        (tools / APK).write_bytes(b"apk")
        (tools / INFO).write_text(json.dumps({"package": "com.synapse.screen", "port": PORT, "version_name": "1.0 x",
                                              "sha256": hashlib.sha256(b"apk").hexdigest()}), encoding="utf-8")
        self.fake.version = "1.0 x"
        self.now[0] += 61
        self.step()
        self.assertEqual(len(self.fake.of("-s", "R3CT001", "install")), 1)
        token = self.screens.token("R3CT001")
        self.assertIn(["-s", "R3CT001", "shell", "am", "start", "-n", "com.synapse.screen/.ScreenActivity", "-d",
                       f"'http://localhost:8850/screen?s=R3CT001&t={token}'", "--ez", "full", "true"], self.fake.calls)
        self.assertEqual(self.screens.state("R3CT001")["full_screen"], True)

    def test_a_tv_showing_the_camera_wants_its_panel_until_the_switch_goes_off(self):
        self.set("TV00001", "show_camera", True)
        self.cams.tick()
        self.assertEqual(list(self.screens.overlays["TV00001"]), ["camera"])
        url, w, h = self.screens.overlays["TV00001"]["camera"]
        self.assertEqual((w, h), (480, 300))
        self.assertTrue(url.startswith("http://localhost:8850/camera/panel?s=TV00001&t="))
        self.assertNotIn("camera", self.screens.state("TV00001")["tabs"])  # A TV shows it as a panel, not a tab.
        self.set("TV00001", "show_camera", False)
        self.cams.tick()
        self.assertNotIn("TV00001", self.screens.overlays)


class PageTests(ScreensBase):
    def setUp(self):
        super().setUp()
        self.step()
        self.pages = ScreenPages(self.screens, PORT)
        self.token = self.screens.token("R3CT001")

    def get(self, path, host=f"localhost:{PORT}"):
        status, body, _ = self.pages.handle("GET", path, {"Host": host}, None)
        return status, json.loads(body) if body[:1] in (b"{", b"[") else body

    def post(self, body):
        data = json.dumps({"s": "R3CT001", "t": self.token, **body}).encode("utf-8")
        status, out, _ = self.pages.handle("POST", "/screen/act", {"Host": f"localhost:{PORT}",
                                                                   "Content-Type": "application/json",
                                                                   "Content-Length": str(len(data))},
                                           lambda n: data)
        return status, json.loads(out)

    def test_the_page_shows_only_the_parts_turned_on_and_its_taps_are_checked(self):
        self.assertEqual(self.get("/screen/state?s=R3CT001&t=" + "0" * 64)[0], 403)
        self.assertEqual(self.get(f"/screen/state?s=R3CT001&t={self.token}", host="evil:80")[0], 403)
        status, page = self.get("/screen")
        self.assertEqual(status, 200)
        self.assertIn(b"/screen/screen.js", page)
        status, state = self.get(f"/screen/state?s=R3CT001&t={self.token}")
        self.assertEqual((status, state["tabs"], state["name"], state["listed"]), (200, [], "Galaxy S22+", True))
        self.assertNotIn("skins", state)
        self.assertEqual(self.post({"action": "skin", "skin_id": "theme.nord"})[0], 403)
        self.set("R3CT001", "show_theme", True)
        self.set("R3CT001", "show_approvals", True)
        state = self.get(f"/screen/state?s=R3CT001&t={self.token}")[1]
        self.assertEqual(state["tabs"], ["theme", "approvals"])
        self.assertIn({"id": "theme.nord", "label": "Nord"}, state["skins"])
        self.assertEqual(state["approvals"], [])
        self.assertEqual(state["words"]["tab_theme"], "Theme")
        self.assertTrue(all(k.startswith("--t-") for k in state["style"]))
        poll_seq = state["state_seq"]
        status, state = self.post({"action": "skin", "skin_id": "theme.nord"})
        self.assertEqual((status, state["skin"], theme_in_use(self.store)["id"]), (200, "theme.nord", "theme.nord"))
        self.assertGreater(state["state_seq"], poll_seq)
        status, state = self.post({"action": "text_size", "step": 1})
        self.assertEqual((status, state["text_size"], self.rows()["R3CT001"]["text_size"]), (200, 125, 125))
        self.assertEqual(self.post({"action": "capture", "capture": "screen", "on": True})[0], 403)
        self.assertEqual(self.post({"action": "nope"})[0], 400)

    def test_feed_and_capture_are_only_readable_on_their_enabled_screen_page(self):
        from synapse_hud.core.feed import Feed
        from synapse_hud.core.modes import Modes

        feed = self.screens.feed = Feed(self.store, clock=lambda: self.now[0])
        self.screens.modes = Modes(self.store)
        state_url = f"/screen/state?s=R3CT001&t={self.token}"
        self.assertNotIn("feed", self.get(state_url)[1])
        self.assertNotIn("capture", self.get(state_url)[1])
        self.set("R3CT001", "show_feed", True)
        self.set("R3CT001", "show_capture", True)
        status, state = self.get(state_url)
        self.assertEqual((status, state["feed"]["layout"], state["capture"]["name"]), (200, "split-qa", "Off"))
        self.assertEqual(self.post({"action": "capture", "capture": "screen", "on": True})[0], 409)
        node = self.store.get("store.settings")
        self.store.update(node["id"], {"settings": {"io_keep": 5, "io_grants": [{"principal": "agent:ta", "input_post": True}],
                          "io_routes": [{"name": "Questions", "stream": "input", "target": "screen:galaxy-s22"}]}},
                          node["revision"])
        feed.post("input", "agent:ta", {"kind": "question", "text": "<b>plain text</b>", "conversation": "test"})
        changed = self.get(state_url + "&feed=" + state["feed"]["version"])[1]["feed"]
        self.assertEqual(changed["panes"][0]["entries"][0]["text"], "<b>plain text</b>")
        self.assertNotIn("panes", self.get(state_url + "&feed=" + changed["version"])[1]["feed"])
        self.now[0] += 300
        self.assertEqual(self.get(state_url + "&feed=" + changed["version"])[1]["feed"]["panes"][0]["entries"], [])
        self.set("R3CT001", "show_feed", False)
        self.assertNotIn("feed", self.get(state_url)[1])

    def test_explanation_reads_only_the_current_named_quiz_pair(self):
        from synapse_hud.core.feed import Feed
        from synapse_hud.core.settings import Registry

        feed = self.screens.feed = Feed(self.store, clock=lambda: self.now[0])
        source = {"publisher": "agent:ta", "service": "ta_quiz_results"}
        settings = Registry(self.store)
        for field, value in source.items():
            settings.apply("setting.io_explanation_source", {"op": "set", "field": field, "value": value})
        saved = self.store.get("store.settings")
        routes = [{"name": f"{stream} {target}", "stream": stream, "target": target}
                  for stream in ("input", "output") for target in ("screen:fire-tablet", "screen:galaxy-s22")]
        self.store.update(saved["id"], {"settings": {**saved["settings"], "io_routes": routes,
            "io_grants": [{"principal": "agent:ta", "input_post": True, "output_post": True},
                          {"principal": AGENT, "input_post": True}]}}, saved["revision"])
        service = {"id": "service.ta_quiz_results", "revision": 1, "owner": OWNER,
                   "fields": {"token_secret": "sealed", "token_variable": "TA_QUIZ_RESULT_TOKEN"}}
        calls = []
        result = {"schema_version": 1, "question_id": "q-one", "request_id": "r-one", "status": "final",
                  "explanation": ["The saved explanation."], "private_field": "Do not render this."}

        def read(service_name, tool, args, owner, credentialed_record):
            self.assertEqual(credentialed_record, service)
            calls.append((service_name, tool, args, owner))
            return dict(result)

        self.screens.quiz_results = SimpleNamespace(records=lambda name: [service], call=read)
        serial = "G0W0001"
        query = f"?s={serial}&t={self.screens.token(serial)}"
        state_url = "/screen/state" + query
        lookup = "/screen/explanation" + query
        self.assertEqual(self.get(lookup)[0], 403)
        self.set(serial, "show_feed", True)
        self.set(serial, "show_explanation", True)
        self.assertEqual(self.get(state_url)[1]["tabs"], ["feed", "explanation"])
        self.assertIsNone(self.get(state_url)[1]["explanation"])
        question = {"kind": "question", "text": "What is 2 + 2?", "conversation": "quiz", "client_id": "q-one"}
        posted = feed.post("input", "agent:ta", question)
        state = self.get(state_url)[1]["explanation"]
        self.assertEqual(state, {"question": question["text"], "answered": False, "key": None})
        self.assertEqual(self.get(lookup)[0], 409)
        self.assertEqual(calls, [])
        feed.post("output", "agent:ta", {"kind": "answer", "text": "4", "in_reply_to": posted["id"],
                                        "conversation": "quiz", "client_id": "r-one"})
        feed.post("input", AGENT, dict(question, text="Another publisher's question"))
        current = self.get(state_url)[1]["explanation"]
        self.assertEqual(current["question"], question["text"])
        self.assertTrue(current["answered"])
        self.assertNotIn("question_id", current)
        self.assertEqual(calls, [])  # An ordinary state poll never waits for TA.
        lookup += "&ref=" + current["key"]
        self.assertEqual(self.get(lookup + "&question_id=forged"),
                         (200, {"status": "final", "parts": ["The saved explanation."]}))
        self.assertEqual(calls, [("ta_quiz_results", "quiz_result_get",
                                 {"question_id": "q-one", "request_id": "r-one"}, OWNER)])
        with mock.patch.object(self.screens.quiz_results, "call", side_effect=CapabilityError("offline")):
            self.assertEqual(self.get(lookup), (503, {"error": "the explanation service is unavailable"}))
        result["request_id"] = "another"
        self.assertEqual(self.get(lookup)[1], {"status": "unavailable"})
        result["request_id"] = "r-one"
        result.pop("explanation")
        self.assertEqual(self.get(lookup)[1], {"status": "final", "parts": []})
        service["owner"] = AGENT
        self.assertEqual(self.get(lookup)[0], 409)
        self.assertIsNone(self.get(state_url)[1]["explanation"]["key"])
        self.assertEqual(len(calls), 3)
        service["owner"] = OWNER
        self.set("R3CT001", "show_explanation", True)
        other_query = f"?s=R3CT001&t={self.token}"
        other_state = self.get("/screen/state" + other_query)[1]["explanation"]
        self.assertTrue(other_state["key"])
        self.assertNotEqual(other_state["key"], current["key"])
        other = "/screen/explanation" + other_query + "&ref=" + current["key"]
        self.assertEqual(self.get(other)[0], 409)
        saved = self.store.get("store.settings")
        self.store.update(saved["id"], {"settings": {**saved["settings"], "io_routes": [
            route for route in routes if (route["stream"], route["target"]) != ("output", "screen:galaxy-s22")
        ]}}, saved["revision"])
        self.assertEqual(self.get("/screen/state" + other_query)[1]["explanation"],
                         {"question": question["text"], "answered": False, "key": None})
        self.assertEqual(self.get("/screen/state" + query)[1]["explanation"]["key"], current["key"])

        def newer_question(*args, **kwargs):
            feed.post("input", "agent:ta", dict(question, text="New question", client_id="q-two"))
            return read(*args, **kwargs)

        self.screens.quiz_results.call = newer_question
        self.assertEqual(self.get(lookup)[0], 409)  # A slow reply must not win over the next question.
        self.assertEqual(self.get(state_url)[1]["explanation"],
                         {"question": "New question", "answered": False, "key": None})

    def test_quiz_controls_require_the_bound_tablet_launch_and_fresh_adb_identity(self):
        serial = self.tablet.serial
        binding = {"serial": serial, "android_id": self.tablet.android_id,
                   "ta_service": "ta_tablet_owner", "ic_secret": "ic_deck"}
        settings = self.store.get("store.settings")
        self.store.update(settings["id"], {"settings": {**settings["settings"], "io_quiz_controls": binding}},
                          settings["revision"])
        self.set(serial, "show_deck", True)
        self.screens.quiz_controls = mock.Mock()
        headers = {"Host": f"localhost:{PORT}"}
        query = f"?s={serial}&t={self.screens.token(serial)}"
        roles = "/screen/quiz" + query + "&view=deck"
        self.assertEqual(self.pages.handle("GET", roles, headers, None)[0], 403)
        self.screens.quiz_controls.snapshot.assert_not_called()
        self.screens.app.uses[serial] = "app"
        self.screens.open_page(serial, serial)
        call = self.fake.of("-s", serial, "shell", "am", "start")[-1]
        launch = urlsplit(call[call.index("-d") + 1].strip("'"))
        ordinary = urlsplit(self.screens.url(serial))
        self.assertNotEqual(launch.query, ordinary.query)  # A fragment alone can keep the current WebView document.
        query_fields = parse_qs(launch.query)
        self.assertEqual({key: query_fields[key] for key in ("s", "t")}, parse_qs(ordinary.query))
        proof = parse_qs(launch.fragment)["owner"][0]
        self.assertNotIn(proof, launch.query)
        self.screens.open_page(serial, serial)
        call = self.fake.of("-s", serial, "shell", "am", "start")[-1]
        next_launch = urlsplit(call[call.index("-d") + 1].strip("'"))
        self.assertNotEqual(next_launch.query, launch.query)
        self.assertEqual(next_launch.fragment, launch.fragment)
        headers["X-Synapse-Quiz-Owner"] = proof
        self.screens.quiz_controls.snapshot.return_value = {}
        self.assertEqual(self.pages.handle("GET", roles, headers, None)[0], 200)
        self.screens.quiz_controls.snapshot.assert_called_once()
        self.screens.discovery.ids[serial] = "dead"
        self.assertEqual(self.pages.handle("GET", roles, headers, None)[0], 403)

    def test_the_decks_clear_feed_needs_the_bound_tablets_owner_proof_and_empties_both_streams(self):
        from synapse_hud.core.feed import Feed

        feed = self.screens.feed = Feed(self.store, clock=lambda: self.now[0])
        serial = self.tablet.serial
        settings = self.store.get("store.settings")
        binding = {"serial": serial, "android_id": self.tablet.android_id,
                   "ta_service": "ta_tablet_owner", "ic_secret": "ic_deck"}
        self.store.update(settings["id"], {"settings": {**settings["settings"], "io_quiz_controls": binding, "io_keep": 5,
                          "io_grants": [{"principal": "agent:ta", "input_post": True, "output_post": True}]}},
                          settings["revision"])
        asked = feed.post("input", "agent:ta", {"kind": "question", "text": "Q", "conversation": "test"})
        feed.post("output", "agent:ta", {"kind": "answer", "text": "A", "conversation": "test", "in_reply_to": asked["id"]})
        self.assertEqual(feed.held(), {"input": 1, "output": 1})
        self.screens.quiz_controls = mock.Mock()
        self.set(serial, "show_deck", True)
        self.screens.app.uses[serial] = "app"
        self.screens.open_page(serial, serial)
        call = self.fake.of("-s", serial, "shell", "am", "start")[-1]
        proof = parse_qs(urlsplit(call[call.index("-d") + 1].strip("'")).fragment)["owner"][0]

        def clear(owner=None, who=serial):
            data = json.dumps({"s": who, "t": self.screens.token(who), "action": "feed_clear"}).encode("utf-8")
            headers = {"Host": f"localhost:{PORT}", "Content-Type": "application/json", "Content-Length": str(len(data))}
            if owner:
                headers["X-Synapse-Quiz-Owner"] = owner
            return self.pages.handle("POST", "/screen/act", headers, lambda n: data)[0]

        self.set(serial, "show_deck", False)
        self.assertEqual(clear(proof), 403)  # No Deck shown on the tablet: refused even with the proof.
        self.set(serial, "show_deck", True)
        state = self.get(f"/screen/state?s={serial}&t={self.screens.token(serial)}")[1]
        self.assertEqual(state["clear_arm_s"], 5)  # The arm's window, from screens_timing.
        self.assertEqual(clear(), 403)
        self.assertEqual(clear("not-the-proof"), 403)
        self.set("R3CT001", "show_deck", True)
        self.assertEqual(clear(proof, who="R3CT001"), 403)  # Another screen's Deck, the tablet's proof: refused.
        self.assertEqual(feed.held(), {"input": 1, "output": 1})
        self.assertEqual(clear(proof), 200)
        self.assertEqual(feed.held(), {"input": 0, "output": 0})
        self.screens.feed = None
        self.assertEqual(clear(proof), 409)

    def test_the_deck_grid_default_and_text_size_range_come_from_the_screens_schema(self):
        """The page's deck grid with none set is the screens schema's deck_grid default (the overlay's 3x4) and A+
        stops at its text_size maximum: changed in the kind record, both follow; a value outside it is refused."""
        from synapse_hud.core.store import RecordInvalid
        state = self.get(f"/screen/state?s=R3CT001&t={self.token}")[1]
        self.assertEqual((state["deck_grid"], state["text_size"]), ("3x4", 100))
        kind = self.store.get("kind.screen_list")
        fields = json.loads(json.dumps(kind["fields"]))
        row = fields["declares_settings"]["screens"]["items"]["properties"]
        row["deck_grid"]["default"], row["text_size"]["maximum"] = "4x5", 175  # The tablet keeps its 150.
        self.store.update("kind.screen_list", {"fields": fields}, kind["revision"])
        self.assertEqual(self.get(f"/screen/state?s=R3CT001&t={self.token}")[1]["deck_grid"], "4x5")
        for _ in range(4):
            status, state = self.post({"action": "text_size", "step": 1})
        self.assertEqual((status, state["text_size"]), (200, 175))
        node = self.node()
        rows = [dict(r, text_size=200) if r["serial"] == "R3CT001" else r for r in node["settings"]["screens"]]
        with self.assertRaises(RecordInvalid):
            self.store.update(LIST, {"settings": {**node["settings"], "screens": rows}}, node["revision"])
        with self.assertRaises(RecordInvalid) as e:
            self.store.update(LIST, {"settings": {**node["settings"], "screens_timing": {"polling_s": 1}}},
                              node["revision"])
        self.assertIn("settings/screens_timing/polling_s", "; ".join(e.exception.errors))

    def test_the_camera_tab_says_the_mode_does_not_allow_it(self):
        self.set("R3CT001", "show_camera", True)
        self.cams.refresh()
        self.cams.tick()
        camera = self.screens.state("R3CT001")["camera"]
        self.assertEqual((camera["name"], camera["state"], camera["src"]),
                         ("Galaxy S22+ back", "off", None))
        self.assertEqual(camera["text"], "Off: the active mode does not allow the camera.")


def feed_fixture():
    """The split-qa Feed state, as Feed.screen sends it, of a quiz question q1 and its answer a1 choosing B, as
    script for a page test that holds question and options."""
    show = {"kind": False, "partial": True, "source": True, "time": True}
    view = {"follow": "unless_scrolled", "karaoke": True, "keep": 20, "text_role": "body"}
    entry = {"from": "agent:ta", "posted": "2026-11-19T10:00:00Z", "clipped": False, "format": "plain", "summary": "",
             "spoken": "", "partial": False, "urgency": "needs_you", "conversation": "quiz", "links": [],
             "paired": True}
    state = {"version": "v1", "layout": "split-qa", "label": "Questions | Answers", "arrangement": "auto",
             "now_speaking": "bar", "note": None, "styles": {
                 "log": {"label": "Running log", "template": "/screen/views/log.html", "css": "/screen/views/log.css"},
                 "cards": {"label": "Cards with summary", "template": "/screen/views/cards.html",
                           "css": "/screen/views/cards.css"}},
             "panes": [
                 {"view": {**view, "id": "questions", "label": "Questions", "stream": "input", "style": "log",
                           "summary_over": 0, "show": show}, "title": "Questions", "stream": "input", "share": 40,
                  "filter": {}, "entries": [{**entry, "id": "q1", "stream": "input", "kind": "question",
                                             "text": "QUESTION", "chars": 1, "in_reply_to": None, "question": None,
                                             "answered": True, "options": "OPTIONS"}]},
                 {"view": {**view, "id": "answers", "label": "Answers", "stream": "output", "style": "cards",
                           "summary_over": 600, "show": {**show, "kind": True}}, "title": "Answers",
                  "stream": "output", "share": 60, "filter": {},
                  "entries": [{**entry, "id": "a1", "stream": "output", "kind": "answer", "text": "B", "chars": 1,
                               "in_reply_to": "q1", "question": {"id": "q1", "from": "agent:ta", "text": "QUESTION",
                                                                 "clipped": False},
                               "answered": False, "selected": "SELECTED"}]}]}
    return json.dumps(state).replace('"QUESTION"', "question").replace('"OPTIONS"', "options").replace(
        '"SELECTED"', "[options[1]]")


class PageScript:
    """The screen page run in node on a small stand-in DOM: elements with attributes, simple selectors (a tag, classes
    and [attr] or [attr="value"] parts), cloning, and template HTML parsed into elements, enough for the Feed's view
    templates. fetch is answered by each test; a view file is answered from synapse_hud/pages/views."""
    TAB = "explanation"

    def run_page(self, steps, hash_value=""):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "screen.js"
        script = r"""
const assert = require('node:assert/strict');
const calls = [];
const camel = name => name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
class Element {
  children = [];
  dataset = {};
  attrs = {};
  style = {setProperty() {}, removeProperty() {}};
  classList = {add: name => { if (!this.classList.contains(name)) this.className = ((this.className || '') + ' ' +
                 name).trim(); },
               remove: name => {
                 this.className = (this.className || '').split(' ').filter(c => c !== name).join(' ');
               },
               contains: name => (this.className || '').split(' ').includes(name),
               toggle: (name, on) => { (on ? this.classList.add : this.classList.remove)(name); }};
  text = '';
  parentNode = null;
  static tall = 0;  // A test's panes' scroll height (clientHeight 100); 0: nothing to scroll.
  scrollTop = 0;
  scrollHeight = Element.tall;
  clientHeight = Element.tall ? 100 : 0;
  constructor(tag) { this.tagName = (tag || 'div').toUpperCase(); }
  appendChild(child) {
    if (child.tagName === '#FRAGMENT') { child.children.slice().forEach(c => this.appendChild(c)); return child; }
    if (child.parentNode) child.parentNode.removeChild(child);
    this.children.push(child);
    child.parentNode = this;
    return child;
  }
  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    this.children.splice(this.children.indexOf(ref), 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parentNode = null; return child; }
  get firstChild() { return this.children[0] || null; }
  get nextSibling() {
    const sibs = this.parentNode ? this.parentNode.children : [];
    return sibs[sibs.indexOf(this) + 1] || null;
  }
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(' '); }
  set innerHTML(html) {  // The view templates: tags, attributes in double quotes, text and comments.
    const into = this.tagName === 'TEMPLATE' ? (this.content = new Element('#fragment')) : this;
    const stack = [into];
    const re = /<!--[\s\S]*?-->|<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>\/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(html))) {
      const top = stack[stack.length - 1];
      if (m[1]) stack.pop();
      else if (m[2]) {
        const n = top.appendChild(new Element(m[2]));
        (m[3].match(/[^\s=]+(?:="[^"]*")?/g) || []).forEach(a => {
          const at = a.indexOf('=');
          n.setAttribute(at < 0 ? a : a.slice(0, at), at < 0 ? '' : a.slice(at + 2, -1));
        });
        if (!m[4] && !VOID.has(n.tagName.toLowerCase())) stack.push(n);
      }
      else if (m[5] && m[5].trim()) top.appendChild(Object.assign(new Element('#text'), {text: m[5]}));
    }
  }
  setAttribute(name, value) {
    value = String(value);
    if (name === 'class') this.className = value;
    else if (name === 'id') this.id = value;
    else this.attrs[name] = value;
    if (name.startsWith('data-')) this.dataset[camel(name)] = value;
  }
  getAttribute(name) {
    if (name === 'class') return this.className || null;
    if (name === 'id') return this.id || null;
    if (name in this.attrs) return this.attrs[name];
    return name.startsWith('data-') && camel(name) in this.dataset ? this.dataset[camel(name)] : null;
  }
  hasAttribute(name) { return this.getAttribute(name) !== null; }
  removeAttribute(name) { delete this.attrs[name]; delete this.dataset[camel(name)]; }
  cloneNode(deep) {
    const c = new Element(this.tagName);
    for (const k of ['className', 'id', 'text', 'hidden', 'href', 'target', 'rel', 'type'])
      if (k in this) c[k] = this[k];
    c.attrs = {...this.attrs};
    c.dataset = {...this.dataset};
    if (deep) this.children.forEach(child => c.appendChild(child.cloneNode(true)));
    return c;
  }
  matches(selector) {
    const m = /^([\w-]+)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/.exec(selector);
    if (!m) throw new Error('selector ' + selector);
    if (m[1] && m[1].toUpperCase() !== this.tagName) return false;
    if (m[2] && !m[2].slice(1).split('.').every(c => this.classList.contains(c))) return false;
    return (m[3].match(/\[[^\]]+\]/g) || []).every(part => {
      const a = /^\[([\w-]+)(?:=("?)(.*)\2)?\]$/.exec(part), got = this.getAttribute(a[1]);
      return a[3] === undefined ? got !== null : got === a[3];
    });
  }
  querySelectorAll(selector) {
    const out = [], walk = n => n.children.forEach(c => { if (c.matches(selector)) out.push(c); walk(c); });
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  listeners = {};
  addEventListener(type, fn) { this.listeners[type] = fn; }
  closest(selector) { for (let n = this; n; n = n.parentNode) if (n.matches(selector)) return n; return null; }
  getBoundingClientRect() { return {top: 0, bottom: 0}; }
  focus() {}
}
const root = new Element();
globalThis.document = {getElementById: () => root, documentElement: new Element(), head: new Element('head'),
  createElement: tag => new Element(tag), createDocumentFragment: () => new Element('#fragment'),
  createTextNode: text => Object.assign(new Element('#text'), {text: String(text)}),
  listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }};
const find = (node, cls) => (node.className || '').split(' ').includes(cls) ? node :
  node.children.map(child => find(child, cls)).find(Boolean) || null;
const tap = node => {  // A trusted tap: the page's capture listener first, then the button's own.
  const event = {isTrusted: true, target: node};
  if (document.listeners.click) document.listeners.click(event);
  if (node.listeners.click) node.listeners.click(event);
};
globalThis.window = {innerHeight: 900, innerWidth: 800, addEventListener() {}};
globalThis.location = {pathname: '/screen', search: '?s=tablet&t=page-token', hash: HASHVALUE};
const session = new Map();
globalThis.sessionStorage = {getItem: key => session.get(key), setItem: (key, value) => session.set(key, value)};
globalThis.history = {replaceState: (_, __, url) => {
  const current = new URL(url, 'http://localhost');
  location.search = current.search;
  location.hash = current.hash;
}};
globalThis.localStorage = {getItem: () => TABVALUE, setItem() {}};
let tick, now = 1000, stateSequence = 0;
Date.now = () => now;
globalThis.setInterval = fn => { tick = fn; };
globalThis.fetch = (url, options = {}) => new Promise(resolve => {
  calls.push({url, headers: options.headers || {}, body: options.body, reply: (status, body) => {
    if (status === 200 && url.startsWith('/screen/state?')) body = {state_seq: ++stateSequence, ...body};
    resolve({status, ok: status === 200, json: async () => body, text: async () => body});
  }});
});
const WORDS = {explanation_pending: 'Waiting for the answer.', explanation_loading: 'Loading the explanation.',
  explanation_empty: 'Waiting for a quiz question.', tab_explanation: 'Explanation', tab_feed: 'Feed'};
const state = (question, key) => ({boot: 1, tabs: ['explanation'], tilt: 0, text_size: 100, words: WORDS,
  explanation: {question, key, answered: !!key}});
const takeAny = path => {  // The page's own order between its reads is not what these tests prove.
  const at = calls.findIndex(call => call.url.startsWith(path + '?'));
  assert.ok(at >= 0, 'expected ' + path);
  return calls.splice(at, 1)[0];
};
const settle = () => new Promise(resolve => setImmediate(resolve));
const take = path => {
  const call = calls.shift();
  assert.ok(call && call.url.startsWith(path + '?'), 'expected ' + path);
  return call;
};
const views = () => {  // Every view file asked for so far, answered from the pages folder.
  for (let at; (at = calls.findIndex(call => call.url.startsWith('/screen/views/'))) >= 0;) {
    const call = calls.splice(at, 1)[0];
    call.reply(200, require('node:fs').readFileSync(VIEWDIR + call.url.slice(14), 'utf8'));
  }
};
const loadPage = () => eval(require('node:fs').readFileSync(process.argv[1], 'utf8'));
if (location.hash) location.search += '&owner_launch=fixture';
loadPage();
""" + "\n(async () => {\n" + steps + "\n})().catch(error => { console.error(error); process.exitCode = 1; });"
        script = script.replace("HASHVALUE", json.dumps(hash_value)).replace("TABVALUE", json.dumps(self.TAB))
        script = script.replace("VIEWDIR", json.dumps(str(page.parent / "views") + "/"))
        done = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=30,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(done.returncode, 0, done.stderr)


class ExplanationBrowserTests(PageScript, unittest.TestCase):
    def test_a_slow_poll_and_result_cannot_restore_an_old_pair(self):
        self.run_page("""
take('/screen/state').reply(200, state('Old question', 'old'));
await settle();
const lookup = take('/screen/explanation');
tick();
const older = take('/screen/state');
tick();
take('/screen/state').reply(200, state('New question', null));
await settle();
assert.match(root.textContent, /Waiting for the answer/);
older.reply(200, {...state('Old question', 'old'), state_seq: 1});
lookup.reply(200, {status: 'final', parts: ['Old explanation']});
await settle();
assert.match(root.textContent, /Waiting for the answer/);
assert.doesNotMatch(root.textContent, /Old question|Old explanation|New question/);
assert.equal(calls.length, 0);
""")

    def test_owner_fragment_is_sent_as_quiz_proof(self):
        self.run_page("""
const proof = 'a'.repeat(64);
const first = take('/screen/state');
assert.equal(first.headers['X-Synapse-Quiz-Owner'], proof);
assert.equal(location.hash, '');
assert.equal(new URLSearchParams(location.search).get('owner_launch'), 'fixture');
assert.ok(!first.url.includes(proof));
first.reply(200, state('Question', null));
await settle();

let reloads = 0;
location.reload = () => { reloads++; loadPage(); };
tick();
take('/screen/state').reply(200, {...state('Question', null), boot: 2});
await settle();
assert.equal(reloads, 1);
assert.equal(take('/screen/state').headers['X-Synapse-Quiz-Owner'], proof);
""", hash_value="#owner=" + "a" * 64)

    def test_the_decks_armed_clear_feed_is_dropped_by_another_tap_or_time(self):
        self.run_page("""
const words = {feed_clear: 'Clear Feed', feed_clear_sure: 'Tap again to clear', feed_cleared: 'Feed cleared'};
const deck = {boot: 1, tabs: ['deck'], tilt: 0, text_size: 100, quiz_controls: true, clear_arm_s: 5, words};
take('/screen/state').reply(200, deck);
await settle();
const clear = () => find(root, 'quiz-clear');
assert.equal(clear().textContent, 'Clear Feed');
tap(clear());
assert.equal(clear().textContent, 'Tap again to clear');
tap(root);  // A tap anywhere else: the question is dropped.
assert.equal(clear().textContent, 'Clear Feed');
tap(clear());
now += 4000;
tick();
assert.equal(clear().textContent, 'Tap again to clear');
now += 2000;  // clear_arm_s passed: the button stops asking before any tap.
tick();
assert.equal(clear().textContent, 'Clear Feed');
assert.ok(!calls.some(call => call.url.startsWith('/screen/act')));
tap(clear());
tap(clear());
const sent = calls.find(call => call.url.startsWith('/screen/act'));
assert.ok(sent, 'two quick taps send feed_clear');
assert.equal(sent.headers['X-Synapse-Quiz-Owner'], 'b'.repeat(64));
""", hash_value="#owner=" + "b" * 64)

    def test_a_later_sent_poll_cannot_restore_an_older_server_snapshot(self):
        self.run_page("""
const earlierRequest = take('/screen/state');
tick();
const laterRequest = take('/screen/state');
earlierRequest.reply(200, {...state('Current question', null), state_seq: 2});
await settle();
laterRequest.reply(200, {...state('Previous question', 'old'), state_seq: 1});
await settle();
assert.match(root.textContent, /Waiting for the answer/);
assert.doesNotMatch(root.textContent, /Loading|question/);
assert.equal(calls.length, 0);
""")

    def test_a_poll_from_the_previous_boot_cannot_restore_explanation_during_reload(self):
        self.run_page("""
let reloads = 0;
location.reload = () => { reloads += 1; };
take('/screen/state').reply(200, state('Previous question', null));
await settle();
assert.match(root.textContent, /Waiting for the answer/);
tick();
const previousBoot = take('/screen/state');
tick();
take('/screen/state').reply(200, {...state('New question', null), boot: 2, state_seq: 1});
await settle();
assert.equal(reloads, 1);
assert.equal(root.textContent, '');
previousBoot.reply(200, {...state('Previous question', 'old'), state_seq: 2});
await settle();
assert.equal(root.textContent, '');
tick();
assert.equal(calls.length, 0);
""")

    def test_explanation_shows_only_the_selected_saved_rationale_never_the_question_or_choices(self):
        """A long question with code and distractors, routed to the Feed as well: the Explanation tab draws the
        mode buttons, then only the saved rationale of the mode chosen (full, normal, simple); the Feed tab keeps
        the question, its choices and the answer."""
        self.run_page(r"""
const lines = ['Which change makes parse() return every record?', '```python'];
for (let n = 1; lines.length < 66; n++) lines.push(`def step_${n}(rows):  # QLINE ${n}`);
lines.push('```', 'Pick one.', 'QLAST');
const question = lines.join('\n');
assert.equal(question.split('\n').length, 69);
const options = [{id: 'A', text: 'Distractor A: cache the generator'}, {id: 'B', text: 'Keep the list'},
  {id: 'C', text: 'Distractor C: sort the rows first'}, {id: 'D', text: 'Distractor D: catch StopIteration'}];
const rationale = {full: ['FULL: B keeps the list, so every record survives the second pass.',
  'FULL: a list can be read twice; a generator is spent after one pass.'],
  normal: ['NORMAL: B keeps the list.'],
  simple: ['SIMPLE: B keeps the list.', 'SIMPLE: a list can be read again.', 'SIMPLE: so no record is lost.',
    'SIMPLE: that is why B is right.']};  // Simple: 2-5 logical lines, one per item.
const routed = {...state(question, 'pair'), tabs: ['explanation', 'feed'], quiz_controls: true,
  words: {...WORDS, quiz_full: 'Full', quiz_normal: 'Normal', quiz_simple: 'Simple', hst_typical: 'HST {name} s'},
  quiz_feed: {key: 'pair', answer_id: 'a1'},
  feed: FEED};
take('/screen/state').reply(200, routed);
await settle();
const hst = {typical_seconds: 42, reference_group: 'learners', basis: 'estimate'};
const saved = {status: 'final', parts: rationale.full, modes: rationale, hst};
takeAny('/screen/explanation').reply(200, saved);
const shown = mode => {
  takeAny('/screen/quiz').reply(200, {mode: {mode, revision: 1}, mode_ref: 'ref'});
  return settle();
};
const others = /QLINE|QLAST|Which change|Distractor|Keep the list|Pick one/;
for (const mode of ['full', 'normal', 'simple']) {
  await shown(mode);
  const text = root.textContent;
  assert.match(text, /Full.*Normal.*Simple/s);  // The mode buttons stay.
  const paragraphs = [];
  const walk = node => { if ((node.className || '').split(' ').includes('explanation-part')) paragraphs.push(node.text);
    node.children.forEach(walk); };
  walk(root);
  assert.deepEqual(paragraphs, rationale[mode], mode + ': one paragraph per saved item, in order');
  for (const other of Object.keys(rationale).filter(m => m !== mode))
    assert.ok(!text.includes(rationale[other][0]), mode + ': not ' + other);
  assert.doesNotMatch(text, others, mode + ': no question or choices');
  assert.equal(find(root, 'explanation-question'), null);
  now += 1100;
  tick();
  take('/screen/state').reply(200, routed);
  await settle();
}
tap(root.children[0].children[1].children[1]);  // The Feed tab.
await settle();
takeAny('/screen/explanation').reply(200, saved);  // The same exact pair, read again for the Feed's answer card.
views();  // Its view styles' templates and stylesheets.
await settle();
const feedText = root.textContent;
assert.match(feedText, /HST 42 s/);  // HST stays on the answer card.
assert.ok(feedText.includes('QLINE 1') && feedText.includes('QLAST'), 'the Feed keeps the whole question');
assert.match(feedText, /Distractor A: cache the generator/);
assert.match(feedText, /B\. Keep the list/);
""".replace("FEED", feed_fixture()))

    def test_a_temporary_lookup_failure_recovers_and_final_is_cached(self):
        self.run_page("""
const current = state('Question', 'pair');
take('/screen/state').reply(200, current);
await settle();
take('/screen/explanation').reply(503, {});
await settle();
tick();
take('/screen/state').reply(200, current);
await settle();
assert.equal(calls.length, 0);
now += 6000;
tick();
take('/screen/state').reply(200, current);
await settle();
take('/screen/explanation').reply(200, {status: 'final', parts: ['Saved explanation']});
await settle();
assert.match(root.textContent, /Saved explanation/);
tick();
take('/screen/state').reply(200, current);
await settle();
assert.equal(calls.length, 0);
tick();
take('/screen/state').reply(403, {});
await settle();
assert.doesNotMatch(root.textContent, /Question|Saved explanation/);
""")


class FeedBrowserTests(PageScript, unittest.TestCase):
    """The Feed tab on the screen page: entries drawn from the view style's template with textContent only, links only
    for http and https, a long entry's summary with Full text and Read aloud, Full text's Markdown built from nodes
    (no HTML from the text), Read aloud from here, and Jump to latest while scrolled back."""
    TAB = "feed"
    SETUP = r"""
Element.tall = 1000;  // Panes made from here on are taller than they show.
const slots = (node, name) => node.querySelectorAll('[data-slot="' + name + '"]');
const all = node => [node].concat(...node.children.map(all));
const acted = () => {  // The page's one tap sent to /screen/act, as its body.
  const at = calls.findIndex(call => call.url === '/screen/act');
  assert.ok(at >= 0, 'expected /screen/act');
  return JSON.parse(calls.splice(at, 1)[0].body);
};
const tags = node => all(node).map(n => n.tagName);
const hrefs = node => all(node).filter(n => n.tagName === 'A').map(n => n.href);
const view = {follow: 'unless_scrolled', karaoke: true, keep: 50, summary_over: 200, text_role: 'body', id: 'answers',
  label: 'Answers', stream: 'output', style: 'STYLE', show: {kind: true, partial: true, source: true, time: true}};
const base = {from: 'agent:builder', kind: 'answer', posted: '2026-11-19T10:00:00Z', clipped: false, format: 'plain',
  summary: '', spoken: '', partial: false, urgency: 'normal', conversation: 'desk', in_reply_to: null, question: null,
  answered: false, paired: false, links: [], stream: 'output'};
const entry = (id, text, more) => ({...base, id, text, chars: text.length, ...more});
const feed = (entries, version) => ({boot: 1, tabs: ['feed'], tilt: 0, text_size: 100, kind: 'tablet', listed: true,
  words: {tab_feed: 'Feed', feed_off: 'Waiting for Feed entries.', full_title: 'Full text', full_back: '‹ Summary',
          full_words: '{name} words', full_loading: 'loading the rest…', full_opening: 'Opening'},
  feed: {version, layout: 'answers-only', label: 'Answers only', arrangement: 'full', now_speaking: 'bar', note: null,
         styles: {STYLE: {label: 'Style', template: '/screen/views/STYLE.html', css: '/screen/views/STYLE.css'}},
         panes: [{view, title: 'Answers', stream: 'output', share: 1, filter: {}, entries}]}});
"""

    def run_feed(self, steps, style="cards"):
        self.run_page(self.SETUP.replace("STYLE", style) + steps)

    def test_entries_are_text_only_and_link_only_http_or_https(self):
        self.run_feed(r"""
const hostile = '<img src=x onerror=alert(1)><script>alert(2)</script><b>bold?</b>';
take('/screen/state').reply(200, feed([entry('e1', hostile, {links: [{label: 'Bad', url: 'javascript:alert(1)'},
  {label: 'Data', url: 'data:text/html,hi'}, {label: 'Good', url: 'https://example.com/a'},
  {label: 'Plain', url: 'http://example.com/b'}]})], 'v1'));
await settle();
views();
await settle();
const shown = root.textContent;
assert.ok(shown.includes(hostile), 'the poster\'s words are drawn as written');
for (const tag of ['IMG', 'SCRIPT', 'B']) assert.ok(!tags(root).includes(tag), tag + ' was made from entry text');
assert.deepEqual(hrefs(root), ['https://example.com/a', 'http://example.com/b']);
assert.doesNotMatch(shown, /Bad|Data/);
""")

    def test_a_long_entry_shows_its_summary_with_full_text_and_read_aloud(self):
        self.run_feed(r"""
const long = 'A switch learns which MAC address sits behind each port and sends frames only there. '.repeat(3);
take('/screen/state').reply(200, feed([entry('e1', long, {summary: 'Switches learn MAC addresses.'})], 'v1'));
await settle();
views();
await settle();
assert.match(root.textContent, /Switches learn MAC addresses\./);
assert.ok(!root.textContent.includes(long.trim()), 'the whole text waits for Full text');
assert.match(root.textContent, /Full text .* 45 .* words/);
const read = slots(root, 'read')[0];
read.listeners.click({stopPropagation() {}});
assert.deepEqual(acted(), {action: 'voice_read', id: 'e1', s: 'tablet', t: 'page-token'});
""", style="log")

    def test_full_text_builds_markdown_from_nodes_and_reads_from_a_tapped_paragraph(self):
        self.run_feed(r"""
const md = ['## Hub vs switch', '', 'A **hub** repeats every frame. <img src=x onerror=alert(1)>', '',
  '- one', '- two', '', '| a | b |', '| --- | --- |', '| 1 | 2 |', '', '```', '<script>alert(1)</script>', '```', '',
  '## Links', '',
  'See [good](https://example.com/c), [bad](javascript:alert(1)) and https://example.com/d.'].join('\n');
assert.ok(md.length > 200);
take('/screen/state').reply(200, feed([entry('e1', md, {format: 'markdown', summary: 'Hubs and switches.',
  clipped: true, text: md.slice(0, 40)})], 'v1'));
await settle();
views();
await settle();
slots(root, 'full')[0].listeners.click({stopPropagation() {}});
const read = takeAny('/screen/entry');
assert.match(read.url, /[?&]id=e1(&|$)/);
read.reply(200, entry('e1', md, {format: 'markdown'}));
views();
await settle();
await settle();
const made = tags(root);
for (const tag of ['H2', 'UL', 'LI', 'TABLE', 'TH', 'TD', 'PRE', 'CODE', 'B'])
  assert.ok(made.includes(tag), tag + ' is drawn');
assert.ok(!made.includes('IMG') && !made.includes('SCRIPT'), 'nothing from the text is HTML');
assert.ok(root.textContent.includes('<script>alert(1)</script>') && root.textContent.includes('<img src=x'));
assert.deepEqual(hrefs(root), ['https://example.com/c', 'https://example.com/d']);
assert.match(root.textContent, /bad/);
const body = slots(root, 'body')[0];
const para = body.children.find(n => n.tagName === 'UL').children[1];
body.listeners.click({target: para});
const here = all(root).find(n => (n.className || '').split(' ').includes('fd-here'));
here.listeners.click({stopPropagation() {}});
assert.deepEqual(acted(), {action: 'voice_read', id: 'e1', from: md.indexOf('- two'), s: 'tablet', t: 'page-token'});
""")

    def test_read_aloud_from_here_counts_characters_as_the_service_does_past_an_emoji(self):
        # The service reads text[from:] in Python characters; an emoji is one there but two UTF-16 units here.
        self.run_feed(r"""
const md = '## 🚀 Launch 🚀\n\nFirst 🙂 paragraph.\n\n' + 'Second paragraph. '.repeat(15);
take('/screen/state').reply(200, feed([entry('e1', md, {format: 'markdown', chars: [...md].length})], 'v1'));
await settle();
views();
await settle();
slots(root, 'full')[0].listeners.click({stopPropagation() {}});
takeAny('/screen/entry').reply(200, entry('e1', md, {format: 'markdown', chars: [...md].length}));
views();
await settle();
await settle();
const body = slots(root, 'body')[0];
body.listeners.click({target: body.children[2]});
all(root).find(n => (n.className || '').split(' ').includes('fd-here')).listeners.click({stopPropagation() {}});
const from = [...md.slice(0, md.indexOf('Second'))].length;
assert.deepEqual(acted(), {action: 'voice_read', id: 'e1', from, s: 'tablet', t: 'page-token'});
""")

    def test_full_text_draws_a_hostile_200000_character_line_quickly(self):
        # Runs of [ ([label](address)), a heading's closing #s and a table's |---| line took quadratic time: one
        # 200,000-character line (the Feed's limit) froze the tablet for tens of seconds.
        most = 200000
        for shape, line, tag in (("[", "'['.repeat(MOST)", "P"), ("[a](", "'[a]('.repeat(MOST / 4)", "P"),
                                 ("closing #s", "'# ' + '#'.repeat(MOST - 3) + 'x'", "H1"),
                                 ("|---|", "'|'.repeat(20000) + ' '.repeat(MOST - 20001) + 'x'", "TABLE")):
            with self.subTest(shape=shape):
                self.run_feed(r"""
const md = LINE;
assert.equal(md.length, MOST);
take('/screen/state').reply(200, feed([entry('e1', md, {format: 'markdown', clipped: true, text: md.slice(0, 40)})],
                                      'v1'));
await settle();
views();
await settle();
slots(root, 'full')[0].listeners.click({stopPropagation() {}});
views();
await settle();
const began = performance.now();  // Date.now is the page's fixed clock here.
takeAny('/screen/entry').reply(200, entry('e1', md, {format: 'markdown'}));
await settle();
await settle();
const took = Math.round(performance.now() - began), drawn = slots(root, 'body')[0].children;
assert.equal(drawn[0].tagName, 'TAG');
assert.ok(drawn[0].textContent.length > 10000, 'the whole line was drawn, not the 40-character preview');
assert.ok(took < 1000, 'drew in ' + took + ' ms');
""".replace("LINE", line).replace("MOST", str(most)).replace("TAG", tag))

    def test_scrolled_back_new_entries_wait_behind_jump_to_latest(self):
        self.run_feed(r"""
take('/screen/state').reply(200, feed([entry('e1', 'One')], 'v1'));
await settle();
views();
await settle();
let list = slots(root, 'list')[0];
assert.equal(slots(root, 'jump')[0].getAttribute('data-show'), '0');
Object.assign(list, {scrollHeight: 1000, clientHeight: 100, scrollTop: 300});
list.listeners.scroll();  // the owner scrolls back.
now += 1100;
tick();
const poll = take('/screen/state');
assert.match(poll.url, /&feed=v1$/);
poll.reply(200, feed([entry('e1', 'One'), entry('e2', 'Two')], 'v2'));
await settle();
const jump = slots(root, 'jump')[0];
assert.equal(jump.getAttribute('data-show'), '1');
assert.equal(slots(jump, 'jump-count')[0].textContent, '1');
list = slots(root, 'list')[0];
assert.equal(list.scrollTop, 300, 'the pane stays where it was left');
Object.assign(list, {scrollHeight: 1000, clientHeight: 100});
jump.listeners.click();
assert.equal(jump.getAttribute('data-show'), '0');
assert.equal(list.scrollTop, 1000);
""", style="log")


class ScreenFeedTests(ScreensBase):
    """The screen page's Feed reads (issue 344): view style files served only as config.feed lists them, Full text of an
    entry shown on this screen alone (it records delivery.opened_full), Read aloud from the page, and each screen's
    layout from Settings' Screen layouts or screen_layout_set."""
    get = PageTests.get
    post = PageTests.post

    def setUp(self):
        super().setUp()
        self.step()
        self.pages = ScreenPages(self.screens, PORT)
        self.token = self.screens.token("R3CT001")

    def feed(self):
        from synapse_hud.core.feed import Feed

        feed = self.screens.feed = Feed(self.store, clock=lambda: self.now[0])
        node = self.store.get("store.settings")
        self.store.update(node["id"], {"settings": {
            "io_grants": [{"principal": "agent:ta", "input_post": True, "output_post": True}],
            "io_routes": [{"name": "Answers", "stream": "output", "target": "screen:galaxy-s22"}]}}, node["revision"])
        return feed

    def test_view_files_are_served_only_as_config_feed_lists_them(self):
        status, body = self.get("/screen/views/log.html")
        self.assertEqual(status, 200)
        self.assertIn(b'data-part="entry"', body)
        self.assertEqual(self.pages.handle("GET", "/screen/views/log.css", {"Host": f"localhost:{PORT}"}, None)[2],
                         "text/css; charset=utf-8")
        for path in ("/screen/views/nope.html", "/screen/views/../screen.js", "/screen/views/", "/screen/views/x.js"):
            self.assertEqual(self.get(path)[0], 404, path)
        self.assertEqual(self.pages.handle("POST", "/screen/views/log.html", {"Host": f"localhost:{PORT}"},
                                           lambda n: b"")[0], 405)

    def test_full_text_reads_only_an_entry_shown_here_and_records_it_was_opened(self):
        feed = self.feed()
        long = "word " * 400
        shown = feed.post("output", "agent:ta", {"kind": "answer", "text": long, "summary": "Short."})
        url = f"/screen/entry?s=R3CT001&t={self.token}&id={shown['id']}"
        self.assertEqual(self.get(url)[0], 403)  # The Feed is not shown on this screen yet.
        self.set("R3CT001", "show_feed", True)
        self.assertEqual(self.get(url.replace(self.token, "0" * 64))[0], 403)
        self.assertEqual(self.get(f"/screen/entry?s=R3CT001&t={self.token}&id=io-0000000000000000")[0], 404)
        elsewhere = feed.post("input", "agent:ta", {"kind": "question", "text": "routed nowhere here"})
        self.assertEqual(self.get(f"/screen/entry?s=R3CT001&t={self.token}&id={elsewhere['id']}")[0], 404)
        self.assertFalse(feed.entries["output"][shown["id"]]["delivery"]["opened_full"])
        status, whole = self.get(url)
        self.assertEqual((status, whole["text"], whole["summary"]), (200, long, "Short."))
        self.assertNotIn("voice", whole)
        self.assertTrue(feed.entries["output"][shown["id"]]["delivery"]["opened_full"])

    def test_read_aloud_from_the_page_reads_an_entry_shown_here_from_a_character(self):
        feed = self.feed()
        read = []
        feed.reader = lambda entry, speaker, start: read.append((entry["id"], speaker, start))
        shown = feed.post("output", "agent:ta", {"kind": "answer", "text": "One. Two. Three."})
        self.assertEqual(self.post({"action": "voice_read", "id": shown["id"]})[0], 403)  # No Feed tab here.
        self.set("R3CT001", "show_feed", True)
        self.assertEqual(self.post({"action": "voice_read", "id": shown["id"], "from": 5})[0], 200)
        self.assertEqual(self.post({"action": "voice_read", "id": "io-0000000000000000"})[0], 404)
        self.assertEqual(read, [(shown["id"], "pc-default", 5)])

    def test_screen_layouts_rows_and_screen_layout_set_choose_a_screens_layout(self):
        from synapse_hud.core.feed_views import ScreenLayoutsPage

        page = ScreenLayoutsPage(self.store, lambda: self.screens)
        setting = self.store.get("setting.io_screen_layouts")
        rows = {r["field"]: r for r in page.rows(setting)}
        self.assertEqual((rows["R3CT001"]["label"], rows["R3CT001"]["value"]), ("Galaxy S22+", ""))
        self.assertIn({"id": "tv-captions", "label": "TV captions"}, rows["R3CT001"]["options"])
        self.assertEqual(page.apply(setting, {"op": "set", "field": "R3CT001", "value": "answers-only"}), "saved")
        self.assertEqual(self.rows()["R3CT001"]["io_layout"], "answers-only")
        with self.assertRaisesRegex(ScreenError, "nope is not a screen layout"):
            page.apply(setting, {"op": "set", "field": "R3CT001", "value": "nope"})
        with self.assertRaisesRegex(ValueError, "no longer listed"):
            page.apply(setting, {"op": "set", "field": "NOPE", "value": "answers-only"})
        tools = Tools(self.store, self.permissions, self.behaviours, screens=self.screens)
        args = {"screen": "Galaxy S22+", "layout": "answers-only"}
        self.assertEqual(tools.call(AGENT, "screen_layout_set", args)["status"], "unchanged")
        self.assertEqual(tools.call(AGENT, "screen_layout_set", {**args, "layout": "tv-captions"})["status"], "done")
        self.assertEqual(self.rows()["R3CT001"]["io_layout"], "tv-captions")
        with self.assertRaisesRegex(Refused, "nope is not a screen layout"):
            tools.call(AGENT, "screen_layout_set", {**args, "layout": "nope"})
        with self.assertRaisesRegex(Refused, "no screen Nobody"):
            tools.call(AGENT, "screen_layout_set", {**args, "screen": "Nobody"})
        self.assertEqual(self.rows()["R3CT001"]["io_layout"], "tv-captions")
        self.assertEqual(page.apply(setting, {"op": "set", "field": "R3CT001", "value": ""}), "saved")
        self.assertNotIn("io_layout", self.rows()["R3CT001"])


class CameraTests(ScreensBase):
    def test_phone_and_tablet_cameras_are_listed_and_a_cabled_phones_back_is_shown(self):
        self.step()
        self.cams.refresh()
        listing = self.cams.listing()
        self.assertEqual([(c["id"], c["kind"], c["position"]) for c in listing["cameras"]],
                         [("G0W0001-back", "tablet", "back"), ("G0W0001-front", "tablet", "front"),
                          ("R3CT001-back", "phone", "back"), ("R3CT001-front", "phone", "front")])
        self.assertEqual(listing["shown"], "R3CT001-back")
        self.assertTrue(self.cams._cabled("R3CT001-back"))
        self.fake.transports.pop("R3CT001")
        self.step()
        self.cams.refresh()
        here = {c["id"]: c["here"] for c in self.cams.listing()["cameras"]}
        self.assertFalse(here["R3CT001-back"])
        self.assertEqual(self.cams.listing()["shown"], "G0W0001-back")


class AgentTests(ScreensBase):
    def setUp(self):
        super().setUp()
        self.step()
        self.tools = Tools(self.store, self.permissions, self.behaviours, screens=self.screens)

    def test_screens_list_and_screen_show_request_asks_first(self):
        listing = self.tools.call(AGENT, "screens_list", {})
        phone = next(s for s in listing["screens"] if s["serial"] == "R3CT001")
        self.assertEqual((phone["connected"], phone["text_size"], phone["show"]["theme"]), (True, 100, False))
        with self.assertRaisesRegex(Refused, "no screen Nobody"):
            self.tools.call(AGENT, "screen_show_request", {"screen": "Nobody", "field": "theme", "on": True})
        self.assertEqual(self.tools.call(AGENT, "screen_show_request",
                                         {"screen": "Galaxy S22+", "field": "theme", "on": False})["status"],
                         "unchanged")
        args = {"screen": "Galaxy S22+", "field": "camera", "on": True}
        asked = self.tools.call(AGENT, "screen_show_request", args)
        self.assertEqual(asked["answer"], "ask")
        self.assertEqual(self.permissions.pending()[asked["ask_id"]]["words"]["where"], "Show Camera on Galaxy S22+?")
        self.assertNotIn("show_camera", self.rows()["R3CT001"])
        grant = self.permissions.approve(asked["ask_id"], by=OWNER)
        done = self.tools.call(AGENT, "screen_show_request", {**args, "grant": grant})
        self.assertEqual((done["status"], self.rows()["R3CT001"]["show_camera"]), ("done", True))
        with self.assertRaisesRegex(Refused, "args.field"):
            self.tools.call(AGENT, "screen_show_request", {"screen": "Galaxy S22+", "field": "full_screen", "on": True})

    def test_no_one_but_owner_sets_full_screen(self):
        cap = capabilities(self.screens)[0]
        ctx = SimpleNamespace(element=self.node(), caller=AGENT,
                              inputs={"screen": "Galaxy S22+", "field": "full_screen", "on": True})
        self.assertEqual(cap.prepare(ctx), ["only the owner sets a screen's Full screen, from the Screens panel"])
        self.assertEqual(cap.prepare(SimpleNamespace(**{**vars(ctx), "caller": OWNER})), [])
        away = SimpleNamespace(**{**vars(ctx), "inputs": {**ctx.inputs, "field": "remote"}})  # Issue 335: Tailscale.
        self.assertEqual(cap.prepare(away), ["only the owner sets a screen's Away from home, from the Screens panel"])

    def test_only_owner_can_enable_explanation_through_screen_or_generic_settings(self):
        serial = "R3CT001"
        rows = self.screens.rows()
        next(row for row in rows if row["serial"] == serial)["show_explanation"] = True
        switch = {"screen": "Galaxy S22+", "field": "show_explanation", "on": True}
        self.assertEqual(capabilities(self.screens)[0].prepare(SimpleNamespace(
            element=self.node(), caller=AGENT, inputs=switch)),
            ["only the owner sets a screen's Explanation, from the Screens panel"])
        with self.assertRaisesRegex(Refused, "args.field"):
            self.tools.call(AGENT, "screen_show_request", {**switch, "field": "explanation"})
        ctx = SimpleNamespace(store=self.store, caller=AGENT, element=self.node(), report=mock.Mock(),
                              inputs={"setting": "screens", "value": rows})
        with self.assertRaisesRegex(CapabilityError, "only the owner.*Explanation"):
            CHANGE_SETTING.run(ctx)
        self.assertNotIn("show_explanation", self.rows()[serial])


SHIPPED = json.loads((Path(__file__).resolve().parents[1] / "data" / "seed" / "kinds" / "screen_list.json")
                     .read_text(encoding="utf-8"))["fields"]["default_settings"]
BATTERY = {k: v for k, v in SHIPPED.items() if k.startswith("battery_")}


def dumpsys(level, status=3, temp=300, scale=100):
    """What `dumpsys battery` prints (status 2 charging, 3 discharging, 5 full; temperature in tenths of a degree)."""
    return (f"Current Battery Service state:\n  AC powered: false\n  status: {status}\n  level: {level}\n"
            f"  scale: {scale}\n  temperature: {temp}\n")


class Recorder:
    def __init__(self):
        self.said = []

    def post(self, alert_id, title, text):
        self.said.append(("post", alert_id, title, text))

    def withdraw(self, alert_id):
        self.said.append(("withdraw", alert_id))


class BatteryTests(unittest.TestCase):
    """Synapse_Overlay screens/battery.py with a fake clock and readings: one low or hot alert per screen, posted once,
    withdrawn past its clear margin (battery_clear), when its switch goes off or the screen stops serving; read only
    every battery_interval, and only with dumpsys battery (nothing that wakes the screen)."""

    def setUp(self):
        self.now = [1000.0]
        self.text = {"T1": dumpsys(50)}
        self.calls = []

        def run(argv, timeout, both=False):
            self.calls.append(list(argv[1:]))
            return self.text[argv[2]]
        self.adb = adbm.Adb("adb.exe", run=run)
        self.battery = Battery(self.adb, lambda serial: "Fire Tablet", clock=lambda: self.now[0])
        self.alerts = Recorder()

    def step(self, values=None, serving=None, after=60):
        self.battery.step({"T1": "T1"} if serving is None else serving, {**BATTERY, **(values or {})}, self.alerts)
        self.now[0] += after

    def test_the_shipped_settings_are_the_overlays(self):
        self.assertEqual({k: BATTERY[k] for k in ("battery_interval", "battery_low", "battery_low_alert",
                                                  "battery_hot", "battery_hot_alert", "battery_clear")},
                         {"battery_interval": 60, "battery_low": 20, "battery_low_alert": True, "battery_hot": 42,
                          "battery_hot_alert": True, "battery_clear": {"low_points": 5, "hot_degrees": 2.0}})
        self.assertEqual(adbm.parse_battery(dumpsys(150, status=2, temp=421, scale=200)),
                         {"level": 75, "charging": True, "temp_c": 42.1})
        self.assertIsNone(adbm.parse_battery("no level here"))

    def test_low_posts_once_and_clears_five_points_over_or_when_charging(self):
        self.text["T1"] = dumpsys(20)
        self.step()
        self.assertEqual(self.alerts.said, [("post", "battery-low:T1", "Fire Tablet: battery low (20%)",
                                             "Fire Tablet is at 20% and not charging.")])
        self.text["T1"] = dumpsys(24)  # Under 20 + 5: still low, not posted again.
        self.step()
        self.assertEqual(len(self.alerts.said), 1)
        self.text["T1"] = dumpsys(25)
        self.step()
        self.assertEqual(self.alerts.said[-1], ("withdraw", "battery-low:T1"))
        self.text["T1"] = dumpsys(21)  # Over the line: no alert again until it is at or under 20.
        self.step()
        self.assertEqual(len(self.alerts.said), 2)
        self.text["T1"] = dumpsys(10)
        self.step()
        self.text["T1"] = dumpsys(10, status=2)  # Charging clears it.
        self.step()
        self.assertEqual([s[0] for s in self.alerts.said], ["post", "withdraw", "post", "withdraw"])

    def test_hot_posts_at_42_and_clears_two_degrees_under(self):
        self.text["T1"] = dumpsys(80, temp=420)
        self.step()
        self.assertEqual(self.alerts.said, [("post", "battery-hot:T1", "Fire Tablet: battery hot (42.0 °C)",
                                             "Fire Tablet's battery is at 42.0 °C.")])
        self.text["T1"] = dumpsys(80, temp=401)
        self.step()
        self.assertEqual(len(self.alerts.said), 1)
        self.text["T1"] = dumpsys(80, temp=400)
        self.step()
        self.assertEqual(self.alerts.said[-1], ("withdraw", "battery-hot:T1"))
        self.text["T1"] = dumpsys(80, temp=410)  # Margins are data: a wider one keeps the alert up longer.
        self.step({"battery_hot": 41, "battery_clear": {"low_points": 5, "hot_degrees": 4}})
        self.text["T1"] = dumpsys(80, temp=380)
        self.step({"battery_hot": 41, "battery_clear": {"low_points": 5, "hot_degrees": 4}})
        self.assertEqual([s[0] for s in self.alerts.said], ["post", "withdraw", "post"])

    def test_read_only_every_interval_with_dumpsys_battery_alone(self):
        self.step(after=30)
        self.step(after=30)  # 30 s on: under battery_interval, not read again.
        self.step()
        self.assertEqual(self.calls, [["-s", "T1", "shell", "dumpsys", "battery"]] * 2)
        self.step({"battery_interval": 15}, after=15)
        self.step({"battery_interval": 15})
        self.assertEqual(len(self.calls), 4)

    def test_its_switch_off_or_the_screen_no_longer_serving_withdraws_it(self):
        self.text["T1"] = dumpsys(5, temp=450)
        self.step()
        self.assertEqual(sorted(s[1] for s in self.alerts.said), ["battery-hot:T1", "battery-low:T1"])
        self.step({"battery_low_alert": False})
        self.assertEqual(self.alerts.said[-1], ("withdraw", "battery-low:T1"))
        self.step(serving={})  # Serving nothing: never read, and its alerts go.
        self.assertEqual(self.alerts.said[-1], ("withdraw", "battery-hot:T1"))
        self.assertEqual(self.battery.readings, {})


class BatteryServiceTests(ScreensBase):
    """The screens service reading the battery of a screen that serves something, and its alerts as attention items
    from synapse (AttentionAlerts), withdrawn at a restart that finds them left open."""

    def setUp(self):
        super().setUp()
        from synapse_hud.core.attention import Attention
        self.attention = Attention(self.store, clock=lambda: 1_800_000_000.0)

    def synapse_items(self):
        return [n for n in self.attention.open_items() if n["owner"] == "synapse"]

    def test_a_polling_tablet_posts_one_item_and_a_restart_withdraws_what_a_stop_left(self):
        self.tablet.battery = self.phone.battery = dumpsys(15)
        self.screens.alerts = AttentionAlerts(self.attention, self.screens)
        self.step()  # Found; nothing serves yet, so no battery is read.
        self.assertEqual(self.fake.of("-s", "G0W0001", "shell", "dumpsys", "battery"), [])
        self.screens.polled("G0W0001")  # Its page polls: it serves now.
        self.step()
        items = self.synapse_items()
        self.assertEqual([(n["fields"]["kind"], n["fields"]["urgency"], n["fields"]["title"]) for n in items],
                         [("notify", "needs_you", "Fire Tablet: battery low (15%)")])
        self.assertEqual(self.fake.of("-s", "R3CT001", "shell", "dumpsys", "battery"), [])  # The phone serves nothing.
        self.assertFalse([c for c in self.fake.calls if "input" in c or "keyevent" in c])  # Never woken.
        AttentionAlerts(self.attention, self.screens)  # A start after a stop that left it open: withdrawn.
        self.assertEqual(self.synapse_items(), [])
        self.assertEqual(self.screens._values()["battery_alerts"], [])

    def test_the_screens_group_rows_set_the_battery_settings_with_their_checks(self):
        from synapse_hud.core.settings import Registry, SettingsError
        reg = Registry(self.store, secrets=SimpleNamespace(has=lambda key: False))
        group = next(g for g in reg.page()["groups"] if g["id"] == "settings.screens")
        self.assertEqual([(r["label"], r["value"]) for r in group["rows"]],
                         [("Check battery every", 60), ("Battery low at", 20), ("Low battery alert", True),
                          ("Battery hot at", 42), ("Hot battery alert", True)])
        self.assertEqual([group["rows"][n].get("unit") for n in (0, 1, 3)], ["s", "%", "°C"])
        reg.apply("setting.battery_low", {"op": "set", "value": 25})
        self.assertEqual(self.screens._values()["battery_low"], 25)
        with self.assertRaises(SettingsError):
            reg.apply("setting.battery_low", {"op": "set", "value": 23})  # Step 5.
        with self.assertRaises(SettingsError):
            reg.apply("setting.battery_hot", {"op": "set", "value": 51})  # 35 to 50.
        self.assertEqual((self.screens._values()["battery_low"], self.screens._values()["battery_hot"]), (25, 42))


class PanelClickTests(ScreensBase):
    """the owner's real clicks on the Screens panel, through the window host (raw input stood in)."""

    def setUp(self):
        super().setUp()
        self.step()
        from synapse_hud.core.answers import Answers
        from synapse_hud.host import win32
        from synapse_hud.host.host import Host
        self.host = Host(self.store, self.permissions, self.behaviours, Answers(self.permissions),
                         clock=lambda: self.now[0], screens=self.screens)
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
                                      node_id="hud.screens", frame=None, model=None, shown_n=0)

    def click(self, message, real=True):
        self.window.model = self.host.model_for(self.window)
        self.now[0] += 5
        self.host.clicks.record(not real, 500, 250, ["down"], hit=1)
        self.host.on_message(self.window, {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50})
        self.now[0] += 0.1
        self.host.clicks.record(not real, 500, 250, ["up"])
        self.now[0] += 0.1
        self.host.on_message(self.window, {**message, "node": LIST, "type": "press", "pointer": True, "x": 100,
                                           "y": 50})

    def notice(self):
        return self.host.current_view()["values"][LIST]["notice"]

    def card(self, name):
        cards = self.screens.lines(self.node())["cards"]
        return next(i for i, c in enumerate(cards) if c["name"] == name)

    def test_a_switch_click_saves_and_a_changed_card_or_a_switch_not_drawn_is_refused(self):
        phone, tv = self.card("Galaxy S22+"), self.card("Living room TV")
        self.click({"row": phone, "label": "Galaxy S22+", "act": "show_feed", "value": True})
        self.assertTrue(self.rows()["R3CT001"]["show_feed"])
        self.assertIsNone(self.notice())
        self.click({"row": tv, "label": "Living room TV", "act": "full_screen", "value": True})
        self.assertEqual(self.notice(), "Not done: full_screen is not set here")
        self.click({"row": phone, "label": "Someone else", "act": "show_deck", "value": True})
        self.assertEqual(self.notice(), "Not done: the list changed; try again")
        self.click({"row": phone, "label": "Galaxy S22+", "act": "show_deck", "value": True}, real=False)
        self.assertNotIn("show_deck", self.rows()["R3CT001"])  # Not the owner's own click: nothing happens.


if __name__ == "__main__":
    unittest.main()
