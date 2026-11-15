"""IMP-0009 drawing model (ARC-0010, ARC-0016): the shipped scene loads and every dock gets a model to draw from;
menus layer as REQ-0006 says; the theme map keeps the old overlay's skin rule for v1 themes as data; what a page is
handed changes when a record changes; and nothing a client wrote reaches the page as markup or raw CSS. The pixels
themselves are TST-0006's renders in the Windows VM (tests/visual). Every test uses a temp database."""
import copy
import re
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
        start = entries["hud.programs.t3code.menu.start"]  # The mockup's toggle over program.start (on = background).
        self.assertEqual((start["entry_type"], start["label"], start["value"]),
                         ("toggle", "Start in the background", True))
        dock = self.store.get("hud.programs")
        self.store.update(dock["id"], {"settings": {**dock["settings"], "program": {"start": "front"}}},
                          dock["revision"])
        menu = drawing.menu(self.store, tree, "hud.programs.t3code")
        self.assertIs({e["id"]: e for s in menu["sections"] for e in s["entries"]}
                      ["hud.programs.t3code.menu.start"]["value"], False)
        dock = self.store.get("hud.programs")  # Opacity is a fraction shown as the mockup's percent (REQ-0014).
        self.store.update(dock["id"], {"settings": {**dock["settings"], "frame": {"opacity": 0.9}}}, dock["revision"])
        opacity = {e["id"]: e for s in drawing.menu(self.store, tree, "hud.programs")["sections"]
                   for e in s["entries"]}["menu.dock.opacity"]
        self.assertEqual((opacity["value"], opacity["shown"]), (0.9, "90%"))
        self.assertEqual(entries["menu.button.move"]["value"], "Programs")  # shows: {dock}, as the mockup has it.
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

    def test_theme_effects_and_a_legible_accent_come_from_records(self):
        use_theme(self.store, "theme.jarvis-hud")  # Its effects are switches on the frame, not drawn solid.
        m = drawing.model(self.store, "hud.control")
        self.assertEqual(m["theme"]["flags"],
                         {"border": "bracket", "corner": "notch", "scan": True, "grid": True, "ghead": False,
                          "label": "caps", "active": "glow", "key": "outline", "grain": False})
        self.assertEqual(m["vars"]["--t-text-glow"], "0.6")
        self.assertEqual([m["vars"]["--t-" + k] for k in ("heading-case", "heading-tracking", "depth-glow")],
                         ["uppercase", "0.18", "0.7"])  # REQ-0016: every token group draws.
        use_theme(self.store, "theme.soft-clay")  # Neumorphic keys sit on the paper; noise draws as grain.
        m = drawing.model(self.store, "hud.control")
        self.assertEqual((m["theme"]["flags"]["key"], m["vars"]["--t-key-fill"]), ("neu", "var(--t-paper)"))
        clay = self.store.get("theme.soft-clay")["fields"]["palette"]  # Its red is 3.18:1; a failed key's icon reads.
        alert = drawing._rgb(m["vars"]["--t-alert-fg"])
        self.assertGreaterEqual(drawing._ratio(alert, drawing._rgb(clay["surface"])), 4.5)
        self.assertEqual(drawing.model(self.store, "hud.notifications")["styles"]["button"]["looks"]["failed"]["vars"]
                         ["--k-icon"], "var(--t-alert-fg)")
        use_theme(self.store, "theme.fluent-mica")
        m = drawing.model(self.store, "hud.control")
        self.assertEqual((m["theme"]["flags"]["grain"], m["vars"]["--t-noise"], m["vars"]["--t-highlight"]),
                         (True, "0.04", "0.08"))
        use_theme(self.store, "theme.rose-pine-dawn")  # Its accent is 2.74:1 on its surface; icons get 4.5:1.
        m = drawing.model(self.store, "hud.notifications")
        palette = self.store.get("theme.rose-pine-dawn")["fields"]["palette"]
        fg = m["vars"]["--t-accent-fg"]
        self.assertNotEqual(fg, palette["accent"])
        self.assertGreaterEqual(drawing._ratio(drawing._rgb(fg), drawing._rgb(palette["surface"])), 4.5)
        self.assertEqual(m["styles"]["button"]["looks"]["on"]["vars"]["--k-icon"], "var(--t-accent-fg)")
        use_theme(self.store, "theme.midnight")  # An accent that already reads is left as it is.
        self.assertEqual(drawing.model(self.store, "hud.control")["vars"]["--t-accent-fg"],
                         self.store.get("theme.midnight")["fields"]["palette"]["accent"])
        rule = self.store.get("style.theme")  # The switches are data: a bad word is refused, not drawn.
        fields = copy.deepcopy(rule["fields"])
        fields["options"]["flags"]["border"] = {"path": "palette.ink"}
        self.store.update(rule["id"], {"fields": fields}, rule["revision"])
        with self.assertRaises(drawing.StyleError):
            drawing.model(self.store, "hud.control")

    def test_page_styles_name_no_sizes_or_colours(self):
        """BRN-0005: every size, colour and timing the page draws with comes from the style records."""
        from synapse_hud.pages import PAGES
        css = re.sub(r"/\*.*?\*/", "", (PAGES / "draw.css").read_text(encoding="utf-8"), flags=re.S)
        found = re.findall(r"(?<![\w-])\d*\.?\d+(?:px|ms|s|rem)\b|#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(", css)
        self.assertEqual([f for f in found if f != "#000"], [])  # #000 is only the gradient border's alpha mask.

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


class ImageIconsLandOnDevicePixels(unittest.TestCase):
    """An app icon is a PNG taken larger than it is drawn. The browser's own shrink blurred it (VM at 150%: a 64 px
    icon in 27 device px looked no sharper than a 32 px one), so the page redraws it at exactly its device-pixel size,
    each pixel the average of the source pixels it covers. Runs draw.js under Node with a stand-in DOM."""

    SCRIPT = r"""
const fs = require("fs");
const made = [];
function fake(tag) {
  const e = {tagName: tag, children: [], dataset: {}, listeners: {}, attrs: {},
    style: {setProperty() {}, removeProperty() {}}, classList: {add() {}, remove() {}, toggle() {}, contains: () => false},
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; }, insertBefore(c) { this.children.unshift(c); return c; },
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    fire(t) { (this.listeners[t] || []).forEach((f) => f()); }};
  if (tag === "canvas") {
    e.getContext = () => ({
      drawImage(img) { e.drawn = img; },
      getImageData: (x, y, w, h) => ({data: e.drawn.pixels}),
      createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}),
      putImageData(d) { e.put = d.data; }});
    e.toDataURL = () => "data:image/png;base64,REDRAWN";
  }
  made.push(e);
  return e;
}
globalThis.document = {createElement: fake, createElementNS: (ns, t) => fake(t)};
globalThis.window = {devicePixelRatio: 1.5};
globalThis.CSS = {escape: (s) => s};
eval(fs.readFileSync(process.argv[1], "utf8"));
const model = JSON.parse(fs.readFileSync(0, "utf8"));
const ctx = {model, view: {states: {}, values: {}, force: {}}};
window.SynapseDraw.render.button(ctx, model.nodes[process.argv[2]]);
const img = made.find((e) => e.tagName === "img");
// Laid out at 18 CSS px (27 device px at 150%) from a 64 px source: a 2x2-block checker of opaque white and clear.
img.naturalWidth = 64; img.naturalHeight = 64;
img.getBoundingClientRect = () => ({width: 18, height: 18});
img.pixels = new Uint8ClampedArray(64 * 64 * 4);
for (let i = 0; i < 64 * 64; i++) { img.pixels.set([255, 255, 255, ((i % 64) >> 1) % 2 ? 255 : 0], i * 4); }
const first = img.src;
img.fire("load");
const canvas = made.filter((e) => e.tagName === "canvas").pop();
const redrawn = img.src;
img.naturalWidth = 27; img.naturalHeight = 27;
img.fire("load");  // The redrawn icon loads in turn: already 1:1, so it is left alone.
const half = window.SynapseDraw.resample(new Uint8ClampedArray([10, 20, 30, 255, 30, 40, 50, 255, 0, 0, 0, 0, 0, 0, 0, 0,
  50, 60, 70, 255, 70, 80, 90, 255, 0, 0, 0, 0, 0, 0, 0, 0]), 4, 2, 2, 1);
console.log(JSON.stringify({first: first.slice(0, 22), redrawn, again: img.src, size: [canvas.width, canvas.height],
  put: canvas.put ? canvas.put.length : 0, colour: Array.from(canvas.put.slice(0, 3)), half: Array.from(half)}));
"""

    def test_an_app_icon_is_redrawn_at_its_device_pixel_size(self):
        import base64
        import json
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        tmp = Path(tempfile.mkdtemp(prefix="hud-icons-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(store.close)
        store.load_seed()
        png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
        file = store.add_file(png)
        store.create({"id": "icon.app.test", "parent_id": "store.assets", "kind": "asset", "label": "Test",
                      "description": "A test app icon.", "owner": "synapse",
                      "fields": {"asset_type": "icon", "source": {"file": file, "media_type": "image/png"}}})
        button = store.get("hud.programs.t3code")
        store.update(button["id"], {"fields": {**button["fields"], "icon": "icon.app.test"}}, button["revision"])
        model = drawing.model(store, "hud.programs")
        page = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages" / "draw.js"
        out = subprocess.run([node, "-e", self.SCRIPT, str(page), "hud.programs.t3code"], input=json.dumps(model),
                             capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        got = json.loads(out.stdout)
        self.assertEqual(got["first"], "data:image/png;base64,")
        self.assertEqual(got["size"], [27, 27])  # 18 CSS px at 150%: exactly the device pixels it covers.
        self.assertEqual(got["put"], 27 * 27 * 4)
        self.assertEqual(got["redrawn"], "data:image/png;base64,REDRAWN")
        self.assertEqual(got["again"], got["redrawn"])
        self.assertEqual(got["colour"], [255, 255, 255])  # Clear source pixels do not darken the edge.
        # Area average, alpha-weighted: [(10,20,30)+(30,40,50)+(50,60,70)+(70,80,90)]/4 opaque; the clear half stays clear.
        self.assertEqual(got["half"], [40, 50, 60, 255, 0, 0, 0, 0])
