"""The Cameras panel (docs/reference/overlay-buttons/cameras.md), ported from Synapse_Overlay's camera package and
control.py: the list kept from what the finder finds, the panel's lines and controls, camera windows made from their
template, the window's stream over the tool server's port, and the agents' cameras_list and camera_window. The finder
and the camera reader are stand-ins (true hardware boundaries); the store, behaviours, permissions, feeds, tool server
and HTTP stream are the real ones, on temp databases."""
import http.client
import json
import shutil
import tempfile
import threading
import time
import unittest
from pathlib import Path

from synapse_hud.core.behaviours import Behaviours, View
from synapse_hud.core.cameras import finders
from synapse_hud.core.cameras.cameras import AUTO, CameraError, Cameras, cameras_most, merge, pick, window_key
from synapse_hud.core.cameras.feeds import Feeds
from synapse_hud.core.cameras.readers import Reader
from synapse_hud.core.cameras.stream import CameraPages
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.store import SEED, RecordInvalid, Store
from synapse_hud.service.server import ToolServer
from synapse_hud.service.tools import Refused, Tools

LIST = "hud.cameras.list"
WEBCAM = "usb-046d-0825-abcdef12"
EYE = "usb-1415-2000-12345678"
AGENT = "agent:test"
JPEG = b"\xff\xd8\xff\xe0frame\xff\xd9"
# The camera list's shipped names (the overlay's LABELS: " back", " front", nothing for a USB camera).
NAMES = json.loads((SEED / "scene" / "hud.cameras.list.json").read_text(encoding="utf-8"))["fields"]["names"]


def found(*rows):
    return [{"row": {"id": i, "device": dev, "position": "usb", "kind": kind, "available": True},
             "open": {"dshow": dev}} for i, dev, kind in rows]


class FakeReader(Reader):
    """A camera that sends the same JPEG every 20 ms until stopped (the hardware boundary)."""

    def run(self):
        while not self.halt.is_set():
            if not self.publish(JPEG):
                return
            self.halt.wait(0.02)


class ModeGateTests(unittest.TestCase):
    """The modes' gate on the real feeds (feeds.py): a screen's picture only while the gate allows the camera, read at
    each tick; a window the owner opened whatever the gate. FakeReader is the camera."""

    def setUp(self):
        self.gate = [True]
        self.feeds = Feeds(lambda camera_id, sink: FakeReader(sink), self._allowed,
                           lambda: {"retry_s": 5, "linger_s": 5}, emit=lambda line: None)
        self.addCleanup(self.feeds.close)

    def _allowed(self):
        if isinstance(self.gate[0], Exception):
            raise self.gate[0]
        return self.gate[0]

    def viewer(self, window, stop):
        """A viewer of "cam" on its own thread: (frames got, ended)."""
        got, ended = [], threading.Event()

        def run():
            with self.feeds.view("cam", window=window) as feed:
                for data in self.feeds.frames(feed, 30, lambda: not stop.is_set(), window=window):
                    got.append(data)
            ended.set()
        threading.Thread(target=run, daemon=True).start()
        return got, ended

    def until(self, test, wait=2.0):
        end = time.monotonic() + wait
        while not test() and time.monotonic() < end:
            time.sleep(0.01)
        return test()

    def test_the_mode_turning_the_camera_off_ends_a_screens_picture_at_the_next_tick_and_a_window_keeps_its(self):
        stop = threading.Event()
        self.addCleanup(stop.set)
        screen, screen_ended = self.viewer(False, stop)
        window, _ = self.viewer(True, stop)
        self.assertTrue(self.until(lambda: screen and window))
        self.gate[0] = False
        self.assertFalse(self.feeds.tick())
        self.assertTrue(screen_ended.wait(2.0))  # The screen's stream ended; stream.py refuses a new one (409).
        seen = len(window)
        self.assertTrue(self.until(lambda: len(window) > seen))  # The window's picture goes on.
        self.assertEqual(self.feeds.running(), ["cam"])

    def test_a_gate_that_cannot_be_read_stops_a_screens_camera(self):
        """Regression: build()'s gate reads the camera list's camera_capture before Modes.allows' try, so a failing read
        raised out of tick() before it stopped anything, and the screen's camera ran on (the gate failed open)."""
        stop = threading.Event()
        self.addCleanup(stop.set)
        screen, screen_ended = self.viewer(False, stop)
        self.assertTrue(self.until(lambda: screen))
        self.gate[0] = KeyError("camera_capture")
        self.assertFalse(self.feeds.tick())
        self.assertTrue(screen_ended.wait(2.0))
        self.assertEqual(self.feeds.running(), [])


class ListTests(unittest.TestCase):
    def test_merge_keeps_names_marks_gone_and_numbers_a_new_twin(self):
        rows = merge([], [{"id": "a", "device": "Cam", "position": "usb", "kind": "webcam", "available": True}], NAMES, 8)
        self.assertEqual(rows[0]["name"], "Cam")
        rows[0]["name"] = "Desk"
        rows = merge(rows, [{"id": "b", "device": "Desk", "position": "usb", "kind": "webcam", "available": True}],
                     NAMES, 8)
        self.assertEqual([(r["id"], r["name"], r["available"]) for r in rows],
                         [("a", "Desk", False), ("b", "Desk 2", True)])

    def test_merge_drops_gone_ones_first_at_the_most(self):
        rows = [{"name": f"C{n}", "id": f"c{n}", "device": f"C{n}", "position": "usb", "kind": "webcam",
                 "available": False} for n in range(8)]
        rows = merge(rows, [{"id": "new", "device": "New", "position": "usb", "kind": "webcam", "available": True}],
                     NAMES, 8)
        self.assertEqual(len(rows), 8)
        self.assertNotIn("c0", [r["id"] for r in rows])
        self.assertEqual(rows[-1]["id"], "new")

    def test_the_most_cameras_listed_follows_the_cameras_setting_maxitems(self):
        store = Store(Path(tempfile.mkdtemp(prefix="hud-cams-")) / "hud.db")
        self.addCleanup(store.close)
        store.load_seed()
        self.assertEqual(cameras_most(store), 8)
        store.kinds.by_name["camera_list"]["fields"]["declares_settings"]["cameras"]["maxItems"] = 3
        most = cameras_most(store)
        self.assertEqual(most, 3)
        rows = [{"name": f"C{n}", "id": f"c{n}", "device": f"C{n}", "position": "usb", "kind": "webcam",
                 "available": True} for n in range(5)]
        self.assertEqual(len(merge(rows, [], NAMES, most)), 3)

    def test_pick_prefers_owner_then_a_phone_back_camera(self):
        rows = [{"id": "w", "kind": "webcam", "position": "usb", "available": True},
                {"id": "pf", "kind": "phone", "position": "front", "available": True},
                {"id": "pb", "kind": "phone", "position": "back", "available": True}]
        self.assertEqual(pick(rows, AUTO, lambda i: False), "pb")
        self.assertEqual(pick(rows, "w", lambda i: False), "w")
        self.assertEqual(pick(rows[:1], "gone", lambda i: False), "w")
        self.assertIsNone(pick([], AUTO, lambda i: False))

    def test_usb_finder_twins_by_device_path_and_ps3eye_on_winusb(self):
        cams = [{"instance": "USB\\VID_046D&PID_0825\\1", "name": "C270", "hwids": [], "location": ""},
                {"instance": "USB\\VID_046D&PID_0825\\2", "name": "C270", "hwids": [], "location": ""}]
        eyes = [{"instance": "USB\\VID_1415&PID_2000\\X", "name": "", "hwids": ["USB\\VID_1415&PID_2000"],
                 "location": "PCIROOT(0)#USBROOT(0)#USB(3)#USB(2)"}]

        def devices(interface=None, enumerator=None):
            return cams if interface else eyes
        paths = {"USB\\VID_046D&PID_0825\\1": "\\\\?\\usb#1"}  # The second twin has none: left unlisted.
        out = finders.usb_cameras(devices, lambda interface: paths)
        self.assertEqual([(f["row"]["kind"], f["open"]) for f in out],
                         [("webcam", {"dshow": "@device_pnp_\\\\?\\usb#1"}), ("ps3eye", {"usb": 0, "ports": (3, 2)})])


try:
    import av
except ImportError:  # requirements.txt pins it; a venv made before the cameras has none.
    av = None


@unittest.skipIf(av is None, "PyAV is not installed in this venv")
class WebcamReaderTests(unittest.TestCase):
    def test_a_webcam_is_read_without_blocking_and_each_frame_made_jpeg(self):
        """The real WebcamReader on FFmpeg's own test picture in place of a DirectShow device (the only stand-in)."""
        from synapse_hud.core.cameras.readers import WebcamReader

        class Sink:
            def __init__(self):
                self.frames, self.failed = [], None

            def publish(self, frame):  # As a feed's sink: once its reader is stopped it takes no more.
                self.frames.append(frame)
                if len(self.frames) >= 3:
                    reader.stop()
                return len(self.frames) < 3

            def fail(self, reason):
                self.failed = reason

        sink = Sink()
        reader = WebcamReader(sink, "test", open=lambda name, options: av.open("testsrc2=size=320x240:rate=30",
                                                                               format="lavfi"))
        reader.start()
        self.assertTrue(reader.join(20))
        self.assertIsNone(sink.failed)
        self.assertEqual(len(sink.frames), 3)
        jpeg = sink.frames[0]()
        self.assertEqual((jpeg[:2], jpeg[-2:]), (bytes([0xFF, 0xD8]), bytes([0xFF, 0xD9])))


class CameraBase(unittest.TestCase):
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
        self.view = View()
        self.found = found((WEBCAM, "HD Webcam C270", "webcam"), (EYE, "PS3 Eye", "ps3eye"))
        self.cams = Cameras(self.store, self.view, find_usb=lambda: self.found,
                            make_reader=lambda info, sink: FakeReader(sink))
        self.permissions = Permissions(self.store)
        self.behaviours = Behaviours(self.store, self.permissions, framework_registry(cameras=self.cams),
                                     view=self.view)
        self.cams.refresh()
        self.addCleanup(self.close)

    def close(self):
        self.cams.close()
        self.store.close()
        shutil.rmtree(self.dir, ignore_errors=True)

    def lines(self):
        return self.cams.lines(self.store.get(LIST))

    def click(self, row_id, act):
        """A control on a line, as the window host runs it: only one offered now, by its behaviour."""
        node = self.store.get(LIST)
        try:
            return self.cams.act(node, row_id, act)
        except CameraError as e:
            return f"refused: {e}"

    def run_act(self, act, camera):
        return self.behaviours.run(OWNER, f"{LIST}.{act}", choice=camera)


class CamerasTests(CameraBase):
    def test_the_cameras_key_opens_and_shuts_its_panel(self):
        self.behaviours.run(OWNER, "hud.control.cameras")
        self.assertTrue(self.view.is_open("hud.cameras"))
        self.behaviours.run(OWNER, "hud.control.cameras")
        self.assertFalse(self.view.is_open("hud.cameras"))

    def test_automatic_first_then_each_camera_with_its_type_status_and_controls(self):
        items = self.lines()["items"]
        self.assertEqual([i["label"] for i in items], ["Automatic", "HD Webcam C270", "PS3 Eye"])
        auto, webcam, eye = items
        self.assertEqual((auto["text"], auto["current"], auto["acts"]), ("Showing HD Webcam C270", True, []))
        self.assertEqual(webcam["text"], "Webcam")  # Its device is in its name: the type alone.
        self.assertEqual(webcam["status"], {"state": "stopped", "text": "On your screens"})
        self.assertEqual([(a["id"], a["tip"]) for a in webcam["acts"]],
                         [("screen", "Show HD Webcam C270 on your screens"),
                          ("open", "Open HD Webcam C270 in its own window")])
        self.assertIsNone(eye["status"])
        rows = self.store.get(LIST)["settings"]["cameras"]  # Kept on the list node.
        self.assertEqual([r["name"] for r in rows], ["HD Webcam C270", "PS3 Eye"])

    def test_a_camera_named_apart_from_its_device_says_its_device(self):
        node = self.store.get(LIST)
        rows = [dict(r) for r in node["settings"]["cameras"]]
        rows[0]["name"] = "Desk"
        self.store.update(LIST, {"settings": {**node["settings"], "cameras": rows}}, node["revision"])
        self.assertEqual(self.lines()["items"][1]["text"], "Webcam, HD Webcam C270")

    def test_a_new_cameras_name_comes_from_the_lists_names_and_one_without_its_device_is_refused(self):
        """A camera's first name is its position's words from the camera list's names ({device} back, as the overlay's
        LABELS); a change there names the next camera found; a name with no {device} is refused by the kind."""
        self.assertEqual(NAMES, {"back": "{device} back", "front": "{device} front", "usb": "{device}"})
        node = self.store.get(LIST)
        names = {**node["fields"]["names"], "back": "{device} rear"}
        self.store.update(LIST, {"fields": {**node["fields"], "names": names}}, node["revision"])
        self.found = self.found + [{"row": {"id": "adb-pixel-back", "device": "Pixel 8", "position": "back",
                                            "kind": "phone", "available": True}, "open": {}}]
        self.cams.refresh()
        self.assertEqual([r["name"] for r in self.store.get(LIST)["settings"]["cameras"]],
                         ["HD Webcam C270", "PS3 Eye", "Pixel 8 rear"])
        node = self.store.get(LIST)
        with self.assertRaises(RecordInvalid) as e:
            self.store.update(LIST, {"fields": {**node["fields"], "names": {**names, "back": "rear camera"}}},
                              node["revision"])
        self.assertIn("fields/names/back", "; ".join(e.exception.errors))

    def test_no_cameras_says_so(self):
        self.found = []
        self.store.update(LIST, {"settings": {}}, self.store.get(LIST)["revision"])
        self.cams.refresh()
        self.assertEqual(self.lines(), {"items": [], "gone": [], "empty": "No cameras found yet."})

    def test_show_on_screens_sets_the_pick_and_automatic_takes_it_back(self):
        self.assertEqual(self.run_act("screen", EYE)["result"], {"status": "saved"})
        auto, webcam, eye = self.lines()["items"]
        self.assertEqual(self.store.get(LIST)["settings"]["camera_pick"], EYE)
        self.assertTrue(eye["current"])
        self.assertEqual([a["id"] for a in eye["acts"]], ["open"])  # The pick is not offered itself again.
        self.assertEqual(auto["text"], "")
        self.assertEqual([a["id"] for a in auto["acts"]], ["auto"])
        self.assertEqual(eye["status"]["text"], "On your screens")
        self.assertEqual(self.run_act("auto", None)["state"], "done")
        self.assertEqual(self.store.get(LIST)["settings"]["camera_pick"], AUTO)

    def test_a_control_not_offered_now_is_refused(self):
        self.assertEqual(self.click(WEBCAM, "close"), "refused: close is not offered on that line now")
        self.assertEqual(self.click("auto", "auto"), "refused: auto is not offered on that line now")

    def test_open_makes_its_window_from_the_template_and_close_ends_it(self):
        self.assertEqual(self.click(WEBCAM, "open"), "opened")
        key = window_key(WEBCAM)
        dock = self.store.get(key)
        self.assertEqual((dock["fields"]["title"], dock["settings"]["show"]["when"]), ("HD Webcam C270", "opened"))
        self.assertEqual(self.store.get(key + ".view")["fields"]["camera"], WEBCAM)
        self.assertTrue(self.view.is_open(key))
        webcam = self.lines()["items"][1]
        self.assertEqual(webcam["status"]["text"], "On your screens, window open")
        self.assertEqual([a["id"] for a in webcam["acts"]], ["screen", "close"])
        self.assertEqual(self.click(WEBCAM, "close"), "closed")
        self.assertFalse(self.view.is_open(key))
        self.assertEqual(self.click(WEBCAM, "open"), "opened")  # Again: the same window record, its place kept.
        self.assertEqual(len([n for n in self.store.nodes("dock") if n["id"] == key]), 1)

    def test_the_windows_x_ends_it_and_stop_and_start_run_from_its_title_bar(self):
        self.cams.open(WEBCAM)
        key, view_id = window_key(WEBCAM), window_key(WEBCAM) + ".view"
        run = self.behaviours.run(OWNER, view_id + ".stop")
        self.assertEqual(run["result"], {"status": "stopped"})
        self.assertEqual(self.cams.window_view(self.store.get(view_id))["text"], "Stopped.")
        self.assertIn("window open, stopped", self.lines()["items"][1]["status"]["text"])
        self.behaviours.run(OWNER, view_id + ".start")
        self.assertEqual(self.cams.window_of(WEBCAM), "running")
        self.view.close(key)  # Its x.
        self.assertIsNone(self.cams.window_of(WEBCAM))

    def test_unplugged_goes_to_not_connected_unless_it_is_owner_pick(self):
        self.run_act("screen", EYE)
        self.cams.open(WEBCAM)
        self.found = []
        self.cams.refresh()
        lines = self.lines()
        self.assertEqual(lines["gone"], [{"label": "HD Webcam C270", "text": "Webcam"}])
        view = self.cams.window_view(self.store.get(window_key(WEBCAM) + ".view"))
        self.assertEqual((view["state"], view["text"]), ("failed", "This camera is disconnected."))
        eye = lines["items"][1]
        self.assertEqual((eye["label"], eye["status"]["text"], eye["acts"]),
                         ("PS3 Eye", "Waiting for PS3 Eye to connect", []))
        self.assertEqual(lines["items"][0]["acts"][0]["id"], "auto")
        self.assertEqual(self.click(WEBCAM, "open"), "refused: open is not offered on that line now")
        with self.assertRaises(CameraError):
            self.cams.open(WEBCAM)

    def test_a_window_streams_its_camera_over_the_tool_server_while_it_is_on(self):
        tools = Tools(self.store, self.permissions, self.behaviours, cameras=self.cams)
        server = ToolServer(self.store, tools, port=0)
        server.pages = CameraPages(self.cams, server.port)
        self.cams.port = server.port
        server.start()
        self.addCleanup(server.close)
        self.cams.open(WEBCAM)
        src = self.cams.window_view(self.store.get(window_key(WEBCAM) + ".view"))["src"]
        path = src.split(str(server.port), 1)[1]
        conn = http.client.HTTPConnection("127.0.0.1", server.port, timeout=10)
        conn.request("GET", path)
        reply = conn.getresponse()
        self.assertEqual(reply.status, 200)
        self.assertTrue(reply.getheader("Content-Type").startswith("multipart/x-mixed-replace"))
        got = b""
        while JPEG not in got:
            got += reply.read1(4096)
        self.assertEqual(self.cams.feeds.running(), [WEBCAM])
        self.assertEqual(self.lines()["items"][1]["status"]["text"], "On your screens, window open, camera on")
        conn.close()
        bad = http.client.HTTPConnection("127.0.0.1", server.port, timeout=10)
        key = self.cams.stream_key(WEBCAM)
        bad.request("GET", path.replace(key, "0" * 64))
        self.assertEqual(bad.getresponse().status, 403)
        bad.close()
        self.cams.window_act(WEBCAM, "stop")
        again = http.client.HTTPConnection("127.0.0.1", server.port, timeout=10)
        again.request("GET", path)
        self.assertEqual(again.getresponse().status, 403)  # That window is not on.
        again.close()
        deadline = time.monotonic() + 10
        while self.cams.feeds.running() and time.monotonic() < deadline:
            self.cams.feeds.tick()  # No viewer: the camera stops after its linger.
            time.sleep(0.2)
        self.assertEqual(self.cams.feeds.running(), [])

    def test_agents_list_cameras_stop_and_close_at_once_and_open_asks(self):
        tools = Tools(self.store, self.permissions, self.behaviours, cameras=self.cams)
        listing = tools.call(AGENT, "cameras_list", {})
        self.assertEqual(listing["answer"], "allow")
        self.assertEqual([(c["id"], c["window"], c["on"]) for c in listing["cameras"]],
                         [(WEBCAM, None, False), (EYE, None, False)])
        self.assertEqual((listing["pick"], listing["shown"]), (AUTO, WEBCAM))
        self.assertEqual(tools.call(AGENT, "camera_window", {"camera_id": WEBCAM, "act": "close"})["status"],
                         "unchanged")
        asked = tools.call(AGENT, "camera_window", {"camera_id": WEBCAM, "act": "open"})
        self.assertEqual(asked["answer"], "ask")
        self.assertIsNone(self.cams.window_of(WEBCAM))
        pending = self.permissions.pending()[asked["ask_id"]]
        self.assertEqual(pending.get("words", {}).get("where"), "Open HD Webcam C270 in its own window? Its camera "
                                                                "comes on.")
        with self.assertRaises(Refused):
            tools.call(AGENT, "camera_window", {"camera_id": WEBCAM, "act": "start"})  # No window to start.
        self.cams.open(WEBCAM)  # the owner opened it himself.
        done = tools.call(AGENT, "camera_window", {"camera_id": WEBCAM, "act": "stop"})
        self.assertEqual((done["answer"], done["window"]), ("allow", "stopped"))
        self.assertEqual(tools.call(AGENT, "camera_window", {"camera_id": WEBCAM, "act": "start"})["answer"], "ask")
        done = tools.call(AGENT, "camera_window", {"camera_id": WEBCAM, "act": "close"})
        self.assertEqual(done["window"], "closed")
        with self.assertRaises(Refused):
            tools.call(AGENT, "camera_window", {"camera_id": "nope", "act": "open"})
        self.found = self.found[1:]
        self.cams.refresh()  # The webcam is unplugged: an agent's open is refused before any ask.
        with self.assertRaisesRegex(Refused, "HD Webcam C270 is disconnected"):
            tools.call(AGENT, "camera_window", {"camera_id": WEBCAM, "act": "open"})
        names = {r["fields"]["name"] for r in self.store.nodes("tool")}
        self.assertFalse(any("pick" in n for n in names))  # No tool sets the pick.

    def test_the_finder_never_turns_a_camera_on(self):
        for _ in range(3):
            self.cams.tick()
        self.assertEqual(self.cams.feeds.running(), [])


if __name__ == "__main__":
    unittest.main()


class CaptureSettingTests(CameraBase):
    def test_the_gates_capture_is_read_from_the_camera_list_alone_never_a_dock_above_it(self):
        """Regression (issue 329): camera_capture came through the settings cascade, so a dock above the camera list
        could change what the privacy gate checks."""
        self.assertEqual(self.cams.capture(), "camera")  # The kind's default.
        parent = self.store.get(self.store.get(LIST)["parent_id"])
        self.store.update(parent["id"], {"settings": {**parent["settings"], "camera_capture": "screen"}},
                          parent["revision"])
        self.assertEqual(self.cams.capture(), "camera")  # Not inherited.
        node = self.store.get(LIST)
        self.store.update(LIST, {"settings": {**node["settings"], "camera_capture": "screen"}}, node["revision"])
        self.assertEqual(self.cams.capture(), "screen")  # The list's own setting is used.


class PanelClickTests(CameraBase):
    """the owner's real clicks on the Cameras panel and a camera window, through the window host (raw input stood in)."""

    def setUp(self):
        super().setUp()
        import threading
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.core.answers import Answers
        from synapse_hud.host import win32
        from synapse_hud.host.host import Host
        self.now = [100.0]
        self.host = Host(self.store, self.permissions, self.behaviours, Answers(self.permissions),
                         clock=lambda: self.now[0], cameras=self.cams)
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
                                      node_id="hud.cameras", frame=None, model=None, shown_n=0)

    def press(self, window, message, real=True):
        window.model = self.host.model_for(window)
        self.now[0] += 5
        self.host.clicks.record(not real, 500, 250, ["down"], hit=1)
        self.host.on_message(window, {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50})
        self.now[0] += 0.1
        self.host.clicks.record(not real, 500, 250, ["up"])
        self.now[0] += 0.1
        return {**message, "type": "press", "pointer": True, "x": 100, "y": 50}

    def notice(self):
        return self.host.current_view()["values"][LIST]["notice"]

    def test_a_click_opens_and_a_line_that_changed_or_a_control_not_offered_is_refused(self):
        message = self.press(self.window, {"node": LIST, "row": 1, "label": "HD Webcam C270", "act": "open"})
        self.host.on_message(self.window, message)
        self.assertEqual(self.cams.window_of(WEBCAM), "running")
        self.assertIsNone(self.notice())
        message = self.press(self.window, {"node": LIST, "row": 1, "label": "HD Webcam C270", "act": "open"})
        self.host.on_message(self.window, message)  # Open again: the line offers Close now.
        self.assertEqual(self.notice(), "Not done: open is not offered on that line now")
        message = self.press(self.window, {"node": LIST, "row": 2, "label": "Someone else", "act": "open"})
        self.host.on_message(self.window, message)
        self.assertEqual(self.notice(), "Not done: the list changed; try again")
        message = self.press(self.window, {"node": LIST, "row": 2, "label": "PS3 Eye", "act": "screen"},
                             real=False)
        self.host.on_message(self.window, message)  # Not the owner's own click: nothing happens.
        self.assertEqual(self.store.get(LIST)["settings"].get("camera_pick", AUTO), AUTO)

    def test_the_windows_title_bar_offers_stop_then_start(self):
        self.cams.open(WEBCAM)
        view = window_key(WEBCAM) + ".view"
        window = self._window_of(window_key(WEBCAM))
        self.host.on_message(window, self.press(window, {"node": view, "act": "start"}))  # Not offered while on.
        self.assertEqual(self.cams.window_of(WEBCAM), "running")
        self.host.on_message(window, self.press(window, {"node": view, "act": "stop"}))
        self.assertEqual(self.cams.window_of(WEBCAM), "stopped")
        self.assertEqual(self.host.current_view()["values"][view]["text"], "Stopped.")
        self.host.on_message(window, self.press(window, {"node": view, "act": "start"}))
        self.assertEqual(self.cams.window_of(WEBCAM), "running")

    def _window_of(self, dock):
        import threading
        from types import SimpleNamespace
        return SimpleNamespace(hwnd=1, press=None, mark=None, turns=threading.Condition(), turn=0, ask=False,
                               node_id=dock, frame=None, model=None, shown_n=0)

    def setting_click(self, window, change, real=True):
        """the owner's click in the settings window: a press first, then the setting message it sends."""
        return {**self.press(window, {}, real=real), **change}

    def test_a_rename_by_owner_click_in_settings_shows_on_the_panel_and_retitles_the_window(self):
        """Settings, Cameras through the window host: the owner's real click on Save renames the camera; the Cameras
        panel's line and the camera window's title say the new name at once; a script's click changes nothing."""
        self.cams.open(WEBCAM)
        self.view.open("hud.settings", beside="hud.control.settings")
        settings = self._window_of("hud.settings")
        change = {"type": "setting", "node": "hud.settings.view", "setting": "setting.cameras", "op": "edit",
                  "row": 0, "label": "HD Webcam C270", "fields": {"name": "Desk cam"}}
        self.host.on_message(settings, self.setting_click(settings, change, real=False))
        self.assertEqual(self.store.get(LIST)["settings"]["cameras"][0]["name"], "HD Webcam C270")
        self.host.on_message(settings, self.setting_click(settings, change))
        self.assertEqual(self.store.get(LIST)["settings"]["cameras"][0]["name"], "Desk cam")
        lines = self.host.current_view()["values"][LIST]["lines"]
        self.assertEqual(lines["items"][1]["label"], "Desk cam")
        self.assertEqual(self.store.get(window_key(WEBCAM))["fields"]["title"], "Desk cam")
        row = next(g for g in self.host.model_for(settings)["settings"]["groups"]
                   if g["id"] == "settings.cameras")["rows"][0]["rows"][0]
        self.assertEqual((row["label"], row["status"]["text"]), ("Desk cam", "Connected, window open"))
        refused = {**change, "row": 1, "label": "PS3 Eye", "fields": {"name": "Desk cam"}}
        self.host.on_message(settings, self.setting_click(settings, refused))
        self.assertEqual(self.host.model_for(settings)["settings"]["warnings"],
                         [{"kind": "refused", "reason": "Cameras: two rows are named Desk cam"}])


class SettingsRenameTests(CameraBase):
    """Settings, Cameras (docs/reference/overlay-buttons/cameras.md section 5, Synapse_Overlay settings.py
    CAMERA_FIELDS, READ_ONLY and row_edit, cameras.py row_view): each camera's row, its name the one field the owner
    changes, through the registry his clicks go through (the window host's own checks are PanelClickTests')."""

    SETTING = "setting.cameras"

    def setUp(self):
        super().setUp()
        self.reg = self.registry_for(self.cams)

    def registry_for(self, cams):
        from synapse_hud.core.settings import Registry
        reg = Registry(self.store)
        reg.extras[cams.setting_id()] = cams.row_view  # As the window host wires them (host.py).
        reg.on_change.append(cams.setting_changed)
        return reg

    def rename(self, row, label, name, **more):
        from synapse_hud.core.settings import SettingsError
        try:
            return self.reg.apply(self.SETTING, {"op": "edit", "row": row, "label": label,
                                                 "fields": {"name": name, **more}})
        except SettingsError as e:
            return f"refused: {e}"

    def rows(self):
        return self.store.get(LIST)["settings"]["cameras"]

    def settings_rows(self):
        group = next(g for g in self.reg.page()["groups"] if g["id"] == "settings.cameras")
        return group["rows"][0]

    def test_the_cameras_setting_is_found_by_its_target_and_path(self):
        self.assertEqual(self.cams.setting_id(), self.SETTING)

    def test_each_row_offers_only_its_name_and_says_connected_or_disconnected(self):
        block = self.settings_rows()
        self.assertEqual([f["name"] for f in block["fields"]], ["name"])  # id, device, ... are read_only.
        self.assertEqual([(r["label"], r["status"]["text"]) for r in block["rows"]],
                         [("HD Webcam C270", "Connected"), ("PS3 Eye", "Connected")])
        self.assertEqual([f["name"] for f in block["rows"][0]["fields"]], ["name"])
        self.cams.open(WEBCAM)
        self.found = self.found[:1]
        self.cams.refresh()
        self.assertEqual([r["status"] for r in self.settings_rows()["rows"]],
                         [{"state": "running", "text": "Connected, window open"},
                          {"state": "stopped", "text": "Disconnected"}])
        self.cams.window_act(WEBCAM, "stop")
        self.assertEqual(self.settings_rows()["rows"][0]["status"]["text"], "Connected, window open (stopped)")

    def test_a_rename_is_saved_and_keeps_the_cameras_id_and_the_pick(self):
        self.assertEqual(self.run_act("screen", EYE)["result"], {"status": "saved"})
        self.assertEqual(self.rename(1, "PS3 Eye", "Desk eye"), "saved")
        self.assertEqual([(r["id"], r["name"]) for r in self.rows()], [(WEBCAM, "HD Webcam C270"), (EYE, "Desk eye")])
        self.assertEqual(self.store.get(LIST)["settings"]["camera_pick"], EYE)
        self.assertEqual(self.cams.picked(), EYE)

    def test_a_rename_is_kept_over_a_finding_and_a_restart(self):
        self.run_act("screen", EYE)
        self.rename(1, "PS3 Eye", "Desk eye")
        self.cams.refresh()
        self.assertEqual([r["name"] for r in self.rows()], ["HD Webcam C270", "Desk eye"])
        self.cams.close()  # The HUD stops; its next start loads the seed over the same database and finds again.
        self.store.close()
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.store.load_seed()
        self.view = View()
        self.cams = Cameras(self.store, self.view, find_usb=lambda: self.found,
                            make_reader=lambda info, sink: FakeReader(sink))
        self.cams.refresh()
        self.assertEqual([(r["id"], r["name"]) for r in self.rows()], [(WEBCAM, "HD Webcam C270"), (EYE, "Desk eye")])
        self.assertEqual(self.store.get(LIST)["settings"]["camera_pick"], EYE)

    def test_a_rename_shows_at_once_on_the_panel_its_window_and_to_agents(self):
        self.cams.open(WEBCAM)
        key = window_key(WEBCAM)
        self.assertEqual(self.rename(0, "HD Webcam C270", "Desk cam"), "saved")
        self.assertEqual(self.lines()["items"][1]["label"], "Desk cam")
        self.assertEqual(self.lines()["items"][1]["text"], "Webcam, HD Webcam C270")  # Its device said apart now.
        dock = self.store.get(key)  # No finding in between: the window took the name with the change.
        self.assertEqual((dock["id"], dock["fields"]["title"], dock["label"]), (key, "Desk cam", "Desk cam"))
        self.assertEqual(self.cams.window_view(self.store.get(key + ".view"))["name"], "Desk cam")
        self.assertEqual(self.cams.window_of(WEBCAM), "running")  # The window stays open and on.
        self.assertEqual(self.lines()["items"][0]["text"], "Showing Desk cam")
        tools = Tools(self.store, self.permissions, self.behaviours, cameras=self.cams)
        self.assertEqual([c["name"] for c in tools.call(AGENT, "cameras_list", {})["cameras"]],
                         ["Desk cam", "PS3 Eye"])
        self.assertEqual(self.settings_rows()["rows"][0]["label"], "Desk cam")

    def test_a_name_another_camera_has_is_refused_only_when_it_matches_exactly(self):
        """As the overlay's Settings (settings.py:1601-1603): an exact match is refused; a name that differs only in
        case is another name (the overlay accepted one in the VM, docs/evidence/camera-rename step 4)."""
        self.assertEqual(self.rename(1, "PS3 Eye", "HD Webcam C270"),
                         "refused: Cameras: two rows are named HD Webcam C270")
        self.assertEqual([r["name"] for r in self.rows()], ["HD Webcam C270", "PS3 Eye"])
        self.assertEqual(self.rename(1, "PS3 Eye", "hd webcam c270"), "saved")
        self.assertEqual([r["name"] for r in self.rows()], ["HD Webcam C270", "hd webcam c270"])

    def test_an_empty_too_long_or_badly_written_name_is_refused(self):
        before = self.rows()
        for name in ("", "x" * 61, " Desk", "Desk ", "Desk\ncam", "Desk\x85cam"):
            said = self.rename(0, "HD Webcam C270", name)
            self.assertTrue(said.startswith("refused: Cameras: "), (name, said))
        self.assertEqual(self.rows(), before)
        self.assertEqual(self.rename(0, "HD Webcam C270", "x" * 60), "saved")  # The camera list's maxLength, 60.

    def test_a_read_only_field_is_refused(self):
        before = self.rows()
        for field, value, title in (("id", "usb-other", "Id"), ("device", "Other", "Device"),
                                    ("kind", "phone", "Type"), ("position", "back", "Position"),
                                    ("available", False, "Connected")):
            self.assertEqual(self.rename(0, "HD Webcam C270", "Desk", **{field: value}),
                             f"refused: Cameras: {title} is changed only by its own controls")
        self.assertEqual(self.rows(), before)

    def test_a_row_that_changed_since_it_was_drawn_is_refused(self):
        self.found = [self.found[1], self.found[0]]
        self.store.update(LIST, {"settings": {}}, self.store.get(LIST)["revision"])
        self.cams.refresh()  # The list now: the PS3 Eye first.
        self.assertEqual(self.rename(0, "HD Webcam C270", "Desk"),
                         "refused: Cameras: row 1 is not HD Webcam C270 now (the list changed since the window was "
                         "drawn); nothing changed")
        self.assertEqual([r["name"] for r in self.rows()], ["PS3 Eye", "HD Webcam C270"])

    def test_a_finding_and_a_rename_at_once_neither_undoes_the_other(self):
        """The finding reads, merges and writes under the store's lock, as the rename does: a rename made while a
        finding waits for the lock is kept, and the camera the finding adds is too."""
        import threading
        self.found = self.found + found(("usb-new-1", "New Cam", "webcam"))
        started, done = threading.Event(), threading.Event()
        worker = threading.Thread(target=lambda: (started.wait(5), self.cams.refresh(), done.set()))
        with self.store.lock:
            worker.start()
            started.set()
            self.assertFalse(done.wait(0.3))  # The finding waits on the lock the rename holds.
            self.assertEqual(self.reg._apply(self.SETTING, {"op": "edit", "row": 1, "label": "PS3 Eye",
                                                            "fields": {"name": "Desk eye"}}), "saved")
        worker.join(10)
        self.assertTrue(done.is_set())
        self.assertEqual([r["name"] for r in self.rows()], ["HD Webcam C270", "Desk eye", "New Cam"])

    def test_removing_a_row_ends_its_window_and_the_next_finding_brings_it_back_by_its_devices_name(self):
        """As the overlay's Remove on a camera row (panel.html:2125, settings.py row_remove): the row goes, its
        window ends, and the camera, still here, is listed again by the next finding."""
        self.rename(0, "HD Webcam C270", "Desk cam")
        self.cams.open(WEBCAM)
        self.assertEqual(self.reg.apply(self.SETTING, {"op": "remove", "row": 0, "label": "Desk cam"}), "saved")
        self.assertIsNone(self.cams.windows.get(window_key(WEBCAM)))
        self.assertFalse(self.view.is_open(window_key(WEBCAM)))
        self.cams.refresh()
        self.assertEqual([(r["id"], r["name"]) for r in self.rows()], [(EYE, "PS3 Eye"), (WEBCAM, "HD Webcam C270")])

    def test_agents_cannot_rename_a_camera_and_read_its_name(self):
        tools = Tools(self.store, self.permissions, self.behaviours, cameras=self.cams)
        rows = [dict(r) for r in self.rows()]
        rows[0]["name"] = "Agent cam"
        for node in (LIST, self.SETTING):
            try:
                said = tools.call(AGENT, "act", {"node": node, "input": "cameras", "value": rows})
            except Refused as e:
                said = {"answer": "refused", "why": str(e)}
            self.assertNotEqual(said.get("answer"), "allow", (node, said))
        self.assertEqual(self.rows()[0]["name"], "HD Webcam C270")
        self.rename(0, "HD Webcam C270", "Desk cam")
        got = tools.call(AGENT, "settings_get", {"keys": ["cameras"]})
        self.assertEqual([r["name"] for r in got["values"]["cameras"]], ["Desk cam", "PS3 Eye"])
