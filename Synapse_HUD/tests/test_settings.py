"""The settings window (REQ-0030, REQ-0031), ported from Synapse_Overlay's cog (docs/reference/overlay-buttons/
settings.md): the registry's page and the owner's changes, what a change redraws, the window host's checks on his clicks,
the Settings key opening and closing the window, and settings_open. The VM-only fixtures (tests/vm_host/seed: a text
value, a list and a secret) are loaded with the shipped seed, as the VM loads them. The window itself is proven in the
Windows VM (docs/evidence/settings/README.md)."""
import shutil
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core import drawing
from synapse_hud.core.answers import Answers
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.settings import Registry, SettingsError
from synapse_hud.core.store import SEED, Store
from synapse_hud.service.tools import Refused, Tools

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "vm_host" / "seed"
SETTINGS_FIXTURES = ("kind.vmtest_settings", "settings.vmtest", "setting.vm_name", "setting.vm_routes",
                     "setting.vm_token")


class FakeSecrets:
    """DPAPI stands in (a boundary): only whether a secret is set is ever read."""

    def __init__(self):
        self.held = {}

    def set(self, key, text):
        self.held[key] = text

    def has(self, key):
        return key in self.held

    def delete(self, key):
        self.held.pop(key, None)


class SettingsWindow(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-settings-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        seed = tmp / "seed"
        shutil.copytree(SEED, seed)
        (seed / "vmtest").mkdir()
        for name in SETTINGS_FIXTURES:
            shutil.copy(FIXTURES / f"{name}.json", seed / "vmtest")
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed(seed)
        self.secrets = FakeSecrets()
        self.reg = Registry(self.store, self.secrets)

    def look(self):
        return self.reg.look()

    @staticmethod
    def group(page, group_id):
        return next(g for g in page["groups"] if g["id"] == group_id)

    def test_the_page_has_each_group_with_values_in_order_and_leaves_out_the_rest(self):
        """cog.py:219-239: a group with no rows is left out; rows in order; an object one row per field; a summary
        and a status chip for each group."""
        page = self.reg.page()
        self.assertEqual([g["id"] for g in page["groups"]],
                         ["settings.look", "settings.hotkeys", "settings.motion", "settings.spacing", "settings.sizes",
                          "settings.attention",
                          "settings.services", "settings.linked_hosts", "settings.monitor",
                          "settings.screens",  # The battery settings (issue 326).
                          "settings.cameras",
                          "settings.lighting",  # lighting_alerts (issue 326).
                          "settings.io", "settings.voice", "settings.vmtest"])
        self.assertEqual(page["warnings"], [])
        look = self.group(page, "settings.look")
        self.assertEqual([r["kind"] for r in look["rows"]], ["toggle", "slider", "choice", "choice", "toggle"])
        # Hide for full-screen video (overlay schema video-hide, Look x-order 7): on by default.
        self.assertEqual((look["rows"][4]["label"], look["rows"][4]["value"]), ("Hide for full-screen video", True))
        # Programs with no layout (overlay schema layout-fallback, Look x-order 6): Stay first, then every layout.
        fallback = look["rows"][3]
        self.assertEqual((fallback["label"], fallback["value"]), ("Programs with no layout", "_stay"))
        self.assertEqual([o["id"] for o in fallback["options"]],
                         ["_stay", "layout.desk", "layout.gaming", "layout.quiet", "layout.wide"])
        motion = self.group(page, "settings.motion")
        self.assertIn("choice", [r["kind"] for r in motion["rows"]])
        self.assertTrue(motion["summary"] and motion["status"], motion)
        test = self.group(page, "settings.vmtest")
        self.assertEqual([r["kind"] for r in test["rows"]], ["value", "list", "secret"])
        attention = self.group(page, "settings.attention")  # The bell's (feat/bell-mute), as the overlay's group.
        self.assertEqual([r["label"] for r in attention["rows"]],
                         ["Agents can bring up the bell", "Bell animation", "Sound", "Quiet hours", "Close FYIs after",
                          "Send to phone after", "Default expiry", "Media kept after an item closes",
                          "Answer from your phone",
                          "Send to phone through", "Hide the bell after", "Bring the bell back every"])
        self.assertEqual([r["label"] for r in self.group(page, "settings.voice")["rows"]][:5],  # REQ-0044's Voice page.
                         ["Speak", "Try it: Sentence", "Try it: Speaker", "Voice", "Language"])
        # Review L2: only Hotkeys has a Reset foot among the shipped groups, as the overlay's (REQ-0032); the VM's Test
        # group has one too.
        self.assertEqual([g["id"] for g in page["groups"] if "reset" in g], ["settings.hotkeys", "settings.vmtest"])
        self.assertIn("settings.vmtest", page["settings"])  # A group with a reset: its foot's button is drawn.

    def test_a_change_is_checked_and_stored_and_a_refusal_says_why(self):
        """cog.py:553-566, settings.py:2445-2504: a toggle, a choice, a number, an object's field and a text each
        stored on store.settings through the store's checks; a value outside its schema refused with its reason and
        nothing stored."""
        apply = self.reg.apply
        apply("setting.overlay_on", {"op": "set", "value": False})
        apply("setting.dock_shows", {"op": "set", "value": "icons"})
        apply("setting.menu_gap", {"op": "set", "value": 20})
        apply("setting.motion_menus", {"op": "set", "field": "duration_ms", "value": 300})
        apply("setting.vm_name", {"op": "set", "value": "Study"})
        look = self.look()
        self.assertEqual((look["overlay_on"], look["dock_shows"], look["menu_gap"], look["vm_name"]),
                         (False, "icons", 20, "Study"))
        self.assertEqual(look["motion_menus"], {"type": "glide", "direction": "auto", "duration_ms": 300,
                                                "easing": "smooth"})  # The other fields kept.
        with self.assertRaises(SettingsError) as said:
            apply("setting.menu_gap", {"op": "set", "value": 30})
        self.assertEqual(str(said.exception), "Menu gap: 30 is greater than the maximum of 24")
        with self.assertRaises(SettingsError) as said:
            apply("setting.vm_name", {"op": "set", "value": "Study!"})
        self.assertTrue(str(said.exception).startswith("Desk name: "), said.exception)
        with self.assertRaises(SettingsError):
            apply("setting.dock_shows", {"op": "set", "value": "words"})
        with self.assertRaises(SettingsError):  # Each op takes only its own keys (cog.py:55-59).
            apply("setting.menu_gap", {"op": "reset", "value": 4})
        with self.assertRaises(SettingsError):
            apply("store.settings", {"op": "set", "value": 1})
        look = self.look()
        self.assertEqual((look["menu_gap"], look["vm_name"], look["dock_shows"]), (20, "Study", "icons"))

    def test_reset_puts_a_setting_or_a_whole_group_back_to_its_defaults(self):
        self.reg.apply("setting.menu_gap", {"op": "set", "value": 20})
        self.reg.apply("setting.menu_padding", {"op": "set", "value": 12})
        self.reg.apply("setting.menu_gap", {"op": "reset"})
        self.assertEqual((self.look()["menu_gap"], self.look()["menu_padding"]), (10, 12))
        self.reg.apply("setting.menu_padding", {"op": "reset"})
        self.assertEqual((self.look()["menu_gap"], self.look()["menu_padding"]), (10, 6))
        self.assertNotIn("menu_padding", self.store.get("store.settings")["settings"])  # Cleared: the default applies.
        with self.assertRaises(SettingsError):  # Review L2: a shipped group has no Reset.
            self.reg.apply("settings.spacing", {"op": "reset"})
        self.reg.apply("setting.vm_name", {"op": "set", "value": "Study"})
        self.reg.apply("settings.vmtest", {"op": "reset"})  # A group whose record has a reset foot (the VM's Test).
        self.assertNotIn("vm_name", self.store.get("store.settings")["settings"])

    def test_list_rows_are_added_edited_and_removed_by_position_and_label(self):
        """settings.py:2581-2680, panel.html:2066-2155: edit and remove name the row by its place and the label it
        showed, so a window drawn before the list changed cannot change another row; two rows with one name are
        refused."""
        apply = self.reg.apply
        apply("setting.vm_routes", {"op": "add", "fields": {"name": "Home", "path": "C:/home", "on": True}})
        with self.assertRaises(SettingsError):  # An empty field is not stored, and the row needs its path.
            apply("setting.vm_routes", {"op": "add", "fields": {"name": "Work", "path": ""}})
        apply("setting.vm_routes", {"op": "add", "fields": {"name": "Work", "path": "W:/"}})
        self.assertEqual(self.look()["vm_routes"], [{"name": "Home", "path": "C:/home", "on": True},
                                                    {"name": "Work", "path": "W:/"}])
        with self.assertRaises(SettingsError) as said:
            apply("setting.vm_routes", {"op": "add", "fields": {"name": "Home", "path": "x"}})
        self.assertEqual(str(said.exception), "Routes: two rows are named Home")
        with self.assertRaises(SettingsError):
            apply("setting.vm_routes", {"op": "remove", "row": 0, "label": "Work"})
        apply("setting.vm_routes", {"op": "edit", "row": 1, "label": "Work", "fields": {"path": "D:/work"}})
        apply("setting.vm_routes", {"op": "remove", "row": 0, "label": "Home"})
        self.assertEqual(self.look()["vm_routes"], [{"name": "Work", "path": "D:/work"}])
        rows = self.group(self.reg.page(), "settings.vmtest")["rows"][1]["rows"]
        self.assertEqual([r["label"] for r in rows], ["Work"])

    def test_a_secret_is_only_set_or_not_set(self):
        """settings.py:1306-1359, 2506-2545: sealed, never shown; a multi-line secret is refused."""
        token = lambda: self.group(self.reg.page(), "settings.vmtest")["rows"][2]  # noqa: E731
        self.assertEqual(token()["set"], False)
        with self.assertRaises(SettingsError):
            self.reg.apply("setting.vm_token", {"op": "secret", "value": "two\nlines"})
        self.reg.apply("setting.vm_token", {"op": "secret", "value": "s3cret"})
        self.assertEqual((token()["kind"], token()["set"]), ("secret", True))
        self.assertNotIn("s3cret", repr(self.reg.page()))
        self.reg.apply("setting.vm_token", {"op": "clear"})
        self.assertEqual(token()["set"], False)

    def test_the_look_settings_reach_what_the_docks_draw_with(self):
        """cog.py:713-719, settings.py:1008-1013: the look settings redraw every dock; the text size and menu padding
        are drawn from them, and a refusal is said at the window's top."""
        before = drawing.model(self.store, "hud.control")
        self.reg.apply("setting.text_size", {"op": "set", "value": 150})
        self.reg.apply("setting.menu_padding", {"op": "set", "value": 12})
        after = drawing.model(self.store, "hud.control")
        size = lambda m: float(m["vars"]["--d-text"].removesuffix("px"))  # noqa: E731
        self.assertAlmostEqual(size(after), size(before) * 1.5)
        self.assertEqual(after["vars"]["--m-pad"], "12px")
        self.assertEqual(after["look"]["motion_menus"]["duration_ms"], 160)
        settings = drawing.model(self.store, "hud.settings", {"notice": {"text": "Menu gap: no", "n": 1}})
        self.assertEqual(settings["settings"]["warnings"], [{"kind": "refused", "reason": "Menu gap: no"}])
        self.assertEqual(settings["problems"], [])


class SettingsHost(unittest.TestCase):
    """The window host: only the owner's real click changes a value, only one the window drew, and the Settings key
    opens and closes the window (cog.py:528-552)."""

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-settings-host-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.perms = Permissions(self.store)
        services = Services(self.store)
        self.addCleanup(services.close)
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), services))
        self.answers = Answers(self.perms)
        self.tools = Tools(self.store, self.perms, self.hud, self.answers)

    def _host(self, now):
        from tests.test_host import AsksAndEdit
        host = AsksAndEdit._host(self, now, [500, 300, 386, 120])
        host.registry.secrets = FakeSecrets()
        return host

    @staticmethod
    def _window(node_id, **fields):
        from tests.test_host import AsksAndEdit
        return AsksAndEdit._window(ask=False, node_id=node_id, frame=None, model=None, shown_n=1, **fields)

    @staticmethod
    def _press(host, now, window, message, real=True):
        from tests.test_host import AsksAndEdit
        window.model = host.model_for(window)
        if real:
            AsksAndEdit._click(host, now, now[0] + 5, window)
        host.on_message(window, {"pointer": True, "x": 100, "y": 50, **message})

    def test_the_settings_key_opens_the_window_and_its_second_click_or_x_closes_it(self):
        now, logged = [100.0], []
        host = self._host(now)
        host.log = logged.append
        self.assertNotIn("hud.settings", host.wanted())  # Shut at start, as cog.open is after a restart.
        control = self._window("hud.control")
        self._press(host, now, control, {"type": "press", "node": "hud.control.settings"})
        self.assertIn("hud.settings", host.wanted(), logged)
        self._press(host, now, control, {"type": "press", "node": "hud.control.settings"})
        self.assertNotIn("hud.settings", host.wanted(), logged)
        self._press(host, now, control, {"type": "press", "node": "hud.control.settings"})
        self._press(host, now, self._window("hud.settings"),
                    {"type": "control", "node": "hud.settings", "control": "close"})
        self.assertNotIn("hud.settings", host.wanted(), logged)

    def test_only_owner_real_click_on_a_row_the_window_drew_changes_a_value(self):
        now, logged = [100.0], []
        host = self._host(now)
        host.log = logged.append
        self.hud.view.open("hud.settings", beside="hud.control.settings")
        window = self._window("hud.settings")
        gap = lambda: host.registry.look()["menu_gap"]  # noqa: E731
        change = {"type": "setting", "node": "hud.settings.view", "setting": "setting.menu_gap", "op": "set"}
        self._press(host, now, window, {**change, "value": 16}, real=False)
        self.assertEqual(gap(), 10, logged)  # A script's click, or a key: nothing.
        self._press(host, now, window, {**change, "setting": "setting.nothing", "value": 16})
        self.assertEqual(gap(), 10)
        self._press(host, now, window, {**change, "value": 16})
        self.assertEqual(gap(), 16, logged)
        self._press(host, now, window, {**change, "value": 40})
        self.assertEqual(gap(), 16)
        said = host.model_for(window)["settings"]["warnings"]
        self.assertEqual(said, [{"kind": "refused", "reason": "Menu gap: 40 is greater than the maximum of 24"}])
        self._press(host, now, window, {**change, "op": "reset"})
        self.assertEqual((gap(), host.model_for(window)["settings"]["warnings"]), (10, []))

    def test_clear_the_feed_empties_both_streams_whoever_posted_only_on_owner_real_click(self):
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.core.feed import Feed
        from synapse_hud.host import win32
        from synapse_hud.host.host import Host
        feed = Feed(self.store)
        settings = self.store.get("store.settings")
        self.store.update(settings["id"], {"settings": {"io_grants": [
            {"principal": "agent:alpha", "input_post": True, "output_post": True},
            {"principal": "agent:beta", "input_post": True, "output_post": True}]}}, settings["revision"])
        for n, caller in enumerate(["agent:alpha", "agent:beta", "agent:beta"]):
            got = feed.post("input", caller, {"kind": "question", "text": f"Q{n}?", "conversation": f"c{n}",
                                              "client_id": f"q{n}"})
            if n < 2:
                feed.post("output", caller, {"kind": "answer", "text": f"A{n}.", "conversation": f"c{n}",
                                             "in_reply_to": got["id"]})
        now, logged = [100.0], []
        screens = SimpleNamespace(listeners=[], feed=feed, lines=lambda node: [])
        host = Host(self.store, self.perms, self.hud, self.answers, clock=lambda: now[0], screens=screens)
        host.clicks = win32.Clicks(clock=lambda: now[0], ticks=lambda: round(now[0] * 1000))
        for target, value in (("rect", lambda hwnd: [500, 300, 386, 120]), ("scale", lambda hwnd: 1.0),
                              ("root", lambda hwnd: hwnd)):
            patcher = mock.patch(f"synapse_hud.host.host.win32.{target}", side_effect=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch("synapse_hud.host.host.CATCH_UP_S", 0)
        patcher.start()
        self.addCleanup(patcher.stop)
        host.log = logged.append
        self.hud.view.open("hud.settings", beside="hud.control.settings")
        window = self._window("hud.settings")
        row = lambda: host.registry.rows(self.store.get("setting.io_clear"))[0]["items"][0]  # noqa: E731
        self.assertEqual((row()["text"], [a["id"] for a in row()["acts"]], row()["acts"][0]["sure"]),
                         ("3 questions · 2 answers", ["clear"], True))
        line = row()
        clear = {"type": "setting", "node": "hud.settings.view", "setting": "setting.io_clear", "op": "run",
                 "act": "clear", "row": 0, "label": line["label"], "text": line["text"], "key": "all",
                 "seen": line["seen"]}
        self._press(host, now, window, clear, real=False)
        self.assertEqual(feed.held(), {"input": 3, "output": 2}, logged)  # A script's click: nothing.
        self._press(host, now, window, {**clear, "act": "delete"})
        self.assertEqual(feed.held(), {"input": 3, "output": 2})  # Only Clear clears.
        feed.post("input", "agent:alpha", {"kind": "question", "text": "Q3?", "conversation": "c3", "client_id": "q3"})
        self._press(host, now, window, clear)  # A question came after he saw the count: not cleared.
        self.assertEqual(feed.held(), {"input": 4, "output": 2}, logged)
        self.assertNotEqual(row()["seen"], clear["seen"])
        clear = {**clear, "text": row()["text"], "seen": row()["seen"]}
        host.dirty.clear()
        self._press(host, now, window, clear)
        self.assertEqual(feed.held(), {"input": 0, "output": 0}, logged)
        self.assertTrue(host.dirty.is_set())  # The row is drawn again with the empty count.
        self.assertEqual(row(), {"label": "Questions and answers", "text": "0 questions · 0 answers", "key": "all"})
        self.assertEqual([p["entries"] for p in feed.screen("Fire HD 10", "tablet")["panes"]], [[], []])
        host.dirty.clear()
        self.assertEqual(feed.post("input", "agent:beta", {"kind": "question", "text": "Again?", "conversation": "c2",
                                                           "client_id": "q2"})["seq"], 5)  # Its client_id is free.
        self.assertTrue(host.dirty.is_set())  # A post redraws the count.

    def test_the_pc_feed_panel_opens_on_a_pc_entry_and_the_feeds_settings_rows_are_live(self):
        """Issue 344: an entry routed to pc opens the PC's feed panel, whose rows the window host hands its page as
        view values; Settings' Built-in layouts and views and Screen layouts are drawn by the Feed's own pages."""
        from types import SimpleNamespace

        from synapse_hud.core.feed import Feed
        from synapse_hud.host.host import Host
        feed = Feed(self.store)
        settings = self.store.get("store.settings")
        self.store.update(settings["id"], {"settings": {
            "io_grants": [{"principal": "agent:alpha", "output_post": True}],
            "io_routes": [{"name": "PC", "stream": "output", "target": "pc"}]}}, settings["revision"])
        screens = SimpleNamespace(listeners=[], feed=feed, lines=lambda node: [], rows=lambda: [])
        host = Host(self.store, self.perms, self.hud, self.answers, clock=lambda: 100.0, screens=screens)
        self.assertFalse(self.hud.view.is_open("hud.feed"))
        self.assertNotIn("hud.feed.view", host.current_view()["values"])
        feed.post("output", "agent:alpha", {"kind": "answer", "text": "Forty-two."})
        self.assertTrue(self.hud.view.is_open("hud.feed"))
        rows = host.current_view()["values"]["hud.feed.view"]["panes"][1]["rows"]
        self.assertEqual([r["label"] for r in rows], ["Forty-two."])
        layouts = host.registry.rows(self.store.get("setting.io_shipped_layouts"))
        self.assertIn("Questions | Answers", [i["label"] for r in layouts for i in r.get("items", [])])
        screen_rows = host.registry.rows(self.store.get("setting.io_screen_layouts"))
        self.assertTrue(screen_rows[0]["status"]["text"].startswith("No screens yet"))

    def test_the_window_opens_under_the_control_dock_wherever_it_is_and_above_it_in_a_bottom_corner(self):
        """Synapse_Overlay cog.py:9-14: Settings opens below the control dock, above it in a bottom corner, lined up
        with its corner's edge. The HUD's sat at a fixed top_right -16,68, under Control only where Control shipped:
        the owner moved Control to top_right -662,0, so it opened at the screen's right edge. Moved by the owner, it leaves
        Control and keeps his place."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import place
        from tests.test_host import MONITORS
        host = self._host([100.0])
        work, size = MONITORS[1]["work"], [600, 400]  # 1280 x 760 at 100%.
        host.windows["hud.control"] = SimpleNamespace(seen=None)

        def opened_with_control_at(placement):
            if placement is not None:
                host.set_setting("hud.control", "placement", placement)
            values = self.hud.tree.settings("hud.control")["values"]
            control = place.inside(place.dock_rect(values["placement"], work, [386, 44], grid=values["grid"]), work)
            host.windows["hud.control"].seen = control
            window = SimpleNamespace(hwnd=1, dragging=False, node_id="hud.settings", ratio_off=None, frame=None,
                                     dock=None, seen=None, want=True, visible=True, shown_before=True,
                                     follow_scale=lambda s: None)
            with mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                    mock.patch.object(host, "present"), mock.patch.object(host, "model_for"), \
                    mock.patch.object(host, "fit_beside"):
                host.fit(window, {"x": 0, "y": 0, "width": 1, "height": 1, "frame": None, "dock_width": size[0],
                                  "dock_height": size[1]})
            return control, window.seen

        control, window = opened_with_control_at(None)  # Where Control ships: the grid's top-right cell.
        self.assertEqual(control, [882, 12, 386, 44])
        self.assertEqual(window, [882 + 386 - 600, 12 + 44 + 8, 600, 400])  # Under it, right edges lined up.
        control, window = opened_with_control_at({"anchor": "top_right", "offset_x": -662, "offset_y": 0})
        self.assertEqual(control, [232, 0, 386, 44])  # the owner's place for Control.
        self.assertEqual(window, [232 + 386 - 600, 44 + 8, 600, 400])
        control, window = opened_with_control_at({"anchor": "bottom_left", "offset_x": 40, "offset_y": -20})
        self.assertEqual(control, [40, 696, 386, 44])
        self.assertEqual(window, [40, 696 - 8 - 400, 600, 400])  # Above it, left edges lined up.
        # the owner moves the window: it leaves Control, kept where he let it go.
        dropped = place.dropped(self.hud.tree.settings("hud.settings")["values"]["placement"], window, 100, 50, work,
                                1.0, 3)
        self.assertIsNone(dropped["beside"])
        self.assertEqual(place.inside(place.dock_rect(dropped, work, size, beside=control), work),
                         [140, 338, 600, 400])

    def test_the_settings_window_moves_out_of_edit_mode_and_other_docks_do_not(self):
        """Review L1: Synapse_Overlay's settings window moves by its title bar any time; the HUD's moved only in edit
        mode. Now its record's frame.moves_any_time says so; a dock without it still moves only in edit mode."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        from tests.test_host import MONITORS
        now = [100.0]
        host = self._host(now)
        self.assertFalse(self.hud.view.edit)
        moved = {}
        for dock_id in ("hud.settings", "hud.programs"):
            host.clicks = win32.Clicks(clock=lambda: now[0])
            cursor = [600]
            host.clicks.record(False, cursor[0], 320, ["down"])  # His press on the title bar.
            steps = [20, 10]

            def button_down():
                if not steps:
                    host.clicks.record(False, cursor[0], 320, ["up"])
                    return False
                host.clicks.record(False, cursor[0], 320)
                cursor[0] += steps.pop(0)
                return True

            window = SimpleNamespace(ask=False, node_id=dock_id, hwnd=1, dock=[500, 300, 300, 120], closed=False,
                                     dragging=False, drawn=None)
            written = []
            with mock.patch.object(host_module.win32, "primary_button_down", side_effect=button_down), \
                    mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                    mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0), \
                    mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
                host.drag(window, "move")
            moved[dock_id] = [w[:2] for w in written]
            if written:  # Moved by the owner, Settings leaves Control: its place is now its own.
                self.assertIsNone(written[0][2]["beside"])
        self.assertEqual(moved, {"hud.settings": [("hud.settings", "placement")], "hud.programs": []})

    def test_overlay_off_keeps_only_the_control_dock_and_settings(self):
        """layout.py:29 KEEP_ON: with Overlay on off, every part but the control dock and Settings is held hidden."""
        host = self._host([100.0])
        self.hud.view.open("hud.settings", beside="hud.control.settings")
        host.registry.apply("setting.overlay_on", {"op": "set", "value": False})
        self.assertEqual(sorted(host.wanted()), ["hud.control", "hud.settings"])
        host.registry.apply("setting.overlay_on", {"op": "set", "value": True})
        self.assertIn("hud.notifications", host.wanted())

    def test_settings_open_opens_the_window_at_a_group_and_changes_nothing(self):
        """REQ-0031, Synapse_Overlay agent_tools.py:182-186 and cog.py:689-698: an agent opens Settings with a group
        shown; nothing is stored."""
        before = self.store.get("store.settings")["revision"]
        with self.assertRaises(Refused):
            self.tools.call("agent:alpha", "settings_open", {"group": "nothing"})
        got = self.tools.call("agent:alpha", "settings_open", {"group": "motion"})
        if got["answer"] == "ask":
            ask = self.perms.pending()[got["ask_id"]]
            self.answers.give(ask, got["ask_id"], self.perms.approve(got["ask_id"], by="owner"))
            grant = self.tools.call("agent:alpha", "answer", {"ask_id": got["ask_id"]})["grant"]
            got = self.tools.call("agent:alpha", "settings_open", {"group": "motion", "grant": grant})
        self.assertEqual(got, {"answer": "allow", "node": "hud.settings", "done": "open"})
        host = self._host([100.0])
        self.assertIn("hud.settings", host.wanted())
        self.assertEqual(host.model_for(self._window("hud.settings"))["view"]["focus"]["group"], "settings.motion")
        self.assertEqual(self.store.get("store.settings")["revision"], before)


class SettingsGet(unittest.TestCase):
    """settings_get (REQ-0030, REQ-0032, docs/reference/overlay-buttons/settings-get.md, Synapse_Overlay settings.py
    Values.get): chosen keys or every setting with the version, never a secret, a wait for a newer version, and the
    describe permission on each node read. The shipped seed with the VM fixtures (a list and a secret)."""

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-settings-get-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        seed = tmp / "seed"
        shutil.copytree(SEED, seed)
        (seed / "vmtest").mkdir()
        for name in SETTINGS_FIXTURES:
            shutil.copy(FIXTURES / f"{name}.json", seed / "vmtest")
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed(seed)
        self.perms = Permissions(self.store)
        services = Services(self.store)
        self.addCleanup(services.close)
        self.answers = Answers(self.perms)
        self.tools = Tools(self.store, self.perms, Behaviours(self.store, self.perms,
                                                              framework_registry(System(), services)), self.answers)
        self.secrets = FakeSecrets()
        self.reg = Registry(self.store, self.secrets)  # the owner's clicks in the window.

    def get(self, caller="agent:alpha", **args):
        return self.tools.call(caller, "settings_get", args)

    def tighten(self, node_id, rule):
        node = self.store.get(node_id)
        self.store.update(node_id, {"permissions": [*node["permissions"], rule]}, node["revision"])

    def test_settings_get_answers_chosen_keys_or_every_setting_with_the_version(self):
        """settings.py:2336-2356: {version, values} for keys, or every setting but the secrets in registry order; the
        live settings (the modes' state, which is mode_active's) are left out too (core/settings.py readable)."""
        got = self.get(keys=["voice_on", "text_size", "vm_routes"])
        self.assertEqual(got["answer"], "allow")
        self.assertEqual(list(got["values"]), ["voice_on", "text_size", "vm_routes"])
        self.assertEqual(got["values"]["voice_on"], self.reg.value(self.store.get("setting.voice_on")))
        every = self.get()
        self.assertEqual(every["version"], got["version"])
        expected = [s["id"].removeprefix("setting.") for g in self.reg.groups() for s in self.reg.entries(g["id"])
                    if not s["fields"].get("secret") and "live" not in s["fields"]]
        self.assertEqual(list(every["values"]), expected)
        self.assertIn("services", every["values"])
        self.assertNotIn("modes", every["values"])
        self.assertNotIn("vm_token", every["values"])
        self.reg.apply("setting.voice_on", {"op": "set", "value": not got["values"]["voice_on"]})
        changed = self.get(keys=["voice_on"])
        self.assertEqual((changed["version"], changed["values"]["voice_on"]),
                         (got["version"] + 1, not got["values"]["voice_on"]))
        again = Tools(self.store, self.perms, self.tools.behaviours, self.answers)  # Kept in the database.
        self.assertEqual(again.call("agent:alpha", "settings_get", {"keys": ["voice_on"]})["version"],
                         changed["version"])

    def test_settings_get_refuses_an_unknown_key(self):
        """settings.py:2311-2314: no setting <key>; a key outside the schema's pattern is refused before anything."""
        with self.assertRaises(Refused) as caught:
            self.get(keys=["voice_on", "no_such_setting"])
        self.assertEqual((caught.exception.status, caught.exception.code), (404, "not_found"))
        self.assertIn("no_such_setting", caught.exception.detail)
        for keys in (["Voice-On"], [], ["voice_on", "voice_on"]):
            with self.assertRaises(Refused) as caught:
                self.get(keys=keys)
            self.assertEqual(caught.exception.code, "bad_args")

    def test_settings_get_never_returns_a_secret(self):
        """settings.py:60-75, 2336-2356: a secret setting is refused by name and left out of every setting; a list
        row's secret field and where it is sealed are never in its row."""
        import uuid
        sealed = {name: f"{name}-{uuid.uuid4().hex}" for name in ("vm", "host", "service")}  # Made here, never kept.
        self.reg.apply("setting.vm_token", {"op": "secret", "value": sealed["vm"]})
        host = {"name": "ubuntu", "ssh_target": "me@ubuntu", "agent_port": 8765}
        self.reg.apply("setting.linked_hosts", {"op": "add", "fields": {**host, "token": sealed["host"]}})
        service = {"name": "probe", "manual_url": "http://127.0.0.1:9/utcp", "token_variable": "PROBE_TOKEN"}
        self.reg.apply("setting.services", {"op": "add", "fields": {**service, "token": sealed["service"]}})
        self.assertIsNotNone(next(s for s in self.store.nodes("service")
                                  if s["fields"]["name"] == "probe")["fields"].get("token_secret"))
        self.assertEqual(set(self.secrets.held.values()), set(sealed.values()))
        with self.assertRaises(Refused) as caught:
            self.get(keys=["vm_token"])
        self.assertEqual((caught.exception.status, caught.exception.code), (403, "secret"))
        for caller in ("agent:alpha", "owner"):
            got = self.get(caller)
            self.assertNotIn("vm_token", got["values"])
            self.assertEqual([r["name"] for r in got["values"]["linked_hosts"]], ["ubuntu"])
            self.assertNotIn("token", got["values"]["linked_hosts"][0])
            probe = next(r for r in got["values"]["services"] if r["name"] == "probe")
            self.assertFalse({"token", "token_secret"} & set(probe))
            for text in sealed.values():
                self.assertNotIn(text, repr(got))

    def test_settings_get_waits_for_a_newer_version_and_answers_when_one_comes(self):
        """settings.py:2341-2348: with after_version it waits until the version passes it."""
        import threading
        import time
        start = self.get(keys=["voice_on"])
        before = start["values"]["voice_on"]
        changer = threading.Timer(0.3, lambda: self.reg.apply("setting.voice_on", {"op": "set", "value": not before}))
        self.addCleanup(changer.cancel)
        began = time.monotonic()
        changer.start()
        got = self.get(keys=["voice_on"], after_version=start["version"], timeout_s=20)
        took = time.monotonic() - began
        self.assertEqual((got["version"], got["values"]["voice_on"]), (start["version"] + 1, not before))
        self.assertTrue(0.25 <= took < 5, took)

    def test_settings_get_answers_what_is_there_when_the_wait_runs_out(self):
        """settings.py:2341-2348: past timeout_s it answers with the version as it is; a store write that changes no
        setting raises no version."""
        import time
        start = self.get(keys=["voice_on"])
        tool = self.store.get("tool.describe")
        self.store.update("tool.describe", {"description": tool["description"] + " "}, tool["revision"])
        began = time.monotonic()
        got = self.get(keys=["voice_on"], after_version=start["version"], timeout_s=0.5)
        took = time.monotonic() - began
        self.assertEqual(got, start)
        self.assertTrue(0.45 <= took < 5, took)

    def test_settings_get_refuses_when_a_deny_comes_while_it_waits(self):
        """A deny the owner sets on store.settings while a call waits for a newer version holds when the version passes
        (review A of PR 263: the values came back under the check made before the wait)."""
        import threading
        start = self.get("agent:beta", keys=["voice_on"])

        def deny_then_click():
            self.tighten("store.settings", {"who": "agent:beta", "what": "tool:describe", "answer": "deny"})
            self.reg.apply("setting.voice_on", {"op": "set", "value": not start["values"]["voice_on"]})

        changer = threading.Timer(0.3, deny_then_click)
        self.addCleanup(changer.cancel)
        changer.start()
        with self.assertRaises(Refused) as caught:
            self.get("agent:beta", keys=["voice_on"], after_version=start["version"], timeout_s=20)
        self.assertEqual((caught.exception.status, caught.exception.code), (403, "denied"))

    def test_settings_get_asks_when_an_ask_comes_while_it_waits(self):
        """An ask the owner sets on store.settings while a call waits holds as a deny does: the values wait for his
        Approve (review B of PR 263: the re-check after the wait let an ask through unapproved)."""
        import threading
        start = self.get("agent:beta", keys=["voice_on"])

        def ask_then_click():
            self.tighten("store.settings", {"who": "agent:beta", "what": "tool:describe", "answer": "ask"})
            self.reg.apply("setting.voice_on", {"op": "set", "value": not start["values"]["voice_on"]})

        changer = threading.Timer(0.3, ask_then_click)
        self.addCleanup(changer.cancel)
        changer.start()
        asked = self.get("agent:beta", keys=["voice_on"], after_version=start["version"], timeout_s=20)
        self.assertEqual((asked["answer"], set(asked) & {"values", "version"}), ("ask", set()))
        self.assertEqual(self.perms.pending()[asked["ask_id"]]["node_id"], "store.settings")

    def test_settings_get_checks_the_node_a_setting_reads_from_after_it_waits(self):
        """A setting moved while a call waits to a node the caller is denied is checked on that node, not the one it
        sat on before the wait (review A loop 3 of PR 263, issue 277 item 10: its value came back unchecked)."""
        import threading
        self.tighten("hud.monitor", {"who": "agent:beta", "what": "tool:describe", "answer": "deny"})
        start = self.get("agent:beta", keys=["voice_on"])

        def move_voice_on():
            node = self.store.get("setting.voice_on")
            moved = self.store.get("setting.monitor_panel_monitor")["fields"]
            self.store.update("setting.voice_on", {"fields": moved}, node["revision"])

        changer = threading.Timer(0.3, move_voice_on)
        self.addCleanup(changer.cancel)
        changer.start()
        with self.assertRaises(Refused) as caught:
            self.get("agent:beta", keys=["voice_on"], after_version=start["version"], timeout_s=20)
        self.assertEqual((caught.exception.status, caught.exception.code), (403, "denied"))
        self.assertIn("hud.monitor", str(caught.exception))

    def test_settings_get_hides_a_setting_moved_into_a_sealed_store_while_it_waits(self):
        """A setting moved while a call waits to a node inside a sealed store (hud.ask in store.surfaces) is no setting
        to the caller, and nothing of that node comes back (review B loop 4 of PR 263, issue 277 item 10)."""
        import threading
        start = self.get("agent:beta", keys=["voice_on"])

        def move_voice_on():
            node = self.store.get("setting.voice_on")
            sealed = {**node["fields"], "target": "hud.ask", "path": "placement.anchor"}
            self.store.update("setting.voice_on", {"fields": sealed}, node["revision"])

        changer = threading.Timer(0.3, move_voice_on)
        self.addCleanup(changer.cancel)
        changer.start()
        with self.assertRaises(Refused) as caught:
            self.get("agent:beta", keys=["voice_on"], after_version=start["version"], timeout_s=20)
        self.assertEqual((caught.exception.status, caught.exception.code, caught.exception.detail),
                         (404, "not_found", "no setting voice_on"))

    def test_settings_get_is_checked_as_describe_on_each_node_it_reads(self):
        """The permission engine in place of the overlay's settings scope: tool:describe on store.settings, the
        setting and the node its value sits on, strictest wins; an ask reads nothing until the owner's grant."""
        self.tighten("hud.monitor", {"who": "agent:beta", "what": "tool:describe", "answer": "deny"})
        self.assertEqual(self.get("agent:beta", keys=["voice_on"])["answer"], "allow")
        for args in ({"keys": ["monitor_panel_monitor"]}, {}):
            with self.assertRaises(Refused) as caught:
                self.get("agent:beta", **args)
            self.assertEqual((caught.exception.status, caught.exception.code), (403, "denied"))
        self.tighten("store.settings", {"who": "agent:gamma", "what": "tool:describe", "answer": "ask"})
        grant = None
        for want in ("store.settings", "setting.voice_on"):  # The ask carries down: each node its own (issue 280).
            asked = self.get("agent:gamma", keys=["voice_on"], **({"grant": grant} if grant else {}))
            self.assertEqual((asked["answer"], set(asked) & {"values", "version"}), ("ask", set()))
            ask = self.perms.pending()[asked["ask_id"]]
            self.assertEqual(ask["node_id"], want)
            self.answers.give(ask, asked["ask_id"], self.perms.approve(asked["ask_id"], by="owner"))
            grant = self.tools.call("agent:gamma", "answer", {"ask_id": asked["ask_id"]})["grant"]
        got = self.get("agent:gamma", keys=["voice_on"], grant=grant)
        self.assertEqual((got["answer"], list(got["values"])), ("allow", ["voice_on"]))

    def test_settings_get_one_approve_covers_only_the_node_owner_was_asked_about(self):
        """Issue 280's example: asks on store.settings and on setting.voice_on. The Approve of the ask naming
        store.settings reads nothing; setting.voice_on gets its own ask, and the values come only after both."""
        for node_id in ("store.settings", "setting.voice_on"):
            self.tighten(node_id, {"who": "agent:gamma", "what": "tool:describe", "answer": "ask"})
        grant, seen = None, []
        for _ in range(2):
            asked = self.get("agent:gamma", keys=["voice_on"], **({"grant": grant} if grant else {}))
            self.assertEqual((asked["answer"], set(asked) & {"values", "version"}), ("ask", set()), seen)
            seen.append(self.perms.pending()[asked["ask_id"]]["node_id"])  # What the trusted surface shows.
            grant = self.perms.approve(asked["ask_id"], by="owner")
        self.assertEqual(seen, ["store.settings", "setting.voice_on"])
        got = self.get("agent:gamma", keys=["voice_on"], grant=grant)
        self.assertEqual((got["answer"], list(got["values"])), ("allow", ["voice_on"]))



class SettingsPage(unittest.TestCase):
    """hud.js under Node with a stand-in DOM (tests/test_host.py's harness): what the page says to the host."""

    def _page(self, body):
        from tests.test_host import AsksAndEdit
        return AsksAndEdit._page(self, body)

    def test_a_settings_slider_says_its_value_once_on_release_and_its_click_says_nothing(self):
        """VM run 1: a drag on Dock opacity sent the value on release and then a second setting message, with no
        value, from the click that follows the release (the range carries data-sop)."""
        out = self._page("""
const view = {dataset: {node: "hud.settings.view"}};
const range = {dataset: {sslider: "1", sop: "set", setting: "setting.dock_opacity"}, value: "25",
  matches: (s) => s === "input[type=range]", parentNode: {querySelector: () => null},
  closest: (s) => s === "[data-node]" ? view : s.indexOf("[data-sop]") >= 0 ? range : null};
docHandlers.pointerup({isTrusted: true, pointerType: "mouse", clientX: 40, clientY: 60, timeStamp: 1000});
handlers.change({target: range, isTrusted: true, timeStamp: 1010});
handlers.click({target: range, isTrusted: true, detail: 1, clientX: 40, clientY: 60});
console.log(JSON.stringify(posts.filter((p) => p.type === "setting")));
""")
        self.assertEqual(out, [{"type": "setting", "node": "hud.settings.view", "setting": "setting.dock_opacity",
                                "op": "set", "value": 25, "pointer": True, "x": 40, "y": 60}])

    def test_the_title_bar_drags_out_of_edit_mode_only_where_the_dock_moves_any_time(self):
        """Review L1: out of edit mode a press on the settings window's title bar starts a move (its record's
        frame.moves_any_time), not one on its Find field; another dock's title bar starts nothing."""
        out = self._page("""
const bar = (input) => ({closest: (s) => s === ".tbar" ? {} : (input && s.indexOf("input") >= 0) ? {} : null});
const down = (input) => docHandlers.pointerdown({button: 0, isTrusted: true, pointerType: "mouse", clientX: 5, clientY: 5,
  target: bar(input)});
const drags = [];
for (const any of [true, false]) {
  window.synapseHud.draw({root: "d", nodes: {d: {settings: {frame: {moves_any_time: any}}}}, view: {edit: false},
                          styles: {}, menus: {}}, 1);
  posts.length = 0; down(false); down(true);
  drags.push(posts.filter((p) => p.type === "drag").map((p) => p.what));
}
console.log(JSON.stringify(drags));
""")
        self.assertEqual(out, [["move"], []])

    def test_a_scrolled_panel_keeps_its_scroll_when_the_page_draws_again(self):
        """VM final/screens: a switch saved low down the scrolled Screens panel drew the page again and the panel went
        back to its top, so a second click at the same spot hit another switch. Every panel drew that way."""
        out = self._page("""
const panel = {dataset: {node: "hud.screens.list"}};
const list = (top) => ({className: "row", scrollTop: top, scrollLeft: 0, closest: () => panel});
let shown = [list(0)];
hud.querySelectorAll = () => shown;
SynapseDraw.draw = (c, m) => { shown = [list(0)]; return {root: el()}; };  // Drawing makes new elements, unscrolled.
const model = {view: {}, styles: {}, menus: {}};
window.synapseHud.draw(model, 1);
shown[0].scrollTop = 180;  // the owner scrolls the panel down.
window.synapseHud.draw(Object.assign({}, model, {view: {edit: false}}), 2);  // A saved switch draws again.
console.log(JSON.stringify(shown[0].scrollTop));
""")
        self.assertEqual(out, 180)

    def test_a_tooltip_goes_when_the_pointer_leaves_its_key_for_the_tooltip(self):
        """VM run 1: the Settings key's tooltip lay over the settings window's x and stayed while the pointer was on
        it (it went only when the pointer left the whole dock), so a click there missed the x."""
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = ROOT / "synapse_hud" / "pages" / "hud.js"
        script = """
const handlers = {}, timers = new Map(), tips = []; let ids = 0;
const el = () => ({style: {setProperty() {}, removeProperty() {}},
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener: (t, f) => { handlers[t] = f; }});
hud.querySelectorAll = hud.querySelectorAll || (() => []);
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}, pywebview: {api: {page_message: (m) => { if (m.type === "tip") tips.push(m.node); }}}};
globalThis.setTimeout = (f) => { timers.set(++ids, f); return ids; };
globalThis.clearTimeout = (id) => timers.delete(id);
globalThis.SynapseDraw = {draw: () => ({root: el()}), motionMs: () => 0};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
const run = () => { const due = [...timers.values()]; timers.clear(); due.forEach((f) => f()); };
window.synapseHud.draw({view: {}, styles: {button: {options: {tooltip_delay_ms: 450}}}, menus: {}}, 1);
const key = {closest: (s) => s === ".key" ? {dataset: {node: "hud.control.settings"}} : null};
handlers.pointerover({target: key, screenX: 100, screenY: 20}); run();
// The tooltip grew the window, which moved the dock under the still pointer: events at the same screen point are not
// the pointer moving, so the tooltip stays (the owner, 16 November 2026: tooltips went and came back over and over).
handlers.pointerover({target: {closest: () => null}, screenX: 100, screenY: 20}); run();
handlers.pointerleave({screenX: 100, screenY: 20}); run();
const still = tips.slice();
handlers.pointerover({target: {closest: () => null}, screenX: 100, screenY: 40}); run();  // Onto the tooltip itself.
console.log(JSON.stringify([still, tips]));
"""
        out = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.stdout.strip(), '[["hud.control.settings"],["hud.control.settings",null]]', out.stderr)


if __name__ == "__main__":
    unittest.main()
