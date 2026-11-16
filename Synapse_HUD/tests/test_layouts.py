"""Layouts (REQ-0027, REQ-0028), ported from Synapse_Overlay's Layout menu, layout.py and program_layouts.py
(docs/reference/overlay-buttons/layout.md): the shipped layouts, Use, Save as new layout, each saved layout's theme and
lights, the docks open in one of the owner's own, the panel's lines and the host's checks on a click there, and switching
by programs. The panel itself is proven in the Windows VM (docs/evidence/layout/README.md)."""
import shutil
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core import layouts
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.cameras.cameras import TEMPLATE, window_key
from synapse_hud.core.capabilities import framework_registry, set_shown
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.store import SEED, Store
from synapse_hud.core.tree import Tree

MOVED = {"anchor": "top_left", "offset_x": 40, "offset_y": 30}


class Layouts(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-layouts-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed(SEED)
        self.hud = Behaviours(self.store, Permissions(self.store), framework_registry())
        self.words = self.store.get("hud.layout.list")["fields"]["words"]

    def move(self, dock_id, placement):
        node = self.store.get(dock_id)
        self.store.update(dock_id, {"settings": {**node["settings"], "placement": placement}}, node["revision"])

    def placement(self, dock_id):
        return self.store.get(dock_id)["settings"].get("placement")

    def in_use(self):
        return layouts.in_use(self.store)[0]["id"]

    def test_shipped_layouts_place_every_shipped_dock_as_it_ships(self):
        """layouts/desk.json, gaming.json, quiet.json, wide.json: Desk in use; each gives every dock the HUD ships
        (Control, Notifications, Programs, Settings and the Layout, Services, Cameras, Screens, Lights, Stack monitor
        and attention panels) and every camera window (hud.camera.*, the overlay's camera-window part) a usable place;
        Gaming and Quiet hide the panels after 10 s (the overlay's settings-window, the menu panels' settings-panel
        region and attention-panel), not camera windows."""
        self.assertEqual([n["id"] for n in layouts.records(self.store)],
                         ["layout.desk", "layout.gaming", "layout.quiet", "layout.wide"])
        self.assertEqual(self.in_use(), "layout.desk")
        shipped = sorted(d["id"] for d in layouts.docks(self.store))
        self.assertIn("hud.services", shipped)
        self.assertIn("hud.cameras", shipped)
        self.assertIn("hud.screens", shipped)
        for lay in layouts.records(self.store):
            self.assertEqual(sorted(lay["fields"]["docks"]), sorted([*shipped, "hud.camera.*"]))
            for place in lay["fields"]["docks"].values():
                self.assertEqual(layouts.place_problems(self.store, place), [])
            hides = {d for d, p in lay["fields"]["docks"].items() if (p.get("frame") or {}).get("auto_hide_s") == 10}
            self.assertEqual(hides, {"hud.settings", "hud.layout", "hud.services", "hud.cameras", "hud.screens",
                                     "hud.lights", "hud.monitor", "hud.attention"}
                             if lay["label"] in ("Gaming", "Quiet") else set())
        desk = self.store.get("layout.desk")["fields"]["docks"]
        for dock_id, place in desk.items():  # Desk is each dock as shipped: using it first moves nothing.
            shipped_as = self.store.get(TEMPLATE if dock_id == "hud.camera.*" else dock_id)["settings"]
            self.assertEqual(layouts.place_of(shipped_as), place)

    def test_each_camera_window_takes_the_layouts_camera_window_place_and_keeps_its_own_moves(self):
        """layouts/*.json camera-window and panels.placement("camera"): every camera window (camera-<id>) opens at the
        layout's camera-window part; style.py FrameStore keeps each one's moves per layout under its own key. So a
        camera window moved in Desk goes to Gaming's camera-window place, another camera's window keeps its own frame,
        and Desk brings the move back."""
        tree = Tree(self.store)
        one, two = window_key("usb:one"), window_key("usb:two")
        for key, name in ((one, "One"), (two, "Two")):
            tree.create_from_template(TEMPLATE, key, None, "synapse", label=name)
        corner = {"anchor": "bottom_right", "offset_x": 0, "offset_y": 0}
        self.move(one, MOVED)
        layouts.use(self.store, "layout.gaming")
        self.assertEqual((self.placement(one), self.placement(two)), (corner, corner))
        self.assertEqual(set(self.store.get("layout.desk")["fields"]["frames"]["primary"]), {one})
        self.move(two, MOVED)
        layouts.use(self.store, "layout.desk")
        self.assertEqual((self.placement(one), self.placement(two)), (MOVED, corner))
        self.assertEqual(set(self.store.get("layout.gaming")["fields"]["frames"]["primary"]), {two})
        layouts.use(self.store, "layout.gaming")
        self.assertEqual((self.placement(one), self.placement(two)), (corner, MOVED))

    def test_use_keeps_owner_places_in_the_layout_left_and_brings_them_back(self):
        """control.py Use and program_layouts.used: the frames of the layout in use switch; his move in Desk is not
        lost by using Gaming, and using Desk again brings it back; a dock no layout plans stays where he put it."""
        self.move("hud.control", MOVED)
        self.assertTrue(layouts.use(self.store, "layout.gaming"))
        self.assertEqual(self.in_use(), "layout.gaming")
        self.assertEqual(self.placement("hud.control"), {"grid": {"at": 0, "row": 0}})
        self.assertEqual(self.store.get("layout.desk")["fields"]["frames"]["primary"]["hud.control"]["placement"],
                         MOVED)
        self.assertEqual(self.store.get("hud.settings")["settings"]["frame"]["auto_hide_s"], 10)
        self.assertTrue(layouts.use(self.store, "layout.desk"))
        self.assertEqual(self.placement("hud.control"), MOVED)
        self.assertNotIn("auto_hide_s", self.store.get("hud.settings")["settings"].get("frame") or {})
        self.assertFalse(layouts.use(self.store, "layout.desk"))  # The one in use: nothing changes.
        with self.assertRaises(layouts.LayoutError) as e:
            layouts.use(self.store, "layout.nope")
        self.assertEqual(str(e.exception), "Layout: layout.nope is not one of its options now")

    def test_places_are_kept_per_layout_and_per_screen(self):
        """style.py FrameStore keeps a moved part's frame per layout and per screen: a dock on a second monitor stays on
        it whichever layout is used, its place there is kept apart from a dock's on the primary, and using the layout
        again brings each back."""
        second = {**MOVED, "monitor": "\\\\.\\DISPLAY2"}
        self.move("hud.programs", second)
        self.move("hud.control", MOVED)
        layouts.use(self.store, "layout.gaming")
        self.assertEqual(self.placement("hud.programs"), {"anchor": "bottom", "offset_x": 0, "offset_y": -24,
                                                          "monitor": "\\\\.\\DISPLAY2"})
        self.assertEqual(self.store.get("layout.desk")["fields"]["frames"],
                         {"\\\\.\\display2": {"hud.programs": {"placement": MOVED}},
                          "primary": {"hud.control": {"placement": MOVED, "sizing": {"mode": "fit", "span": 10}}}})
        layouts.use(self.store, "layout.desk")
        self.assertEqual(self.placement("hud.programs"), second)
        self.assertEqual(self.placement("hud.control"), MOVED)

    def test_save_as_new_layout_records_every_place_and_the_docks_open_then_is_in_use(self):
        """program_layouts.save_new and layout.new_id: Layout 1, then Layout 2; every dock's place now, which of his
        docks are open; it is in use; using another and then it brings his places and open docks back."""
        self.move("hud.programs", MOVED)
        set_shown(self.store, self.hud.view, "hud.notifications", "close")
        first = layouts.save_new(self.store)
        self.assertEqual((first, self.store.get(first)["label"], self.store.get(first)["owner"]),
                         ("layout.layout-1", "Layout 1", OWNER))
        self.assertEqual(self.in_use(), first)
        saved = self.store.get(first)["fields"]
        self.assertEqual(saved["frames"]["primary"]["hud.programs"]["placement"], MOVED)
        self.assertEqual(saved["docks_open"], {"hud.notifications": False, "hud.programs": True})
        self.assertEqual(layouts.save_new(self.store), "layout.layout-2")
        layouts.use(self.store, "layout.wide")
        self.assertEqual(self.placement("hud.programs"), {"anchor": "bottom", "offset_x": 0, "offset_y": -24})
        set_shown(self.store, self.hud.view, "hud.notifications", "open")  # Wide is shipped: it keeps no docks.
        self.assertNotIn("docks_open", self.store.get("layout.wide")["fields"])
        layouts.use(self.store, first)
        self.assertEqual(self.placement("hud.programs"), MOVED)
        self.assertTrue(self.store.get("hud.notifications")["settings"]["show"]["held_hidden"])
        set_shown(self.store, self.hud.view, "hud.notifications", "open")  # His own in use: kept in it.
        self.assertTrue(self.store.get(first)["fields"]["docks_open"]["hud.notifications"])

    def test_a_saved_layouts_theme_and_lights_and_shipped_ones_refused(self):
        """control.py set / keep / lights and program_layouts._theme: Use <theme in use> names it, using the layout
        uses it, Keep current theme takes it off; the lights switch is on or off only; a shipped layout's are refused."""
        mine = layouts.save_new(self.store)
        layouts.set_theme(self.store, mine, "theme.nord")
        layouts.use(self.store, "layout.desk")
        layouts.use(self.store, mine)
        self.assertEqual(layouts.theme_in_use_id(self.store), "theme.nord")
        layouts.set_theme(self.store, mine, None)
        self.assertNotIn("theme", self.store.get(mine)["fields"])
        layouts.set_lights(self.store, mine, True)
        self.assertIs(self.store.get(mine)["fields"]["lights"], True)
        with self.assertRaises(layouts.LayoutError) as e:
            layouts.set_lights(self.store, mine, "yes")
        self.assertEqual(str(e.exception), "that switch is only on or off")
        with self.assertRaises(layouts.LayoutError) as e:
            layouts.set_theme(self.store, "layout.gaming", "theme.nord")
        self.assertEqual(str(e.exception), "layout.gaming is not one of your saved layouts")

    def test_the_panel_lines_say_each_thing_once(self):
        """control.py _layout / _layout_themes: the one in use reads In use, the others Use; Save as new layout with
        Save; Auto-switch; Layout themes only once he has his own, each with its theme and actions and lights switch."""
        page = layouts.page(self.store, self.words)
        self.assertEqual([g["id"] for g in page["groups"]], ["layout"])
        lines = page["groups"][0]["rows"][0]["items"]
        self.assertEqual([(i["label"], i["text"], [a["id"] for a in i.get("acts", [])]) for i in lines],
                         [("Desk", "In use", []), ("Gaming", "", ["use"]), ("Quiet", "", ["use"]), ("Wide", "", ["use"])])
        mine = layouts.save_new(self.store)
        layouts.set_lights(self.store, mine, True)
        page = layouts.page(self.store, self.words)
        themes = page["groups"][1]
        line = themes["rows"][0]["items"][0]
        self.assertEqual((line["label"], line["text"], [a["label"] for a in line["acts"]]),
                         ("Layout 1", "Keeps the current theme · lights follow it", ["Use Fluent Mica"]))
        self.assertEqual((themes["rows"][1]["label"], themes["rows"][1]["value"]),
                         ("Layout 1: lights follow the theme", True))
        self.assertNotIn("layout.layout-1", str(layouts.shown(page)))  # The page is not given the ids its lines name.
        self.assertIsNone(layouts.find(page, "layout.list", 1, "Quiet"))  # The list changed since it was drawn.
        self.assertEqual(layouts.find(page, "layout.list", 1, "Gaming")[1]["id"], "layout.gaming")

    def test_the_panels_controls_run_through_behaviours_and_agents_may_not(self):
        """The Layout key opens and shuts its panel; the panel's Use and Auto-switch run for the owner; an agent's run of
        a layout capability is denied (the overlay has no tool that sets the layout)."""
        self.assertEqual(self.hud.run(OWNER, "hud.control.layout")["state"], "done")
        self.assertTrue(self.hud.view.is_open("hud.layout"))
        self.hud.run(OWNER, "hud.control.layout")
        self.assertFalse(self.hud.view.is_open("hud.layout"))
        run = self.hud.run(OWNER, "hud.layout.list.use", choice="layout.quiet")
        self.assertEqual(run["state"], "done", run)
        self.assertEqual(self.in_use(), "layout.quiet")
        self.hud.run(OWNER, "hud.layout.list.auto", given={"on": False})
        self.assertIs(layouts.setting(self.store, layouts.AUTO), False)
        run = self.hud.run("agent:t3-x", "hud.layout.list.use", choice="layout.desk")
        self.assertEqual(run["state"], "failed")
        self.assertEqual(self.in_use(), "layout.quiet")


class Switching(unittest.TestCase):
    """program_layouts.LayoutSwitch 5c and 5d."""

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-layout-switch-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed(SEED)
        self.now = [100.0]
        self.switch = layouts.Switch(self.store, clock=lambda: self.now[0])
        self.button = "hud.programs.t3code"

    def given(self, when):
        layouts.set_program(self.store, self.button, when)

    def in_use(self):
        return layouts.in_use(self.store)[0]["id"]

    def test_when_it_starts_uses_its_layout_and_the_one_before_comes_back(self):
        layouts.use(self.store, "layout.gaming")
        self.given("start")  # Kept with the layout in use now: Gaming.
        self.assertEqual(self.store.get(self.button)["settings"]["layout_for"], {"when": "start",
                                                                                "layout": "layout.gaming"})
        layouts.use(self.store, "layout.desk")
        self.switch.program(self.button, True)
        self.assertEqual(self.in_use(), "layout.gaming")
        self.switch.program(self.button, False)
        self.assertEqual(self.in_use(), "layout.desk")
        self.switch.program(self.button, True)
        layouts.use(self.store, "layout.wide")  # the owner chose another meanwhile: it stays.
        self.switch.program(self.button, False)
        self.assertEqual(self.in_use(), "layout.wide")

    def test_in_front_settles_half_a_second_and_the_fallback_and_auto_off(self):
        layouts.use(self.store, "layout.quiet")
        self.given("front")
        layouts.use(self.store, "layout.desk")
        self.switch.front(self.button)
        self.now[0] += 0.4
        self.switch.poll()
        self.assertEqual(self.in_use(), "layout.desk")  # Not settled yet.
        self.now[0] += 0.2
        self.switch.poll()
        self.assertEqual(self.in_use(), "layout.quiet")
        self.switch.front(None)  # A program with no Layout: Stay on the last layout.
        self.now[0] += 1
        self.switch.poll()
        self.assertEqual(self.in_use(), "layout.quiet")
        store = self.store.get(layouts.STORE)
        self.store.update(layouts.STORE, {"settings": {**store["settings"], "layout_fallback": "layout.wide"}},
                          store["revision"])
        self.switch.front(None)
        self.now[0] += 1
        self.switch.poll()
        self.assertEqual(self.in_use(), "layout.wide")
        self.given("start")  # When it starts: never sent to the fallback by coming in front.
        self.switch.front(self.button)
        self.assertIsNone(self.switch.wait_s())
        store = self.store.get(layouts.STORE)
        self.store.update(layouts.STORE, {"settings": {**store["settings"], "layout_auto": False}}, store["revision"])
        self.given("front")
        self.switch.front(self.button)
        self.switch.program(self.button, True)
        self.now[0] += 1
        self.switch.poll()
        self.assertEqual(self.in_use(), "layout.wide")  # Auto-switch off: nothing switches.


if __name__ == "__main__":
    unittest.main()
