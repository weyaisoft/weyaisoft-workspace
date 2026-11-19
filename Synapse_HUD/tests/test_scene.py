"""REQ-0048 Scene capture and what the scene withholds (docs/reference/overlay-buttons/scene-capture.md): scene_capture
pictures the area the shown docks cover plus the margin, inside the monitors, with the HUD's windows let into screen
captures for that picture only and kept out again, by the host itself after lift_max_s if the picture never ends; the
reply's docks and not_pictured; the keep counts; the permission check; and describe never returning a secret, a
button's tool, inputs or program, or a camera stream's address.

The real tools, scene and window host on a temp store; only Windows itself (window affinity, rectangles, monitors) and
the screen grab are stood in for. The real windows and the real grab are proven in a Windows VM
(docs/evidence/scene-capture), never on the owner's PC."""
import io
import json
import shutil
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from PIL import Image

from synapse_hud.core.answers import Answers
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.modes import Modes
from synapse_hud.core.permissions import Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.scene import Scene
from synapse_hud.core.services import Services
from synapse_hud.core.settings import Registry, Secrets
from synapse_hud.core.store import Store
from synapse_hud.host import win32
from synapse_hud.service.tools import Refused, Tools

MONITORS = [{"name": "\\\\.\\DISPLAY1", "rect": [0, 0, 1280, 800], "work": [0, 0, 1280, 760], "primary": True}]
NONE, OUT = win32.WDA_NONE, win32.WDA_EXCLUDEFROMCAPTURE


def allow_at_defaults(store, caller):
    """An allow rule for caller on the permission defaults: what bypass did before it became a mode the caller only
    reads (issue 343). Asks it would make go ahead; a node's deny still denies and no guard is loosened."""
    base = store.get("store.permissions")
    rules = [*base["permissions"], {"who": caller, "what": "*", "answer": "allow"}]
    store.update("store.permissions", {"permissions": rules}, base["revision"])


class FakeWindows:
    """Windows' side of the host's windows: each window's rectangle and display affinity. A layered window refuses an
    affinity change, as Windows does (error 8)."""

    def __init__(self):
        self.rects, self.aff, self.layered, self.calls = {}, {}, set(), []

    def set_affinity(self, hwnd, value):
        self.calls.append((hwnd, value))
        if hwnd in self.layered:
            return False
        self.aff[hwnd] = value
        return True


class Timers:
    """threading.Timer as the host makes it, run by the test: each interval noted, fired when the test says."""

    def __init__(self):
        self.made = []

    def __call__(self, interval, fn):
        timer = SimpleNamespace(interval=interval, fn=fn, daemon=False, start=lambda: None)
        self.made.append(timer)
        return timer


class SceneTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-scene-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.tmp = tmp
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.perms = Permissions(self.store)
        services = Services(self.store)
        self.addCleanup(services.close)
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), services))
        self.grabs = []
        self.modes = Modes(self.store)
        self.scene = Scene(self.store, tmp / "runtime", self.modes, grab=self.grab, sleep=lambda s: None)
        self.tools = Tools(self.store, self.perms, self.hud, Answers(self.perms), modes=self.modes, scene=self.scene)
        self.use_mode("Screen", ["screen"])  # scene_capture is a screen capture: a mode with Screen on (REQ-0046).
        self.win = FakeWindows()
        self.timers = Timers()  # No real timer outlives a test (it would switch made-up window handles).
        for target, value in (("win32.set_affinity", self.win.set_affinity),
                              ("win32.affinity", lambda hwnd: self.win.aff.get(hwnd)),
                              ("win32.rect", lambda hwnd: list(self.win.rects[hwnd]) if hwnd in self.win.rects
                               else None),
                              ("win32.monitors", lambda: MONITORS), ("win32.scale", lambda hwnd: 1.0),
                              ("win32.stack_order", lambda hwnds: list(hwnds)),
                              ("threading.Timer", self.timers)):
            patcher = mock.patch(f"synapse_hud.host.host.{target}", side_effect=value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def grab(self, box):
        """The screen grab: notes the box and which windows were let into captures while it ran."""
        self.grabs.append((list(box), {h for h, v in self.win.aff.items() if v == NONE}))
        return Image.new("RGB", (box[2] - box[0], box[3] - box[1]), (10, 20, 30))

    def host(self, docks):
        """The real window host with stand-in windows: docks {key: (rect, visible)}, plus the ask surface, the menu and
        the tooltip windows, every one kept out of captures as the host leaves them when it shows them."""
        from synapse_hud.host.host import Host
        host = Host(self.store, self.perms, self.hud, Answers(self.perms))

        def window(key, hwnd, rect, visible, **kind):
            self.win.rects[hwnd], self.win.aff[hwnd] = rect, OUT
            return SimpleNamespace(node_id=key, hwnd=hwnd, closed=False, visible=visible, dock=rect, kept=None,
                                   ask=kind.get("ask", False), tip=kind.get("tip", False), menu=kind.get("menu", False),
                                   on_thread=lambda fn: fn(), page_png=lambda wait_s: self.png(rect))
        for n, (key, (rect, visible)) in enumerate(docks.items()):
            host.windows[key] = window(key, 100 + n, rect, visible)
        host.ask_window = window("hud.ask", 900, [400, 300, 300, 120], True, ask=True)
        host.menu_window = window("hud.menu", 901, [0, 0, 10, 10], False, menu=True)
        host.tip_window = window("hud.tip", 902, [0, 0, 10, 10], False, tip=True)
        self.scene.host = host
        return host

    @staticmethod
    def png(rect):
        out = io.BytesIO()
        Image.new("RGBA", tuple(rect[2:]), (0, 0, 0, 0)).save(out, "PNG")
        return out.getvalue()

    def use_mode(self, name, captures):
        """the owner's own mode with these captures, made and switched to (every capture it allows on)."""
        mode_id = f"mode.test-{name.casefold()}"
        if self.store.get(mode_id) is None:
            self.store.create({"id": mode_id, "parent_id": "store.modes", "kind": "mode", "label": name,
                               "description": "A test mode.", "order": 10, "owner": "owner", "lifetime": None,
                               "fields": {"name": name, "captures": captures, "keep": [], "locked": False},
                               "settings": {}, "permissions": []})
        self.modes.switch(mode_id)

    def set_config(self, **fields):
        rec = self.store.get("config.scene_capture")
        self.store.update(rec["id"], {"fields": {**rec["fields"], **fields}}, rec["revision"])

    # The area and the reply.

    def test_the_area_is_the_shown_docks_and_the_margin_inside_the_monitors(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True), "hud.programs": ([500, 700, 300, 60], True),
                   "hud.notifications": ([10, 10, 50, 50], False)})
        reply = self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual(self.store.get("config.scene_capture")["fields"]["margin_px"], 24)
        # Shown docks span x 500..1200, y 20..760; 24 round them, the top cut to the monitor's 0, the bottom at 784.
        self.assertEqual(self.grabs[0][0], [476, 0, 1224, 784])
        self.assertEqual(reply["rect"], [476, 0, 748, 784])
        with Image.open(reply["file"]) as image:
            self.assertEqual(image.size, (748, 784))
        self.set_config(margin_px=0)  # The margin is data: changed in the record, the area follows.
        self.assertEqual(self.tools.call("agent:alpha", "scene_capture", {})["rect"], [500, 20, 700, 740])

        for docks, words in (({"hud.control": ([10, 10, 50, 50], False)}, "all_hidden"),
                             ({"hud.control": ([3000, 3000, 50, 50], True)}, "off_monitors")):
            self.host(docks)
            with self.assertRaises(Refused) as e:
                self.tools.call("agent:alpha", "scene_capture", {})
            self.assertEqual(e.exception.detail, self.scene.words(words))

    def test_the_reply_lists_every_dock_visible_hidden_and_those_not_pictured(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True), "hud.programs": ([500, 700, 300, 60], True),
                   "hud.notifications": ([10, 10, 50, 50], False)})
        self.win.layered.add(101)  # hud.programs is click-through (layered): Windows will not let it in.
        reply = self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual(reply["answer"], "allow")
        self.assertEqual(reply["docks"], [{"key": "hud.control", "rect": [1000, 20, 200, 44], "visible": True},
                                          {"key": "hud.notifications", "rect": [10, 10, 50, 50], "visible": False},
                                          {"key": "hud.programs", "rect": [500, 700, 300, 60], "visible": True}])
        self.assertEqual(reply["not_pictured"], ["hud.notifications", "hud.programs"])
        self.assertTrue(reply["kept_out_again"])  # The layered window never left: still kept out.
        self.assertTrue(Path(reply["file"]).is_file())
        self.assertEqual(Path(reply["file"]).parent, (self.tmp / "runtime" / "captures").resolve())
        self.assertNotIn("hud.ask", json.dumps(reply))

    # The windows let in and kept out again.

    def test_the_windows_are_let_in_for_the_picture_only_and_kept_out_again_even_when_the_grab_fails(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True), "hud.programs": ([500, 700, 300, 60], True)})
        self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual(self.grabs[0][1], {100, 101, 901, 902})  # Every HUD window let in while the grab ran,
        self.assertNotIn(900, {h for h, _ in self.win.calls})  # never the ask surface, which is never switched.
        self.assertEqual(set(self.win.aff.values()), {OUT})  # And all kept out again after it.

        self.win.calls.clear()
        self.scene.grab = mock.Mock(side_effect=OSError("screen gone"))
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual(e.exception.detail, self.scene.words("grab_failed", reason="OSError"))
        self.assertEqual([v for _, v in self.win.calls], [NONE] * 4 + [OUT] * 4)  # Let in, then out again.
        self.assertEqual(set(self.win.aff.values()), {OUT})
        self.assertEqual(len(list((self.tmp / "runtime" / "captures").glob("*.png"))), 1)  # No picture saved.

    def test_a_lift_that_fails_part_way_still_ends_with_the_windows_kept_out(self):
        """PR 284 review A: the lift was outside the try, and the host armed its own end only after every window had
        switched, so an error part way left the windows let in with nothing to keep them out again."""
        host = self.host({"hud.control": ([1000, 20, 200, 44], True), "hud.programs": ([500, 700, 300, 60], True)})
        switch = host._capture_switch

        def breaks_after_letting_in(wait_s):
            out = switch(wait_s)
            if host.capture_on:
                raise RuntimeError("a window's thread went away")
            return out
        host._capture_switch = breaks_after_letting_in
        with self.assertRaises(RuntimeError):
            self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual(set(self.win.aff.values()), {OUT})  # The picture's own end kept them out again.
        with self.assertRaises(RuntimeError):  # The host alone: its own end was armed before the switch.
            host.capturable(True, 2, 3)
        self.assertEqual(self.win.aff[100], NONE)
        self.timers.made[-1].fn()
        self.assertEqual(set(self.win.aff.values()), {OUT})

    def test_a_window_made_click_through_during_the_picture_is_still_kept_out_again(self):
        """PR 284 review A: a dock made click-through while let in (edit mode turned off mid-picture) was layered at
        once, and Windows refuses an affinity change on a layered window, so it stayed in screen captures for good."""
        from synapse_hud.host.host import Window
        host = self.host({})
        w = Window(host, "hud.control")
        w.hwnd, w.visible, w.dock, w.on_thread = 100, True, [1000, 20, 200, 44], lambda fn: fn()
        self.win.rects[100], self.win.aff[100] = w.dock, OUT
        host.windows["hud.control"] = w

        def set_ex(hwnd, add=0, remove=0):
            if add & win32.WS_EX_LAYERED:
                self.win.layered.add(hwnd)
        with mock.patch("synapse_hud.host.host.win32.set_ex", side_effect=set_ex):
            host.capturable(True, 2, 3)
            self.assertEqual(self.win.aff[100], NONE)
            w.set_click_through(True)  # Edit mode off mid-picture: the dock asks to be click-through.
            self.assertEqual(host.capturable(False, 2, 3), [])
            self.assertEqual(self.win.aff[100], OUT)
            w.set_click_through(True)  # The sync after the picture: made click-through as asked.
            self.assertIn(100, self.win.layered)
            self.assertTrue(w.click_through)

    def test_a_dock_whose_restore_runs_late_is_not_made_click_through_before_it_is_kept_out(self):
        """PR 284 review B: when a dock's thread was too busy to take the restore in time, the switch gave up and the
        next sync layered the dock at once (click-through asked as the picture ended); the restore then ran on a layered
        window, which Windows refuses, and the dock stayed in screen captures for good."""
        from synapse_hud.host.host import Window
        host = self.host({})
        w = Window(host, "hud.control")
        w.hwnd, w.visible, w.dock, w.on_thread = 100, True, [1000, 20, 200, 44], lambda fn: fn()
        self.win.rects[100], self.win.aff[100] = w.dock, OUT
        host.windows["hud.control"] = w
        busy = []

        def set_ex(hwnd, add=0, remove=0):
            if add & win32.WS_EX_LAYERED:
                self.win.layered.add(hwnd)
        with mock.patch("synapse_hud.host.host.win32.set_ex", side_effect=set_ex):
            host.capturable(True, 2, 3)
            w.on_thread = busy.append  # Its thread is busy: the restore waits behind what it is doing.
            self.assertEqual(host.capturable(False, 0, 3), ["hud.control"])
            w.set_click_through(True)  # The sync as the picture ends: edit mode was turned off.
            self.assertNotIn(100, self.win.layered)
            host.dirty.clear()
            for job in busy:  # The thread comes free: the restore lands on a window that is not layered.
                job()
            self.assertEqual(self.win.aff[100], OUT)
            self.assertTrue(host.dirty.is_set())  # And asks for the redraw that makes it click-through.
            w.set_click_through(True)
            self.assertIn(100, self.win.layered)
            self.assertEqual(self.win.aff[100], OUT)

    def test_a_restore_windows_refuses_is_tried_again_until_the_windows_are_kept_out(self):
        """PR 284 review B loop 4 (issue 288): a restore Windows refused twice was logged and never tried again, so
        the dock stayed in screen captures (and held its click-through) until the next picture."""
        host = self.host({"hud.control": ([1000, 20, 200, 44], True)})
        host.capturable(True, 2, 3)
        self.assertEqual(self.win.aff[100], NONE)
        self.win.layered.add(100)  # Windows refuses the restore, both tries.
        self.assertEqual(host.capturable(False, 2, 3), ["hud.control"])
        self.assertEqual(self.win.aff[100], NONE)
        self.assertEqual([t.interval for t in self.timers.made], [3, 3])  # The lift's end, then the host's next try.
        self.timers.made[-1].fn()  # Still refused: it tries again after lift_max_s once more.
        self.assertEqual(self.win.aff[100], NONE)
        self.assertEqual(len(self.timers.made), 3)
        self.win.layered.discard(100)
        self.timers.made[-1].fn()
        self.assertEqual(self.win.aff[100], OUT)
        self.assertFalse(host.windows["hud.control"].let_in)
        self.assertEqual(len(self.timers.made), 3)  # Kept out: no more tries.

        host.capturable(True, 2, 3)  # A new picture starts while a try is waiting: that try leaves it alone.
        self.win.layered.add(100)
        self.assertEqual(host.capturable(False, 2, 3), ["hud.control"])
        waiting = self.timers.made[-1]
        self.assertEqual(len(self.timers.made), 5)  # This lift's end, and the next try after its refused restore.
        self.win.layered.discard(100)
        host.capturable(True, 2, 3)
        waiting.fn()
        self.assertEqual(self.win.aff[100], NONE)
        self.assertFalse(host.capturable(False, 2, 3))
        self.assertEqual(self.win.aff[100], OUT)

    def test_a_stuck_window_thread_gets_one_restore_queued_however_often_it_is_tried(self):
        """PR 284 review A loop 5: each try after lift_max_s handed a stuck window thread another restore, so they
        piled up without bound for as long as it stayed stuck. The one waiting is waited for instead; when the thread
        comes free it keeps the window out, and the next try queues a new one only once that has run."""
        host = self.host({"hud.control": ([1000, 20, 200, 44], True)})
        w = host.windows["hud.control"]
        host.capturable(True, 2, 3)
        busy = []
        w.on_thread = busy.append  # Its thread is stuck.
        self.assertEqual(host.capturable(False, 0, 3), ["hud.control"])
        for _ in range(3):
            self.assertEqual(self.timers.made[-1].fn(), None)
        self.assertEqual(len(busy), 1)
        self.assertEqual(len(self.timers.made), 5)  # The lift's end, then a try after each refused restore.
        busy.pop()()  # The thread comes free: the restore it held lands, and it runs what it is handed at once.
        w.on_thread = lambda fn: fn()
        self.assertEqual(self.win.aff[100], OUT)
        self.assertFalse(w.let_in)
        self.timers.made[-1].fn()
        self.assertEqual(len(self.timers.made), 5)  # Kept out: no more tries.

    def test_the_host_keeps_them_out_by_itself_after_lift_max_s_when_the_picture_hangs(self):
        host = self.host({"hud.control": ([1000, 20, 200, 44], True)})
        hang, grabbing = threading.Event(), threading.Event()

        def hung(box):
            grabbing.set()
            hang.wait(10)
            return self.grab(box)
        self.scene.grab = hung
        caller = threading.Thread(target=self.tools.call, args=("agent:alpha", "scene_capture", {}))
        caller.start()
        self.assertTrue(grabbing.wait(10))
        self.assertEqual(self.win.aff[100], NONE)  # Let in, and the picture is stuck.
        self.assertEqual(self.timers.made[0].interval, 3)  # config.scene_capture lift_max_s: 3 s at most (REQ-0048).
        self.timers.made[0].fn()  # 3 s pass with no end from the picture: the host keeps them out by itself.
        self.assertEqual(set(self.win.aff.values()), {OUT})
        self.assertFalse(host.capture_on)
        hang.set()
        caller.join(10)
        self.assertEqual(set(self.win.aff.values()), {OUT})
        self.assertEqual(len(self.timers.made), 1)  # Only a lift sets a timer.

        # A picture that ended in time: its timer, fired later, changes nothing.
        self.tools.call("agent:alpha", "scene_capture", {})
        self.win.calls.clear()
        self.timers.made[1].fn()
        self.assertEqual(self.win.calls, [])

        # A lift that ran late (its window's thread was busy) sets what is wanted then: kept out, never let in.
        queued = []
        host.windows["hud.control"].on_thread = queued.append
        self.assertEqual(host.capturable(True, 0.01, 3), ["hud.control"])
        self.assertEqual(host.capturable(False, 0.01, 3), ["hud.control"])
        for fn in queued:
            fn()
        self.assertEqual(self.win.aff[100], OUT)

    # The keep counts.

    def test_the_newest_20_pictures_and_10_snapshot_folders_are_kept(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True)})
        captures = self.tmp / "runtime" / "captures"
        captures.mkdir(parents=True)
        for n in range(25):
            (captures / f"scene-20200101-0000{n:02d}-000000Z.png").write_bytes(b"old")
            if n < 12:
                (captures / f"snapshot-20200101-0000{n:02d}-000000Z").mkdir()
        newest = Path(self.tools.call("agent:alpha", "scene_capture", {})["file"])
        kept = sorted(captures.glob("scene-*.png"))
        self.assertEqual(len(kept), 20)
        self.assertIn(newest, [p.resolve() for p in kept])
        self.assertNotIn(captures / "scene-20200101-000005-000000Z.png", kept)  # The oldest went first.
        self.assertIn(captures / "scene-20200101-000006-000000Z.png", kept)

        reply = self.tools.call("agent:alpha", "scene_snapshot", {})
        folders = sorted(p for p in captures.glob("snapshot-*Z") if p.is_dir())
        self.assertEqual(len(folders), 10)
        self.assertEqual(folders[-1].resolve(), Path(reply["folder"]))
        self.assertEqual(folders[0].name, "snapshot-20200101-000003-000000Z")
        one = next(w for w in reply["windows"] if w["key"] == "hud.control")
        self.assertTrue(Path(one["file"]).is_file())
        self.assertEqual((one["visible"], one["hidden_because"], one["size"]), (True, "", [200, 44]))
        menu = next(w for w in reply["windows"] if w["key"] == "hud.menu")
        self.assertEqual((menu["file"], menu["hidden_because"]), (None, "no menu is open"))
        self.assertNotIn("hud.ask", [w["key"] for w in reply["windows"]])
        before = list(self.win.calls)
        self.tools.call("agent:alpha", "scene_snapshot", {})
        self.assertEqual(self.win.calls, before)  # A snapshot never lets a window into captures.

    # The capture mode (REQ-0046; issue 295 item 5): scene_capture is a screen capture, scene_snapshot is not.

    def test_scene_capture_refuses_under_off_and_note_taker_before_any_window_is_let_in(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True)})
        for mode_id, name, on in (("mode.off", "Off", "none"), ("mode.note-taker", "Note-taker", "Mic, PC audio")):
            self.modes.switch(mode_id)
            with self.assertRaises(Refused) as e:
                self.tools.call("agent:alpha", "scene_capture", {})
            self.assertEqual((e.exception.status, e.exception.detail),
                             (409, self.scene.words("mode_off", mode=name, captures="Screen or Region", on=on)))
            self.assertIn(f"the active mode, {name}, has", e.exception.detail)
            self.assertEqual((self.grabs, self.win.calls), ([], []))  # No window let in, no picture taken.
            self.assertEqual(set(self.win.aff.values()), {OUT})
        self.assertFalse((self.tmp / "runtime" / "captures").exists())

    def test_scene_capture_runs_when_screen_or_region_is_allowed_and_on(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True)})
        for name, captures in (("Screen", ["screen"]), ("Region", ["region"]), ("Both", ["mic", "screen", "region"])):
            self.use_mode(name, captures)
            self.assertEqual(self.tools.call("agent:alpha", "scene_capture", {})["answer"], "allow")
        self.assertEqual(len(self.grabs), 3)
        self.use_mode("Screen", ["screen"])
        self.assertEqual(self.modes.capture_set("screen", False), "applied")  # Allowed but switched off: refused.
        self.win.calls.clear()
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual(e.exception.detail, self.scene.words("mode_off", mode="Screen", captures="Screen or Region",
                                                              on="none"))
        self.assertEqual((len(self.grabs), self.win.calls), (3, []))

    def test_scene_capture_refuses_when_the_mode_cannot_be_confirmed(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True)})
        off = self.store.get("mode.off")
        self.store.delete("mode.off", off["revision"])  # The fallback gone: mode_active refuses, and so does this.
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:alpha", "mode_active", {})
        reason = e.exception.detail
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual((e.exception.status, e.exception.detail),
                         (409, self.scene.words("mode_unknown", reason=reason)))
        self.scene.modes = None  # A service that keeps no modes.
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual(e.exception.detail, self.scene.words("mode_unknown", reason=self.scene.words("no_modes")))
        self.assertEqual((self.grabs, self.win.calls), ([], []))

    def test_a_capture_turned_off_during_the_lift_is_not_pictured(self):
        """PR 299 review A: the mode was checked only before the lift, so Screen turned off while the windows were
        let in (the settle, or a window slow to answer) was still pictured."""
        self.host({"hud.control": ([1000, 20, 200, 44], True)})
        self.scene.sleep = lambda s: self.modes.switch("mode.off")  # the owner switches to Off during the settle.
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual(e.exception.detail, self.scene.words("mode_off", mode="Off", captures="Screen or Region",
                                                              on="none"))
        self.assertEqual(self.grabs, [])
        self.assertEqual(set(self.win.aff.values()), {OUT})  # Let in, then kept out again.

    def test_owner_is_not_asked_for_a_picture_the_mode_refuses(self):
        """PR 299 review A: the permission check ran first, so a dock that asks put an ask on the trusted surface
        whose Approve was then refused by the mode, the grant spent for nothing."""
        self.host({"hud.control": ([1000, 20, 200, 44], True)})
        dock = self.store.get("hud.control")
        self.store.update("hud.control", {"permissions": [{"who": "agent:gamma", "what": "tool:scene_capture",
                                                           "answer": "ask"}]}, dock["revision"])
        self.modes.switch("mode.off")
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:gamma", "scene_capture", {})
        self.assertEqual((e.exception.status, e.exception.detail),
                         (409, self.scene.words("mode_off", mode="Off", captures="Screen or Region", on="none")))
        self.assertEqual(self.perms.pending(), {})  # No ask was opened.

    def test_scene_snapshot_still_runs_under_off(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True)})
        self.modes.switch("mode.off")
        reply = self.tools.call("agent:alpha", "scene_snapshot", {})
        self.assertEqual(reply["answer"], "allow")
        self.assertTrue(Path(next(w for w in reply["windows"] if w["key"] == "hud.control")["file"]).is_file())
        self.assertEqual((self.grabs, self.win.calls), ([], []))  # No screen read, no window let into captures.

    # The permission check.

    def test_each_tool_is_checked_on_every_dock_it_lists(self):
        self.host({"hud.control": ([1000, 20, 200, 44], True), "hud.programs": ([500, 700, 300, 60], True)})
        for name in ("scene_capture", "scene_snapshot"):
            self.assertEqual(self.tools.call("provider:t3", name, {})["answer"], "allow")  # The overlay's scope scene.
        dock = self.store.get("hud.programs")
        rules = [{"who": "agent:beta", "what": "tool:scene_capture", "answer": "deny"},
                 {"who": "agent:gamma", "what": "tool:scene_capture", "answer": "ask"}]
        self.store.update("hud.programs", {"permissions": rules}, dock["revision"])
        self.grabs.clear()
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:beta", "scene_capture", {})
        self.assertEqual(e.exception.status, 403)
        asked = self.tools.call("agent:gamma", "scene_capture", {})
        self.assertEqual((asked["answer"], asked["node"]), ("ask", "hud.programs"))
        self.assertEqual(self.grabs, [])  # Neither took a picture or let any window in.
        self.assertEqual(set(self.win.aff.values()), {OUT})

        self.scene.host = None  # A service with no window host (--no-windows).
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:alpha", "scene_capture", {})
        self.assertEqual((e.exception.status, e.exception.detail), (501, self.scene.words("no_host")))


class WithheldTests(unittest.TestCase):
    """describe, every element's self-description for agents, never returns what REQ-0048 withholds."""

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-withheld-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.tmp = tmp
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.perms = perms = Permissions(self.store)
        services = Services(self.store)
        self.addCleanup(services.close)
        self.tools = Tools(self.store, perms, Behaviours(self.store, perms, framework_registry(System(), services)))

    def describe(self, node_id, caller="agent:alpha"):
        return json.dumps(self.tools.call(caller, "describe", {"node": node_id}))

    def test_a_buttons_tool_inputs_and_program_are_never_returned(self):
        program = self.store.get("hud.programs.t3code.press")["fields"]["inputs"]["program"]
        self.assertTrue(program.endswith(".exe"))
        reply = json.loads(self.describe("hud.programs.t3code"))
        self.assertEqual(reply["behaviour"], {"id": "hud.programs.t3code.press", "capability": "program.start"})
        for node_id in ("hud.programs.t3code", "hud.programs.t3code.press", "hud.programs"):
            text = self.describe(node_id)
            self.assertNotIn(json.dumps(program)[1:-1], text)
            self.assertNotIn('"inputs": {', text)  # No behaviour's inputs (a kind's own input list is "inputs": [).
        self.assertEqual(json.loads(self.describe("hud.programs.t3code.press"))["node"]["fields"],
                         {"capability": "program.start"})
        # A button that calls a service's tool: the tool, the service and its inputs are never returned either.
        self.store.create({"id": "hud.programs.call", "parent_id": "hud.programs", "kind": "button", "label": "Call",
                           "description": "Calls a tool.", "owner": "owner",
                           "fields": {"label": "Call", "behaviour": "hud.programs.call.run", "does": "Calls."},
                           "settings": {}, "permissions": []})
        self.store.create({"id": "hud.programs.call.run", "parent_id": "hud.programs.call", "kind": "behaviour",
                           "label": "Run", "description": "Runs it.", "owner": "owner",
                           "fields": {"capability": "tool.run",
                                      "inputs": {"service": "secret-service", "tool": "wipe_everything",
                                                 "inputs": {"path": "C:\\private"}}},
                           "settings": {}, "permissions": []})
        for node_id in ("hud.programs.call", "hud.programs.call.run"):
            text = self.describe(node_id)
            for withheld in ("wipe_everything", "secret-service", "private"):
                self.assertNotIn(withheld, text)

    def test_a_failed_press_never_returns_the_buttons_tool_service_or_inputs(self):
        """PR 284 review A: act's run_failed said the run's error whole, and tool.run's error names the service and
        the tool it was set with ("there is no service secret_service"), which describe withholds."""
        allow_at_defaults(self.store, "agent:alpha")  # The press goes ahead without an ask, to fail in its run.
        self.store.create({"id": "hud.programs.call", "parent_id": "hud.programs", "kind": "button", "label": "Call",
                           "description": "Calls a tool.", "owner": "owner",
                           "fields": {"label": "Call", "behaviour": "hud.programs.call.run", "does": "Calls."},
                           "settings": {}, "permissions": []})
        self.store.create({"id": "hud.programs.call.run", "parent_id": "hud.programs.call", "kind": "behaviour",
                           "label": "Run", "description": "Runs it.", "owner": "owner",
                           "fields": {"capability": "tool.run",
                                      "inputs": {"service": "secret_service", "tool": "wipe_everything",
                                                 "inputs": {"path": "C:\\private"}}},
                           "settings": {}, "permissions": []})
        with self.assertRaises(Refused) as e:
            self.tools.call("agent:alpha", "act", {"node": "hud.programs.call", "action": "press"})
        self.assertEqual(e.exception.code, "run_failed")
        for withheld in ("wipe_everything", "secret_service", "private"):
            self.assertNotIn(withheld, e.exception.detail)

    def test_a_failed_press_never_returns_a_value_its_check_quoted(self):
        """PR 284 review B: a record check quotes the value it refuses as Python writes it ('C:\\\\private' doubles the
        backslash, a number has no quotes, a bound value is not in the inputs as written), and act cut out only the
        strings as written, so setting.change's failed run handed them to the agent. PR 284 review A loop 3: cutting
        values out of the error still let a dict's keys through (the check quotes {'private_key': 1} whole), so the
        caller is now told fixed words and the error goes only to the button's owner, in its run event."""
        from synapse_hud.service.tools import RUN_FAILED
        allow_at_defaults(self.store, "agent:alpha")  # The press goes ahead without an ask, to fail in its run.
        for n, (value, withheld) in enumerate([("C:\\private\\notes", "private"), (4242, "4242"),
                                               ({"$setting": "voice_language"}, "en-gb"),
                                               ({"private_key": 1}, "private_key")]):
            self.store.create({"id": f"hud.programs.set{n}", "parent_id": "hud.programs", "kind": "button",
                               "label": "Set", "description": "Sets.", "owner": "owner",
                               "fields": {"label": "Set", "behaviour": f"hud.programs.set{n}.run", "does": "Sets."},
                               "settings": {}, "permissions": []})
            self.store.create({"id": f"hud.programs.set{n}.run", "parent_id": f"hud.programs.set{n}",
                               "kind": "behaviour", "label": "Run", "description": "Runs it.", "owner": "owner",
                               "fields": {"capability": "setting.change",
                                          "inputs": {"setting": "voice_on", "value": value}},
                               "settings": {}, "permissions": []})
            with self.assertRaises(Refused) as e:  # voice_on is on or off: the store refuses the value and quotes it.
                self.tools.call("agent:alpha", "act", {"node": f"hud.programs.set{n}", "action": "press"})
            self.assertEqual(e.exception.code, "run_failed")
            self.assertEqual(e.exception.detail, RUN_FAILED)
            self.assertNotIn(withheld, e.exception.detail)
            told = [ev for ev in self.tools.behaviours.events.read("owner")
                    if ev.get("element") == f"hud.programs.set{n}" and ev.get("state") == "failed"]
            self.assertIn("is not of type 'boolean'", told[-1]["error"])  # Its owner is still told why.

    def test_a_secret_is_never_returned(self):
        registry = Registry(self.store, secrets=Secrets(self.tmp / "secrets"))
        registry.apply("setting.linked_hosts", {"op": "add", "fields": {"name": "box", "ssh_target": "me@box",
                                                                        "agent_port": 8870}})
        registry.row_secret_set("setting.linked_hosts", "box", "token", "s3cret-token-text")
        self.assertTrue(registry.secrets.has(registry.row_secret_key("setting.linked_hosts", "box", "token")))
        for node_id in ("setting.linked_hosts", "store.settings", "config.linked_hosts"):
            self.assertNotIn("s3cret-token-text", self.describe(node_id))

    def test_a_camera_streams_address_is_never_returned(self):
        for node_id in ("hud.cameras", "hud.cameras.list", "template.camera_window"):
            text = self.describe(node_id, caller="owner" if node_id.startswith("template") else "agent:alpha")
            self.assertNotIn("/camera/", text)
            self.assertNotIn('"src"', text)


if __name__ == "__main__":
    unittest.main()
