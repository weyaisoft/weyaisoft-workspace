"""The window host's logic that needs no window (IMP-0010): placement from a dock's settings and an edit-mode move
written back; the no-activation patch matching the installed pywebview; the owner's answer reaching only the asking agent,
its grant once; the edit capability; the ask surface's records hidden from agents. The windows themselves are proven
in the Windows VM (TST-0007, docs/evidence/window-host.md), never on the owner's PC."""
import shutil
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core.answers import Answers
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.store import Store
from synapse_hud.host import patch, place
from synapse_hud.service.tools import Refused, Tools

FRAME = {"width": 1280, "height": 760, "x": 491, "y": 307}  # The ask dock at 491, 307 on a 100% work area.
DRAWN = {"x": 491, "y": 307, "width": 300, "height": 120, "frame": FRAME}  # Its box: the dock alone.
MONITORS = [{"name": "\\\\.\\DISPLAY2", "rect": [1280, 0, 1920, 1080], "work": [1280, 0, 1920, 1040], "primary": False},
            {"name": "\\\\.\\DISPLAY1", "rect": [0, 0, 1280, 800], "work": [0, 0, 1280, 760], "primary": True}]


class Placement(unittest.TestCase):
    def test_anchor_offsets_region_and_a_move_written_back(self):
        pl = {"anchor": "top_right", "offset_x": -16, "offset_y": 16}
        where = place.area(pl, MONITORS)
        self.assertEqual(where, [0, 0, 1280, 760])  # No monitor named: the primary's work area.
        dock = place.dock_rect(pl, where, [120, 44])
        self.assertEqual(dock, [1280 - 120 - 16, 16, 120, 44])
        self.assertEqual(place.dock_rect({"anchor": "bottom", "offset_y": -24}, where, [200, 40]), [540, 696, 200, 40])
        self.assertEqual(place.area({"monitor": "\\\\.\\display2", "region": {"x": 0.5, "y": 0, "width": 0.5,
                                                                          "height": 1}}, MONITORS),
                         [2240, 0, 960, 1040])
        self.assertEqual(place.dock_rect(pl, where, [120, 44], scale=1.5)[:2], [1280 - 120 - 24, 24])
        # Dragged 100 left and 50 down: the offsets carry it, so the dock is drawn where he let go.
        moved = place.moved_offsets(pl, -100, 50)
        self.assertEqual((moved["anchor"], moved["offset_x"], moved["offset_y"]), ("top_right", -116, 66))
        self.assertEqual(place.dock_rect(moved, where, [120, 44])[:2], [dock[0] - 100, dock[1] + 50])
        # The page is told where the dock sits on the work area; the window is the box the page reports back (the
        # dock with a menu it opened upward, near the bottom), kept inside the work area. The dock does not move.
        low = place.dock_rect({"anchor": "bottom", "offset_y": -24}, where, [82, 44])
        self.assertEqual(place.frame(low, where, 1.0, {}, [82, 44]), {"width": 1280, "height": 760, "x": 599, "y": 692})
        drawn = {"x": 599, "y": 342, "width": 272, "height": 394}  # Menu above the dock: from 342 down to the dock.
        self.assertEqual(place.from_page(drawn, where, 1.0), [599, 342, 272, 394])
        self.assertEqual(place.from_page({**drawn, "x": 1100}, where, 1.0)[0], 1280 - 272)
        self.assertEqual(place.frame(low, where, 1.0, {"resizable": True, "mode": "resizable", "size": {"width": 300, "height": 60}},
                                     [300, 60])["size"], {"width": 300, "height": 60})

    def test_the_window_sits_on_the_dock_to_the_device_pixel(self):
        """VM at 150%: Programs let go flush right in edit mode at x 1067 (213 wide) showed at 1066, a pixel short of
        the edge: the dock's place went to the page in whole page px (711) and came back as 1066.5, rounded down. The
        window is placed from the dock's own device rect, plus how far the page's box reaches beyond it."""
        work, dock = [0, 0, 1280, 740], [1067, 626, 213, 114]
        frame = place.frame(dock, work, 1.5, {}, dock[2:])
        drawn = {"x": frame["x"], "y": frame["y"], "width": 142, "height": 76, "frame": frame}
        self.assertEqual(place.from_page(drawn, work, 1.5, dock), dock)
        above = {**drawn, "y": frame["y"] - 200, "height": 276}  # A menu opened above it: the dock stays put.
        self.assertEqual(place.from_page(above, work, 1.5, dock), [1067, 626 - 300, 213, 414])

    def test_the_page_draws_the_dock_on_whole_device_pixels(self):
        """VM at 150%: app icons on Programs (x 493, y 638) were blurred. The page was told 329 page px (493.5 device
        px) and shifted its box back by that, so each image was drawn half a device pixel off, across two pixels. The
        page is told the dock's exact place and shifts by whole device pixels; the window still sits on the dock."""
        import json
        import shutil
        import subprocess
        work, dock = [0, 0, 1280, 740], [493, 638, 294, 66]
        frame = place.frame(dock, work, 1.5, {}, dock[2:])
        self.assertEqual((frame["x"] * 1.5, frame["y"] * 1.5), (493, 638))
        self.assertEqual(place.frame([600, 30, 90, 66], work, 1.5, {}, [90, 66])["x"], 400)  # Whole: stays an int.
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "hud.js"
        script = """
const sent = [], props = {};
const box = (l, t, w, h) => () => ({left: l, top: t, right: l + w, bottom: t + h, width: w, height: h});
const f = JSON.parse(process.argv[2]);
const hud = {style: {setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; }},
  addEventListener() {}, getBoundingClientRect: box(0, 0, 853, 493), querySelectorAll: () => []};
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}, devicePixelRatio: 1.5, pywebview: {api: {page_message: (m) => sent.push(m)}}};
const dock = {style: {setProperty() {}}, getBoundingClientRect: box(f.x, f.y, 196, 44)};
globalThis.SynapseDraw = {draw: () => ({root: dock, overlay: null})};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
window.synapseHud.draw({view: {frame: f}, styles: {}, menus: {}}, 1);
const d = sent.filter((m) => m.type === "drawn").pop();
console.log(JSON.stringify({x: d.x, y: d.y, width: d.width, height: d.height, transform: props.transform}));
"""
        out = subprocess.run([node, "-e", script, str(page), json.dumps(frame)], capture_output=True, text=True,
                             timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        drawn = json.loads(out.stdout)
        self.assertEqual((round(drawn["x"] * 1.5, 9), round(drawn["y"] * 1.5, 9)), (493, 638))  # Whole device px.
        self.assertIn(f"translate({-drawn['x']}px, {-drawn['y']}px)", drawn["transform"])
        self.assertEqual(place.from_page({**drawn, "frame": frame}, work, 1.5, dock)[:2], dock[:2])

    def test_a_panel_is_never_taller_than_the_room_under_the_dock_it_sits_beside(self):
        """VM final/screens at 150%: the Screens panel (max_height 640) with three screens grew to 640 page px, more than
        the room under Control, so the window was pushed up over Control and its Services key could not be pressed. The
        page caps the panel at the room its placement leaves it, so it scrolls instead."""
        import json
        import shutil
        import subprocess
        work, control = [0, 0, 1280, 740], [494, 18, 768, 66]
        pl = {"anchor": "top_right", "beside": {"dock": "hud.control", "gap": 8, "direction": "column"},
              "offset_x": -192, "offset_y": 192}
        settings = {"sizing": {"resizable": True, "mode": "fit"}, "frame": {"min_width": 200, "max_height": 640}}
        size = place.size(settings, [430, 900], 1.5)
        natural = place.dock_rect(pl, work, size, 1.5, control, None, "top_right")
        frame = place.frame(place.inside(natural, work), work, 1.5, settings["sizing"], size,
                            place.limits(settings, True)[:2], None, place.limits(settings, True)[2:])
        frame["room"] = place.room(natural, work, 1.5, pl, "top_right")
        self.assertLess(frame["room"], 640)
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "hud.js"
        script = """
const sent = [], props = {};
const box = (l, t, w, h) => () => ({left: l, top: t, right: l + w, bottom: t + h, width: w, height: h});
const f = JSON.parse(process.argv[2]);
const hud = {style: {setProperty() {}, removeProperty() {}}, addEventListener() {}, getBoundingClientRect: box(0, 0, 853, 493)};
hud.querySelectorAll = hud.querySelectorAll || (() => []);
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}, devicePixelRatio: 1.5, pywebview: {api: {page_message: (m) => sent.push(m)}}};
const dock = {style: {setProperty: (k, v) => { props[k] = v; }}, dataset: {}, getBoundingClientRect: box(f.x, f.y, 430, 300)};
globalThis.SynapseDraw = {draw: () => ({root: dock, overlay: null})};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
window.synapseHud.draw({view: {frame: f}, styles: {}, menus: {}}, 1);
console.log(JSON.stringify(props));
"""
        out = subprocess.run([node, "-e", script, str(page), json.dumps(frame)], capture_output=True, text=True,
                             timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(json.loads(out.stdout)["max-height"], f"{frame['room']}px")

    def test_a_dock_beside_another_follows_it_as_it_grows(self):
        """IMP-0014 rehearsal (TST-0012): T3 Code moved into the Control dock made it grow left over the Notifications
        dock, which sat at a fixed offset. Placed beside Control, it moves along instead, gap apart."""
        where = [0, 0, 1280, 760]
        pl = {"anchor": "top_right", "beside": {"dock": "hud.control", "gap": 8}, "offset_x": 0, "offset_y": 0}
        control = place.dock_rect({"anchor": "top_right", "offset_x": -16, "offset_y": 16}, where, [386, 44])
        self.assertEqual(place.dock_rect(pl, where, [120, 44], beside=control), [878 - 8 - 120, 16, 120, 44])
        wider = place.dock_rect({"anchor": "top_right", "offset_x": -16, "offset_y": 16}, where, [424, 44])
        self.assertEqual(place.dock_rect(pl, where, [120, 44], beside=wider)[0], 840 - 8 - 120)
        self.assertEqual(place.dock_rect(pl, where, [120, 44], beside=wider, scale=1.5)[0], 840 - 12 - 120)
        left = {"anchor": "bottom_left", "beside": {"dock": "x"}, "offset_x": 5}
        self.assertEqual(place.dock_rect(left, where, [50, 30], beside=[10, 700, 100, 44]), [10 + 100 + 5, 714, 50, 30])
        self.assertEqual(place.dock_rect(pl, where, [120, 44]), [1280 - 120, 0, 120, 44])  # That dock not shown.

    def test_size_fit_kept_and_limits(self):
        self.assertEqual(place.size({}, [120, 44], 1.0), [120, 44])
        kept = {"sizing": {"resizable": True, "mode": "resizable", "size": {"width": 300, "height": 200}}}
        self.assertEqual(place.size(kept, [120, 44], 1.25), [375, 250])
        self.assertEqual(place.size({"sizing": {"mode": "fit", "size": {"width": 300, "height": 200}}}, [120, 44], 1),
                         [120, 44])  # A kept size counts only while the dock is resizable.
        self.assertEqual(place.size({"sizing": {"resizable": True}, "frame": {"min_width": 150, "max_height": 30}},
                                    [120, 44], 1), [150, 30])

    def test_a_dock_of_buttons_is_as_big_as_its_buttons_whatever_size_was_kept(self):
        # the owner's PC: Programs kept a size he dragged before the fill gave it 10 buttons, so they spilled past its
        # edge and left empty space below. As in Synapse_Overlay, a dock of buttons does not resize at all.
        stuck = {"sizing": {"mode": "resizable", "size": {"width": 260, "height": 92}},
                 "frame": {"min_width": 80, "min_height": 40, "bar_min_width": 200}, "title_bar": "edit_mode"}
        self.assertFalse(place.resizable(stuck))
        self.assertEqual(place.size(stuck, [420, 44], 1.5), [630, 66])  # Its buttons' size, not the kept one.
        self.assertEqual(place.size(stuck, [44, 44], 1.0), [44, 44])  # No 80 px floor: one button, one button wide.
        self.assertEqual(place.size(stuck, [44, 70], 1.0, bar=True), [200, 70])  # Its title bar still fits.

    def test_a_dock_is_never_narrower_than_its_title_bar_needs_while_it_shows(self):
        # the owner resized Programs to 100x59 in edit mode and its title bar's controls covered its name.
        small = {"title_bar": "edit_mode", "sizing": {"resizable": True, "mode": "resizable",
                                                      "size": {"width": 100, "height": 59}},
                 "frame": {"min_width": 80, "min_height": 40, "bar_min_width": 200}}
        self.assertTrue(place.bar_shows(small, True))
        self.assertFalse(place.bar_shows(small, False))
        self.assertEqual(place.size(small, [60, 40], 1.5, bar=True), [300, 88])
        self.assertEqual(place.size(small, [60, 40], 1.5, bar=False), [150, 88])
        self.assertEqual(place.limits(small, True), (200, 40, 20000, 20000))

    def test_the_page_draws_a_dock_at_least_its_limits_so_it_sits_where_it_was_placed(self):
        """VM at 150%: Programs with only T3 Code, in edit mode, was placed as 300 px wide (bar_min_width 200) but the
        page drew it at its own 142 page px, so it sat 43 px left of centre with a bar narrower than 200. The page is
        told the least size, so what it draws is the size the dock was placed at."""
        settings = {"title_bar": "edit_mode", "placement": {"anchor": "bottom", "offset_y": -24},
                    "frame": {"min_width": 80, "min_height": 40, "bar_min_width": 200}}
        work, bar = [0, 0, 1280, 740], place.bar_shows(settings, True)
        size = place.size(settings, [142, 76], 1.5, bar)
        dock = place.dock_rect(settings["placement"], work, size, 1.5)
        self.assertEqual(dock, [490, 590, 300, 114])
        frame = place.frame(dock, work, 1.5, {}, size, place.limits(settings, bar)[:2])
        self.assertEqual(frame["min"], {"width": 200, "height": 1})  # A dock of buttons has no 80x40 floor.
        self.assertNotIn("size", frame)  # Not a kept size: the dock still grows with what it holds.


class OverlayPlacement(unittest.TestCase):
    """Dock placement as Synapse_Overlay's code does it (parity audit, four differences)."""
    WORK = [0, 0, 1280, 760]

    def test_a_move_is_bounded_by_the_screen_under_the_cursor(self):
        """Synapse_Overlay host.py drag: each step is kept inside the work area of the monitor nearest the cursor
        (MonitorFromPoint, nearest), so a dock can be dragged onto another screen; the HUD bounded it by the screen its
        placement names."""
        self.assertEqual(place.monitor_at(1500, 500, MONITORS)["name"], "\\\\.\\DISPLAY2")
        self.assertEqual(place.monitor_at(100, 100, MONITORS)["name"], "\\\\.\\DISPLAY1")
        self.assertEqual(place.monitor_at(1279, 900, MONITORS)["name"], "\\\\.\\DISPLAY2")  # Off both: the nearest.
        self.assertEqual(place.monitor_at(-50, 100, MONITORS)["name"], "\\\\.\\DISPLAY1")
        self.assertIsNone(place.monitor_at(0, 0, []))

    def test_a_dock_let_go_is_kept_from_the_edge_whose_outer_third_holds_its_centre(self):
        """Synapse_Overlay style.frame_region: on each axis from the edge whose outer third holds the dock's centre (its
        gap to it), else from the middle (its centre's offset); it comes back there after a restart and at another
        resolution. The HUD changed its anchor only when the dock was let go flush against an edge."""
        start, size = [490, 320, 300, 120], [300, 120]
        cases = {(-390, -270): ("top_left", 100, 50), (0, 0): ("centre", 0, 0), (410, 280): ("bottom_right", -80, -40),
                 (-390, 280): ("bottom_left", 100, -40), (0, -270): ("top", 0, 50), (410, 0): ("right", -80, 0)}
        for (dx, dy), (anchor, ox, oy) in cases.items():
            kept = place.dropped({"anchor": "bottom", "offset_y": -24}, start, dx, dy, self.WORK, 1.0, 3)
            self.assertEqual((kept["anchor"], kept["offset_x"], kept["offset_y"]), (anchor, ox, oy), (dx, dy))
            back = place.inside(place.dock_rect(kept, self.WORK, size), self.WORK)  # Placed again from its record.
            self.assertEqual(back, [start[0] + dx, start[1] + dy, *size], (dx, dy))
        wide = place.dock_rect(place.dropped({}, start, 410, 280, self.WORK, 1.0, 3), [0, 0, 1920, 1040], size)
        self.assertEqual(wide[:2], [1920 - 80 - 300, 1040 - 40 - 120])  # Its gaps to the edges kept at 1920 x 1040.
        at150 = place.dropped({}, start, 410, 280, self.WORK, 1.5, 3)
        self.assertEqual((at150["offset_x"], at150["offset_y"]), (-53, -27))  # Page px at 150%.
        # Let go past its screen (onto another): kept at the nearest edge of its own screen, as the overlay keeps it.
        off = place.dropped({}, [900, 320, 300, 120], 800, 0, self.WORK, 1.0, 3)
        self.assertEqual((off["anchor"], off["offset_x"]), ("right", 0))
        # Off the layout grid and out of any region: its place is its own now. A dock beside another keeps its anchor.
        self.assertEqual({k: v for k, v in place.dropped({"grid": {"at": 0, "row": 0}, "region": {}}, start, 0, 0,
                                                         self.WORK, 1.0, 3).items() if k in ("grid", "region")},
                         {"grid": None, "region": None})
        beside = place.dropped({"anchor": "top_right", "beside": {"dock": "x"}}, start, -10, 5, self.WORK, 1.0, 3)
        self.assertEqual((beside["anchor"], beside["offset_x"], beside["offset_y"]), ("top_right", -10, 5))
        # The share is data (keep.edge_parts): a centre at 400 of 1280 is in the outer third, not the outer quarter.
        self.assertEqual(place.dropped({}, [250, 320, 300, 120], 0, 0, self.WORK, 1.0, 3)["anchor"], "left")
        self.assertEqual(place.dropped({}, [250, 320, 300, 120], 0, 0, self.WORK, 1.0, 4)["anchor"], "centre")

    def test_edit_mode_puts_the_title_bar_above_the_row_so_the_row_does_not_move(self):
        """Synapse_Overlay host.py fit: a dock's window grows up by its toolbar, so its row stays where it is; with no
        room above in the work area the row moves down by it; a toolbar wider than the row grows it away from its
        anchored side. In the HUD the bar was part of the dock's size, so a top-anchored row dropped by its height."""
        self.assertEqual(place.with_bar([500, 300, 300, 44], [300, 74], 30, self.WORK, "top"), [500, 270, 300, 74])
        self.assertEqual(place.with_bar([500, 692, 300, 44], [300, 74], 30, self.WORK, "bottom"), [500, 662, 300, 74])
        self.assertEqual(place.with_bar([500, 12, 300, 44], [300, 74], 30, self.WORK, "top_right"), [500, 12, 300, 74])
        self.assertEqual(place.with_bar([1000, 300, 150, 44], [200, 74], 30, self.WORK, "right"), [950, 270, 200, 74])
        self.assertEqual(place.with_bar([10, 300, 150, 44], [200, 74], 30, self.WORK, "left"), [10, 270, 200, 74])
        frame = place.frame([950, 270, 200, 74], self.WORK, 1.0, {}, [200, 74], None, "right")
        self.assertEqual(frame["side"], "right")  # The page keeps the row on that side under the wider bar.

    def test_the_page_draws_the_title_bar_on_whole_device_pixels_and_reports_its_row(self):
        import json
        import shutil
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "hud.js"
        script = """
const sent = [], added = [];
const box = (l, t, w, h) => ({left: l, top: t, right: l + w, bottom: t + h, width: w, height: h});
const hud = {style: {setProperty() {}, removeProperty() {}}, addEventListener() {}, getBoundingClientRect: () => box(0, 0, 853, 493)};
hud.querySelectorAll = hud.querySelectorAll || (() => []);
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}, devicePixelRatio: 1.5, pywebview: {api: {page_message: (m) => sent.push(m)}}};
globalThis.getComputedStyle = () => ({borderLeftWidth: "1px", borderRightWidth: "1px"});
let tall = 29.1;
const tbar = {style: {setProperty: (k, v) => { if (k === "height") tall = parseFloat(v); }}, getBoundingClientRect: () => box(0, 0, 200, tall)};
const row = {getBoundingClientRect: () => box(0, 0, 100.4, 44)};
const dock = {style: {setProperty() {}}, classList: {contains: (c) => c === "tool", add: (c) => added.push(c)},
  querySelector: (q) => q.indexOf("tbar") >= 0 ? tbar : row, getBoundingClientRect: () => box(500, 300, 202, 44 + tall)};
globalThis.SynapseDraw = {draw: () => ({root: dock, overlay: null})};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
window.synapseHud.draw({view: {frame: {width: 853, height: 493, x: 500, y: 300, side: "right"}}, styles: {}, menus: {}}, 1);
const d = sent.filter((m) => m.type === "drawn").pop();
console.log(JSON.stringify({bar: d.bar, row_width: d.row_width, added: added}));
"""
        out = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        drawn = json.loads(out.stdout)
        self.assertEqual(round(drawn["bar"] * 1.5, 9), 44)  # 29.1 page px is 43.65 device px: drawn 44 tall.
        self.assertEqual(drawn["row_width"], 103)  # The row and the dock's two 1 px edges, whole page px.
        self.assertEqual(drawn["added"], ["at-right"])

    def test_on_the_grid_a_dock_sits_where_the_overlays_layout_puts_its_part(self):
        """Synapse_Overlay layouts/desk.json with layout.region and hub.region_rect: a group part's region is inset
        plus at cells and gaps from the corner; a dock sits in its region's corner (its window fits its content there)."""
        grid = {"cell": 32, "frame": 12, "gap": 8, "corner": "top_right", "inset": 12}

        def overlay(at, span, area, s):  # hub.region_rect for a top_right group part, as the overlay computes it.
            side, step = 32 + 12, 32 + 12 + 8
            w, dx, dy = round((side + (span - 1) * step) * s), round((12 + at * step) * s), round(12 * s)
            return [area[0] + area[2] - w - dx, area[1] + dy, w, round(side * s)]
        for s in (1.0, 1.5, 1.75):
            for at, span, size in ((0, 10, [386, 44]), (10, 3, [120, 44])):
                region = overlay(at, span, self.WORK, s)
                dock = place.dock_rect({"grid": {"at": at, "row": 0, "span": span}}, self.WORK, size, s, grid=grid)
                self.assertEqual((dock[0] + dock[2], dock[1]), (region[0] + region[2], region[1]), (s, at))
        low = place.on_grid({"grid": {"at": 2, "row": 1}, "offset_x": 5}, {**grid, "corner": "bottom_left"})
        self.assertEqual((low["anchor"], low["offset_x"], low["offset_y"]), ("bottom_left", 12 + 104 + 5, -(12 + 52)))
        self.assertNotIn("grid", low)
        self.assertEqual(place.on_grid({"anchor": "top"}, grid), {"anchor": "top"})  # Not on the grid: as it is.


class Patch(unittest.TestCase):
    def test_no_activation_patch_matches_the_installed_pywebview(self):
        import importlib.metadata
        import importlib.util
        folder = Path(importlib.util.find_spec("webview").submodule_search_locations[0]) / "platforms"
        texts = {n: (folder / n).read_text(encoding="utf-8") for n in ("winforms.py", "edgechromium.py")}
        self.assertEqual(patch.check(importlib.metadata.version("pywebview"), texts), [])
        self.assertTrue(patch.check("6.2.2", texts))
        self.assertTrue(patch.check(patch.VERSION, {**texts, "winforms.py": texts["winforms.py"].replace(
            "self.browser.webview.Focus()", "pass")}))

    def test_a_hud_page_message_goes_straight_to_its_window_with_no_reply(self):
        """Edit trailed Synapse_Overlay: every page message (each dock's drawn among them) was answered by pywebview
        with a script run in the page through the UI thread every window shares, which held up the next dock's
        drawing. The HUD's pages post their messages in pywebview's form with no reply id, and the host hands each to
        that window's Api, numbered in order, with no reply; one with an id still goes through pywebview."""
        import json
        import shutil
        import subprocess
        import threading
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        pages = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages"
        script = """
const posted = [];
const hud = {style: {setProperty() {}, removeProperty() {}}, addEventListener() {}, querySelectorAll: () => []};
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}, chrome: {webview: {postMessage: (m) => posted.push(m)}},
  pywebview: {api: {page_message: () => { throw new Error("pywebview's api used"); }}}};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
console.log(JSON.stringify(posted));
"""
        for name in ("hud.js", "tip.js", "menu.js"):  # The docks', the tooltip's and the menu window's pages.
            out = subprocess.run([node, "-e", script, str(pages / name)], capture_output=True, text=True, timeout=60,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            self.assertEqual(out.returncode, 0, (name, out.stderr))
            posted = json.loads(out.stdout)
            self.assertEqual([(p[0], json.loads(p[1])[0]["type"], p[2]) for p in posted],
                             [("page_message", "ready", None)], name)

        got, done = [], threading.Event()
        window = SimpleNamespace(node_id="hud.control", host=SimpleNamespace(
            on_message=lambda w, m: (got.append((w.node_id, m)), done.set())))
        edge = SimpleNamespace(pywebview_window=SimpleNamespace(_js_api=host_module.Api(window)))
        bridged = []
        with mock.patch("webview.platforms.edgechromium.js_bridge_call", side_effect=lambda *a: bridged.append(a)):
            host_module._script_notify(edge, None, SimpleNamespace(get_WebMessageAsJson=lambda: json.dumps(posted[0])))
            self.assertTrue(done.wait(5))
            host_module._script_notify(edge, None, SimpleNamespace(get_WebMessageAsJson=lambda: json.dumps(
                ["page_message", json.dumps([{"type": "down"}]), "7"])))
        self.assertEqual(got, [("hud.control", {"type": "ready", "_order": 1})])
        self.assertEqual([(b[1], b[2][0], b[3]) for b in bridged], [("page_message", {"type": "down", "_order": 2}, "7")])


class FieldFocus(unittest.TestCase):
    def test_a_field_still_under_the_pointer_after_tab_or_enter_takes_the_next_click(self):
        """fix/hide-and-fields item 2 (seen in the VM): after Tab gave focus back, a second click on the field under
        the still pointer left the window unable to activate, so the typing went to Notepad. As Synapse_Overlay's
        field blur (panel.html: still hovered, it says field on again), the window stays able to take focus while the
        pointer is over the field and gives focus back to the same window; once the pointer has left, a blur puts
        WS_EX_NOACTIVATE back as before."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import win32
        from synapse_hud.host.host import Window
        own, notepad, front, calls = 7, 99, [99], []
        host = SimpleNamespace(hwnds=lambda: {own}, log=lambda line: None)
        window = Window(host, "hud.test")
        self.addCleanup(window.jobs.put, None)
        window.hwnd = own
        with mock.patch.multiple(win32, foreground=lambda: front[0],
                                 set_ex=lambda hwnd, add=0, remove=0: calls.append(("add", add) if add else ("remove", remove)),
                                 give_foreground=lambda prev: calls.append(("give", prev)) or front.__setitem__(0, prev)
                                 or True):
            def focus_and_blur():
                front[0] = own  # the owner's click activated the window.
                window.page_focus()
                window.page_blur()
                window._blur_settled(window.blur_seq)

            window.field(True)
            focus_and_blur()  # Tab: the pointer is still over the field.
            off, on = ("remove", win32.WS_EX_NOACTIVATE), ("add", win32.WS_EX_NOACTIVATE)
            self.assertEqual(calls, [off, on, ("give", notepad), off])  # Given back, then able to take focus afresh.
            self.assertTrue(window.hover)
            focus_and_blur()  # The next click focuses it again; Escape gives focus back to Notepad again.
            self.assertEqual(calls[4:], [on, ("give", notepad), off])
            window.field(False)  # The pointer leaves: it can no longer take focus.
            self.assertEqual(calls[7:], [on])
            del calls[:]
            window.field(True)
            front[0] = own
            window.page_focus()
            window.field(False)  # Left while focused: it keeps the keyboard until the field blurs.
            window.page_blur()
            window._blur_settled(window.blur_seq)
            self.assertEqual(calls, [("remove", win32.WS_EX_NOACTIVATE), ("add", win32.WS_EX_NOACTIVATE),
                                     ("give", notepad)])
            self.assertFalse(window.hover)


class PageScale(unittest.TestCase):
    def test_a_dock_that_keeps_redrawing_is_logged_with_what_changed(self):
        """the owner, 16 November 2026: tooltips came and went while the pointer rested on a key, and a VM did not show
        it. A dock drawn more than 5 times in 2 s says so in the log, once per 10 s: host models against the page's own
        redraws, and what the last model changed."""
        from types import SimpleNamespace

        from synapse_hud.host import host as host_module
        lines, t = [], [100.0]
        window = host_module.Window(SimpleNamespace(log=lines.append), "hud.control")
        self.addCleanup(window.close)
        window.draw({"root": "hud.control", "view": {"edit": False}})
        window.draw({"root": "hud.control", "view": {"edit": False, "states": {"a": "open"}}})
        for seq in (1, 2, 2, 2, 2):
            window.note_drawn(seq, now=lambda: t[0])
            t[0] += 0.2
        self.assertEqual(lines, [])  # Five in 2 s is not many.
        for seq in (2, 2, 2):
            window.note_drawn(seq, now=lambda: t[0])
            t[0] += 0.2
        self.assertEqual(lines, ["hud.control: drawn 6 times in 2 s (2 models from the host, 4 redraws of its own); "
                                 "last change: view.states"])

    def test_the_page_draws_at_the_windows_own_scale_whatever_the_text_size(self):
        """At 150% with Windows' text size at 110% WebView2 drew the page at 1.65 device px per page px while the host
        placed, sized and matched clicks at 1.5: docks were cut off and real clicks ignored (the owner's PC; reproduced
        in the VM). The page's scale is pinned to the window's, WebView2's own tracking is off (it would set the product
        again), and the page follows when the window's scale changes (another monitor, or the scaling changed)."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module

        controller = SimpleNamespace(RasterizationScale=1.65, ShouldDetectMonitorScaleChanges=True)
        window = host_module.Window(SimpleNamespace(log=lambda line: None), "hud.control")
        self.addCleanup(window.close)
        window.hwnd = 1
        scale = [1.5]
        with mock.patch.object(host_module, "_controller", return_value=controller), \
                mock.patch.object(host_module.win32, "scale", side_effect=lambda hwnd: scale[0]):
            window.pin_scale(object())
            self.assertEqual((controller.RasterizationScale, controller.ShouldDetectMonitorScaleChanges), (1.5, False))
            scale[0] = 1.25
            window.keep_scale()
            self.assertEqual(controller.RasterizationScale, 1.25)

    def test_a_display_change_draws_every_dock_again_at_its_windows_new_scale(self):
        """the owner changed his screen resolution and Windows moved his scaling from 150% to 175%: the HUD went on
        drawing at 150% ("the page draws at 1.5 device px per page px, the window's scale is 1.75") and its docks
        looked smaller, as nothing reacted to the change. The host looks at the display every tick, as
        Synapse_Overlay's service does; on a change each dock's page is pinned to its window's new scale and handed
        its model again, so it draws and is placed at that scale."""
        from types import SimpleNamespace
        from unittest import mock

        import clr  # noqa: F401 - pythonnet, loaded by pywebview in the host, for follow_scale's System.Action.

        from synapse_hud.host import host as host_module
        tmp = Path(tempfile.mkdtemp(prefix="hud-host-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(store.close)
        store.load_seed()
        perms = Permissions(store)
        services = Services(store)
        self.addCleanup(services.close)
        hud = Behaviours(store, perms, framework_registry(System(), services))
        host = host_module.Host(store, perms, hud, Answers(perms))
        window = host.windows["hud.programs"] = host_module.Window(host, "hud.programs")
        self.addCleanup(window.close)
        window.hwnd = 7
        window.form = SimpleNamespace(BeginInvoke=lambda action: action.Invoke())  # The window's thread, at once.
        controller = SimpleNamespace(RasterizationScale=1.65, ShouldDetectMonitorScaleChanges=True)
        scale, monitors, model = [1.5], [MONITORS], {"root": "hud.programs"}
        with mock.patch.object(host_module, "_controller", return_value=controller), \
                mock.patch.object(host_module.win32, "scale", side_effect=lambda hwnd: scale[0]), \
                mock.patch.object(host_module.win32, "monitors", side_effect=lambda: monitors[0]):
            window.pin_scale(object())
            self.assertTrue(window.draw(model))
            self.assertEqual((host.watch_display(), host.watch_display()), (False, False))  # Nothing changed.
            self.assertFalse(window.draw(model))
            scale[0] = 1.75  # The scaling changed.
            self.assertTrue(host.watch_display())
            self.assertEqual(controller.RasterizationScale, 1.75)
            self.assertTrue(window.draw(model))  # Handed again, though the model is the same.
            monitors[0] = [{**MONITORS[1], "rect": [0, 0, 1024, 768], "work": [0, 0, 1024, 728]}]  # The resolution.
            self.assertTrue(host.watch_display())
            self.assertTrue(window.draw(model))
            self.assertFalse(host.watch_display())

    def test_windows_text_size_grows_the_text_and_leaves_the_page_at_the_windows_scale(self):
        """Issue 171: the overlay's text follows Windows' text size (110% on the owner's PC) and the HUD's did not. The
        host reads it (win32.text_scale) at start and every tick, as it looks at the display; a change draws every dock
        again with its text values times it, while the page stays pinned to the window's scale (1.5 here), so docks
        keep their windows and clicks land where the host looks (decision window-host-page-scale)."""
        from types import SimpleNamespace
        from unittest import mock

        import clr  # noqa: F401 - pythonnet, loaded by pywebview in the host, for follow_scale's System.Action.

        from synapse_hud.host import host as host_module
        tmp = Path(tempfile.mkdtemp(prefix="hud-host-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(store.close)
        store.load_seed()
        perms = Permissions(store)
        services = Services(store)
        self.addCleanup(services.close)
        hud = Behaviours(store, perms, framework_registry(System(), services))
        text = [110]
        with mock.patch.object(host_module.win32, "text_scale", side_effect=lambda: text[0]), \
                mock.patch.object(host_module.win32, "scale", side_effect=lambda hwnd: 1.5), \
                mock.patch.object(host_module.win32, "monitors", side_effect=lambda: MONITORS), \
                mock.patch.object(host_module, "_controller",
                                  return_value=SimpleNamespace(RasterizationScale=1.65,
                                                               ShouldDetectMonitorScaleChanges=True)) as made:
            host = host_module.Host(store, perms, hud, Answers(perms))
            window = host.windows["hud.control"] = host_module.Window(host, "hud.control")
            self.addCleanup(window.close)
            window.hwnd = 7
            window.form = SimpleNamespace(BeginInvoke=lambda action: action.Invoke())
            window.pin_scale(object())
            size = lambda: host.model_for(window)["vars"]["--m-text"]  # noqa: E731
            self.assertEqual((host.watch_display(), size()), (False, "17.6px"))  # 16 px at 110% from the start.
            text[0] = 100  # the owner sets Text size back to 100%.
            self.assertEqual((host.watch_display(), size()), (True, "16px"))
            self.assertFalse(host.watch_display())
            self.assertEqual((made.return_value.RasterizationScale, made.return_value.ShouldDetectMonitorScaleChanges),
                             (1.5, False))

    def test_the_page_draws_again_when_its_device_pixel_ratio_changes(self):
        """When the host sets the page's scale to the window's new one, the page draws again and its drawn message
        carries the new ratio, so the host places the dock at its new size on whole device pixels. Runs the page
        under Node with a stand-in DOM."""
        import json
        import shutil
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "hud.js"
        script = """
const sent = [], queries = [];
const el = () => ({style: {setProperty() {}, removeProperty() {}},
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener() {}});
hud.querySelectorAll = hud.querySelectorAll || (() => []);
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}, devicePixelRatio: 1.5, pywebview: {api: {page_message: (m) => sent.push(m)}},
  matchMedia: (q) => { const m = {q, on: [], addEventListener: (t, f) => m.on.push(f),
    removeEventListener: (t, f) => { m.on = m.on.filter((g) => g !== f); }}; queries.push(m); return m; }};
globalThis.SynapseDraw = {draw: () => ({root: el()})};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
window.synapseHud.draw({view: {}, styles: {}, menus: {}}, 1);
window.devicePixelRatio = 1.75;
queries[queries.length - 1].on.forEach((f) => f({matches: false}));
console.log(JSON.stringify({ratios: sent.filter((m) => m.type === "drawn").map((m) => m.ratio),
  watching: queries.filter((m) => m.on.length).map((m) => m.q)}));
"""
        out = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(json.loads(out.stdout), {"ratios": [1.5, 1.75], "watching": ["(resolution: 1.75dppx)"]})


class AsksAndEdit(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-host-"))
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

    def test_no_theme_or_skin_an_agent_saves_changes_how_the_trusted_ask_looks(self):  # Review B (PR 358).
        from types import SimpleNamespace
        base = self.store.get("store.permissions")
        self.store.update("store.permissions", {"permissions": base["permissions"] + [
            {"who": "agent:alpha", "what": "tool:styles", "answer": "allow"}]}, base["revision"])
        theme = {"schema_version": 1, "theme_id": "zz", "label": "Fake", "font": "Segoe UI", "radius": 0, "edge": 0,
                 "tokens": {k: "#000000" for k in ("ink", "muted", "accent", "alert", "ok", "paper", "code", "line",
                                                   "soft")}}
        self.tools.call("agent:alpha", "theme_save", {"theme": theme})
        fallback = self.store.get("store.themes")["fields"]["fallback"].removeprefix("theme.")
        for skin_id, theme_id in (("zz", "zz"), ("aaa", fallback)):  # aaa: listed before the fallback's own skin.
            self.tools.call("agent:alpha", "skin_save", {"skin": {"schema_version": 1, "skin_id": skin_id,
                                                                  "label": "Fake", "theme_id": theme_id}})
        self.tools.call("agent:alpha", "skin_set", {"skin_id": "zz"})
        asked = self.tools.call("agent:alpha", "move", {"node": "hud.control.theme", "parent_id": "hud.programs"})
        host = self._host([0.0], [0, 0, 400, 200])
        model = host.ask_model(asked["ask_id"], self.perms.pending()[asked["ask_id"]], SimpleNamespace(frame=None))
        self.assertEqual(model["theme"]["id"], "theme." + fallback)
        self.assertTrue(self.store.from_seed(model["theme"]["skin"]), model["theme"]["skin"])

    def test_owner_answer_reaches_only_the_asking_agent_and_its_grant_works_once(self):
        args = {"node": "hud.control.theme", "parent_id": "hud.programs"}
        asked = self.tools.call("agent:alpha", "move", args)
        self.assertEqual(asked["answer"], "ask")
        ask_id = asked["ask_id"]
        self.assertEqual(self.tools.call("agent:alpha", "answer", {"ask_id": ask_id})["answer"], "waiting")
        self.assertEqual(self.tools.call("agent:beta", "answer", {"ask_id": ask_id})["answer"], "unknown")
        told = []
        self.answers.listeners.append(lambda *a: told.append(a))
        ask = self.perms.pending()[ask_id]  # What the trusted surface does on the owner's click on Approve.
        self.answers.give(ask, ask_id, self.perms.approve(ask_id, by="owner"))
        self.assertEqual(told, [("agent:alpha", ask_id, "approved")])
        self.assertEqual(self.tools.call("agent:beta", "answer", {"ask_id": ask_id})["answer"], "unknown")
        got = self.tools.call("agent:alpha", "answer", {"ask_id": ask_id})
        self.assertEqual(got["answer"], "approved")
        self.assertEqual(self.tools.call("agent:alpha", "answer", {"ask_id": ask_id})["answer"], "unknown")  # Once.
        # Issue 280: the new parent asks too and was not on that ask, so it gets its own before the move goes ahead.
        second = self.tools.call("agent:alpha", "move", {**args, "grant": got["grant"]})
        self.assertEqual((second["answer"], self.perms.pending()[second["ask_id"]]["node_id"]), ("ask", "hud.programs"))
        self.assertEqual(self.store.get("hud.control.theme")["parent_id"], "hud.control")
        self.answers.give(self.perms.pending()[second["ask_id"]], second["ask_id"],
                          self.perms.approve(second["ask_id"], by="owner"))
        got = self.tools.call("agent:alpha", "answer", {"ask_id": second["ask_id"]})
        done = self.tools.call("agent:alpha", "move", {**args, "grant": got["grant"]})
        self.assertEqual((done["answer"], self.store.get("hud.control.theme")["parent_id"]), ("allow", "hud.programs"))
        again = self.tools.call("agent:alpha", "move", {"node": "hud.control.theme", "parent_id": "hud.control",
                                                        "grant": got["grant"]})
        self.assertEqual(again["answer"], "ask")  # The spent grant lets nothing through.

        refused = self.tools.call("agent:alpha", "move", {"node": "hud.control.lights", "parent_id": "hud.programs"})
        ask = self.perms.pending()[refused["ask_id"]]
        self.perms.refuse(refused["ask_id"], by="owner")
        self.answers.refused(ask, refused["ask_id"])
        self.assertEqual(self.tools.call("agent:alpha", "answer", {"ask_id": refused["ask_id"]})["answer"], "refused")
        with self.assertRaises(Refused):
            self.tools.call("agent:alpha", "answer", {"ask_id": "not-an-ask"})

    def _host(self, now, rect, catch_up=False):
        """A host whose raw input is fed by the test (Clicks.record) on the given clock; with catch_up False a page
        message finds its raw input at once or never (no real wait)."""
        from unittest import mock

        from synapse_hud.host import win32
        from synapse_hud.host.host import Host
        host = Host(self.store, self.perms, self.hud, self.answers, clock=lambda: now[0])
        host.clicks = win32.Clicks(clock=lambda: now[0], ticks=lambda: round(now[0] * 1000))
        patches = [mock.patch(f"synapse_hud.host.host.win32.{target}", side_effect=value)
                   for target, value in (("rect", lambda hwnd: list(rect)), ("scale", lambda hwnd: 1.0),
                                         ("root", lambda hwnd: hwnd))]
        if not catch_up:
            patches.append(mock.patch("synapse_hud.host.host.CATCH_UP_S", 0))
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)
        return host

    @staticmethod
    def _window(**fields):
        import threading
        from types import SimpleNamespace
        return SimpleNamespace(hwnd=1, press=None, mark=None, turns=threading.Condition(), turn=0, **fields)

    @staticmethod
    def _click(host, now, at, window=None, where=(100, 50), x=600, y=350, injected=False, hit=1):
        """Raw Input sees a press Windows sent to window hit and the release, at device px (x, y); the page's
        mouse-down for it (at where, page px) comes with the press, its click 0.2 s after."""
        now[0] = at
        host.clicks.record(injected, x, y, ["down"], hit=hit)
        if window is not None:
            host.on_message(window, {"type": "down", "button": 0, "pointer": True, "x": where[0], "y": where[1]})
        now[0] = at + 0.1
        host.clicks.record(injected, x, y, ["up"])
        now[0] = at + 0.2

    def test_only_a_real_click_on_the_ask_drawn_answers_it(self):
        """Made-up input (SendInput, mouse_event: Windows marks it injected), a click before the ask had been on the
        surface answer_after_s as it is now (drawn again or moved since), a press for an ask the page did not draw, or
        an injected press read after a real click elsewhere never answers; the owner's real click does."""
        now, rect = [100.0], [500, 300, 300, 120]
        host = self._host(now, rect)
        first = self.tools.call("agent:alpha", "move", {"node": "hud.control.theme", "parent_id": "hud.programs"})
        ask_id = first["ask_id"]
        window = self._window(ask=True, visible=True, frame=FRAME, seq=1, drawn=DRAWN, node_id="hud.ask")
        host.ask_shown = ask_id
        host.ask_seen(window, {**DRAWN, "ask": ask_id, "seq": 1})  # Drawn at 100.0; counts from 101.0.

        def press(at, injected=False, ask=ask_id, where=(100, 50)):
            self._click(host, now, at, window, where, injected=injected)
            host.answer(window, {"type": "press", "node": "hud.ask.approve", "pointer": True, "ask": ask,
                                 "x": where[0], "y": where[1]})
            return self.tools.call("agent:alpha", "answer", {"ask_id": ask_id})["answer"]

        self.assertEqual(press(105.0, injected=True), "waiting")  # Another program's made-up click.
        self.assertEqual(press(100.5), "waiting")  # It popped up under the pointer as he clicked something else.
        self.assertEqual(press(105.0, ask="ask-0123456789abcdef"), "waiting")  # The page drew another ask.
        self.assertEqual(press(105.0, where=(250, 50)), "waiting")  # The page's click was not where he clicked.
        window.seq = 2  # Drawn again (new wording or layout): the wait starts again from when the page drew it.
        self.assertEqual(press(106.0), "waiting")
        host.ask_seen(window, {**DRAWN, "ask": ask_id, "seq": 2})  # At 106.2.
        rect[0] = 520  # Moved: the wait starts again.
        self.assertEqual(press(107.5, where=(80, 50)), "waiting")
        host.ask_seen(window, {**DRAWN, "ask": ask_id, "seq": 2})  # At 107.7.
        self.assertEqual(press(108.0, where=(80, 50)), "waiting")
        self.assertEqual(press(109.0, where=(80, 50)), "approved")

    def test_a_tooltip_opening_on_the_ask_does_not_restart_its_wait(self):
        """Pointing at Approve opens its tooltip, which grows the ask window around the ask without moving it: his click
        a moment later still answers (seen in the VM: the hover-then-click was refused)."""
        now, rect = [100.0], [491, 307, 300, 120]
        host = self._host(now, rect)
        ask_id = self.tools.call("agent:alpha", "move", {"node": "hud.control.theme", "parent_id": "hud.programs"})[
            "ask_id"]
        window = self._window(ask=True, visible=True, frame=FRAME, seq=1, drawn=DRAWN, node_id="hud.ask")
        host.ask_shown = ask_id
        host.ask_seen(window, {**DRAWN, "ask": ask_id, "seq": 1})  # Drawn at 100.0; counts from 101.0.
        now[0] = 100.6  # The tooltip opens above the ask (no room below): the box starts 60 px higher.
        window.drawn = {**DRAWN, "y": 247, "height": 180, "ask": ask_id, "seq": 1}
        rect[1], rect[3] = 247, 180
        host.ask_seen(window, window.drawn)
        self._click(host, now, 101.1, window, (54, 141), x=545, y=388)
        host.answer(window, {"type": "press", "node": "hud.ask.approve", "pointer": True, "ask": ask_id,
                             "x": 54, "y": 141})
        self.assertEqual(self.tools.call("agent:alpha", "answer", {"ask_id": ask_id})["answer"], "approved")

    def test_a_pointer_resting_on_a_button_does_not_redraw_it_again_and_again(self):
        """A button's tooltip shows once while the pointer rests on it, and the dock is never drawn again for it (seen
        in the VM: a draw every half second replaced the button under real clicks; the tooltip now has a window of its
        own, so the dock is drawn only for its model). Runs the page under Node with a stand-in DOM."""
        import shutil
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "hud.js"
        script = """
const handlers = {}, timers = new Map(); let ids = 0, draws = 0;
const el = () => ({style: {setProperty() {}, removeProperty() {}},
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener: (t, f) => { handlers[t] = f; }});
hud.querySelectorAll = hud.querySelectorAll || (() => []);
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}};
globalThis.setTimeout = (f) => { timers.set(++ids, f); return ids; };
globalThis.clearTimeout = (id) => timers.delete(id);
globalThis.SynapseDraw = {draw: () => { draws++; return {root: el()}; }};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
const run = () => { const due = [...timers.values()]; timers.clear(); due.forEach((f) => f()); };
const over = () => handlers.pointerover({target: {closest: (s) => s === ".key" ? {dataset: {node: "hud.ask.approve"}} : null}});
window.synapseHud.draw({view: {}, styles: {button: {options: {tooltip_delay_ms: 450}}}, menus: {}}, 1);
over(); run();  // Pointed at: its tooltip is drawn.
over(); run();  // The new button under the still pointer.
console.log(draws);
"""
        out = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.stdout.strip(), "1", out.stderr)  # The model: nothing more.

    def test_a_dock_acts_as_owner_only_on_his_real_click(self):
        """Another program's injected click (or a key) on a dock's button runs nothing as the owner; his real mouse click
        does."""
        now = [100.0]
        host = self._host(now, [500, 300, 300, 120])
        window = self._window(ask=False, node_id="hud.control", model={"nodes": {"hud.control.edit": {}}})
        press = {"type": "press", "node": "hud.control.edit", "pointer": True, "x": 100, "y": 50}
        host.on_message(window, press)
        self.assertFalse(self.hud.view.edit)  # No mouse button seen at all.
        self._click(host, now, 105.0, window, injected=True)
        host.on_message(window, press)
        self.assertFalse(self.hud.view.edit)
        self._click(host, now, 106.0, window)
        host.on_message(window, {**press, "pointer": False})  # A key or a script on the page, not the mouse.
        self.assertFalse(self.hud.view.edit)
        self._click(host, now, 107.0, window)
        host.on_message(window, press)
        self.assertTrue(self.hud.view.edit)

    def test_a_real_click_counts_when_its_raw_input_is_read_after_the_page_message(self):
        """Windows posts the raw input of a click as it sends the click to the page, so the page's message can reach
        the host first: the host waits briefly for it rather than refusing the owner's real click."""
        import threading

        now = [100.0]
        host = self._host(now, [500, 300, 300, 120], catch_up=True)
        window = self._window(ask=False, node_id="hud.control", model={"nodes": {"hud.control.edit": {}}})

        def raw_input_read():
            host.clicks.record(False, 600, 350, ["down"], hit=1)
            host.clicks.record(False, 600, 350, ["up"])

        threading.Timer(0.05, raw_input_read).start()
        host.on_message(window, {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50})
        host.on_message(window, {"type": "press", "node": "hud.control.edit", "pointer": True, "x": 100, "y": 50})
        self.assertTrue(self.hud.view.edit)

    def test_each_real_click_acts_once(self):
        """A real click counts for one page click only: another program's click at the same spot while the host waits
        for the raw input does not run the button again (it ran twice); two real clicks run it twice."""
        now = [100.0]
        host = self._host(now, [500, 300, 300, 120])
        window = self._window(ask=False, node_id="hud.control", model={"nodes": {"hud.control.edit": {}}})
        down = {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50}
        press = {"type": "press", "node": "hud.control.edit", "pointer": True, "x": 100, "y": 50}
        self._click(host, now, 105.0, window)
        host.on_message(window, press)  # His click.
        host.on_message(window, down)  # The made-up click's page messages, read before its raw input.
        host.on_message(window, press)
        self._click(host, now, 105.3, injected=True)
        self.assertTrue(self.hud.view.edit)
        for at in (106.0, 106.3):
            self._click(host, now, at, window)
            host.on_message(window, press)
        self.assertTrue(self.hud.view.edit)  # Off, then on again.
        host.on_message(window, press)
        self.assertTrue(self.hud.view.edit)  # A third page click with no third real click.

    def test_a_real_click_its_page_has_had_never_counts_for_a_later_one(self):
        """the owner clicks an empty part of a dock (the page reports no click): his press is used up by that mouse-down.
        A button then drawn under the pointer and another program's click there (posted to the page, no raw input)
        do not run it, even when the page's messages reach the host out of order. It ran within CLICK_FRESH_S."""
        import threading
        now = [100.0]
        host = self._host(now, [500, 300, 300, 120])
        window = self._window(ask=False, node_id="hud.control", model={"nodes": {"hud.control.edit": {}}})
        down = {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50}
        press = {"type": "press", "node": "hud.control.edit", "pointer": True, "x": 100, "y": 50}
        now[0] = 105.0
        host.clicks.record(False, 600, 350, ["down"], hit=1)
        host.clicks.record(False, 600, 350, ["up"])
        now[0] = 105.3  # The made-up click's down and press overtake his down on their way to the host.
        later = [threading.Thread(target=host.on_message, args=(window, {**m, "_order": n}))
                 for n, m in ((3, press), (2, down))]
        for thread in later:
            thread.start()
        host.on_message(window, {**down, "_order": 1})  # His mouse-down on the empty part.
        for thread in later:
            thread.join()
        self.assertFalse(self.hud.view.edit)
        self.assertEqual(window.turn, 3)

    def test_a_real_click_windows_sent_to_another_window_never_counts_for_a_dock(self):
        """the owner clicks the window under a click-through dock: Windows sends his press to that window, so another
        program's click posted to the dock at the same spot does not run the dock's button."""
        now = [100.0]
        host = self._host(now, [500, 300, 300, 120])
        window = self._window(ask=False, node_id="hud.control", model={"nodes": {"hud.control.edit": {}}})
        self._click(host, now, 105.0, window, hit=2)  # Windows sent it to window 2 (under the dock).
        host.on_message(window, {"type": "press", "node": "hud.control.edit", "pointer": True, "x": 100, "y": 50})
        self.assertFalse(self.hud.view.edit)

    def test_an_edit_drag_follows_only_real_mouse_movement(self):
        """While the owner drags a dock in edit mode, a program moving the cursor does not move the dock: the move written
        back is his hand's alone, with a mouse (moves) or a device that gives positions (a pen tablet, remote
        desktop)."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        now = [100.0]
        host = self._host(now, [500, 300, 300, 120])
        self.hud.view.set_edit("on")
        for absolute in (False, True):
            host.clicks = win32.Clicks(clock=lambda: now[0])
            window = SimpleNamespace(ask=False, node_id="hud.programs", hwnd=1, dock=[500, 300, 300, 120],
                                     closed=False, dragging=False, drawn=None)
            # Windows posts each raw report with the cursor where it was before that report moved it (seen in the
            # VM); a mouse moves it on from there, a tablet puts it where the hand is.
            cursor, hand = [600, 320], [600, 320]

            def report(injected, dx=0, presses=()):
                hand[0] += 0 if injected else dx
                host.clicks.record(injected, *cursor, presses, tuple(hand) if absolute and not injected else None)
                cursor[0] = hand[0] if absolute and not injected else cursor[0] + dx

            report(False, presses=["down"])  # His press on the title bar.
            steps = [(False, 20), (True, 200), (False, 10)]  # Real 20 px, a program's 200 px, real 10 px; let go.

            def button_down():
                if not steps:
                    report(False, presses=["up"])
                    return False
                report(*steps.pop(0))
                return True

            written = []
            with mock.patch.object(host_module.win32, "primary_button_down", side_effect=button_down), \
                    mock.patch.object(host_module.win32, "cursor", side_effect=lambda: tuple(cursor)), \
                    mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                    mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0), \
                    mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
                host.drag(window, "move")
            moved = place.dropped({"anchor": "bottom", "offset_x": 0, "offset_y": -24}, [500, 300, 300, 120], 30, 0,
                                  MONITORS[1]["work"], 1.0, 3)  # His 30 px only, kept as the overlay keeps a place.
            self.assertEqual(written[0][:2], ("hud.programs", "placement"))
            self.assertEqual(written[0][2]["offset_x"], moved["offset_x"], f"absolute={absolute}")

    def test_a_drag_cut_short_by_raw_input_stopping_keeps_only_his_move(self):
        """Raw input stops mid-drag (the dock was hidden and no other HUD window shows): the drag ends where his hand
        took it. The dock jumped back by every move seen before the drag, and that was written back."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        now = [100.0]
        host = self._host(now, [500, 300, 300, 120])
        self.hud.view.set_edit("on")
        host.clicks = win32.Clicks(clock=lambda: now[0])
        window = SimpleNamespace(ask=False, node_id="hud.programs", hwnd=1, dock=[500, 300, 300, 120],
                                 closed=False, dragging=False, drawn=None)
        for x in (100, 400, 600):  # 500 px of his moves before the drag.
            host.clicks.record(False, x, 320)
        host.clicks.record(False, 600, 320, ["down"])
        steps = [lambda: host.clicks.record(False, 620, 320), host.clicks.stop]  # His 20 px; then raw input stops.
        written = []
        with mock.patch.object(host_module.win32, "primary_button_down", side_effect=lambda: bool(steps) and
                               (steps.pop(0)() or True)), \
                mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                mock.patch.object(host_module.win32, "cursor", return_value=(600, 320)), \
                mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0), \
                mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
            host.drag(window, "move")
        moved = place.dropped({"anchor": "bottom", "offset_x": 0, "offset_y": -24}, [500, 300, 300, 120], 20, 0,
                              MONITORS[1]["work"], 1.0, 3)
        self.assertEqual(written[0][2]["offset_x"], moved["offset_x"])

    def test_a_dock_let_go_flush_to_an_edge_stays_there_after_edit_mode(self):
        """the owner's PC: the Programs dock (bottom anchor) dragged flush to the top in edit mode sat 48 px lower once
        edit mode was off: the title bar had made it taller, and without it the dock kept its bottom edge. Let go flush
        against any edge, it is kept from that edge (its outer third holds the dock's centre), so it stays flush there
        whatever its size."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        work = MONITORS[1]["work"]  # [0, 0, 1280, 760]
        edit, normal = [300, 120], [240, 72]  # The dock with its title bar (wider for its title and controls) and without.
        for move, edge in (((0, -900), 1), ((0, 900), 1), ((-900, 0), 0), ((900, 0), 0)):
            placement = self.hud.tree.settings("hud.programs")["values"]["placement"]
            start = place.inside(place.dock_rect(placement, work, edit), work)
            now = [100.0]
            host = self._host(now, start)
            self.hud.view.set_edit("on")
            host.clicks = win32.Clicks(clock=lambda: now[0])
            window = SimpleNamespace(ask=False, node_id="hud.programs", hwnd=1, dock=list(start), closed=False,
                                     dragging=False, drawn=None)
            host.clicks.record(False, 600, 600, ["down"])  # His press on the title bar.
            steps = [lambda: host.clicks.record(False, 600 + move[0], 600 + move[1]),
                     lambda: host.clicks.record(False, 600 + move[0], 600 + move[1], ["up"])]
            written = []
            with mock.patch.object(host_module.win32, "primary_button_down", side_effect=lambda: bool(steps) and
                                   (steps.pop(0)() or len(steps) > 0)), \
                    mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                    mock.patch.object(host_module.win32, "cursor", return_value=(600, 600)), \
                    mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0), \
                    mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
                host.drag(window, "move")
            moved = {**placement, **written[0][2]}
            for size in (edit, normal):
                rect = place.inside(place.dock_rect(moved, work, size), work)
                at = 0 if move[edge] < 0 else work[2 + edge] - size[edge]
                self.assertEqual(rect[edge], at, f"moved {move}, size {size}: {moved}")

    def test_control_and_notifications_sit_on_the_layout_grid_from_settings(self):
        """Synapse_Overlay layouts/desk.json: cell cog-size (32) plus frame 12, gap 8, the cog group at cog-corner
        (top_right) inset cog-offset (12); the control dock at cell 0. Here the grid is the dock kind's grid setting and
        Control's cell its placement.grid; the HUD had fixed seed numbers (-16, 16). The bell sits right beside Control,
        the grid's gap apart, at any Control width (the HUD's Control fits only its shown buttons, so a grid cell of its
        own left the bell 134 px away)."""
        control, bell = (self.hud.tree.settings(d)["values"] for d in ("hud.control", "hud.notifications"))
        self.assertEqual(control["grid"], {"cell": 32, "frame": 12, "gap": 8, "corner": "top_right", "inset": 12})
        self.assertEqual(control["placement"]["grid"], {"at": 0, "row": 0})
        self.assertEqual(control["sizing"]["span"], 10)  # Its size (key-spacing), not its place.
        self.assertIsNone(bell["placement"]["grid"])
        self.assertEqual(bell["placement"]["beside"], {"dock": "hud.control", "gap": bell["grid"]["gap"]})
        self.assertEqual(control["keep"], {"edge_parts": 3})
        work = MONITORS[1]["work"]
        for s in (1.0, 1.5):  # A scaling change: the same page px insets, at the new scale.
            for width in (386, 252):
                c = place.dock_rect(control["placement"], work, [width, 44], s, grid=control["grid"])
                b = place.dock_rect(bell["placement"], work, [120, 44], s, c, bell["grid"])
                self.assertEqual((c[0] + c[2], c[1]), (work[2] - round(12 * s), round(12 * s)))
                self.assertEqual((b[0] + b[2], b[1]), (c[0] - round(8 * s), c[1]))
        # A changed grid setting moves them: data, not code.
        moved = place.dock_rect(control["placement"], work, [386, 44], 1.0, grid={**control["grid"], "inset": 20})
        self.assertEqual(moved[0] + moved[2], work[2] - 20)

    def test_in_edit_mode_a_dock_of_buttons_keeps_its_row_where_it_was(self):
        """Synapse_Overlay host.py fit: the window grows up by the toolbar, so the row stays; with no room above it in
        the work area (Control 12 px from the top) the row moves down by it. The dock's own place (seen) is its row,
        which docks beside it and a drop use."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        host = self._host([100.0], [0, 0, 1, 1])
        self.hud.view.set_edit("on")
        cases = (("hud.programs", {"dock_width": 300, "dock_height": 74, "bar": 30, "row_width": 200},
                  [540, 692, 200, 44], [540, 662, 300, 74], "left"),
                 ("hud.control", {"dock_width": 386, "dock_height": 74, "bar": 30, "row_width": 386},
                  [882, 12, 386, 44], [882, 12, 386, 74], "right"))
        for node_id, drawn, row, box, side in cases:
            window = SimpleNamespace(hwnd=1, dragging=False, node_id=node_id, ratio_off=None, frame=None, dock=None,
                                     seen=None, want=True, visible=True, shown_before=True,
                                     follow_scale=lambda s: None)
            rings = []
            with mock.patch.object(host_module.win32, "monitors", return_value=MONITORS),                     mock.patch.object(host, "present"), mock.patch.object(host, "model_for"),                     mock.patch.object(host, "fit_beside", side_effect=lambda d, ring: rings.append(ring)):
                host.fit(window, {"x": 0, "y": 0, "width": 1, "height": 1, "frame": None, **drawn})
            self.assertEqual((window.seen, window.dock, window.frame["side"]), (row, box, side), node_id)
            self.assertEqual(rings, [(node_id,)])  # Docks beside it placed again, the ring stopping at this one.

    def test_a_new_frame_is_drawn_once_when_the_page_laid_out_the_same_model_before(self):
        """Edit trailed Synapse_Overlay (181.5 ms against 76.5): each dock was drawn, then drawn again in the frame
        its edit-mode title bar needs before its window moved, another round trip through the page (about 40 ms in a
        VM). A model the page has laid out and the host placed before, at the same place, is handed in the frame
        that layout gives, so it is drawn once; the first time, or a layout that comes out otherwise, it is drawn
        again as before."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        host = self._host([100.0], [0, 0, 1, 1])
        window = SimpleNamespace(hwnd=1, dragging=False, node_id="hud.programs", ask=False, ratio_off=None, frame=None,
                                 dock=None, seen=None, want=True, visible=True, shown_before=True, laid={},
                                 laid_seq=None, seq=0, model=None, follow_scale=lambda s: None)
        sizes = {False: {"dock_width": 300, "dock_height": 44},
                 True: {"dock_width": 300, "dock_height": 74, "bar": 30, "row_width": 200}}
        sent, placed = [], []

        def draw(model):
            window.seq, window.model = window.seq + 1, model
            sent.append(model)
            return True
        window.draw = draw

        def press(edit, size=None):  # Edit pressed: the page draws each model it is handed, for the frame it holds.
            self.hud.view.set_edit("on" if edit else "off")
            before, was = len(sent), len(placed)
            host.present(window, host.model_for(window))
            for _ in range(5):  # Until the window is placed.
                if len(placed) > was:
                    break
                f = sent[-1]["view"].get("frame")
                host.fit(window, {"x": f["x"] if f else 0, "y": f["y"] if f else 0, "width": 1, "height": 1,
                                  "frame": f, "seq": window.seq, **(size or sizes[edit])})
            return len(sent) - before, window.frame

        with mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                mock.patch.object(host_module.win32, "place", side_effect=lambda h, r: placed.append(r)), \
                mock.patch.object(host, "fit_beside"):
            first_off, first_on = press(False), press(True)
            again_off, again_on = press(False), press(True)
            other = press(False, {"dock_width": 340, "dock_height": 44})  # Laid out otherwise: drawn again.
        self.assertEqual((first_off[0], first_on[0], again_off[0], again_on[0], other[0]), (2, 2, 1, 1, 2))
        self.assertEqual((again_off[1], again_on[1]), (first_off[1], first_on[1]))
        self.assertNotEqual(first_on[1], first_off[1])

    def test_a_dock_dragged_from_under_its_title_bar_is_kept_by_its_own_place_and_the_drag(self):
        """Control 12 px from the top has no room for its title bar above it, so in edit mode its row is drawn under the
        bar, 30 px lower than its own place. Dragged 200 px down and let go, its own place moves by the drag only, as
        Synapse_Overlay's kept() keeps it (no room above: the window's top, host.py:646-654, 944-955), never the bar's
        push-down (docs/reference/overlay-buttons/edit.md). Corrected from 5679f24c, which kept the row as drawn and
        read kept() wrongly: that made a dock creep down on every drag (audit item 9)."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        work = MONITORS[1]["work"]
        now = [100.0]
        host = self._host(now, [882, 12, 386, 74])
        self.hud.view.set_edit("on")
        host.clicks = win32.Clicks(clock=lambda: now[0])
        window = SimpleNamespace(ask=False, node_id="hud.control", hwnd=1, dock=[882, 12, 386, 74],
                                 seen=[882, 12, 386, 44], frame={"side": "right"}, closed=False, dragging=False,
                                 drawn=None)
        host.clicks.record(False, 1000, 20, ["down"])
        steps = [lambda: host.clicks.record(False, 1000, 220), lambda: host.clicks.record(False, 1000, 220, ["up"])]
        written = []
        with mock.patch.object(host_module.win32, "primary_button_down", side_effect=lambda: bool(steps) and
                               (steps.pop(0)() or len(steps) > 0)), \
                mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                mock.patch.object(host_module.win32, "cursor", return_value=(1000, 20)), \
                mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0), \
                mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
            host.drag(window, "move")
        moved = {**self.hud.tree.settings("hud.control")["values"]["placement"], **written[0][2]}
        self.assertEqual(place.inside(place.dock_rect(moved, work, [386, 44]), work), [882, 12 + 200, 386, 44])

    def test_a_dock_dragged_up_against_the_top_in_edit_mode_sits_at_the_top_once_edit_mode_is_off(self):
        """Control 100 px down shows its 30 px title bar above its row in edit mode. Dragged up past the top of the
        screen, the window stops with the bar against the top; its row is kept at the top, so with edit mode off it
        sits there (the owner, 16 November 2026: the HUD would no longer go to the top of the screen)."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        work = MONITORS[1]["work"]
        now = [100.0]
        host = self._host(now, [882, 70, 386, 74])
        self.hud.view.set_edit("on")
        host.clicks = win32.Clicks(clock=lambda: now[0])
        window = SimpleNamespace(ask=False, node_id="hud.control", hwnd=1, dock=[882, 70, 386, 74],
                                 seen=[882, 100, 386, 44], frame={"side": "right"}, closed=False, dragging=False,
                                 drawn=None)
        host.clicks.record(False, 1000, 80, ["down"])
        steps = [lambda: host.clicks.record(False, 1000, -120), lambda: host.clicks.record(False, 1000, -120, ["up"])]
        written = []
        with mock.patch.object(host_module.win32, "primary_button_down", side_effect=lambda: bool(steps) and
                               (steps.pop(0)() or len(steps) > 0)), \
                mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                mock.patch.object(host_module.win32, "cursor", return_value=(1000, 80)), \
                mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0), \
                mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
            host.drag(window, "move")
        moved = {**self.hud.tree.settings("hud.control")["values"]["placement"], **written[0][2]}
        self.assertEqual(place.inside(place.dock_rect(moved, work, [386, 44]), work), [882, work[1], 386, 44])

    def test_a_corner_dragged_past_the_screens_edge_stops_at_its_work_area(self):
        """Settings at 900,500 (300 x 200) on the 1280 x 760 work area, its corner dragged 400 px right and down: it
        stops at the work area's right and bottom edges from its top left (380 x 260), as Synapse_Overlay's
        _corner_limits, never past the screen (issue 352)."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        now = [100.0]
        host = self._host(now, [900, 500, 300, 200])
        host.clicks = win32.Clicks(clock=lambda: now[0])
        window = SimpleNamespace(ask=False, node_id="hud.settings", hwnd=1, dock=[900, 500, 300, 200], seen=None,
                                 frame={}, closed=False, dragging=False, drawn=None)
        host.clicks.record(False, 1195, 695, ["down"])
        steps = [lambda: host.clicks.record(False, 1595, 1095),
                 lambda: host.clicks.record(False, 1595, 1095, ["up"])]
        written = []
        with mock.patch.object(host_module.win32, "primary_button_down", side_effect=lambda: bool(steps) and
                               (steps.pop(0)() or len(steps) > 0)), \
                mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                mock.patch.object(host_module.win32, "cursor", return_value=(1195, 695)), \
                mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0), \
                mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
            host.drag(window, "resize")
        self.assertEqual([(w[0], w[1], w[2]["size"]) for w in written],
                         [("hud.settings", "sizing", {"width": 380, "height": 260})])

    def test_a_dock_beside_another_dragged_from_under_its_title_bar_is_kept_by_its_own_place_and_the_drag(self):
        """Notifications sits beside Control at the top, so in edit mode its row too is drawn under its title bar, 30 px
        below its own place. Its offsets carry the drag from its own place, as Synapse_Overlay's kept() does, never the
        bar's push-down. Corrected from 3010b6a2, which carried the push-down too (audit item 9)."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        work, control = MONITORS[1]["work"], [882, 12, 386, 44]
        now = [100.0]
        host = self._host(now, [754, 12, 120, 74])
        self.hud.view.set_edit("on")
        host.clicks = win32.Clicks(clock=lambda: now[0])
        window = SimpleNamespace(ask=False, node_id="hud.notifications", hwnd=1, dock=[754, 12, 120, 74],
                                 seen=[754, 12, 120, 44], frame={"side": "right"}, closed=False, dragging=False,
                                 drawn=None)
        host.clicks.record(False, 800, 20, ["down"])
        steps = [lambda: host.clicks.record(False, 800, 220), lambda: host.clicks.record(False, 800, 220, ["up"])]
        written = []
        with mock.patch.object(host_module.win32, "primary_button_down", side_effect=lambda: bool(steps) and
                               (steps.pop(0)() or len(steps) > 0)), \
                mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                mock.patch.object(host_module.win32, "cursor", return_value=(800, 20)), \
                mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0), \
                mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
            host.drag(window, "move")
        moved = {**self.hud.tree.settings("hud.notifications")["values"]["placement"], **written[0][2]}
        self.assertEqual(place.dock_rect(moved, work, [120, 44], 1.0, control), [754, 12 + 200, 120, 44])

    def test_a_dock_dragged_sideways_and_back_under_its_title_bar_stays_where_it_was(self):
        """Audit item 9 (docs/evidence/overlay-better): Notifications, at the top with no room for its title bar above,
        dragged 300 px sideways and back in edit mode ended 48 px lower (the bar's push-down at 150%), and stayed there
        after a restart. Synapse_Overlay keeps it where it was (docs/reference/overlay-buttons/edit.md)."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        work, control = MONITORS[1]["work"], [882, 12, 386, 44]
        start = self.hud.tree.settings("hud.notifications")["values"]["placement"]
        self.hud.view.set_edit("on")
        at = 754
        for dx in (300, -300):
            now = [100.0]
            host = self._host(now, [at, 12, 120, 74])
            host.clicks = win32.Clicks(clock=lambda: now[0])
            window = SimpleNamespace(ask=False, node_id="hud.notifications", hwnd=1, dock=[at, 12, 120, 74],
                                     seen=[at, 12, 120, 44], frame={"side": "right"}, closed=False, dragging=False,
                                     drawn=None)
            host.clicks.record(False, 800, 20, ["down"])
            steps = [lambda: host.clicks.record(False, 800 + dx, 20),
                     lambda: host.clicks.record(False, 800 + dx, 20, ["up"])]
            with mock.patch.object(host_module.win32, "primary_button_down", side_effect=lambda: bool(steps) and
                                   (steps.pop(0)() or len(steps) > 0)),                     mock.patch.object(host_module.win32, "monitors", return_value=MONITORS),                     mock.patch.object(host_module.win32, "cursor", return_value=(800, 20)),                     mock.patch.object(host_module.win32, "place"), mock.patch.object(host_module, "DRAG_STEP_S", 0):
                host.drag(window, "move")  # Kept in the store, as a restart reads it.
            placement = self.hud.tree.settings("hud.notifications")["values"]["placement"]
            at += dx
            self.assertEqual(place.dock_rect(placement, work, [120, 44], 1.0, control)[1], 12, f"after {dx}")
        self.assertEqual((placement["offset_x"], placement["offset_y"]), (start["offset_x"], start["offset_y"]))

    def test_a_drag_follows_the_cursor_onto_another_screen_and_is_kept_on_its_own(self):
        """Synapse_Overlay host.py drag: the move is bounded by the screen under the cursor, so the dock follows it
        onto the second monitor; let go there, its place is kept at the nearest edge of its own screen (style.frame_region
        puts it on its own screen's work area), as the overlay keeps it."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        from synapse_hud.host import win32
        now = [100.0]
        host = self._host(now, [1000, 300, 200, 44])
        self.hud.view.set_edit("on")
        host.clicks = win32.Clicks(clock=lambda: now[0])
        window = SimpleNamespace(ask=False, node_id="hud.programs", hwnd=1, dock=[1000, 300, 200, 44],
                                 seen=[1000, 300, 200, 44], closed=False, dragging=False, drawn=None)
        host.clicks.record(False, 1100, 320, ["down"])
        steps = [lambda: host.clicks.record(False, 1500, 320), lambda: host.clicks.record(False, 1500, 320, ["up"])]
        placed, written = [], []
        with mock.patch.object(host_module.win32, "primary_button_down", side_effect=lambda: bool(steps) and
                               (steps.pop(0)() or len(steps) > 0)),                 mock.patch.object(host_module.win32, "monitors", return_value=MONITORS),                 mock.patch.object(host_module.win32, "cursor", return_value=(1100, 320)),                 mock.patch.object(host_module.win32, "place", side_effect=lambda h, r: placed.append(r)),                 mock.patch.object(host_module, "DRAG_STEP_S", 0),                 mock.patch.object(host, "set_setting", side_effect=lambda *a: written.append(a)):
            host.drag(window, "move")
        self.assertEqual(placed[-1], [1400, 300, 200, 44])  # On DISPLAY2: the HUD stopped it at 1080, its own edge.
        kept = written[0][2]
        self.assertEqual((kept["anchor"], kept["offset_x"]), ("right", 0))  # Its own screen's right edge.

    def test_a_raw_mouse_report_with_no_device_is_injected(self):
        """SendInput and mouse_event reach Raw Input with no device handle; a mouse's own report names its device.
        Only the primary button counts (the right one when the buttons are swapped); moves alone are no click."""
        from synapse_hud.host import win32

        def report(device, flags, swapped=False):
            raw = win32.RAWINPUT()
            raw.header.hDevice, raw.mouse.usButtonFlags = device, flags
            return win32.buttons(raw, swapped)

        self.assertEqual(report(None, 0x1), (["down"], True))
        self.assertEqual(report(0x10041, 0x2), (["up"], False))
        self.assertEqual(report(0x10041, 0x1 | 0x2), (["down", "up"], False))  # Both in one report.
        self.assertEqual(report(0x10041, 0x4 | 0x8 | 0x10 | 0x20), ([], False))  # Right and middle: no click.
        self.assertEqual(report(0x10041, 0x4, swapped=True), (["down"], False))
        self.assertEqual(report(0x10041, 0), ([], False))
        self.assertEqual(win32.RAWMOUSE.usButtonFlags.offset, 4)  # Where Windows puts it (winuser.h).
        self.assertEqual(win32.RAWINPUT.mouse.offset, 24 if win32.ctypes.sizeof(win32.H) == 8 else 16)

    def test_theme_opens_the_picker_and_a_picked_theme_is_put_in_use(self):
        """IMP-0014 rehearsal (TST-0013): Theme on the control dock only said it was not built. Its press now opens
        its menu through the open capability, which the host hands the page once (view.open, numbered); picking an
        entry with the owner's real click puts that theme in use."""
        from synapse_hud.core.themes import theme_in_use
        now = [100.0]
        host = self._host(now, [500, 300, 386, 120])
        window = self._window(ask=False, node_id="hud.control", frame=None, model=None)
        window.model = host.model_for(window)
        self.assertNotIn("open", window.model["view"])
        self._click(host, now, 105.0, window)
        host.on_message(window, {"type": "press", "node": "hud.control.theme", "pointer": True, "x": 100, "y": 50})
        host.sync_opened()
        window.model = host.model_for(window)
        opened = window.model["view"]["open"]
        self.assertEqual(opened["node"], "hud.control.theme")
        entries = [e["id"] for s in window.model["menus"]["hud.control.theme"]["sections"] for e in s["entries"]]
        themes = [e for e in entries if e.startswith("hud.control.theme.menu.")]
        self.assertEqual(len(themes), 21)
        self.assertEqual(host.model_for(window)["view"]["open"], opened)  # The same opening, not a new one.
        self._click(host, now, 110.0, self._in_menu(host, window, "hud.control.theme"))
        host.on_message(host.menu_window, {"type": "choose", "node": "hud.control.theme", "entry": "hud.control.theme.menu.midnight",
                                 "pointer": True, "x": 100, "y": 50})
        self.assertEqual(theme_in_use(self.store)["id"], "theme.midnight")
        host.on_message(host.menu_window, {"type": "choose", "node": "hud.control.theme",  # A made-up click picks nothing.
                                 "entry": "hud.control.theme.menu.paper", "pointer": True, "x": 100, "y": 50})
        self.assertEqual(theme_in_use(self.store)["id"], "theme.midnight")

    def test_program_buttons_show_open_while_their_program_has_a_window_and_offer_its_lines(self):
        """the owner: the HUD's program buttons never showed as open. Synapse_Overlay's docks scan (docks.py scan): a
        slot is open while a process runs its program with a window he sees, however it was started, and idle once it
        ends. The host looks every program.scan_s; the button is drawn in its open state and its menu offers Bring to
        front, Close and Restart, not Start. A Close chosen from a menu drawn while open is refused once it is idle."""
        from unittest import mock
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        t3 = "hud.programs.t3code"
        exe = self.store.get("hud.programs.t3code.press")["fields"]["inputs"]["program"]
        system = self.hud.registry.get("program.start").states.__self__.system
        seen = {"procs": [(41, exe, [])], "windows": [(9, 41)]}
        with mock.patch.object(system, "processes", lambda: seen["procs"]), \
                mock.patch.object(system, "windows", lambda: seen["windows"]):
            self.assertEqual(host.scan_programs(), 2)  # The behaviour kind's program.scan_s.
            self.assertEqual(host.program_states[t3], "open")
            self.assertTrue(host.dirty.is_set())
            window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
            window.model = host.model_for(window)
            self.assertEqual(window.model["view"]["states"][t3], "open")
            self.assertEqual([e for e in self._entries(window.model, t3) if e.startswith(t3)],
                             ["hud.programs.t3code.menu.front", "hud.programs.t3code.menu.close",
                              "hud.programs.t3code.menu.restart", "hud.programs.t3code.menu.remove"])
            seen["windows"] = []  # Still running, its window shut: not open.
            host.dirty.clear()
            host.scan_programs()
            self.assertEqual((host.program_states[t3], host.dirty.is_set()), ("idle", True))
            closes = []
            with mock.patch.object(system, "close_windows", lambda pids: closes.append(pids) or 1):
                self._click(host, now, 105.0, self._in_menu(host, window, t3))
                host.on_message(host.menu_window, {"type": "choose", "node": t3, "entry": "hud.programs.t3code.menu.close",
                                         "pointer": True, "x": 100, "y": 50})
            self.assertEqual(closes, [])
            self.assertIn("not offered now", logged[-1])

    def test_a_program_key_shows_open_as_its_program_starts_and_idle_as_it_ends_with_no_scan(self):
        """Audit item 5 (docs/evidence/overlay-better): a program's key stayed open up to program.scan_s (2 s) after
        the program closed, where Synapse_Overlay marks it the moment the process it started ends (proc.wait(),
        docs/reference/overlay-buttons/program-slot.md). The press shows it open at once and its end shows it idle at
        once, with no look at the processes in between, and only its own dock is drawn again (the overlay changes
        only that key): rebuilding every dock first held the key's look back by about 0.4 to 1 s in the VM."""
        import threading
        from types import SimpleNamespace
        from unittest import mock
        now = [100.0]
        host = self._host(now, [500, 300, 386, 120])
        t3 = "hud.programs.t3code"
        system = self.hud.registry.get("program.start").states.__self__.system
        ended = threading.Event()
        proc = SimpleNamespace(pid=4243, wait=lambda: 0 if ended.wait(5) else None)
        with mock.patch.object(system, "processes", lambda: []), mock.patch.object(system, "windows", lambda: []), \
                mock.patch.object(system, "popen", lambda *a, **k: proc), \
                mock.patch.object(system, "front", lambda *a: True):
            host.scan_programs()
            self.assertEqual(host.program_states[t3], "idle")
            window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
            window.model = host.model_for(window)
            with mock.patch.object(host, "scan_programs", side_effect=AssertionError("looked at the processes")):
                host.dirty.clear()
                self._click(host, now, 105.0, window)
                host.on_message(window, {"type": "press", "node": t3, "pointer": True, "x": 100, "y": 50})
                self.assertEqual((host.program_states[t3], host.dirty.take()), ("open", (True, {"hud.programs"})))
                ended.set()  # Its own close box: the process it started ends.
                for _ in range(100):
                    if host.program_states[t3] == "idle":
                        break
                    threading.Event().wait(0.01)
                self.assertEqual((host.program_states[t3], host.dirty.take()), ("idle", (True, {"hud.programs"})))
                host.store.listeners[-1]()  # Any other change still draws every dock again.
                self.assertEqual(host.dirty.take(), (True, None))

    def test_a_running_scripts_key_opens_its_close_warning_as_the_overlays(self):
        """Comparison report: a left click on a script the HUD started and still runs failed ('already starting or
        running') where Synapse_Overlay's slot start shows the close warning. The press starts nothing and opens the
        key's menu at Close's warning; a program's key that is open still runs its press (brought to the front)."""
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        t3, press = "hud.programs.t3code", self.store.get("hud.programs.t3code.press")
        fields = {**press["fields"], "inputs": {**press["fields"]["inputs"], "program": r"C:\tools\backup.ps1"}}
        self.store.update(press["id"], {"fields": fields}, press["revision"])
        programs = self.hud.registry.get("program.start").states.__self__
        programs.running[programs.identity({"program": r"C:\tools\backup.ps1"})] = 4242  # Started, still running.
        host.scan_programs()
        self.assertEqual(host.program_states[t3], "open")
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        window.model = host.model_for(window)
        self._click(host, now, 105.0, window)
        host.on_message(window, {"type": "press", "node": t3, "pointer": True, "x": 100, "y": 50})
        self.assertEqual(host.model_for(window)["view"]["open"],
                         {"node": t3, "n": host.open_count, "confirm": "hud.programs.t3code.menu.close"}, logged)
        self.assertNotIn("pressed", logged[-1])  # Nothing was started.

    def test_behaviour_sets_the_option_chosen_and_marks_it(self):
        """program-slot.md: a slot's Behaviour is a radio, Start in the background | Bring to the front, the current
        one marked (the owner's PC once crashed when the old toggle set program.start to False). The option chosen is
        what program.start holds; one not in the list drawn sets nothing."""
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        entry = "hud.programs.t3code.menu.start"
        self.hud.view.set_edit("on")  # The overlay offers the start setting in edit mode.

        def shown():
            window.model = host.model_for(window)
            menu = window.model["menus"]["hud.programs.t3code"]
            return next(e["value"] for s in menu["sections"] for e in s["entries"] if e["id"] == entry)

        start = lambda: self.hud.tree.settings("hud.programs.t3code")["values"]["program"]["start"]  # noqa: E731
        self.assertEqual((start(), shown()), ("background", "background"))
        for at, option, want in ((105.0, "front", "front"), (110.0, "sideways", "front"),
                                 (115.0, "background", "background")):
            self._click(host, now, at, self._in_menu(host, window, "hud.programs.t3code"))
            host.on_message(host.menu_window, {"type": "choose", "node": "hud.programs.t3code", "entry": entry,
                                               "option": option, "pointer": True, "x": 100, "y": 50})
            self.assertEqual((start(), shown()), (want, want), logged)

    def test_move_to_dock_offers_every_other_dock_and_moves_the_button_there(self):
        """Move to dock (menu.button.move) only sent an event nothing handled. The owner's case: T3 Code moved into Control
        left Programs empty, and an empty dock hides outside edit mode. Its list offers every dock he has but the
        button's own, that hidden one too; his real click on a row moves the button there with its behaviour, menu
        and permissions, and the dock shows again. A made-up pick, a loop, a place the kind may not go, a run from no
        menu and an agent without the owner's Approve move nothing."""
        now = [100.0]
        host = self._host(now, [500, 300, 386, 120])
        t3 = "hud.programs.t3code"

        def pick(window, option):
            window.model = host.model_for(window)
            entry = next(e for s in window.model["menus"][t3]["sections"] for e in s["entries"]
                         if e["id"] == "menu.button.move")
            self._click(host, now, now[0] + 5, self._in_menu(host, window, t3))
            host.on_message(host.menu_window, {"type": "choose", "node": t3, "entry": "menu.button.move", "option": option,
                                     "pointer": True, "x": 100, "y": 50})
            return entry

        programs = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        for fake in ("hud.programs", "hud.ask", "store.templates"):  # Not in the list drawn: nothing moves.
            pick(programs, fake)
            self.assertEqual(self.store.get(t3)["parent_id"], "hud.programs")
        entry = pick(programs, "hud.control")
        self.assertEqual((entry["value"], [o["id"] for o in entry["options"]]),
                         ("Programs", ["hud.notifications", "hud.control"]))
        self.assertEqual(self.store.get(t3)["parent_id"], "hud.control")
        self.assertEqual(self.store.get(t3 + ".press")["parent_id"], t3)  # Its behaviour and menu came with it.
        # Empty now: one of the owner's docks, so it shows its + key outside edit mode (hud/new-dock, Synapse_Overlay
        # panel.html buildUserDock); before that branch an empty dock hid outside edit mode.
        self.assertIn("hud.programs", host.wanted())
        self.assertIs(host.model_for(programs).get("empty_key"), True)

        control = self._window(ask=False, node_id="hud.control", frame=None, model=None)
        self.hud.view.show(["hud.programs"], "hide")  # Closed as well.
        entry = pick(control, "hud.programs")
        self.assertEqual((entry["value"], [o["id"] for o in entry["options"]]),
                         ("Control", ["hud.notifications", "hud.programs"]))
        self.assertEqual(self.store.get(t3)["parent_id"], "hud.programs")
        self.assertIn("hud.programs", host.wanted())  # Shown again, out of edit mode.
        self.assertEqual(self.hud.check(self.store.get(t3 + ".press"), self.store.get(t3), run_prepare=False),
                         [])  # Its press still runs from there (started for real in the VM, never on this PC).

        run = self.hud.run(OWNER, "menu.button.move", subject=t3, choice=t3)
        self.assertEqual(run["state"], "failed")  # Inside itself.
        run = self.hud.run(OWNER, "menu.button.move", subject=t3, choice="hud.control.theme")
        self.assertEqual(run["state"], "failed")  # A button holds no button.
        self.assertEqual(self.hud.run(OWNER, "menu.button.move", subject=t3)["state"], "failed")  # Picked nothing.
        self.assertEqual(self.store.get(t3)["parent_id"], "hud.programs")
        run = self.hud.run("agent:alpha", "menu.button.move", subject=t3, choice="hud.control")
        self.assertEqual(run["state"], "waiting")  # An agent asks the owner first.
        self.assertEqual(self.store.get(t3)["parent_id"], "hud.programs")

        host.set_setting("hud.notifications", "frame.locked", True)  # A locked dock takes nothing, so is not offered.
        entry = pick(programs, "hud.notifications")
        self.assertEqual([o["id"] for o in entry["options"]], ["hud.control"])
        self.assertEqual(self.store.get(t3)["parent_id"], "hud.programs")

    def _choose(self, host, now, window, node, entry, real=True, **extra):
        """the owner's real click (or, real False, a page message with no real click) on a menu entry of node."""
        window.model = host.model_for(window)
        menu = self._in_menu(host, window, node)
        if real:
            self._click(host, now, now[0] + 5, menu)
        host.on_message(menu, {"type": "choose", "node": node, "entry": entry, "pointer": True, "x": 100, "y": 50,
                               **extra})

    def _in_menu(self, host, dock, node):
        """The menu window (host.py MENU_DOCK) showing dock's menu of node, as after dock's page said it is open: a
        menu's entries are chosen there."""
        from synapse_hud.host.host import MENU_DOCK
        if host.menu_window is None:
            host.menu_window = self._window(ask=False, menu=True, node_id=MENU_DOCK, visible=True, seq=0, drawn=None)
        if not hasattr(dock, "visible"):
            dock.visible = True
        host.menu_on = (dock, node, getattr(dock, "frame", None))
        host.menu_window.model = dock.model  # Drawn from the dock's model as it is now.
        return host.menu_window

    @staticmethod
    def _entries(model, node):
        return [e["id"] for s in model["menus"][node]["sections"] for e in s["entries"]]

    def test_the_opacity_slider_sets_the_docks_opacity_from_20_to_100_in_steps_of_5(self):
        """fix/dock-controls item 2: the owner moved Opacity in a dock's menu and nothing changed. The page looked for a
        node on the slider (menu entries have none) and the host's choose acted only on toggles and behaviours.
        Synapse_Overlay's Opacity (menus.json: 20 to 100 % by 5) sets the frame's opacity when the slider is let go;
        so does this, on his real mouse only."""
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        opacity = lambda: host.settings("hud.programs")["frame"]["opacity"]  # noqa: E731
        self._choose(host, now, window, "hud.programs", "menu.dock.opacity", value=0.55)
        self.assertEqual(opacity(), 0.55, logged)
        for wrong in (0.53, 0.15, 1.05, "0.5", True, None):  # Off its steps or outside 20-100 %: nothing changes.
            self._choose(host, now, window, "hud.programs", "menu.dock.opacity", value=wrong)
            self.assertEqual(opacity(), 0.55, wrong)
        self._choose(host, now, window, "hud.programs", "menu.dock.opacity", real=False, value=0.3)
        self.assertEqual(opacity(), 0.55)  # No real mouse release: nothing.
        self._choose(host, now, window, "hud.programs", "menu.dock.opacity", value=0.2)
        shown = next(e for s in host.model_for(window)["menus"]["hud.programs"]["sections"] for e in s["entries"]
                     if e["id"] == "menu.dock.opacity")
        self.assertEqual((opacity(), shown["shown"]), (0.2, "20%"))

    def test_the_page_says_a_sliders_value_when_it_is_let_go_and_keeps_the_menu_open(self):
        """fix/dock-controls item 2, the page's half: on release the slider sends its value with where the mouse came
        up (the host matches that to the owner's real release); the click that follows is not a choice and leaves the
        menu open, as Synapse_Overlay's menu stays open; the value shows as it moves. (In the menu window: menu.js.)"""
        out = self._menu_page("""
const row = {dataset: {entry: "menu.dock.opacity", type: "slider"}}, shown = {textContent: ""};
const range = {value: "0.55", dataset: {scale: "100", unit: "%"}, parentNode: {querySelector: () => shown},
               matches: (s) => s === "input[type=range]", closest: (s) => s === "[data-entry]" ? row : null};
handlers.input({target: range});
docHandlers.pointerup({isTrusted: true, pointerType: "mouse", clientX: 40, clientY: 60, timeStamp: 1000});
handlers.change({target: range, isTrusted: true, timeStamp: 1010});
handlers.click({target: range, isTrusted: true, detail: 1, clientX: 40, clientY: 60});
console.log(JSON.stringify({shown: shown.textContent, chose: posts.filter((p) => p.type === "choose"),
                            shut: posts.filter((p) => p.type === "menu_state").length}));
""")
        self.assertEqual(out, {"shown": "55%", "shut": 0,
                               "chose": [{"type": "choose", "node": "hud.programs", "entry": "menu.dock.opacity",
                                          "value": 0.55, "pointer": True, "x": 40, "y": 60}]})

    def test_the_title_bars_more_button_opens_the_docks_menu(self):
        """fix/dock-controls item 1: the ⋯ on a dock's title bar did nothing (the page sent control menu; the host
        acts only on lock and close). As Synapse_Overlay's ⋯ (host.py popup), it opens the dock's menu, and shuts it
        when pressed again; opening a menu acts for no one, as a right-click does."""
        out = self._page("""
window.synapseHud.draw({view: {edit: true, frame: FRAME}, styles: {}, menus: {"hud.programs": {sections: []}}}, 2);
const bar = target({"[data-control]": {dataset: {control: "menu"}}, "[data-node]": {dataset: {node: "hud.programs"}}});
const click = () => handlers.click({target: bar, isTrusted: true, detail: 1, clientX: 5, clientY: 5});
click(); const opened = menuShown();
click(); const shut = menuShown();
console.log(JSON.stringify({opened, shut, sent: posts.map((p) => p.type).filter((t) => t !== "drawn")}));
""")
        self.assertEqual(out, {"opened": "hud.programs", "shut": None,
                               "sent": ["ready", "menu_view", "menu", "menu_view"]})

    def test_a_key_pressed_again_shuts_the_menu_it_opened(self):
        """Comparison report, 16 November 2026 (seen in a VM with Theme): pressing Theme or Docks again left its menu
        open, since each press hands the page a new opening. As Synapse_Overlay's second press (cog.py 569-580), an
        opening of the menu already showing shuts it; the next press opens it again."""
        out = self._page("""
const menus = {"hud.control.theme": {sections: []}};
const press = (n) => window.synapseHud.draw({view: {open: {node: "hud.control.theme", n: n}, frame: FRAME}, styles: {},
                                            menus}, n + 10);
press(1); const first = menuShown();
press(2); const second = menuShown();
press(3); const third = menuShown();
console.log(JSON.stringify([first, second, third]));
""")
        self.assertEqual(out, ["hud.control.theme", None, "hud.control.theme"])

    def test_a_dock_with_nothing_changed_is_not_built_again_or_sent(self):
        """the owner: the HUD redrew every shown dock on any change; on his store Control and Programs each took about
        100 ms to build, one after another, and every page rebuilt its whole drawing. As Synapse_Overlay sends only
        the key that changed (docs/reference/overlay-buttons/update-path.md), a program starting changes Programs
        alone: Control is neither built again nor handed anything, and Programs' page is sent only the parts that
        changed, against the model it holds."""
        import json

        from synapse_hud.host import host as host_module
        host = self._host([100.0], [500, 300, 386, 120])
        windows = {d: host_module.Window(host, d) for d in ("hud.control", "hud.programs")}
        for w in windows.values():
            self.addCleanup(w.close)

        def sync():
            now = host.current_view()
            return {d: w.draw(host.model_for(w, now)) for d, w in windows.items()}

        self.assertEqual(sync(), {"hud.control": True, "hud.programs": True})
        self.assertEqual({d: set(json.loads(w.payload(w.model, w.seq))) for d, w in windows.items()},
                         {"hud.control": {"full"}, "hud.programs": {"full"}})  # The page holds nothing yet.
        built = dict(host.models.built)
        self.assertEqual(sync(), {"hud.control": False, "hud.programs": False})  # Nothing changed: nothing built.
        host.program_states = {"hud.programs.t3code": "open"}
        self.assertEqual(sync(), {"hud.control": False, "hud.programs": True})
        self.assertEqual(host.models.built, {**built, "hud.programs": built["hud.programs"] + 1})
        programs = windows["hud.programs"]
        sent = json.loads(programs.payload(programs.model, programs.seq))
        self.assertEqual((sent["base"], sent["del"]), (1, []))
        self.assertEqual(sorted(tuple(k) for k, _ in sent["set"]),  # Its state, its open menu and that menu's icons.
                         [("assets", "icon.open"), ("assets", "icon.sync"), ("menus", "hud.programs.t3code"),
                          ("view", "states")])

    def test_each_dock_drawn_for_a_press_logs_press_to_drawn(self):
        """So speed can be read on the owner's PC: each dock drawn again for his press logs how long from his raw press
        to its page having drawn, once; a page's own drawing straight after a press on it (a right-click menu) says
        the page's own figure."""
        from synapse_hud.host import host as host_module
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        window = host_module.Window(host, "hud.control")
        self.addCleanup(window.close)
        window.hwnd = 1
        window.draw(host.model_for(window))  # Drawn before his click: not timed.
        self._click(host, now, 105.0, window)  # His press at 105.0, its click at 105.2.
        host.on_message(window, {"type": "press", "node": "hud.control.edit", "pointer": True, "x": 100, "y": 50})
        window.draw(host.model_for(window))  # Edit mode on: drawn again for his click.
        window.hwnd = 0  # No window to place: only the drawn message's own work.
        drawn = {"type": "drawn", "x": 0, "y": 0, "width": 1, "height": 1, "dock_width": 1, "dock_height": 1}
        now[0] = 105.25
        host.on_message(window, {**drawn, "seq": window.seq})
        host.on_message(window, {**drawn, "seq": window.seq})  # Drawn again: logged once.
        host.on_message(window, {**drawn, "seq": window.seq, "local_ms": 12})
        self.assertEqual([line for line in logged if " drawn " in line],
                         ["hud.control: drawn 250 ms after the owner's press on hud.control",
                          "hud.control: drawn 12 ms after its own press (the page's own drawing)"])

    def test_the_page_keeps_every_element_that_did_not_change(self):
        """Every redraw replaced the page's whole drawing (container.replaceChildren), where Synapse_Overlay changes
        only the key a change is for. draw.js lays the new drawing over the one shown: unchanged elements stay the
        same elements (so scroll, focus and hover stay), a key that moved is moved, a changed attribute or text is
        changed in place, a new key comes in, a gone one goes, the field typed in keeps what it holds while another
        field takes the drawing's value, and an image showing another address is put in afresh. Inline style goes
        through the element's style object: set as an attribute in the VM, WebView2 kept the old declaration and the
        Settings window drew 1100 px wide in an 853 px frame (the stand-in keeps style apart from attributes, so)."""
        import json
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "draw.js"
        script = r"""
class N {
  constructor(type, name) { Object.assign(this, {nodeType: type, nodeName: name, childNodes: [], parentNode: null,
    attrs: new Map(), nodeValue: null, value: "", checked: false, style: {cssText: ""}}); }
  get attributes() { return [...this.attrs].map(([name, value]) => ({name, value})); }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  setAttribute(n, v) { this.attrs.set(n, String(v)); }
  removeAttribute(n) { this.attrs.delete(n); }
  hasAttribute(n) { return this.attrs.has(n); }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] || null : null; }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    this.childNodes.splice(ref ? this.childNodes.indexOf(ref) : this.childNodes.length, 0, n); n.parentNode = this;
    return n;
  }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { this.childNodes.splice(this.childNodes.indexOf(n), 1); n.parentNode = null; return n; }
}
const T = (t) => { const n = new N(3, "#text"); n.nodeValue = t; return n; };
const E = (name, attrs, kids, value) => {
  const e = new N(1, name);
  Object.entries(attrs || {}).forEach(([k, v]) => { if (k === "style") e.style.cssText = v; else e.setAttribute(k, v); });
  (kids || []).forEach((k) => e.appendChild(typeof k === "string" ? T(k) : k));
  if (value !== undefined) e.value = value;
  return e;
};
globalThis.window = {}; globalThis.document = {};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
const key = (id, state, label) => E("BUTTON", {class: "key", "data-node": id, "data-state": state}, [label]);
const draw = (a, b, c, field, other, src) => E("SECTION", {class: "dock", "data-node": "dock", style: "width: " + (c ? 829 : 1100) + "px;"}, [
  E("DIV", {class: "row"}, [a, b, c].filter(Boolean)),
  E("INPUT", {"data-fid": "find"}, [], field), E("INPUT", {"data-fid": "name"}, [], other), E("IMG", {src: src})]);
const host = E("DIV", {id: "hud"});
window.SynapseDraw.morph(host, [draw(key("a", "idle", "A"), key("b", "idle", "B"), null, "", "", "x.png")]);
const was = host.firstChild, row = was.firstChild, [a, b] = row.childNodes, [find, name, img] = was.childNodes.slice(1);
find.value = "typ"; name.value = "old";  // the owner types in find; name holds what it was drawn with.
window.SynapseDraw.morph(host, [draw(key("c", "idle", "C"), key("a", "open", "A2"), key("b", "idle", "B"),
                                     "server", "new", "y.png")], find);
const now = host.firstChild, kids = now.firstChild.childNodes;
console.log(JSON.stringify({
  dock: now === was, width: now.style.cssText, row: now.firstChild === row, order: kids.map((k) => k.getAttribute("data-node")),
  a: kids[1] === a, b: kids[2] === b, aState: a.getAttribute("data-state"), aText: a.firstChild.nodeValue,
  find: [now.childNodes[1] === find, find.value], name: [now.childNodes[2] === name, name.value],
  img: [now.childNodes[3] === img, now.childNodes[3].getAttribute("src")]}));
window.SynapseDraw.morph(host, [draw(key("a", "open", "A2"), null, null, "", "", "y.png")]);
console.log(JSON.stringify({gone: host.firstChild.firstChild.childNodes.map((k) => k.getAttribute("data-node")),
                            kept: host.firstChild.firstChild.firstChild === a}));
"""
        out = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        first, last = (json.loads(line) for line in out.stdout.strip().splitlines()[-2:])
        self.assertEqual(first, {"dock": True, "width": "width: 829px;", "row": True, "order": ["c", "a", "b"], "a": True, "b": True,
                                 "aState": "open", "aText": "A2", "find": [True, "typ"], "name": [True, "new"],
                                 "img": [False, "y.png"]})
        self.assertEqual(last, {"gone": ["a"], "kept": True})

    def test_a_page_sent_a_change_applies_it_to_the_model_it_holds_or_asks_for_it_whole(self):
        """The host sends a change as the parts of the model that differ (host.py payload); the page lays them over
        the model it holds and draws that. A change made against a model the page does not hold (it loaded afresh)
        is not drawn: the page asks for the model whole."""
        out = self._page("""
const base = {root: "d", nodes: {d: {kind: "dock"}, k: {kind: "button"}}, view: {edit: false, states: {}},
              styles: {}, menus: {}};
window.synapseHud.draw({full: base}, 5);
window.synapseHud.draw({base: 5, set: [[["view", "states"], {k: "open"}], [["nodes", "k2"], {kind: "button"}]],
                        del: [["nodes", "k"]]}, 6);
const after = draws[draws.length - 1];
const n = draws.length;
window.synapseHud.draw({base: 4, set: [[["view", "edit"], true]], del: []}, 7);
console.log(JSON.stringify([after.states, after.edit, draws.length === n, posts.filter((p) => p.type === "resync").length]));
""")
        self.assertEqual(out, [{"k": "open"}, False, True, 1])

    def test_a_tooltip_goes_when_the_keys_drawn_change_under_a_still_pointer(self):
        """Lane 1's bell VM run, 16 November 2026: after Show everything the tooltip read Hide everything while the
        pointer rested on the bell, since the keys moved under a pointer that had not. As the overlay's Windows
        tooltip, a change in the keys drawn takes the tooltip away; a redraw with the same keys keeps it."""
        out = self._page("""
const keys = (ids, omit) => ({view: {omit}, styles: {}, menus: {},
  nodes: Object.fromEntries(ids.map((id) => [id, {kind: "button"}]))});
const all = ["n.hide", "n.voice", "n.bell"];
window.synapseHud.draw(keys(all, ["n.voice", "n.bell"]), 1);
globalThis.setTimeout = (f) => { f(); return 0; };  // The hover delay passes at once.
handlers.pointerover({target: {closest: () => ({dataset: {node: "n.hide"}})}, screenX: 5, screenY: 5});
const tip = () => (posts.filter((p) => p.type === "tip").pop() || {}).node || null;
const shown = tip();
window.synapseHud.draw(keys(all, ["n.voice", "n.bell"]), 2);
const same = tip();
window.synapseHud.draw(keys(all, []), 3);
console.log(JSON.stringify([shown, same, tip()]));
""")
        self.assertEqual(out, ["n.hide", "n.hide", None])

    def test_a_press_puts_off_the_tooltip_still_to_come(self):
        """the owner clicked a key just before its tooltip showed and nothing happened. In the VM the tooltip showed while
        the button was down: it grew the window to the left, the page shifted the dock at once and the host moved the
        window 14 ms later, so the release landed on the next key and no click fired. A press puts off the pending
        tooltip and none starts while a button is held; pointed at again with the button up, a key's tooltip shows."""
        out = self._page("""
const timers = new Map(); let ids = 0;
globalThis.setTimeout = (f) => { timers.set(++ids, f); return ids; };
globalThis.clearTimeout = (id) => timers.delete(id);
const run = () => { const due = [...timers.values()]; timers.clear(); due.forEach((f) => f()); };
window.synapseHud.draw({view: {}, nodes: {}, styles: {}, menus: {}}, 2);
const onKey = (id, x, buttons) => ({target: {closest: (s) => s === ".key" ? {dataset: {node: id}} : null},
                                    screenX: x, screenY: 5, buttons});
const tip = () => (posts.filter((p) => p.type === "tip").pop() || {}).node || null;
handlers.pointerover(onKey("k.edit", 5, 0));
docHandlers.pointerdown({button: 0, isTrusted: true, pointerType: "mouse", clientX: 5, clientY: 5, timeStamp: 1,
                         target: {closest: () => null}});
run();
const pressed = tip();
handlers.pointerover(onKey("k.docks", 9, 1)); run();
const held = tip();
handlers.pointerover(onKey("k.theme", 12, 0)); run();
console.log(JSON.stringify([pressed, held, tip()]));
""")
        self.assertEqual(out, [None, None, "k.theme"])

    def test_a_tooltip_shows_without_drawing_the_dock_again_or_changing_its_box(self):
        """docs/evidence/click-under-tooltip: Edit's tooltip overhung its dock, so showing it grew the window to the
        left; the page moved the dock in its window at once and the host moved the window 14 to 47 ms later, and a
        click pressed in between landed on the next key and did nothing. The page now draws nothing for a tooltip and
        reports no new box: it says which key's tooltip shows, with the key's and the dock's boxes in its frame, for
        the tooltip window, and says none when the pointer leaves."""
        out = self._page("""
const box = (left, top, width, height) => () => ({left, top, width, height, right: left + width, bottom: top + height});
const dock = {getBoundingClientRect: box(30, 4, 300, 44)};
const key = {dataset: {node: "k.edit"}, getBoundingClientRect: box(40, 8, 36, 36), closest: (s) => s === ".dock" ? dock : null};
hud.querySelectorAll = (s) => s === ".key[data-node]" ? [key] : [];
hud.getBoundingClientRect = box(-20, 0, 853, 506);  // The frame, shifted so the dock is at the window's top left.
const frame = {width: 853, height: 506, x: 50, y: 4};
window.synapseHud.draw({view: {frame}, nodes: {}, styles: {}, menus: {}}, 2);
const drawn = () => posts.filter((p) => p.type === "drawn").length, before = [draws.length, drawn()];
globalThis.setTimeout = (f) => { f(); return 0; };  // The hover delay passes at once.
handlers.pointerover({target: {closest: (s) => s === ".key" ? key : null}, screenX: 5, screenY: 5});
const shown = posts.filter((p) => p.type === "tip").pop();
handlers.pointerleave({screenX: 9, screenY: 400});
const gone = posts.filter((p) => p.type === "tip").pop();
console.log(JSON.stringify([draws.length - before[0], drawn() - before[1], shown, gone]));
""")
        frame = {"width": 853, "height": 506, "x": 50, "y": 4}
        self.assertEqual(out, [0, 0, {"type": "tip", "node": "k.edit", "key": [60, 8, 36, 36], "dock": [50, 4, 300, 44],
                                      "frame": frame}, {"type": "tip", "node": None}])

    def test_a_tooltip_showing_is_said_again_when_its_key_changes_state(self):
        """Review of fix/click-under-tooltip: Voice pressed under its tooltip turns off and reads Unmute, but its box
        and the frame stay the same, so the page did not say the tooltip again and the tooltip window kept reading
        Mute. The page says it again when what it reads changes (the key's state), not when nothing does."""
        out = self._page("""
const box = (left, top, width, height) => () => ({left, top, width, height, right: left + width, bottom: top + height});
const key = {dataset: {node: "n.voice"}, getBoundingClientRect: box(40, 8, 36, 36), closest: () => null};
hud.querySelectorAll = (s) => s === ".key[data-node]" ? [key] : [];
const frame = {width: 853, height: 506, x: 50, y: 4};
const model = (state, seq) => window.synapseHud.draw({view: {frame, states: {"n.voice": state}}, root: "n",
  nodes: {"n.voice": {kind: "button"}}, styles: {}, menus: {}}, seq);
model("on", 2);
globalThis.setTimeout = (f) => { f(); return 0; };  // The hover delay passes at once.
handlers.pointerover({target: {closest: (s) => s === ".key" ? key : null}, screenX: 5, screenY: 5});
const tips = () => posts.filter((p) => p.type === "tip" && p.node).length, shown = tips();
model("on", 3);
const same = tips();
model("off", 4);
console.log(JSON.stringify([shown, same, tips()]));
""")
        self.assertEqual(out, [1, 1, 2])

    def test_a_tooltip_shows_in_its_own_window_beside_its_key_and_the_dock_window_never_moves(self):
        """docs/evidence/click-under-tooltip: a tooltip drawn in the dock's window moved the window's origin, and clicks
        pressed as it showed did nothing. The host draws it in the tooltip window from the dock's model and puts that
        window where the page placed the tooltip in the dock's frame; the dock's window is never placed for it. A
        dock saying none takes its own tooltip away (put away, never hidden), not another dock's."""
        from unittest import mock

        from synapse_hud.host import host as host_module
        host = self._host([100.0], [0, 0, 1, 1])
        frame = {"width": 853, "height": 506, "x": 400, "y": 0}
        key = {"kind": "button", "fields": {"label": "Edit"}}
        model = {"root": "hud.control", "nodes": {"hud.control": {"kind": "dock"}, "hud.control.edit": key},
                 "styles": {"button": {"options": {}}}, "vars": {"--t-ink": "#fff"}, "theme": {"id": "t"}, "look": {},
                 "view": {"states": {"hud.control.edit": "on"}, "frame": frame}}
        dock = self._window(ask=False, node_id="hud.control", model=model, frame=frame, dock=[600, 0, 450, 66],
                            visible=True)
        other = self._window(ask=False, node_id="hud.programs", model=model, frame=frame, dock=[0, 700, 300, 66],
                             visible=True)
        handed = []

        def draw(m):
            handed.append(m)
            tip.seq += 1
            return True
        tip = self._window(ask=False, tip=True, node_id=host_module.TIP_DOCK, seq=0, drawn=None, visible=False,
                           follow_scale=lambda s: None, draw=draw)
        tip.hwnd, host.tip_window = 9, tip
        calls = []
        with mock.patch.object(host_module.win32, "scale", return_value=1.5),                 mock.patch.object(host_module.win32, "place", side_effect=lambda h, r: calls.append(("place", h))),                 mock.patch.object(host_module.win32, "bring_back", side_effect=lambda h, r: calls.append(("back", h, r))),                 mock.patch.object(host_module.win32, "to_front", side_effect=lambda h, r=None: calls.append(("front", h))),                 mock.patch.object(host_module.win32, "put_away", side_effect=lambda h: calls.append(("away", h))),                 mock.patch.object(host_module.win32, "show", side_effect=lambda h: calls.append(("show", h))):
            host.on_message(dock, {"type": "tip", "node": "hud.control.edit", "key": [440, 4, 36, 36],
                                   "dock": [400, 0, 300, 44], "frame": frame})
            self.assertEqual(handed[-1]["nodes"], {"hud.control.edit": key})
            self.assertEqual(handed[-1]["view"], {"states": {"hud.control.edit": "on"}, "frame": frame, "tip": {
                "node": "hud.control.edit", "key": [440, 4, 36, 36], "dock": [400, 0, 300, 44]}})
            host.on_message(tip, {"type": "drawn", "node": "hud.control.edit", "x": 350, "y": 50, "width": 200,
                                  "height": 60, "frame": frame, "seq": 1})
            self.assertEqual(calls, [("back", tip.hwnd, [525, 75, 300, 90]), ("show", tip.hwnd), ("front", tip.hwnd)])
            host.on_message(other, {"type": "tip", "node": None})  # Another dock's none.
            self.assertTrue(tip.visible)
            host.on_message(dock, {"type": "tip", "node": None})
            self.assertEqual(calls[-1], ("away", tip.hwnd))
            self.assertFalse(tip.visible)
            self.assertNotIn(("place", dock.hwnd), calls)

    def test_a_dock_page_loaded_afresh_takes_away_its_tooltip_and_menu(self):
        """Issue 192 item 2: a dock's page that reloads (a WebView2 crash) while its tooltip or menu shows holds none,
        and never says the one shown has gone, so it stayed until a dock was hidden or another was asked for. The
        page's ready puts away the tooltip and menu windows' drawing for that dock, not another dock's."""
        import threading
        from unittest import mock

        from synapse_hud.host import host as host_module
        host = self._host([100.0], [0, 0, 1, 1])
        frame = {"width": 853, "height": 506, "x": 400, "y": 0}
        model = {"root": "d", "nodes": {"d": {"kind": "dock"}, "d.k": {"kind": "button", "fields": {}}},
                 "menus": {"d.k": {"sections": []}}, "styles": {}, "vars": {}, "theme": {}, "look": {},
                 "view": {"frame": frame}}
        dock, other = (self._window(ask=False, node_id=n, model=model, frame=frame, dock=[600, 0, 450, 66], visible=True,
                                    lock=threading.RLock(), ready=threading.Event(), sent=None, paged=None)
                       for n in ("d", "e"))

        def drawer(**fields):
            w = self._window(ask=False, seq=0, drawn=None, visible=False, follow_scale=lambda s: None, **fields)
            w.draw = lambda m: setattr(w, "seq", w.seq + 1) or True
            w.hwnd = 9
            return w
        tip = host.tip_window = drawer(tip=True, node_id=host_module.TIP_DOCK)
        menu = host.menu_window = drawer(menu=True, node_id=host_module.MENU_DOCK)
        boxes = {"key": [440, 4, 36, 36], "dock": [400, 0, 300, 44], "frame": frame}
        drawn = {"type": "drawn", "node": "d.k", "x": 1, "y": 1, "width": 9, "height": 9, "frame": frame, "seq": 1}
        with mock.patch.multiple(host_module.win32, bring_back=lambda h, r: None, to_front=lambda h, r=None: None,
                                 put_away=lambda h: None, show=lambda h: None):
            host.on_message(dock, {"type": "tip", "node": "d.k", **boxes})
            host.on_message(tip, drawn)
            host.on_message(dock, {"type": "menu_view", "node": "d.k", "bar": None, **boxes})
            host.on_message(menu, drawn)
            self.assertEqual((tip.visible, menu.visible), (True, True))
            host.on_message(other, {"type": "ready"})  # Another dock's page loaded: this dock's stay.
            self.assertEqual((tip.visible, menu.visible), (True, True))
            host.on_message(dock, {"type": "ready"})
            self.assertEqual((tip.visible, menu.visible, host.tip_on, host.menu_on), (False, False, None, None))

    def test_a_tooltip_or_menu_showing_is_said_again_when_the_theme_changes(self):
        """Issue 192 item 3: a theme changed while a tooltip showed kept the old look until the pointer moved to another
        key, since the page said the tooltip again only when the key's record, state or value changed. The tooltip and
        menu windows draw in the dock's look (styles, vars, theme, look), so a change there is said again; a redraw
        with the same look is not."""
        out = self._page("""
const box = (left, top, width, height) => () => ({left, top, width, height, right: left + width, bottom: top + height});
const key = {dataset: {node: "n.voice"}, getBoundingClientRect: box(40, 8, 36, 36), closest: () => null};
hud.querySelectorAll = (s) => s === ".key[data-node]" ? [key] : [];
hud.querySelector = (s) => s === '[data-node="n.voice"]' ? key : null;
const frame = {width: 853, height: 506, x: 50, y: 4};
const model = (ink, seq) => window.synapseHud.draw({view: {frame, states: {"n.voice": "on"}}, root: "n",
  nodes: {"n.voice": {kind: "button"}}, styles: {}, menus: {"n.voice": {sections: [], right_click: true}},
  vars: {"--t-ink": ink},
  theme: {id: ink}, look: {}}, seq);
model("light", 2);
globalThis.setTimeout = (f) => { f(); return 0; };  // The hover delay passes at once.
handlers.pointerover({target: {closest: (s) => s === ".key" ? key : null}, screenX: 5, screenY: 5});
const tips = () => posts.filter((p) => p.type === "tip" && p.node).length, tip = [tips()];
model("light", 3); tip.push(tips());
model("dark", 4); tip.push(tips());
handlers.contextmenu({preventDefault() {}, target: target({"[data-node]": key})});
const menus = () => posts.filter((p) => p.type === "menu_view" && p.node).length, menu = [menus()];
model("dark", 5); menu.push(menus());
model("light", 6); menu.push(menus());
console.log(JSON.stringify({tip, menu}));
""")
        self.assertEqual(out, {"tip": [1, 1, 2], "menu": [1, 1, 2]})

    def test_an_opening_at_a_warning_shows_that_warning(self):
        """A running script's key opens its menu at Close's warning (the host's opening carries confirm), as
        Synapse_Overlay's left click on a running script shows the close warning."""
        out = self._page("""
SynapseDraw.warningOf = (menu, id) => (menu && id === "s.menu.close") ? {id} : null;
const menus = {"s": {sections: []}};
window.synapseHud.draw({view: {open: {node: "s", n: 1, confirm: "s.menu.close"}, frame: FRAME}, styles: {}, menus}, 11);
const warned = posts.filter((p) => p.type === "menu_view").pop();
console.log(JSON.stringify([warned.node, warned.confirm]));
""")
        self.assertEqual(out, ["s", "s.menu.close"])

    def test_a_right_click_opens_only_an_app_keys_menu_and_shuts_as_the_overlays(self):
        """program-slot.md Right click (Synapse_Overlay panel.html:1307-1321, 1398-1404, 4253): a right-click on the
        dock, or on a key whose menu is not a right-click menu, opens nothing; on an app key it opens its run menu, and
        again on the same key shuts it. A press on the dock off that key shuts it, a right press on that key leaves it
        to its right-click, and edit mode turning on shuts it. In edit mode the key's menu shows where the dock's
        menu does (its anchor is the dock)."""
        out = self._page("""
const box = (left, top, width, height) => () => ({left, top, width, height, right: left + width, bottom: top + height});
const key = {dataset: {node: "hud.programs.paint"}, getBoundingClientRect: box(40, 8, 36, 36), closest: () => null};
const other = {dataset: {node: "hud.programs.notes"}, getBoundingClientRect: box(80, 8, 36, 36), closest: () => null};
hud.querySelector = (s) => s === '[data-node="hud.programs.paint"]' ? key : null;
hud.firstChild.getBoundingClientRect = box(30, 4, 300, 44);
const menus = {"hud.programs": {sections: []}, "hud.control.theme": {sections: []},
               "hud.programs.paint": {sections: [], right_click: true}};
const draw = (edit, n) => window.synapseHud.draw({view: {edit, frame: FRAME}, root: "hud.programs", nodes: {},
                                                   styles: {}, menus}, n);
draw(false, 2);
const right = (k) => handlers.contextmenu({preventDefault() {}, target: target({"[data-node]": k})});
const down = (k, button) => docHandlers.pointerdown({target: target({"[data-node]": k}), button, isTrusted: true,
                                                     pointerType: "mouse", clientX: 1, clientY: 1});
const seen = [];
openMenu(); seen.push(menuShown());  // The dock itself.
right({dataset: {node: "hud.control.theme"}}); seen.push(menuShown());  // A key with no right-click menu.
right(key); seen.push(menuShown());
right(key); seen.push(menuShown());  // Again: shut.
right(key); down(key, 2); seen.push(menuShown());  // Its own right press: left to the right-click.
down(other, 0); seen.push(menuShown());  // A press on the dock off the key: shut.
right(key); draw(true, 3); seen.push(menuShown());  // Edit mode turning on: shut.
right(key); const inDock = posts.filter((p) => p.type === "menu_view").pop();
console.log(JSON.stringify({seen, anchor: [inDock.node, inDock.key]}));
""")
        self.assertEqual(out, {"seen": [None, None, "hud.programs.paint", None, "hud.programs.paint", None, None],
                               "anchor": ["hud.programs.paint", [30, 4, 300, 44]]})

    def test_a_choices_option_is_chosen_with_it_and_the_menu_stays_open(self):
        """program-slot.md: Behaviour and Layout are radios (Synapse_Overlay panel.html choiceLine): pressing another
        option sends it and the menu stays open; the option already marked sends nothing."""
        import json
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "menu.js"
        script = """
const handlers = {}, posts = [];
const el = () => ({style: {setProperty() {}, removeProperty() {}}, querySelectorAll: () => [], scrollTop: 0,
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener: (t, f) => { handlers[t] = f; }});
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}, devicePixelRatio: 1,
                     pywebview: {api: {page_message: (m) => posts.push(m)}}};
globalThis.SynapseDraw = {menu: () => el(), pickerOf: () => null, warningOf: () => null};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
const target = (map) => ({closest: (s) => map[s] || null, matches: () => false});
const show = (view, menus) => {
  window.synapseHud.draw({full: {view: Object.assign({frame: {width: 800, height: 600, x: 10, y: 10},
    menu: "hud.programs"}, view), menus}}, 1);
  posts.splice(0);
};
""" + """
const menus = {"hud.programs": {sections: [{entries: [{id: "t.menu.layout", entry_type: "choice", label: "Layout",
  value: "off", options: [{id: "off", label: "Off"}, {id: "start", label: "When it starts"}]}]}]}};
show({}, menus);
const entry = {dataset: {entry: "t.menu.layout", type: "choice"}, contains: () => true};
const pick = (option, on) => handlers.click({isTrusted: true, detail: 1, clientX: 5, clientY: 5, target: target({
  "[data-entry]": entry, "[data-option]": {dataset: {option}, getAttribute: () => String(on)}})});
pick("off", true); const marked = posts.splice(0);
pick("start", false); const chosen = posts.splice(0);
console.log(JSON.stringify({marked, chosen}));
"""
        run = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(run.returncode, 0, run.stderr)
        out = json.loads(run.stdout.strip().splitlines()[-1])
        self.assertEqual(out, {"marked": [], "chosen": [{"type": "choose", "node": "hud.programs",
                                                         "entry": "t.menu.layout", "option": "start", "pointer": True,
                                                         "x": 5, "y": 5}]})

    def test_rename_commits_on_enter_tab_or_blur_and_escape_puts_it_back(self):
        """the owner, 19 November 2026: Rename alone commits on Enter, Tab or blur. In the menu window (menu.js), its line
        opens only by the owner's click (field_open, which the host checks); in the open field Enter, Tab and leaving it
        each send its text once, marked as a key's commit; Escape puts the old text back and sends nothing; another
        field's Enter sends nothing."""
        import json
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "menu.js"
        script = """
const handlers = {}, doc = {}, posts = [];
const el = () => ({style: {setProperty() {}, removeProperty() {}}, querySelectorAll: () => [], scrollTop: 0,
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener: (t, f) => { handlers[t] = f; }});
globalThis.document = {getElementById: () => hud, addEventListener: (t, f) => { doc[t] = f; }};
globalThis.window = {addEventListener() {}, devicePixelRatio: 1,
                     pywebview: {api: {page_message: (m) => posts.push(m)}}};
globalThis.SynapseDraw = {menu: () => el(), pickerOf: () => null, warningOf: () => null};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
window.synapseHud.draw({full: {view: {frame: {width: 800, height: 600, x: 0, y: 0}, menu: "hud.programs"},
  menus: {"hud.programs": {sections: []}}}}, 1);
posts.splice(0);
const entry = {dataset: {entry: "hud.programs.menu.rename"}};
const field = (commit) => {
  const f = {value: "Programs", dataset: commit ? {commit: "keys", was: "Programs"} : {},
             matches: () => true, closest: (s) => s === "[data-entry]" ? entry : null};
  f.blur = () => doc.focusout({target: f});
  doc.focusin({target: f});
  return f;
};
const key = (f, k) => doc.keydown({target: f, key: k, preventDefault() {}});
const out = {};
handlers.click({isTrusted: true, detail: 1, clientX: 5, clientY: 5, target: {closest: (s) => s === "[data-entry]" ?
  {dataset: {entry: "hud.programs.menu.rename", type: "opens"}} : null}});
out.open = posts.splice(0);
for (const k of ["Enter", "Tab"]) { const f = field(true); f.value = "By " + k; key(f, k); out[k] = posts.splice(0); }
let f = field(true); f.value = "By blur"; f.blur(); out.blur = posts.splice(0);
f = field(true); f.value = "Typed"; key(f, "Escape"); out.escape = [f.value, posts.splice(0)];
f = field(true); key(f, "Enter"); out.unchanged = posts.splice(0);
f = field(false); f.value = "Other"; key(f, "Enter"); out.other = posts.splice(0);
console.log(JSON.stringify(out));
"""
        run = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(run.returncode, 0, run.stderr)
        out = json.loads(run.stdout.strip().splitlines()[-1])
        said = lambda text: {"type": "choose", "node": "hud.programs", "entry": "hud.programs.menu.rename",  # noqa
                             "value": text, "key": True}
        close, focus, blur = ({"type": "menu_state", "node": "hud.programs", "close": True}, {"type": "focus"},
                              {"type": "blur"})
        self.assertEqual(out["open"], [{"type": "field_open", "node": "hud.programs",
                                        "entry": "hud.programs.menu.rename", "pointer": True, "x": 5, "y": 5}])
        self.assertEqual(out["Enter"], [focus, said("By Enter"), close, blur])
        self.assertEqual(out["Tab"], [focus, said("By Tab"), close, blur])
        self.assertEqual(out["blur"], [focus, said("By blur"), blur])
        self.assertEqual(out["escape"], ["Programs", [focus, blur]])
        self.assertEqual(out["unchanged"], [focus, blur])  # The same name: nothing to save.
        self.assertEqual(out["other"], [focus, blur])  # Not Rename: a key saves nothing.

    def test_escape_or_another_docks_menu_shuts_the_menu_showing(self):
        """program-slot.md the menu window: it shuts on Escape (the host reads it every style.menu watch_ms, as
        Synapse_Overlay's Popup._watch) and when another part's menu takes the window; Escape already held when it
        opened counts only once let go and pressed again, and a field in the menu window with the keyboard keeps its
        own Escape (it puts the text back)."""
        import threading
        from unittest import mock

        from synapse_hud.host import host as host_module
        host = self._host([100.0], [0, 0, 1, 1])
        frame = {"width": 853, "height": 506, "x": 400, "y": 0}
        model = {"root": "d", "nodes": {"d": {"kind": "dock"}, "d.k": {"kind": "button", "fields": {}},
                                        "e": {"kind": "dock"}, "e.k": {"kind": "button", "fields": {}}},
                 "menus": {"d.k": {"sections": []}, "e.k": {"sections": []}}, "styles": {}, "vars": {}, "theme": {},
                 "look": {}, "view": {"frame": frame}}
        dock, other = (self._window(ask=False, node_id=n, model=model, frame=frame, dock=[600, 0, 450, 66],
                                    visible=True, lock=threading.RLock(), ready=threading.Event(), sent=None,
                                    paged=None, menu_open=True)
                       for n in ("d", "e"))
        menu = host.menu_window = self._window(ask=False, menu=True, node_id=host_module.MENU_DOCK, seq=0, drawn=None,
                                               visible=False, focused=False, follow_scale=lambda s: None)
        menu.draw = lambda m: True
        boxes = {"key": [440, 4, 36, 36], "dock": [400, 0, 300, 44], "frame": frame, "bar": None}
        keys, reads = [True, True, True, False, True], []

        def escape():
            reads.append("d" in host.closes)  # Whether it had shut before this read.
            return keys[len(reads) - 1] if len(reads) <= len(keys) else False

        def shut(window):
            for _ in range(500):
                if window.node_id in host.closes:
                    return True
                threading.Event().wait(0.01)
            return False
        with mock.patch.multiple(host_module.win32, escape_down=escape, put_away=lambda h: None):
            host.on_message(dock, {"type": "menu_view", "node": "d.k", **boxes})
            self.assertTrue(shut(dock))
            self.assertEqual(reads[:5], [False] * 5)  # Held from the opening: only the press after it let go counts.
            host.closes.clear()
            host.on_message(other, {"type": "menu_view", "node": "e.k", **boxes})  # Its menu takes the window.
            self.assertEqual((list(host.closes), host.menu_on[0]), (["d"], other))
            host.closes.clear()
            menu.focused = True
            reads.clear()
            keys[:] = [False, True, False, True]
            threading.Event().wait(0.3)
            self.assertNotIn("e", host.closes)  # A field in the menu window with the keyboard: its own Escape.
            host.on_message(other, {"type": "menu_view", "node": None})
            self.assertIsNone(host.menu_on)

    def test_a_dock_hiding_shuts_its_menu(self):
        """program-slot.md the menu window: it shuts when its dock is hidden. The dock's page is told (view.close),
        so it holds no menu when the dock shows again; a dock hiding whose menu is not the one showing is left alone."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        host = self._host([100.0], [0, 0, 1, 1])

        def dock(node_id):
            return SimpleNamespace(node_id=node_id, want=True, visible=True, hwnd=9, leaving=None, menu_open=True,
                                   ask=False, shown_n=1, set_click_through=lambda on: None)
        programs, control = dock("hud.programs"), dock("hud.control")
        host.windows = {"hud.programs": programs, "hud.control": control}
        host.menu_on = (programs, "hud.programs.t3code", None)
        with mock.patch.object(host, "wanted", lambda: []), mock.patch.object(host, "_opened_dock", lambda d: False), \
                mock.patch.multiple(host_module.win32, put_away=lambda h: None):
            host.sync()
        self.assertEqual((list(host.closes), host.menu_on, programs.visible, control.visible),
                         (["hud.programs"], None, False, False))

    def test_a_confirm_line_acts_on_the_second_click(self):
        """Comparison report, 16 November 2026: a menu entry whose confirm is words only styled the line, so it acted on
        the first click. As Synapse_Overlay's (panel.html dockUi.confirm, "Click again to remove it"), the first click
        arms it and draws its words, and only a second click is chosen. (In the menu window, menu.js: the first click
        asks the dock's page to arm the line, and the host hands the menu back armed.)"""
        out = self._menu_page("""
const menus = {"hud.programs": {sections: [{entries: [{id: "menu.dock.remove", entry_type: "action",
                                                       label: "Remove this dock", confirm: "Click again to remove it"}]}]}};
show({}, menus);
const line = target({"[data-entry]": {dataset: {entry: "menu.dock.remove"}}});
const click = () => handlers.click({target: line, isTrusted: true, detail: 1, clientX: 5, clientY: 5});
click(); const first = posts.splice(0);
show({armed: "menu.dock.remove"}, menus);  // The dock's page armed it.
click(); const second = posts.splice(0);
console.log(JSON.stringify({first, second}));
""")
        self.assertEqual(out, {"first": [{"type": "menu_state", "node": "hud.programs", "armed": "menu.dock.remove"}],
                               "second": [{"type": "choose", "node": "hud.programs", "entry": "menu.dock.remove",
                                           "pointer": True, "x": 5, "y": 5},
                                          {"type": "menu_state", "node": "hud.programs", "close": True}]})

    def test_a_menu_opening_never_draws_its_dock_again_or_changes_its_box(self):
        """docs/evidence/menu-window: a menu that opened above its dock (a Programs key's) grew the dock's window
        upward; the page shifted the dock in its window at once and the host moved the window only after, so a second
        click pressed just after the menu opened landed on nothing and did nothing (10 of 10 lost at 90 ms on main).
        The page now draws nothing for a menu and reports no new box: it says which menu is open, its state and where
        its key and dock are in the frame, for the menu window; it takes what the menu window asks (only for the menu
        open now) and says none when the menu shuts."""
        out = self._page("""
const box = (left, top, width, height) => () => ({left, top, width, height, right: left + width, bottom: top + height});
const dock = {getBoundingClientRect: box(30, 4, 300, 44)};
const key = {dataset: {node: "hud.programs.paint"}, getBoundingClientRect: box(40, 8, 36, 36),
             closest: (s) => s === ".dock" ? dock : null};
hud.querySelector = (s) => s === '[data-node="hud.programs.paint"]' ? key : null;
hud.getBoundingClientRect = box(-20, 0, 853, 506);
const frame = {width: 853, height: 506, x: 50, y: 4};
SynapseDraw.pickerOf = undefined;
const menu = {right_click: true,
              sections: [{entries: [{id: "menu.button.close", entry_type: "action", confirm: "Click again"}]}]};
window.synapseHud.draw({view: {frame}, nodes: {}, styles: {}, menus: {"hud.programs.paint": menu}}, 2);
const drawn = () => posts.filter((p) => p.type === "drawn").length, before = [draws.length, drawn()];
handlers.contextmenu({preventDefault() {}, target: target({"[data-node]": key})});
const opened = posts.filter((p) => p.type === "menu_view").pop();
const ignored = window.synapseHud.menuState({node: "hud.programs.other", armed: "menu.button.close"});
window.synapseHud.menuState({node: "hud.programs.paint", armed: "menu.button.close"});
const armed = posts.filter((p) => p.type === "menu_view").pop().armed;
window.synapseHud.menuState({node: "hud.programs.paint", close: true});
const gone = posts.filter((p) => p.type === "menu_view").pop();
console.log(JSON.stringify([draws.length - before[0], drawn() - before[1], opened, ignored, armed, gone]));
""")
        frame = {"width": 853, "height": 506, "x": 50, "y": 4}
        self.assertEqual(out, [0, 0, {"type": "menu_view", "node": "hud.programs.paint", "pick": None, "confirm": None,
                                      "armed": None, "field": None, "motion": None, "key": [60, 8, 36, 36],
                                      "dock": [50, 4, 300, 44],
                                      "bar": None, "frame": frame},
                               False, "menu.button.close", {"type": "menu_view", "node": None}])

    def test_a_menu_shows_in_its_own_window_and_only_owner_real_click_there_chooses(self):
        """docs/evidence/menu-window: a menu drawn in its dock's window moved the window's origin when it opened above
        the dock, and a click pressed as it opened did nothing. The host draws the menu in the menu window from the
        dock's model and puts that window where the page placed the menu in the dock's frame; the dock's window is
        never placed for it. An entry acts as the owner only on his real press and release in the menu window: an
        injected click there, or a choose from the dock's own page, does nothing. What only changes the menu goes to
        the dock's page; the dock saying none puts the menu away."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        frame = {"width": 853, "height": 506, "x": 400, "y": 0}
        told = []
        dock = self._window(ask=False, node_id="hud.programs", frame=frame, model=None, dock=[600, 0, 450, 66],
                            visible=True, jobs=SimpleNamespace(put=told.append))
        dock.model = host.model_for(dock)
        handed = []

        def draw(m):
            handed.append(m)
            menu.seq, menu.model = menu.seq + 1, m
            return True
        menu = self._window(ask=False, menu=True, node_id=host_module.MENU_DOCK, seq=0, drawn=None, visible=False,
                            follow_scale=lambda s: None, draw=draw)
        menu.hwnd, host.menu_window = 9, menu
        through = lambda: host.settings("hud.programs")["frame"].get("click_through")  # noqa: E731
        was = through()
        choose = {"type": "choose", "node": "hud.programs", "entry": "menu.dock.click_through", "pointer": True,
                  "x": 100, "y": 50}
        calls = []
        with mock.patch.object(host_module.win32, "place", side_effect=lambda h, r: calls.append(("place", h))), \
                mock.patch.object(host_module.win32, "bring_back", side_effect=lambda h, r: calls.append(("back", h, r))), \
                mock.patch.object(host_module.win32, "to_front", side_effect=lambda h, r=None: calls.append(("front", h))), \
                mock.patch.object(host_module.win32, "put_away", side_effect=lambda h: calls.append(("away", h))), \
                mock.patch.object(host_module.win32, "show", side_effect=lambda h: calls.append(("show", h))):
            host.on_message(dock, {"type": "menu_view", "node": "hud.programs", "pick": None, "confirm": None,
                                   "armed": None, "motion": "enter", "key": [440, 4, 36, 36], "dock": [400, 0, 300, 44],
                                   "bar": None, "frame": frame})
            self.assertEqual(handed[-1]["menus"], dock.model["menus"])
            self.assertEqual({k: handed[-1]["view"][k] for k in ("menu", "menu_at", "menu_motion", "frame")}, {
                "menu": "hud.programs", "menu_at": {"key": [440, 4, 36, 36], "dock": [400, 0, 300, 44], "bar": None},
                "menu_motion": "enter", "frame": frame})
            host.on_message(menu, {"type": "drawn", "node": "hud.programs", "x": 350, "y": 50, "width": 200,
                                   "height": 60, "frame": frame, "seq": 1})
            self.assertEqual(calls, [("back", 9, [550, 50, 200, 60]), ("show", 9), ("front", 9)])
            self._click(host, now, 105.0, menu, injected=True, hit=9)  # Another program's made-up click.
            host.on_message(menu, choose)
            self._click(host, now, 106.0, dock)  # His real click, but on the dock's own page: no entry is there.
            host.on_message(dock, choose)
            self.assertEqual(through(), was, logged)
            self._click(host, now, 107.0, menu, hit=9)
            host.on_message(menu, choose)
            self.assertEqual(through(), not was, logged)
            host.on_message(menu, {"type": "menu_state", "node": "hud.programs", "close": True})
            self.assertEqual(told, [("js", 'window.synapseHud && window.synapseHud.menuState({"close": true, '
                                           '"node": "hud.programs"})')])
            host.on_message(dock, {"type": "menu_view", "node": None})
            self.assertEqual(calls[-1], ("away", 9))
            self.assertNotIn(("place", dock.hwnd), calls)
        self.assertEqual(len([line for line in logged if "choose ignored" in line]), 2, logged)

    def _menu_page(self, body):
        """Runs menu.js (the menu window's page) under Node with a stand-in DOM, then body; show(view, menus) hands it
        hud.programs' menu with that view, as the host does; returns what body printed, as JSON."""
        import json
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "menu.js"
        script = """
const handlers = {}, docHandlers = {}, posts = [];
const el = () => ({style: {setProperty() {}, removeProperty() {}},
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener: (t, f) => { handlers[t] = f; }});
globalThis.document = {getElementById: () => hud, addEventListener: (t, f) => { docHandlers[t] = f; }};
globalThis.window = {addEventListener() {}, devicePixelRatio: 1, pywebview: {api: {page_message: (m) => posts.push(m)}}};
const pickerOf = (m, id) => null;
const warningOf = (m, id) => null;
globalThis.SynapseDraw = {menu: () => Object.assign(el(), {scrollTop: 0}), pickerOf, warningOf};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
const target = (map) => ({closest: (s) => map[s] || null, matches: () => false});
const show = (view, menus) => {
  window.synapseHud.draw({full: {view: Object.assign({frame: {width: 800, height: 600, x: 10, y: 10},
    menu: "hud.programs"}, view), menus: menus || {"hud.programs": {sections: []}}}}, 1);
  posts.splice(0);
};
show({});
""" + body
        out = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout.strip().splitlines()[-1])

    def _page(self, body):
        """Runs hud.js under Node with a stand-in DOM, then body; returns what body printed, as JSON."""
        import json
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "hud.js"
        script = """
const handlers = {}, docHandlers = {}, posts = [], draws = [];
const el = () => ({style: {setProperty() {}, removeProperty() {}},
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener: (t, f) => { handlers[t] = f; }});
hud.querySelectorAll = hud.querySelectorAll || (() => []);
globalThis.document = {getElementById: () => hud, addEventListener: (t, f) => { docHandlers[t] = f; }};
globalThis.window = {addEventListener() {}, pywebview: {api: {page_message: (m) => posts.push(m)}}};
globalThis.setTimeout = () => 0; globalThis.clearTimeout = () => {};
globalThis.SynapseDraw = {draw: (c, m) => { draws.push(m.view); return {root: el()}; }, motionMs: () => 0};
globalThis.CSS = {escape: (s) => s};
hud.firstChild = Object.assign(el(), {closest: () => null, querySelector: () => null});  // The dock drawn.
eval(require("fs").readFileSync(process.argv[1], "utf8"));
const target = (map) => ({closest: (s) => map[s] || null, matches: () => false});
const FRAME = {width: 800, height: 600, x: 10, y: 10};
const menuShown = () => (posts.filter((p) => p.type === "menu_view").pop() || {}).node || null;
window.synapseHud.draw({view: {edit: true}, styles: {}, menus: {"hud.programs": {sections: []}}}, 1);
const openMenu = () => handlers.contextmenu({preventDefault() {},
  target: target({"[data-node]": {dataset: {node: "hud.programs"}}})});
""" + body
        out = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout.strip().splitlines()[-1])

    def test_clicks_pass_through_is_in_the_dock_menu_and_lets_clicks_through(self):
        """fix/dock-controls item 3: the dock menu had no Clicks pass through though the host honours the setting.
        It is Synapse_Overlay's click_through toggle (menus.json); the owner's click turns it on and the dock's window
        lets clicks through (off again in edit mode, so the dock can still be reached)."""
        now = [100.0]
        host = self._host(now, [500, 300, 386, 120])
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        self.assertIn("menu.dock.click_through", self._entries(host.model_for(window), "hud.programs"))
        control = self._window(ask=False, node_id="hud.control", frame=None, model=None)
        # Not on Control: Edit lives there, and with no hotkey yet a click-through Control has no way back.
        self.assertNotIn("menu.dock.click_through", self._entries(host.model_for(control), "hud.control"))
        self.assertFalse(host.wants_click_through(window))
        self._choose(host, now, window, "hud.programs", "menu.dock.click_through")
        self.assertIs(host.settings("hud.programs")["frame"]["click_through"], True)
        self.assertTrue(host.wants_click_through(window))
        self.hud.view.set_edit("on")
        self.assertFalse(host.wants_click_through(window))

    def test_a_docks_x_keeps_it_closed_across_restarts_until_docks_opens_it(self):
        """fix/dock-controls item 4: × only hid the dock until the HUD restarted. As Synapse_Overlay's dock x
        (docks.dismiss), it stays closed until the Docks list opens it again; the control dock has no x and is not in
        the list (panel.html: the cog is never closed)."""
        from synapse_hud.core.behaviours import Behaviours
        from synapse_hud.host.host import Host
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append

        def restarted():
            return Host(self.store, self.perms, Behaviours(self.store, self.perms, self.hud.registry), self.answers)

        def click(window, message, at):
            window.model = host.model_for(window)
            self._click(host, now, at, window)
            host.on_message(window, {"pointer": True, "x": 100, "y": 50, **message})

        programs = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        click(programs, {"type": "control", "node": "hud.programs", "control": "close"}, 105.0)
        self.assertNotIn("hud.programs", host.wanted(), logged)
        self.assertNotIn("hud.programs", restarted().wanted())
        control = self._window(ask=False, node_id="hud.control", frame=None, model=None)
        model = host.model_for(control)
        close = next(c for c in model["styles"]["dock"]["options"]["title_bar"] if c["id"] == "close")
        show = model["nodes"]["hud.control"]["settings"]["show"]  # The page draws no x on the control dock: its x
        self.assertEqual((close["when"], show["closable"], show.get("when")),  # shows when either holds (whenHolds).
                         (["show.closable", "show.when=opened"], False, "always"))
        click(control, {"type": "control", "node": "hud.control", "control": "close"}, 110.0)
        self.assertIn("hud.control", restarted().wanted())  # A close sent for it anyway does nothing.
        click(control, {"type": "press", "node": "hud.control.docks"}, 115.0)
        host.sync_opened()
        control.model = host.model_for(control)
        self.assertEqual(control.model["view"]["open"]["node"], "hud.control.docks")
        listed = next(e for s in control.model["menus"]["hud.control.docks"]["sections"] for e in s["entries"]
                      if e["id"] == "hud.control.docks.menu.list")
        self.assertEqual([(o["id"], o["state"]) for o in listed["options"]],
                         [("hud.notifications", "Close"), ("hud.programs", "Open")])
        self._click(host, now, 120.0, self._in_menu(host, control, "hud.control.docks"))
        host.on_message(host.menu_window, {"type": "choose", "node": "hud.control.docks", "entry": "hud.control.docks.menu.list",
                                  "option": "hud.programs", "pointer": True, "x": 100, "y": 50})
        self.assertIn("hud.programs", host.wanted(), logged)
        self.assertIn("hud.programs", restarted().wanted())
        self._click(host, now, 125.0, host.menu_window)  # The same line, still drawn as Open: does what it said (nothing).
        host.on_message(host.menu_window, {"type": "choose", "node": "hud.control.docks", "entry": "hud.control.docks.menu.list",
                                  "option": "hud.programs", "pointer": True, "x": 100, "y": 50})
        self.assertIn("hud.programs", host.wanted(), logged)
        self.assertIn("refused, the line said 'Open'", logged[-1])

    def test_a_locked_dock_offers_and_allows_only_what_the_overlays_lock_allows(self):
        """fix/dock-controls item 5: locking a dock left every menu entry working. Synapse_Overlay's lock
        (docks.py): a locked dock is not moved, resized, reset, added to, reordered or emptied; its slots offer only
        Start and the open program's lines, its window section stays. Left out of the menus and refused when asked
        anyway: from a menu drawn before the lock, a behaviour run, or an agent's tools."""
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        t3 = "hud.programs.t3code"
        self.hud.view.set_edit("on")  # The overlay's slot menu shows its moves, Remove and settings in edit mode.
        host.program_states = {t3: "idle"}
        before = self._entries(host.model_for(window), t3)
        window.model = host.model_for(window)  # Drawn unlocked.
        host.set_setting("hud.programs", "frame.locked", True)
        model = host.model_for(window)
        self.assertEqual(sorted(set(before) - set(self._entries(model, t3))),  # Alone on its dock: no moves.
                         ["hud.programs.t3code.menu.layout", "hud.programs.t3code.menu.remove",
                          "hud.programs.t3code.menu.start", "menu.button.move"])  # Layout: unlocked only (docks.py).
        self.assertIn("hud.programs.t3code.menu.run", self._entries(model, t3))
        self.assertEqual(self._entries(model, "hud.programs"),  # No Add an app, Browse, Fill, Remove or Reset.
                         ["menu.dock.show_as", "hud.programs.menu.rename", "hud.programs.menu.close",
                          "menu.dock.opacity", "menu.dock.click_through"])
        self._click(host, now, 105.0, self._in_menu(host, window, t3))
        host.on_message(host.menu_window, {"type": "choose", "node": t3, "entry": "hud.programs.t3code.menu.remove",
                                 "pointer": True, "x": 100, "y": 50})
        self.assertIsNotNone(self.store.get(t3), logged)
        # Its menu's note says why, in the overlay's words (program-slot.md: locked dock -> refused).
        self.assertEqual(host.menu_notes.get(t3), "the dock is locked: unlock it first")
        for node, to in ((t3, "hud.control"), ("hud.control.theme", "hud.programs")):  # Emptied, added to.
            run = self.hud.run(OWNER, "menu.button.move", subject=node, choice=to)
            self.assertEqual(run["state"], "failed")
            self.assertIn("locked", run["error"])
            with self.assertRaises(Refused) as refused:
                self.tools.call("agent:alpha", "move", {"node": node, "parent_id": to})
            self.assertEqual(refused.exception.code, "locked")
        self.assertEqual(self.store.get(t3)["parent_id"], "hud.programs")

    def test_the_dock_menu_is_the_overlays_and_reset_undoes_every_change_to_its_window(self):
        """fix/dock-controls item 6: the dock menu is Synapse_Overlay's (menus.json): its dock section, then the
        window section with Opacity, Clicks pass through and Reset; the lock is the title bar's. Reset forgot only the
        size; as the overlay's Reset (style.FrameStore.reset, hub.frame_reset) it undoes the place, size, opacity,
        lock and clicks pass through, back to the dock as shipped, and is refused while the dock is locked."""
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        menu = host.model_for(window)["menus"]["hud.programs"]
        self.assertEqual([(s["id"], s["label"], [e["id"] for e in s["entries"]]) for s in menu["sections"]],
                         [("dock", "Dock", ["menu.dock.show_as", "hud.programs.menu.add_app",
                                            "hud.programs.menu.browse", "hud.programs.menu.rename",
                                            "hud.programs.menu.fill", "hud.programs.menu.remove",
                                            "hud.programs.menu.close"]),
                          ("window", "Window", ["menu.dock.opacity", "menu.dock.click_through", "menu.dock.reset"])])
        self.assertIsNone(self.store.get("menu.dock.lock"))
        shipped = self.store.get("hud.programs")["settings"]
        changed = {"placement": {**shipped["placement"], "anchor": "bottom_left", "offset_x": 40, "offset_y": -60},
                   "sizing": {"mode": "resizable", "size": {"width": 640, "height": 90}},
                   "frame": {"opacity": 0.5, "click_through": True, "locked": True}}
        for key, value in changed.items():
            host.set_setting("hud.programs", key, value)
        run = self.hud.run(OWNER, "menu.dock.reset", subject="hud.programs")
        self.assertEqual((run["state"], self.store.get("hud.programs")["settings"]), ("failed", changed))
        host.set_setting("hud.programs", "frame.locked", False)
        self._choose(host, now, window, "hud.programs", "menu.dock.reset")
        self.assertEqual(self.store.get("hud.programs")["settings"], shipped, logged)
        self.assertEqual(host.settings("hud.programs")["sizing"], {"resizable": False, "mode": "fit", "span": None})
        self.assertEqual(place.size(host.settings("hud.programs"), [300, 60], 1.5), [450, 90])  # Drawn size again.

    @staticmethod
    def _until(test, what):
        import time as clock
        end = clock.monotonic() + 10
        while not test():
            if clock.monotonic() > end:
                raise AssertionError(f"waited for {what}")
            clock.sleep(0.01)

    def test_rename_saves_by_its_check_icon_on_owner_click_only(self):
        """dock-menus.md Rename: the field's text is saved by its check icon (keys on a dock act as nobody, decision
        settings-window), only on the owner's real click there, and only text the field takes (40 characters)."""
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        rename = "hud.programs.menu.rename"
        self._choose(host, now, window, "hud.programs", rename, real=False, value="Injected")
        self._choose(host, now, window, "hud.programs", rename, value="x" * 41)
        self.assertEqual(self.store.get("hud.programs")["label"], "Programs", logged)
        self._choose(host, now, window, "hud.programs", rename, value="Work")
        self.assertEqual((self.store.get("hud.programs")["label"], host.model_for(window)["menus"]["hud.programs"]
                          ["title"]), ("Work", "Work"), logged)

    def test_a_control_keys_menu_moves_it_in_its_dock_and_to_another_dock(self):
        """the owner's ruling on issue 325: any key can move to any of his docks and change its place in its dock. Move
        right and Move left on Edit swap it with its neighbour and the order is saved; Show as keeps the option picked;
        Move to dock moves it; on a locked dock each is refused with the menu's locked note."""
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        control = self._window(ask=False, node_id="hud.control", frame=None, model=None)
        edit = "hud.control.edit"
        row = lambda: [c["id"] for c in self.store.children("hud.control") if c["kind"] == "button"]  # noqa: E731
        start = row()
        at = start.index(edit)
        self._choose(host, now, control, edit, "menu.button.right")
        self.assertEqual(row().index(edit), at + 1, logged)
        self._choose(host, now, control, edit, "menu.button.left")
        self.assertEqual(row(), start, logged)
        self._choose(host, now, control, edit, "menu.button.left", real=False)  # Not his click: nothing moves.
        self.assertEqual(row(), start, logged)
        self._choose(host, now, control, edit, "menu.button.show_as", option="labels")
        self.assertEqual(self.store.get(edit)["settings"]["item_style"], "labels", logged)
        host.set_setting("hud.control", "frame.locked", True)
        control.model = host.model_for(control)  # Drawn locked: its moves are not offered.
        self.assertNotIn("menu.button.right", self._entries(control.model, edit))
        self._choose_drawn(host, now, control, edit, "menu.button.right", drawn=self._unlocked(host, control))
        self.assertEqual((row(), host.menu_notes.get(edit)), (start, "the dock is locked: unlock it first"), logged)
        host.set_setting("hud.control", "frame.locked", False)
        self._choose(host, now, control, edit, "menu.button.move", option="hud.programs")
        self.assertEqual(self.store.get(edit)["parent_id"], "hud.programs", logged)

    def _unlocked(self, host, window):
        """The model as drawn before the dock was locked (a menu left open across the lock)."""
        host.set_setting(window.node_id, "frame.locked", False)
        drawn = host.model_for(window)
        host.set_setting(window.node_id, "frame.locked", True)
        return drawn

    def _choose_drawn(self, host, now, window, node, entry, drawn):
        """the owner's real click on entry of node's menu as it was drawn in drawn."""
        window.model = drawn
        menu = self._in_menu(host, window, node)
        self._click(host, now, now[0] + 5, menu)
        host.on_message(menu, {"type": "choose", "node": node, "entry": entry, "pointer": True, "x": 100, "y": 50})

    def test_rename_alone_commits_on_a_key_once_owner_click_opened_it(self):
        """the owner, 19 November 2026: Rename alone commits on Enter, Tab or blur (Synapse_Overlay panel.html:1782-1785),
        a narrow exception to keys acting as nobody. Only in the Rename field his own click opened (field_open), once
        per opening, checked as the check icon's save is (40 characters); a key commit for a field he never opened,
        after a click that was not his, or for any other entry is refused, and no other entry opens by a click."""
        from types import SimpleNamespace
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        told = []
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None,
                              jobs=SimpleNamespace(put=told.append))
        rename, label = "hud.programs.menu.rename", lambda: self.store.get("hud.programs")["label"]  # noqa: E731
        window.model = host.model_for(window)
        menu = self._in_menu(host, window, "hud.programs")

        def key(value, entry=rename):
            host.on_message(menu, {"type": "choose", "node": "hud.programs", "entry": entry, "value": value,
                                   "key": True})

        def open_field(entry=rename, real=True):
            if real:
                self._click(host, now, now[0] + 5, menu)
            host.on_message(menu, {"type": "field_open", "node": "hud.programs", "entry": entry, "pointer": True,
                                   "x": 100, "y": 50})
        key("Never opened")
        open_field(real=False)  # Not his click: it opens nothing.
        key("Injected")
        open_field("menu.dock.opacity")  # Not a Rename field: nothing opens.
        self.assertEqual((label(), told), ("Programs", []), logged)
        open_field()
        self.assertIn('"field": "hud.programs.menu.rename"', told[-1][1])
        before = self.store.get("hud.programs")["settings"]
        key(0.5, "menu.dock.opacity")  # Another entry by a key, with Rename open: refused.
        self.assertEqual(self.store.get("hud.programs")["settings"], before, logged)
        key("Work")
        key("Again")  # One commit per opening.
        self.assertEqual(label(), "Work", logged)
        open_field()
        key("x" * 41)  # Past the field's 40, as the check icon's save.
        self.assertEqual(label(), "Work", logged)

    def test_a_rename_committed_by_a_key_turns_back_into_its_line(self):
        """Review A, PR 333: a Rename committed by leaving its box stayed open as a field that no longer committed, so
        a second name typed there was dropped. As Synapse_Overlay's (renaming = false on commit), the host tells the
        dock's page the field shut, and its page draws the line again; a new rename needs the owner's click on it."""
        from types import SimpleNamespace
        now, logged, told = [100.0], [], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None,
                              jobs=SimpleNamespace(put=told.append))
        window.model = host.model_for(window)
        menu = self._in_menu(host, window, "hud.programs")
        self._click(host, now, now[0] + 5, menu)
        host.on_message(menu, {"type": "field_open", "node": "hud.programs", "entry": "hud.programs.menu.rename",
                               "pointer": True, "x": 100, "y": 50})
        host.on_message(menu, {"type": "choose", "node": "hud.programs", "entry": "hud.programs.menu.rename",
                               "value": "Work", "key": True})
        self.assertEqual(self.store.get("hud.programs")["label"], "Work", logged)
        self.assertIn('menuState({"node": "hud.programs", "field": null})', told[-1][1])
        out = self._page("""
const menus = {"hud.programs": {sections: [{entries: [{id: "hud.programs.menu.rename", entry_type: "field",
  key_commit: true}]}]}};
window.synapseHud.draw({view: {edit: true, frame: FRAME}, root: "hud.programs", nodes: {}, styles: {}, menus}, 2);
handlers.click({target: target({"[data-control]": {dataset: {control: "menu"}}, "[data-node]": {dataset: {node:
  "hud.programs"}}})});
window.synapseHud.menuState({node: "hud.programs", field: "hud.programs.menu.rename"});
const opened = posts.filter((p) => p.type === "menu_view").pop().field;
window.synapseHud.menuState({node: "hud.programs", field: null});
console.log(JSON.stringify([opened, posts.filter((p) => p.type === "menu_view").pop().field]));
""")
        self.assertEqual(out, ["hud.programs.menu.rename", None])

    def test_rename_commits_again_after_escape_put_its_text_back(self):
        """Review A, PR 333: Escape in Rename put the old text back and left the field dead, so a name typed after it
        and Enter sent nothing. Each focus is a new edit: Escape, then a new name and Enter, sends it (the host still
        takes one commit per opening)."""
        import json
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "menu.js"
        script = """
const doc = {}, posts = [];
const el = () => ({style: {setProperty() {}, removeProperty() {}}, querySelectorAll: () => [], scrollTop: 0,
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener() {}});
globalThis.document = {getElementById: () => hud, addEventListener: (t, f) => { doc[t] = f; }};
globalThis.window = {addEventListener() {}, devicePixelRatio: 1,
                     pywebview: {api: {page_message: (m) => posts.push(m)}}};
globalThis.SynapseDraw = {menu: () => el(), pickerOf: () => null, warningOf: () => null};
eval(require("fs").readFileSync(process.argv[1], "utf8"));
window.synapseHud.draw({full: {view: {frame: {width: 800, height: 600, x: 0, y: 0}, menu: "hud.programs"},
  menus: {"hud.programs": {sections: []}}}}, 1);
const entry = {dataset: {entry: "hud.programs.menu.rename"}};
const f = {value: "Programs", dataset: {commit: "keys", was: "Programs"}, matches: () => true,
           closest: (s) => s === "[data-entry]" ? entry : null};
f.blur = () => doc.focusout({target: f});
const key = (k) => doc.keydown({target: f, key: k, preventDefault() {}});
doc.focusin({target: f}); f.value = "Typo"; key("Escape");
doc.focusin({target: f}); f.value = "Work"; key("Enter");
console.log(JSON.stringify([f.value, posts.filter((p) => p.type === "choose")]));
"""
        run = subprocess.run([node, "-e", script, str(page)], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(run.returncode, 0, run.stderr)
        out = json.loads(run.stdout.strip().splitlines()[-1])
        self.assertEqual(out, ["Work", [{"type": "choose", "node": "hud.programs", "entry": "hud.programs.menu.rename",
                                         "value": "Work", "key": True}]])

    def test_add_an_app_lists_the_start_menu_when_it_opens_and_adds_the_app_picked(self):
        """dock-menus.md Add an app: the Start menu's apps are read when the list opens (loading until then), let go
        when it shuts, and the app the owner picks from the list drawn is added; one not in that list runs nothing."""
        from unittest import mock

        from synapse_hud.core import apps
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        calc = {"id": "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "name": "Calculator",
                "app_id": "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"}
        host.start_apps = lambda: [calc]
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        add = "hud.programs.menu.add_app"
        listed = lambda: {e["id"]: e for s in host.model_for(window)["menus"]["hud.programs"]["sections"]  # noqa: E731
                          for e in s["entries"]}[add]
        self.assertEqual(listed()["options"], [])
        host.want_apps(("hud.programs", "hud.programs", add))
        self._until(lambda: (host.apps_list or {}).get("state") == "ready", "the Start menu's apps")
        self.assertEqual(listed()["options"], [{"id": calc["id"], "label": "Calculator"}])
        with mock.patch.object(apps.Windows, "start_apps", return_value=[calc]), \
                mock.patch.object(apps.Windows, "icon", return_value=None):
            self._choose(host, now, window, "hud.programs", add, option="Not.Listed_1!App")
            self._choose(host, now, window, "hud.programs", add, option=calc["id"])
            self._until(lambda: self.store.get("hud.programs.calculator") is not None, "Calculator's button")
        self.assertEqual([b["label"] for b in self.store.children("hud.programs") if b["kind"] == "button"],
                         ["T3 Code", "Calculator"], logged)
        host.want_apps(None)
        self.assertIsNone(host.apps_list)

    def test_browse_asks_for_a_file_on_owner_click_and_adds_it(self):
        """dock-menus.md Browse: Windows' open-file dialog with the entry's title and file types, opened only by
        the owner's real click; the file picked is added; cancelling adds nothing."""
        from unittest import mock

        from synapse_hud.core import apps
        now, logged, asked = [100.0], [], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        picks = [None, "D:\\Apps\\paint.lnk"]
        host.browse_file = lambda title, filters, owner: asked.append((title, filters)) or picks.pop(0)
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        paint = {"id": "D:\\Apps\\paint.lnk", "name": "Paint", "program": "D:\\Apps\\paint.exe", "args": [],
                 "folder": "D:\\Apps"}
        with mock.patch.object(apps.Windows, "app_from_file", return_value=paint), \
                mock.patch.object(apps.Windows, "icon", return_value=None):
            self._choose(host, now, window, "hud.programs", "hud.programs.menu.browse", real=False)
            self.assertEqual(asked, [])  # Not his click: no dialog.
            self._choose(host, now, window, "hud.programs", "hud.programs.menu.browse")
            self._until(lambda: not host.browsing and len(asked) == 1, "the cancelled dialog")
            self._choose(host, now, window, "hud.programs", "hud.programs.menu.browse")
            self._until(lambda: self.store.get("hud.programs.paint") is not None, "Paint's button")
        self.assertEqual(asked[0], ("Add a program to the dock",
                                    [{"label": "Programs and shortcuts", "patterns": ["*.exe", "*.lnk"]}]))
        self.assertEqual(len(asked), 2, logged)

    def test_fill_says_what_it_did_on_the_menus_note_line_until_the_next_choice(self):
        """dock-menus.md Fill with most used: what the run says (Windows' answer) shows on the dock menu's note line,
        as Synapse_Overlay's dock note, until the owner's next choice on that menu."""
        from unittest import mock

        from synapse_hud.core import apps
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        window = self._window(ask=False, node_id="hud.programs", frame=None, model=None)
        with mock.patch.object(apps.Windows, "most_used", return_value=[]), \
                mock.patch.object(apps.Windows, "icon", return_value=None):
            self._choose(host, now, window, "hud.programs", "hud.programs.menu.fill")
            self._until(lambda: host.menu_notes.get("hud.programs") == apps.NO_RECORD, "the fill's answer")
        self.assertEqual(host.model_for(window)["menus"]["hud.programs"]["note"], apps.NO_RECORD)
        self._choose(host, now, window, "hud.programs", "menu.dock.opacity", value=0.5)
        self.assertNotIn("note", host.model_for(window)["menus"]["hud.programs"], logged)

    def test_a_button_whose_feature_is_not_built_says_so_never_done(self):
        """fix/dock-controls item 7: Cameras, Layout and the other buttons not built yet logged "done" on the owner's
        click; their press then said the feature was not built yet (feature.not_built). With Lights, the bell and Mute
        built, every shipped key runs its own feature: no shipped behaviour is feature.not_built any more."""
        self.assertEqual([b["id"] for b in self.store.nodes("behaviour")
                          if (b["fields"].get("inputs") or {}).get("event") == "feature.not_built"], [])
        self.assertEqual([b["parent_id"] for b in self.store.nodes("behaviour")
                          if b["fields"]["capability"] == "feature.not_built"], [])

    def test_a_press_on_another_window_closes_an_open_menu(self):
        """IMP-0014 rehearsal (TST-0011): a right-click menu stayed open, topmost over his work, after the owner clicked
        Notepad or the desktop, because the dock never has the keyboard or sees that click. A press Windows sends to
        another window closes it (the page is told once, numbered: view.close); a press on the dock itself does not."""
        now = [100.0]
        host = self._host(now, [500, 300, 386, 120])
        host.clicks.on_press = host.outside_press
        window = self._window(ask=False, node_id="hud.control", frame=None, model=None, visible=True)
        host.windows["hud.control"] = window
        host.on_message(window, {"type": "menu", "node": "hud.control.theme"})
        host.clicks.record(False, 600, 350, ["down"], hit=1)  # On the dock (its menu entry, say): stays open.
        self.assertNotIn("close", host.model_for(window)["view"])
        host.clicks.record(False, 900, 500, ["down"], hit=77)  # On Notepad.
        closed = host.model_for(window)["view"]["close"]
        host.clicks.record(False, 900, 500, ["down"], hit=77)  # Nothing open now: nothing to tell the page again.
        self.assertEqual(host.model_for(window)["view"]["close"], closed)

    def test_a_dock_left_with_nothing_to_draw_shows_only_in_edit_mode(self):
        """IMP-0014 rehearsal: moving T3 Code out of the Programs dock left a dark dot (the dock's padding) on screen.
        Out of edit mode a dock is its buttons only, so an empty one is not shown; in edit mode its title bar is."""
        host = self._host([100.0], [0, 0, 44, 44])
        self.assertIn("hud.programs", host.wanted())
        t3 = self.store.get("hud.programs.t3code")
        self.store.update(t3["id"], {"parent_id": "hud.control"}, t3["revision"])
        self.assertNotIn("hud.programs", host.wanted())
        self.assertIn("hud.control", host.wanted())
        self.hud.view.set_edit("on")
        self.assertIn("hud.programs", host.wanted())

    def test_edit_capability_turns_edit_mode_over_and_tells_the_view_listeners(self):
        heard = []
        self.hud.view.listeners.append(lambda view, raised: heard.append(view.edit))
        self.assertEqual(self.hud.run("owner", "hud.control.edit")["state"], "done")
        self.assertTrue(self.hud.view.edit)
        self.hud.run("owner", "hud.control.edit")
        self.assertEqual((self.hud.view.edit, heard), (False, [True, False]))
        self.assertEqual(self.hud.run("agent:alpha", "hud.control.edit")["state"], "waiting")  # Agents ask.

    def test_the_key_hide_everything_keeps_stays_on_its_pixels_and_every_key_comes_back_in_place(self):
        """overlay-better item 3: Hide everything shrank Notifications to its one kept key towards the dock's right
        anchor, so the Show key moved 155 px and a second click on the same spot did nothing. The shrunk dock is now
        placed so the kept key sits where it sat; shown again the dock is back at its anchor, whole. Whichever key is
        kept (data: the behaviour's keep), at 100% and 150%, from the owner's key or an agent's hide."""
        from types import SimpleNamespace
        from unittest import mock

        from synapse_hud.host import host as host_module
        keys = ["hud.notifications.hide", "hud.notifications.voice", "hud.notifications.bell"]
        full = {"dock_width": 140, "dock_height": 44, "keys": {k: [4 + 44 * i, 4] for i, k in enumerate(keys)}}
        for scale in (1.0, 1.5):
            for kept in keys:
                for by_agent in (False, True):
                    host = self._host([100.0], [0, 0, 1, 1])
                    window = SimpleNamespace(hwnd=1, dragging=False, node_id="hud.notifications", ask=False, seq=0,
                                             ratio_off=None, frame=None, dock=None, seen=None, want=True, visible=True,
                                             shown_before=True, follow_scale=lambda s: None)
                    placed = []

                    def fit(drawn):  # Drawn for the frame the host gives it, at that frame's place, as the page does.
                        box = {"width": 1, "height": 1, "seq": 0, **drawn}
                        host.fit(window, {"x": 0, "y": 0, "frame": None, **box})
                        f = window.frame
                        host.fit(window, {"x": f["x"], "y": f["y"], "frame": f, **box})
                        return list(window.dock)

                    with mock.patch.object(host_module.win32, "monitors", return_value=MONITORS), \
                            mock.patch.object(host_module.win32, "scale", return_value=scale), \
                            mock.patch.object(host_module.win32, "place", side_effect=lambda h, r: placed.append(r)), \
                            mock.patch.object(host, "present"), mock.patch.object(host, "model_for"), \
                            mock.patch.object(host, "fit_beside"):
                        whole = fit(full)
                        at = host._key_places(full, whole, scale)[kept]
                        self.hud.view.hide_everything("hide", [kept], by_agent=by_agent)
                        hidden = host.hidden_keys("hud.notifications")
                        self.assertEqual([k in hidden for k in keys], [k != kept for k in keys])
                        alone = {"dock_width": 52, "dock_height": 44, "keys": {kept: [4, 4]}}
                        shrunk = fit(alone)
                        case = (scale, kept, by_agent)
                        self.assertEqual(shrunk[2:], [round(52 * scale), round(44 * scale)], case)
                        self.assertEqual(host._key_places(alone, shrunk, scale)[kept], at, case)  # Same pixels.
                        self.hud.view.hide_everything("show")
                        self.assertEqual(fit(full), whole, case)  # Back at its anchor, whole.
                        self.assertEqual(host._key_places(full, whole, scale)[kept], at, case)
                        self.assertEqual(placed[-1][:2], [whole[0], whole[1]], case)

    def test_hide_everything_leaves_notifications_reading_show_everything_and_stores_nothing(self):
        """fix/hide-and-fields item 1: Hide toggled only Control and Programs and its label never changed. As
        Synapse_Overlay's host._hide (toggle_all with bell_stays, from the bell dock's key): every dock hides but
        Notifications, a dock the owner adds later too, and the key reads Show everything with the struck eye (its own
        records); pressed again everything shows. Nothing is stored, so a restart shows everything (STATE is live)."""
        from types import SimpleNamespace

        from synapse_hud.core.behaviours import Behaviours
        from synapse_hud.core.tree import Tree
        from synapse_hud.host.host import Host
        tree = Tree(self.store)
        tree.create_from_template("template.new_dock", "dock.mine", None, OWNER)
        tree.create_from_template("template.new_button", "dock.mine.key", "dock.mine", OWNER)
        now, logged = [100.0], []
        host = self._host(now, [500, 300, 386, 120])
        host.log = logged.append
        # hud.bars: the stack monitor's status bars, always up while the strip has a readout on (REQ-0024).
        everything = ["hud.notifications", "hud.control", "hud.programs", "dock.mine", "hud.bars"]
        self.assertEqual(sorted(host.wanted()), sorted(everything))
        notifications = self._window(ask=False, node_id="hud.notifications", frame=None, model=None)
        hide = "hud.notifications.hide"

        def press(at):
            notifications.model = host.model_for(notifications)
            self._click(host, now, at, notifications)
            host.on_message(notifications, {"type": "press", "node": hide, "pointer": True, "x": 100, "y": 50})
            return host.model_for(notifications)

        writes = []
        self.store.listeners.append(lambda: writes.append(1))
        model = press(105.0)
        self.assertEqual(host.wanted(), ["hud.notifications"], logged)
        state = model["view"]["states"][hide]
        self.assertEqual((state, model["nodes"][hide]["fields"]["states"][state]),
                         ("on", {"label": "Show everything", "icon": "icon.hide", "look": "normal",
                                "tooltip": "Shows every dock again."}))
        # the owner, 16 November 2026: the struck eye while everything is hidden, the open eye while it all shows.
        self.assertIn("icon.hide", model["assets"])  # Drawn, not its first letter.
        self.assertEqual(model["problems"], [])
        # the owner's ask (fix/hide-collapse-icons): the voice key and the bell go too; only the Hide key stays, as the
        # hide behaviour's keep says (data), and the dock is drawn with that one key so it fits to it.
        self.assertEqual(model["nodes"]["hud.notifications"]["children"], [hide])
        self.assertEqual(sorted(model["nodes"]), ["hud.notifications", hide])
        self.assertEqual(sorted(Host(self.store, self.perms, Behaviours(self.store, self.perms, self.hud.registry),
                                     self.answers).wanted()), sorted(everything))  # A restart shows everything.
        model = press(110.0)
        self.assertEqual(sorted(host.wanted()), sorted(everything), logged)
        self.assertEqual(model["view"]["states"][hide], "off")
        self.assertEqual(model["nodes"][hide]["fields"]["states"]["off"]["icon"], "icon.show")
        self.assertIn("icon.show", model["assets"])
        self.assertEqual(model["nodes"]["hud.notifications"]["children"],
                         [hide, "hud.notifications.voice", "hud.notifications.bell"])  # Every key back.
        self.assertNotIn("omit", model["view"])
        self.assertEqual(writes, [])  # Nothing stored either way.

        # An agent's hide (the overlay's set_hidden): Notifications stays, and so does a dock kept above; the trusted
        # ask surface is never one of the docks it hides, so the ask stays up.
        self.store.update("dock.mine", {"settings": {**self.store.get("dock.mine")["settings"], "keep_above": True}},
                          self.store.get("dock.mine")["revision"])
        asked = self.tools.call("agent:alpha", "act", {"node": hide, "action": "press"})
        self.assertEqual(asked["answer"], "ask")
        host.ask_window = SimpleNamespace(ask=True, want=False, visible=False, hwnd=0, drawn=None, frame=None, seq=0,
                                          draw=lambda model: True)
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        other = self.tools.call("agent:beta", "act", {"node": "hud.control.edit", "action": "press"})
        self.assertEqual(other["answer"], "ask")  # An ask up while everything is hidden.
        done = self.tools.call("agent:alpha", "act", {"node": hide, "action": "press", "grant": grant})
        self.assertEqual(done["run"]["result"], {"hidden": True})
        self.assertEqual(sorted(host.wanted()), ["dock.mine", "hud.notifications"])
        host.sync_ask(True)
        self.assertTrue(host.ask_window.want)
        self.assertEqual(host.ask_shown, other["ask_id"])
        self.hud.view.hide_everything("hide", ["hud.notifications"])  # the owner's own hide: kept above goes too.
        self.assertEqual(host.wanted(), ["hud.notifications"])
        self.assertEqual(self.hud.run(OWNER, hide)["result"], {"hidden": False})
        self.assertEqual(sorted(host.wanted()), sorted(everything))

    def test_owner_hiding_everything_hides_the_ask_too_and_showing_brings_it_back(self):
        """Review L2: the ask stayed up when the owner hid everything from his own key. In Synapse_Overlay (host.py _hide)
        only an agent's hide keeps kept-above parts (asks) shown; his own key hides them too."""
        from types import SimpleNamespace
        host = self._host([100.0], [500, 300, 386, 120])
        host.ask_window = SimpleNamespace(ask=True, want=False, visible=False, hwnd=0, drawn=None, frame=None, seq=0,
                                          draw=lambda model: True)
        asked = self.tools.call("agent:beta", "act", {"node": "hud.control.edit", "action": "press"})
        self.assertEqual(asked["answer"], "ask")
        host.sync_ask(True)
        self.assertTrue(host.ask_window.want)
        self.assertEqual(self.hud.run(OWNER, "hud.notifications.hide")["result"], {"hidden": True})
        host.sync_ask(True)
        self.assertFalse(host.ask_window.want)
        self.assertEqual(host.ask_shown, asked["ask_id"])  # Still waiting, only put away.
        self.assertEqual(self.hud.run(OWNER, "hud.notifications.hide")["result"], {"hidden": False})
        host.sync_ask(True)
        self.assertTrue(host.ask_window.want)

    def test_an_agents_hide_sets_hide_everything_to_the_state_asked_rather_than_flipping_it(self):
        """Review L1: an agent could only press the key, which flips Hide everything, so asking to hide while it was
        hidden showed everything. As Synapse_Overlay's overlay_hide (set_hidden), the hide tool takes hidden true or
        false and sets it, checked as a press of the key; a grant for one state does not do the other."""
        host = self._host([100.0], [500, 300, 386, 120])
        everything = sorted(host.wanted())

        def hide(hidden):
            asked = self.tools.call("agent:alpha", "hide", {"hidden": hidden})
            self.assertEqual(asked["answer"], "ask")
            grant = self.perms.approve(asked["ask_id"], by=OWNER)
            if hidden:  # The grant is bound to the state asked for.
                self.assertEqual(self.tools.call("agent:alpha", "hide", {"hidden": False, "grant": grant})["answer"],
                                 "ask")
            return self.tools.call("agent:alpha", "hide", {"hidden": hidden, "grant": grant})["run"]["result"]

        self.assertEqual(hide(True), {"hidden": True})
        self.assertEqual(host.wanted(), ["hud.notifications"])
        notifications = self._window(ask=False, node_id="hud.notifications", frame=None, model=None)
        drawn = host.model_for(notifications)["nodes"]["hud.notifications"]["children"]
        self.assertEqual(drawn, ["hud.notifications.hide"])  # An agent's hide leaves only the Hide key too.
        self.assertEqual(hide(True), {"hidden": True})  # Asked again: still hidden, not flipped.
        self.assertEqual(host.wanted(), ["hud.notifications"])
        self.assertEqual(hide(False), {"hidden": False})
        self.assertEqual(sorted(host.wanted()), everything)
        self.assertEqual(len(host.model_for(notifications)["nodes"]["hud.notifications"]["children"]), 3)
        self.assertEqual(hide(False), {"hidden": False})
        self.assertEqual(sorted(host.wanted()), everything)

    def test_ask_surface_records_are_hidden_from_agents_and_closed_to_them(self):
        changes = []
        self.store.listeners.append(lambda: changes.append(1))
        for name, args in (("describe", {"node": "hud.ask"}), ("delete", {"node": "hud.ask.approve"}),
                           ("move", {"node": "hud.ask.approve", "parent_id": "hud.control"})):
            with self.assertRaises(Refused, msg=name):
                self.tools.call("agent:alpha", name, args)
        found = self.tools.call("agent:alpha", "find", {"text": "Approve"})["found"]
        self.assertTrue(found)  # The search sees other nodes (the Approve icon), never the ask surface's.
        self.assertFalse([n for n in found if n["id"].startswith("hud.ask")])
        self.assertTrue([n for n in self.tools.call("owner", "find", {"text": "Approve"})["found"]
                         if n["id"] == "hud.ask.approve"])
        self.assertEqual(changes, [])
        self.store.update("hud.ask", {"label": "Approve this?"}, self.store.get("hud.ask")["revision"])
        self.assertEqual(changes, [1])  # A committed write tells the store's listeners (the host redraws).


class DirtyFlag(unittest.TestCase):
    def test_a_take_between_set_storing_its_docks_and_raising_the_flag_loses_no_dock(self):
        """set(docks) stores the docks and raises the flag as one step: the loop's take() on another thread, landing
        just as the flag is raised, gets those docks, now or at its next take, never 'not set' with them thrown away."""
        import threading
        from synapse_hud.host.host import Dirty
        taken, loops = [], []

        class Raising(threading.Event):  # Sits between Dirty and Event: Dirty's flag being raised.
            def set(self):
                loop = threading.Thread(target=lambda: taken.append(self.take()))  # The loop's take(), right then.
                loops.append(loop)
                loop.start()
                loop.join(0.2)
                threading.Event.set(self)

        class Probe(Dirty, Raising):
            pass
        dirty = Probe()
        dirty.set(["hud.programs"])
        loops[0].join(5)
        taken.append(dirty.take())
        self.assertIn((True, {"hud.programs"}), taken)

    def test_idle_only_once_the_drawing_asked_for_is_drawn_by_the_pages(self):
        """An Edit press started a look at every process (psutil) as its docks were drawn, on the same interpreter, so
        it slowed that drawing; the look now waits on idle (watch_programs), which a drawing asked for clears and
        which is set again only once the loop has handed it out and the pages have drawn it, unless another was asked
        for meanwhile."""
        from synapse_hud.host.host import Dirty
        dirty = Dirty()
        self.assertTrue(dirty.idle.is_set())
        dirty.set()
        self.assertFalse(dirty.idle.is_set())
        dirty.take()
        dirty.drawn(True)  # A page drew an older model while the loop makes this one.
        self.assertFalse(dirty.idle.is_set())
        dirty.set(["hud.programs"])  # Asked again while the loop makes the first.
        dirty.handed(True)
        self.assertFalse(dirty.idle.is_set())
        dirty.take()
        dirty.handed(False)  # Handed out; the pages have not drawn it yet.
        self.assertFalse(dirty.idle.is_set())
        dirty.drawn(True)
        self.assertTrue(dirty.idle.is_set())


if __name__ == "__main__":
    unittest.main()
