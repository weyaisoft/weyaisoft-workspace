"""Issue 175: the waits that were constants in code are fields of screens_timing and lighting_timing, read from the
settings at each use, shipped as the old constants; a store from before them gains them at the next seed load.
The adb, OpenRGB and the keeper's pipe are stand-ins (the hardware boundary); the store and settings are real."""
import hashlib
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from synapse_hud.core.lighting import drivers, keeper
from synapse_hud.core.lighting import lights as L
from synapse_hud.core.screens import app as screen_app
from synapse_hud.core.store import SEED, Store
from synapse_hud.core.tree import Tree

KINDS = SEED / "kinds"
SHIPPED_LIGHTS = json.loads((KINDS / "light_list.json").read_text(encoding="utf-8"))["fields"]["default_settings"]
SHIPPED_SCREENS = json.loads((KINDS / "screen_list.json").read_text(encoding="utf-8"))["fields"]["default_settings"]
NEW_LIGHTS = {"openrgb_open_s": 60, "keeper_launch_s": 15, "keeper_gone_s": 10, "keeper_reply_s": 30}
NEW_SCREENS = {"app_retry_s": 60, "app_install_s": 120}


class Clock:
    """time.monotonic and time.sleep for a module: sleeping moves the clock, so a wait is measured, not waited."""

    def __init__(self):
        self.now = 0.0

    def monotonic(self):
        return self.now

    def sleep(self, s):
        self.now += s


class FakeAdb:
    def __init__(self, resolve="", install="Performing Streamed Install\nFailure [x]"):
        self.resolve, self.install, self.timeouts = resolve, install, []

    def shell(self, transport, *args):
        return self.resolve if args[:2] == ("cmd", "package") else ""

    def __call__(self, *args, timeout, both=False):
        self.timeouts.append(timeout)
        return self.install


class Tmp(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-timings-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)


class ScreenAppTests(Tmp):
    def setUp(self):
        super().setUp()
        (self.tmp / screen_app.APK).write_bytes(b"apk")
        (self.tmp / screen_app.INFO).write_text(json.dumps({
            "package": screen_app.APP, "port": 8850, "version_name": "1.0 x",
            "sha256": hashlib.sha256(b"apk").hexdigest()}), encoding="utf-8")

    def app(self, adb, **changed):
        timing = {**SHIPPED_SCREENS["screens_timing"], **changed}
        return screen_app.ScreenApp(adb, self.tmp, 8850, lambda: 1000.0, lambda: timing, emit=lambda e: None)

    def test_the_browser_check_is_asked_again_after_app_retry_s_shipped_as_60(self):
        for changed, wait in (({}, 60), ({"app_retry_s": 7}, 7)):
            with self.subTest(changed=changed):
                app = self.app(FakeAdb(resolve="garbled"), **changed)
                self.assertIsNone(app.kind("R3CT001", "R3CT001"))
                self.assertEqual(app.asked["R3CT001"], 1000.0 + wait)

    def test_a_failed_install_is_tried_again_after_app_retry_s_and_adb_gets_app_install_s(self):
        for changed, retry, install in (({}, 60, 120), ({"app_retry_s": 9, "app_install_s": 30}, 9, 30)):
            with self.subTest(changed=changed):
                adb = FakeAdb()
                app = self.app(adb, **changed)
                self.assertFalse(app.ready("R3CT001", "R3CT001"))
                self.assertEqual(app.retry["R3CT001"], 1000.0 + retry)
                self.assertEqual(adb.timeouts, [install])


class OpenRgbTests(Tmp):
    def open_wait(self, **changed):
        """How long OpenRGB's open waits for a server that never answers, in the clock's seconds."""
        timing = {**SHIPPED_LIGHTS["lighting_timing"], **changed}
        exe = self.tmp / "OpenRGB.exe"
        exe.write_bytes(b"x")
        clock, proc = Clock(), mock.MagicMock()
        proc.poll.return_value = None
        orgb = drivers.OpenRgb(str(exe), [], self.tmp / "cfg", 6744, 120, {}, "case", {}, lambda: timing,
                               popen=lambda *a, **k: proc, client=mock.Mock(side_effect=OSError),
                               job=lambda pid: None)
        with mock.patch.object(drivers, "time", clock), \
                mock.patch.object(drivers, "sha256", return_value=drivers.known_detectors()[0]), \
                mock.patch.object(drivers, "port_in_use", return_value=False), \
                mock.patch.object(drivers, "write_config"), mock.patch.object(drivers, "close_job"):
            with self.assertRaises(drivers.DriverError):
                orgb.open()
        return clock.now

    def test_the_server_gets_openrgb_open_s_shipped_as_60(self):
        self.assertAlmostEqual(self.open_wait(), 60, delta=0.5)
        self.assertAlmostEqual(self.open_wait(openrgb_open_s=8), 8, delta=0.5)


class KeeperTests(unittest.TestCase):
    def kept(self, **changed):
        timing = {**SHIPPED_LIGHTS["lighting_timing"], **changed}
        return keeper.KeptIcue(Path(tempfile.gettempdir()) / "hud-timings-keeper", {}, "case", lambda: timing,
                               launch=lambda folder: SimpleNamespace(poll=lambda: None))

    def waited(self, method, **changed):
        clock, kept = Clock(), self.kept(**changed)
        found = mock.Mock() if method == "_wait_gone" else None  # A keeper still there, or none answering.
        with mock.patch.object(keeper, "time", clock), mock.patch.object(kept, "connect", return_value=found):
            with self.assertRaises(drivers.DriverError):
                getattr(kept, method)()
        return clock.now

    def test_a_new_keeper_gets_keeper_launch_s_shipped_as_15(self):
        self.assertAlmostEqual(self.waited("_start"), 15, delta=0.3)
        self.assertAlmostEqual(self.waited("_start", keeper_launch_s=4), 4, delta=0.3)

    def test_an_old_keeper_gets_keeper_gone_s_shipped_as_10_to_end(self):
        self.assertAlmostEqual(self.waited("_wait_gone"), 10, delta=0.3)
        self.assertAlmostEqual(self.waited("_wait_gone", keeper_gone_s=3), 3, delta=0.3)

    def test_a_request_waits_keeper_reply_s_shipped_as_30_for_the_answer(self):
        for changed, wait in (({}, 30), ({"keeper_reply_s": 20}, 20)):
            with self.subTest(changed=changed):
                kept, conn = self.kept(**changed), mock.Mock()
                conn.poll.return_value = False
                with self.assertRaises(drivers.DriverError):
                    kept._ask_on(conn, {"op": "hello"})
                conn.poll.assert_called_once_with(wait)

    def test_the_keepers_own_waits_and_its_protocol_stay_as_an_older_hud_expects(self):
        self.assertEqual((keeper.GONE_WAIT_S, keeper.POLL_S), (10, 0.2))
        self.assertEqual(keeper.OPS["find"], {"types", "other"})  # Nothing new is sent: an old keeper answers as before.


class SettingsTests(Tmp):
    def setUp(self):
        super().setUp()
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)

    def seed_without_the_new_fields(self):
        """data/seed copied as it shipped before: the kinds without the fields this change adds."""
        seed = self.tmp / "old-seed"
        shutil.copytree(SEED, seed)
        for name, setting, fields in (("light_list", "lighting_timing", NEW_LIGHTS),
                                      ("screen_list", "screens_timing", NEW_SCREENS)):
            path = seed / "kinds" / f"{name}.json"
            rec = json.loads(path.read_text(encoding="utf-8"))
            for key in fields:
                del rec["fields"]["declares_settings"][setting]["properties"][key]
                del rec["fields"]["default_settings"][setting][key]
            path.write_text(json.dumps(rec), encoding="utf-8")
        return seed

    def values(self, node):
        return Tree(self.store).settings(node["id"])["values"]

    def screens(self):
        return sorted(self.store.nodes("screen_list"), key=lambda n: n["id"])[0]

    def test_the_shipped_fields_equal_the_old_constants(self):
        self.assertEqual({k: SHIPPED_LIGHTS["lighting_timing"][k] for k in NEW_LIGHTS}, NEW_LIGHTS)
        self.assertEqual({k: SHIPPED_SCREENS["screens_timing"][k] for k in NEW_SCREENS}, NEW_SCREENS)

    def test_a_store_from_before_gains_the_fields_and_keeps_his_changed_values(self):
        self.store.load_seed(self.seed_without_the_new_fields())
        lights, screens = L.holder(self.store), self.screens()
        self.assertNotIn("keeper_reply_s", self.values(lights)["lighting_timing"])
        self.store.update(lights["id"], {"settings": {**lights["settings"], "lighting_timing": {"find_s": 45}}},
                          lights["revision"])
        self.store.update(screens["id"], {"settings": {**screens["settings"], "screens_timing": {"polling_s": 9}}},
                          screens["revision"])
        self.store.load_seed(SEED)
        self.assertEqual(self.values(L.holder(self.store))["lighting_timing"],
                         {**SHIPPED_LIGHTS["lighting_timing"], "find_s": 45})
        self.assertEqual(self.values(self.screens())["screens_timing"],
                         {**SHIPPED_SCREENS["screens_timing"], "polling_s": 9})
        self.assertEqual(self.store.check(), [])

    def test_a_store_whose_owner_changed_the_kinds_default_gains_the_fields_too(self):
        self.store.load_seed(self.seed_without_the_new_fields())
        kind = self.store.get("kind.light_list")
        fields = json.loads(json.dumps(kind["fields"]))
        fields["default_settings"]["lighting_timing"]["find_s"] = 45
        self.store.update("kind.light_list", {"fields": fields}, kind["revision"])
        self.store.load_seed(SEED)
        timing = self.values(L.holder(self.store))["lighting_timing"]
        self.assertEqual((timing["find_s"], timing["keeper_reply_s"], timing["openrgb_open_s"]), (45, 30, 60))
        self.assertEqual(self.store.check(), [])

    def test_a_value_changed_in_data_reaches_the_routes_and_one_outside_its_bounds_is_refused(self):
        self.store.load_seed(SEED)
        lights = L.holder(self.store)
        self.store.update(lights["id"], {"settings": {**lights["settings"], "lighting_timing": {
            "keeper_reply_s": 20, "openrgb_open_s": 8}}}, lights["revision"])
        worker = L.Lights(self.store, self.tmp / "lighting")
        node, v, _ = worker._now()
        routes = worker._routes({**v, "lighting_openrgb": str(self.tmp / "OpenRGB.exe")}, lambda: False)
        self.assertEqual(routes["icue"].timing()["keeper_reply_s"], 20)
        self.assertEqual(routes["openrgb"].timing()["openrgb_open_s"], 8)
        lights = L.holder(self.store)
        with self.assertRaises(Exception) as e:
            self.store.update(lights["id"], {"settings": {**lights["settings"], "lighting_timing": {
                "keeper_reply_s": 14}}}, lights["revision"])
        self.assertIn("lighting_timing/keeper_reply_s", "; ".join(getattr(e.exception, "errors", [str(e.exception)])))


if __name__ == "__main__":
    unittest.main()
