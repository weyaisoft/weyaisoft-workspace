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
                         ["settings.look", "settings.motion", "settings.spacing", "settings.sizes", "settings.vmtest"])
        self.assertEqual(page["warnings"], [])
        look = self.group(page, "settings.look")
        self.assertEqual([r["kind"] for r in look["rows"]], ["toggle", "slider", "choice"])
        motion = self.group(page, "settings.motion")
        self.assertIn("choice", [r["kind"] for r in motion["rows"]])
        self.assertTrue(motion["summary"] and motion["status"], motion)
        test = self.group(page, "settings.vmtest")
        self.assertEqual([r["kind"] for r in test["rows"]], ["value", "list", "secret"])
        self.assertIn("settings.spacing", page["settings"])  # A group with a reset: its foot's button is drawn.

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
        self.reg.apply("settings.spacing", {"op": "reset"})
        self.assertEqual((self.look()["menu_gap"], self.look()["menu_padding"]), (10, 6))
        self.assertNotIn("menu_padding", self.store.get("store.settings")["settings"])  # Cleared: the default applies.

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


if __name__ == "__main__":
    unittest.main()
