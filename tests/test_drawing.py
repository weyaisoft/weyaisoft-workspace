"""IMP-0009 drawing model (ARC-0010, ARC-0016): the shipped scene loads and every dock gets a model to draw from;
menus layer as REQ-0006 says; the theme map keeps the old overlay's skin rule for v1 themes as data; what a page is
handed changes when a record changes; and nothing a client wrote reaches the page as markup or raw CSS. The pixels
themselves are TST-0006's renders in the Windows VM (tests/visual). Every test uses a temp database."""
import copy
import shutil
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core import drawing
from synapse_hud.core.store import RecordInvalid, Store
from synapse_hud.core.themes import use_theme
from synapse_hud.core.tree import Tree

CONTROL = ["Docks", "Edit", "Layout", "Theme", "Services", "Stack monitor", "Cameras", "Screens", "Lights", "Settings"]


class Drawing(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-drawing-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()

    def labels(self, model, dock):
        return [model["nodes"][c]["label"] for c in model["nodes"][dock]["children"]]

    def test_shipped_scene_draws_from_records(self):
        self.assertEqual([d["id"] for d in drawing.shown_docks(self.store)],
                         ["hud.notifications", "hud.control", "hud.programs"])
        control = drawing.model(self.store, "hud.control")
        self.assertEqual(self.labels(control, "hud.control"), CONTROL)
        self.assertEqual(self.labels(drawing.model(self.store, "hud.notifications"), "hud.notifications"),
                         ["Hide everything", "Voice", "Attention"])
        programs = drawing.model(self.store, "hud.programs")
        self.assertEqual(self.labels(programs, "hud.programs"), ["T3 Code"])
        self.assertEqual(programs["kinds"], {"button": {"render": "button"}, "dock": {"render": "dock"}})
        self.assertEqual(programs["problems"], [])
        self.assertEqual(programs["assets"]["icon.t3code"]["svg"]["tag"], "svg")
        voice = self.store.get("hud.notifications.voice")["fields"]
        self.assertEqual(voice["states"]["on"]["icon"], "icon.voice")  # The approved speaker icon (REQ-0014).
        for theme in self.store.nodes("theme"):  # Every theme gives every token the page uses.
            use_theme(self.store, theme["id"])
            m = drawing.model(self.store, "hud.control")
            for token in ("--t-ink", "--t-paper", "--t-soft", "--t-code", "--t-line", "--t-font", "--t-radius",
                          "--t-key-fill", "--t-part-opacity"):
                self.assertIn(token, m["vars"], theme["id"])

    def test_menu_layers_own_sections_first_and_omit(self):
        tree = Tree(self.store)
        menu = drawing.menu(self.store, tree, "hud.programs.t3code")
        self.assertEqual(menu["title"], "T3 Code")
        self.assertEqual([s["id"] for s in menu["sections"]], ["program", "button", "remove"])
        entries = {e["id"]: e for s in menu["sections"] for e in s["entries"]}
        self.assertEqual(entries["menu.button.remove"]["confirm"], "Remove T3 Code from Programs?")
        self.assertEqual(entries["hud.programs.t3code.menu.start"]["value"], "background")  # The setting's value.
        own = self.store.get("hud.programs.t3code.menu")
        self.store.update(own["id"], {"fields": {**own["fields"], "omit": ["menu.button.remove"]}}, own["revision"])
        menu = drawing.menu(self.store, tree, "hud.programs.t3code")
        self.assertNotIn("menu.button.remove", {e["id"] for s in menu["sections"] for e in s["entries"]})
        self.assertNotIn("remove", [s["id"] for s in menu["sections"]])  # An emptied section is not drawn.
        self.assertEqual(drawing.menu(self.store, tree, "hud.control.docks")["sections"][0]["id"], "button")

    def test_v1_theme_takes_skin_colours_on_derived_keys(self):
        skin = {"fields": {"parts": {"dock": {"tokens": {"accent": "#123456", "paper": "#abcdef"}, "opacity": 0.8,
                                              "radius": 3}}}}
        v1 = drawing.theme_vars(self.store, self.store.get("theme.daylight"), skin, "dock")  # Imported from v1.
        self.assertEqual((v1["--t-accent"], v1["--t-info"], v1["--t-on-accent"]), ("#123456", "#123456", "#abcdef"))
        self.assertEqual((v1["--t-part-opacity"], v1["--t-radius"]), ("0.8", "3px"))
        v2 = drawing.theme_vars(self.store, self.store.get("theme.nord"), skin, "dock")
        nord = self.store.get("theme.nord")["fields"]["palette"]
        self.assertEqual(v2["--t-accent"], "#123456")
        self.assertEqual((v2["--t-info"], v2["--t-on-accent"]), (nord["info"], nord["on_accent"]))
        rule = self.store.get("style.theme")  # The rule is data: drop it and v1 themes behave like v2.
        fields = copy.deepcopy(rule["fields"])
        fields["options"]["skin"]["tokens_to_palette_v1"] = {}
        self.store.update(rule["id"], {"fields": fields}, rule["revision"])
        v1 = drawing.theme_vars(self.store, self.store.get("theme.daylight"), skin, "dock")
        self.assertNotEqual(v1["--t-info"], "#123456")

    def test_a_record_change_changes_what_is_drawn(self):
        dock = self.store.get("style.dock")
        fields = copy.deepcopy(dock["fields"])
        fields["vars"]["d-key"] = {"px": 40}
        self.store.update(dock["id"], {"fields": fields}, dock["revision"])
        button = self.store.get("hud.control.theme")
        self.store.update(button["id"], {"fields": {**button["fields"], "label": "Looks"}}, button["revision"])
        m = drawing.model(self.store, "hud.control")
        self.assertEqual(m["vars"]["--d-key"], "40px")
        self.assertEqual(m["nodes"]["hud.control.theme"]["fields"]["label"], "Looks")
        use_theme(self.store, "theme.daylight")
        self.assertEqual(drawing.model(self.store, "hud.control")["theme"]["id"], "theme.daylight")

    def test_no_markup_or_raw_css_reaches_the_page(self):
        bad = ["<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
               "<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'><path d='M0 0'/></svg>",
               "<svg xmlns='http://www.w3.org/2000/svg'><foreignObject/></svg>",
               "<svg xmlns='http://www.w3.org/2000/svg'><path d='M0 0' fill='url(http://x/y)'/></svg>",
               "<!DOCTYPE svg [<!ENTITY a 'b'>]><svg xmlns='http://www.w3.org/2000/svg'><path d='&a;'/></svg>",
               "<svg xmlns='http://www.w3.org/2000/svg'><image href='http://x/y.png'/></svg>"]
        for svg in bad:
            self.assertIsNone(drawing.svg_tree(svg), svg)
        good = drawing.svg_tree("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='M1 2h3'/></svg>")
        self.assertEqual(good["children"][0], {"tag": "path", "attrs": {"d": "M1 2h3"}, "children": []})
        icon = self.store.get("icon.cog")  # A bad icon is not drawn: the button shows its first letter.
        self.store.update(icon["id"], {"fields": {**icon["fields"], "source": {"svg": bad[0]}}}, icon["revision"])
        m = drawing.model(self.store, "hud.control")
        self.assertNotIn("icon.cog", m["assets"])
        self.assertIn("icon.cog: missing or not drawable; its first letter is shown", m["problems"])
        style = self.store.get("style.dock")  # A CSS value with a url or markup is refused when written.
        for value in ("url(http://x/y)", "red;}body{display:none", "<b>"):
            fields = copy.deepcopy(style["fields"])
            fields["vars"]["d-gap"] = value
            with self.assertRaises(RecordInvalid):
                self.store.update(style["id"], {"fields": fields}, style["revision"])


if __name__ == "__main__":
    unittest.main()
