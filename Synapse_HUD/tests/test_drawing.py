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

    def test_every_shipped_dock_and_a_camera_window_get_a_model(self):
        """final/layout VM run: opening the Layout panel stopped the window host, since the model took every node's
        acts for a service list's act records and the layout list's acts is a map of act ids to behaviours. Every
        shipped dock, the panels included, and a camera window draw from their records without problems."""
        Tree(self.store).create_from_template("template.camera_window", "hud.camera.0123456789ab", None, "synapse",
                                              label="Camera")
        for dock in [*drawing.shown_docks(self.store), self.store.get("hud.camera.0123456789ab")]:
            self.assertEqual(drawing.model(self.store, dock["id"])["problems"], [], dock["id"])

    def test_shipped_scene_draws_from_records(self):
        self.assertEqual([d["id"] for d in drawing.shown_docks(self.store)],
                         ["hud.notifications", "hud.control", "hud.programs", "hud.settings", "hud.monitor",
                          "hud.services", "hud.attention", "hud.cameras", "hud.layout", "hud.lights", "hud.screens"])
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

    def test_a_program_buttons_menu_is_the_overlays_slot_menu_by_state_edit_mode_and_lock(self):
        """the owner judged the HUD's program buttons far below Synapse_Overlay's: their menu showed every entry whatever
        the program's state. The overlay's slot menu (menus.json sections.slot; panel.html offered(); docks.py
        blocks()): Start while idle; Bring to front, Close and Restart while open (or starting); in edit mode Move left
        and right (not at the row's ends), Remove from the dock, the start setting and its Layout; a locked dock only Start and the
        open program's lines. Close carries the overlay's close warning."""
        tree = Tree(self.store)
        t3, p = "hud.programs.t3code", "hud.programs.t3code.menu."

        def own(state, edit=False):
            menu = drawing.menu(self.store, tree, t3, {"states": {t3: state} if state else {}, "edit": edit})
            return [e["id"].replace(p, "") for s in menu["sections"] if s["id"] == "program" for e in s["entries"]]
        self.assertEqual(own("idle"), ["run"])
        self.assertEqual(own("open"), ["front", "close", "restart"])
        self.assertEqual(own(None), [])  # A state not yet known offers none of them.
        self.assertEqual(own("idle", edit=True), ["run", "remove", "start", "layout"])  # Alone on its dock: no moves.
        tree.create_from_template("template.program_button", "hud.programs.notepad", "hud.programs", "synapse",
                                  label="Notepad")
        self.assertEqual(own("open", edit=True), ["front", "close", "restart", "right", "remove", "start", "layout"])
        n = drawing.menu(self.store, tree, "hud.programs.notepad", {"states": {"hud.programs.notepad": "idle"},
                                                                    "edit": True})
        self.assertEqual([e["label"] for s in n["sections"] if s["id"] == "program" for e in s["entries"]],
                         ["Start", "Move left", "Remove from the dock", "Start in the background", "Layout"])
        dock = self.store.get("hud.programs")
        self.store.update(dock["id"], {"settings": {**dock["settings"], "frame": {"locked": True}}}, dock["revision"])
        self.assertEqual(own("open", edit=True), ["front", "close", "restart"])
        self.assertEqual(own("idle", edit=True), ["run"])
        close = {e["id"]: e for s in drawing.menu(self.store, tree, t3, {"states": {t3: "open"}})["sections"]
                 for e in s["entries"]}[p + "close"]
        self.assertEqual((close["label"], close["confirm"]),
                         ("Close", {"title": "Close T3 Code?", "text": "Unsaved work will still ask before it closes.",
                                    "yes": "Close", "no": "Cancel"}))

    def test_the_dock_section_shows_as_the_overlays_by_lock_with_its_list_and_note(self):
        """docs/reference/overlay-buttons/dock-menus.md: a dock of the owner's offers Add an app, Browse, Rename, Fill with
        most used, Remove this dock and Close this dock (docks.py blocks: a locked dock only Rename and Close); a new
        dock is a copy with the same; Add an app's list is the Start menu's apps the host read (loading until then);
        the menu's note line is the host's; and a framed panel's menu leaves out Show as, as the overlay's windows."""
        tree = Tree(self.store)
        ids = lambda m: [e["id"].rsplit(".", 1)[-1] for s in m["sections"] for e in s["entries"]]  # noqa: E731
        dock = drawing.menu(self.store, tree, "hud.programs")
        self.assertEqual(ids(dock), ["show_as", "add_app", "browse", "rename", "fill", "remove", "close",
                                     "opacity", "click_through", "reset"])
        entries = {e["id"]: e for s in dock["sections"] for e in s["entries"]}
        self.assertEqual(entries["hud.programs.menu.rename"]["value"], "Programs")  # The field holds the name.
        self.assertEqual((entries["hud.programs.menu.add_app"]["options"],
                          entries["hud.programs.menu.add_app"]["listing"]["state"]), ([], "loading"))
        self.assertEqual(entries["hud.programs.menu.remove"]["confirm"], "Click again to remove it")
        listed = drawing.menu(self.store, tree, "hud.programs",
                              {"apps": {"n": 2, "state": "ready", "list": [{"id": "A!App", "label": "Calculator"}]},
                               "menu_notes": {"hud.programs": "Loading your most used apps…"}})
        add = {e["id"]: e for s in listed["sections"] for e in s["entries"]}["hud.programs.menu.add_app"]
        self.assertEqual(add["options"], [{"id": "A!App", "label": "Calculator"}])
        self.assertEqual(listed["note"], "Loading your most used apps…")
        settings = self.store.get("hud.programs")["settings"]
        self.store.update("hud.programs", {"settings": {**settings, "frame": {"locked": True}}},
                          self.store.get("hud.programs")["revision"])
        self.assertEqual(ids(drawing.menu(self.store, tree, "hud.programs")),
                         ["show_as", "rename", "close", "opacity", "click_through"])
        made = Tree(self.store).create_from_template("template.new_dock", "hud.dock.made", None, "synapse",
                                                     label="Made")
        self.assertEqual(ids(drawing.menu(self.store, Tree(self.store), made["id"]))[1:7],
                         ["add_app", "browse", "rename", "fill", "remove", "close"])
        for panel in ("hud.settings", "hud.monitor", "hud.layout", "hud.voice"):
            self.assertEqual(ids(drawing.menu(self.store, tree, panel)), ["opacity", "click_through", "reset"], panel)

    def test_menu_layers_own_sections_first_and_omit(self):
        tree = Tree(self.store)
        edit = {"edit": True}
        menu = drawing.menu(self.store, tree, "hud.programs.t3code", edit)
        self.assertEqual(menu["title"], "T3 Code")
        self.assertEqual([s["id"] for s in menu["sections"]], ["program", "button"])  # Its own Remove (the overlay's).
        entries = {e["id"]: e for s in menu["sections"] for e in s["entries"]}
        self.assertNotIn("menu.button.remove", entries)
        start = entries["hud.programs.t3code.menu.start"]  # The mockup's toggle over program.start (on = background).
        self.assertEqual((start["entry_type"], start["label"], start["value"]),
                         ("toggle", "Start in the background", True))
        dock = self.store.get("hud.programs")
        self.store.update(dock["id"], {"settings": {**dock["settings"], "program": {"start": "front"}}},
                          dock["revision"])
        menu = drawing.menu(self.store, tree, "hud.programs.t3code", edit)
        self.assertIs({e["id"]: e for s in menu["sections"] for e in s["entries"]}
                      ["hud.programs.t3code.menu.start"]["value"], False)
        dock = self.store.get("hud.programs")  # Opacity is a fraction shown as the mockup's percent (REQ-0014).
        self.store.update(dock["id"], {"settings": {**dock["settings"], "frame": {"opacity": 0.9}}}, dock["revision"])
        opacity = {e["id"]: e for s in drawing.menu(self.store, tree, "hud.programs")["sections"]
                   for e in s["entries"]}["menu.dock.opacity"]
        self.assertEqual((opacity["value"], opacity["shown"]), (0.9, "90%"))
        self.assertEqual(entries["menu.button.move"]["value"], "Programs")  # shows: {dock}, as the mockup has it.
        own = self.store.get("hud.programs.t3code.menu")
        self.store.update(own["id"], {"fields": {**own["fields"], "omit": []}}, own["revision"])
        menu = drawing.menu(self.store, tree, "hud.programs.t3code", edit)
        self.assertEqual([s["id"] for s in menu["sections"]], ["program", "button", "remove"])
        # Remove from dock acts on one click, as Synapse_Overlay's remove_slot (menus.json: no confirm); the HUD's line
        # said "Remove T3 Code from Programs?" yet acted on the first click anyway (comparison report, 16 November 2026).
        self.assertNotIn("confirm", {e["id"]: e for s in menu["sections"] for e in s["entries"]}["menu.button.remove"])
        self.store.update(own["id"], {"fields": {**own["fields"], "omit": ["menu.button.remove"]}},
                          self.store.get(own["id"])["revision"])
        menu = drawing.menu(self.store, tree, "hud.programs.t3code", edit)
        self.assertNotIn("menu.button.remove", {e["id"] for s in menu["sections"] for e in s["entries"]})
        self.assertNotIn("remove", [s["id"] for s in menu["sections"]])  # An emptied section is not drawn.
        self.assertEqual(drawing.menu(self.store, tree, "hud.control.cameras")["sections"][0]["id"], "button")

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

    def test_key_icons_follow_the_overlays_rule_as_data(self):
        """fix/hide-collapse-icons: Synapse_Overlay draws a key's icon at 0.6 of the key (panel.html .it .ic,
        img.sl: calc(var(--cog) * .6)) in its category colour, accent for a dock (.it{color:var(--cat)}); the HUD drew a
        fixed 18 px in ink. Both are style record values the page multiplies and uses; a label stays ink."""
        from synapse_hud.pages import PAGES
        m = drawing.model(self.store, "hud.control")
        self.assertEqual((m["vars"]["--d-icon-scale"], m["vars"]["--d-key"]), ("0.6", "34px"))
        self.assertNotIn("--d-icon", m["vars"])
        self.assertEqual(m["styles"]["button"]["looks"]["normal"]["vars"]["--k-icon"], "var(--t-accent)")
        self.assertEqual(m["vars"]["--b-label-ink"], "var(--t-ink)")
        css = (PAGES / "draw.css").read_text(encoding="utf-8")
        self.assertIn(".key .ic { font-size: calc(var(--d-key) * var(--d-icon-scale));", css)

    def test_a_docks_own_opacity_replaces_the_skins_so_full_is_solid(self):
        """Synapse_Overlay hub.py look: a dock's backing takes the owner's dock opacity setting instead of the skin's
        opacity for the part. The HUD multiplied the two, so at 100% a frost dock was still 92% (the owner, 16 November
        2026: every element slightly see-through at 100%). It then still multiplied the theme material's own opacity,
        so at 100% a Nord dock (material 0.74) was 74% and things under it showed (the owner, 16 November 2026, 23:06):
        the frame opacity replaces both, and only a dock with none keeps the theme's."""
        from synapse_hud.pages import PAGES
        css = re.sub(r"/\*.*?\*/", "", (PAGES / "draw.css").read_text(encoding="utf-8"), flags=re.S)
        backing = re.search(r"\.dock \{[^}]*?background: ([^;]+);", css).group(1)
        self.assertEqual(backing, "color-mix(in srgb, var(--t-paper) calc(var(--d-frame, calc(var(--t-opacity) * "
                                  "var(--t-part-opacity))) * 100%), transparent)")
        # Menus and tooltips are solid too, as Synapse_Overlay's (#menu background var(--soft)); they were 95% and 96%.
        m = drawing.model(self.store, "hud.control")
        solid = "color-mix(in srgb, var(--t-paper) 100%, transparent)"
        self.assertEqual((m["vars"]["--m-fill"], m["vars"]["--b-tip-fill"]), (solid, solid))

    def test_keys_are_spaced_as_the_overlays_from_the_grid_setting(self):
        """key-spacing: Synapse_Overlay's control dock is its layout region's width (span 10 cells of cog-size plus
        frame, gap apart: 512 page px) with its keys spread over it (.bare .dock justify-content:space-between), and
        every other dock takes the control dock's key gap (keysAsCog --kgap). The HUD's keys sat d-gap (4 px) apart.
        Control is sizing.span grid cells wide; a row's key gap is the grid pitch less the key (style.dock d-key)."""
        from synapse_hud.pages import PAGES
        m = drawing.model(self.store, "hud.control")
        s = m["nodes"]["hud.control"]["settings"]
        self.assertEqual(s["sizing"]["span"], 10)
        g, span = s["grid"], s["sizing"]["span"]
        self.assertEqual(span * (g["cell"] + g["frame"]) + (span - 1) * g["gap"], 512)  # The overlay's region width.
        self.assertEqual(m["vars"]["--d-key"], "34px")  # Key size unchanged (PR 130).
        pitch = g["cell"] + g["frame"] + g["gap"]
        self.assertEqual(pitch - 34, 18)  # The overlay's key gap at its default grid (52 - 34).
        for dock in ("hud.programs", "hud.notifications"):
            other = drawing.model(self.store, dock)
            self.assertIsNone(other["nodes"][dock]["settings"]["sizing"]["span"])
            self.assertEqual(other["vars"]["--d-key"], m["vars"]["--d-key"])
            self.assertEqual(other["nodes"][dock]["settings"]["grid"], g)
        css = (PAGES / "draw.css").read_text(encoding="utf-8")
        self.assertIn(".dock[data-orientation=row] > .row { gap: calc(var(--g-pitch) - var(--d-key)); }", css)
        self.assertIn(".dock.spread > .row { justify-content: space-between; gap: 0; }", css)
        js = (PAGES / "draw.js").read_text(encoding="utf-8")
        self.assertIn('grid.cell + grid.frame + grid.gap + "px"', js)
        self.assertIn('span * (g.cell + g.frame) + (span - 1) * g.gap + "px"', js)

    def test_text_is_the_overlays_and_follows_windows_text_size_while_docks_keep_their_size(self):
        """Issue 171 (docs/evidence/dock-size): menu and Settings text was about 1.38 times smaller than the overlay's.
        The overlay's body text is 16 px and its labels, captions, values and code 0.85 of that (look.js roles,
        panel.html --fs), and WebView2 multiplies it by Windows' text size. The HUD's text values are those sizes,
        times the Text size setting and Windows' text size (the host's text_scale); key and dock sizes stay as they
        are, since each page is pinned to its window's scale. The tooltip keeps Windows' own tooltip size (12 px)."""
        plain = drawing.model(self.store, "hud.control")["vars"]
        texts = ("--m-text", "--m-head-text", "--s-body", "--s-caption", "--s-heading", "--c-text", "--b-tip-text")
        self.assertEqual([plain[k] for k in texts], ["16px", "13.6px", "16px", "13.6px", "16px", "16px", "12px"])
        big = drawing.model(self.store, "hud.control", {"text_scale": 110})["vars"]
        self.assertEqual([big[k] for k in texts], ["17.6px", "14.96px", "17.6px", "14.96px", "17.6px", "17.6px",
                                                   "13.2px"])
        self.assertEqual({k: big[k] for k in ("--d-key", "--m-width", "--m-pad")},  # Not text: kept.
                         {k: plain[k] for k in ("--d-key", "--m-width", "--m-pad")})
        models = drawing.Models(self.store)  # A change of Windows' text size builds the dock's model again.
        self.assertEqual(models.model("hud.control", {"text_scale": 100})["vars"]["--m-text"], "16px")
        self.assertEqual(models.model("hud.control", {"text_scale": 125})["vars"]["--m-text"], "20px")

    def test_panel_headings_are_the_overlays_heading_role(self):
        """PR 292 review: the Services panel's heading and the Cameras and Screens cards' heads were the menu's section
        heads (13.6 px, muted), where Synapse_Overlay draws its panel groups' heads in the heading role (panel.html
        .sg-h .t: 16 px at the part's text size, the theme's heading weight and font, in ink). They take the content
        heading's values (style.content c-heading-text, a {text} size), so they follow both text size settings."""
        from synapse_hud.pages import PAGES
        css = re.sub(r"/\*.*?\*/", "", (PAGES / "draw.css").read_text(encoding="utf-8"), flags=re.S)
        heading = "font: var(--t-heading-weight) var(--c-heading-text)/var(--c-heading-leading) var(--t-font-head);"
        for rule in (r"\.svl \.sl-head", r"\.cl-head \.t", r"\.sc-head \.t"):
            body = re.search(rule + r" \{([^}]*)\}", css).group(1)
            self.assertIn(heading, body, rule)
            self.assertNotIn("--t-muted", body, rule)
        self.assertRegex(css, r":is\([^)]*\.sl-head, \.cl-head \.t, \.sc-head \.t\) "
                              r"\{ text-transform: var\(--t-heading-case\)")  # The theme's heading case too.
        for dock in ("hud.services", "hud.cameras", "hud.screens"):
            self.assertEqual(drawing.model(self.store, dock, {"text_scale": 110})["vars"]["--c-heading-text"], "17.6px")

    def test_a_docks_model_is_built_again_only_when_what_it_is_built_from_changed(self):
        """the owner: the HUD built every shown dock's model again on any change (about 100 ms each for Control and
        Programs on his store), where Synapse_Overlay draws a part again only when it changed. A kept model is handed
        out while the store, the epoch and the view parts it reads are as they were; the rest of the view (where the
        dock sits, a menu opened) is laid over it as it is now."""
        models = drawing.Models(self.store)
        view = {"edit": False, "states": {}, "frame": {"x": 1}}
        first = models.model("hud.control", view)
        self.assertEqual(first, drawing.model(self.store, "hud.control", view))
        again = models.model("hud.control", {**view, "frame": {"x": 2}, "open": {"node": "hud.control.theme", "n": 1}})
        self.assertEqual(models.built, {"hud.control": 1})
        self.assertEqual((again["view"]["frame"], again["view"]["open"]["n"]), ({"x": 2}, 1))
        self.assertEqual(again["nodes"], first["nodes"])
        models.model("hud.control", {**view, "edit": True})  # Edit mode changes the menus: built again.
        models.model("hud.control", {**view, "edit": True}, epoch=1)  # Something outside the store changed.
        self.assertEqual(models.built, {"hud.control": 3})
        node = self.store.get("hud.control.theme")
        self.store.update(node["id"], {"label": "Themes"}, node["revision"])
        changed = models.model("hud.control", {**view, "edit": True}, epoch=1)
        self.assertEqual((models.built["hud.control"], changed["nodes"]["hud.control.theme"]["label"]), (4, "Themes"))

    def test_edit_mode_or_a_buttons_state_builds_only_the_menus_over_the_kept_base(self):
        """Edit trailed Synapse_Overlay (181.5 ms against 76.5) and the program key too (209 against 63.5): in a VM
        every dock's whole model was built again for either, one dock after another (10 to 38 ms each), where only
        its menus read edit mode and the buttons' states. The rest is kept and the model is the same as one built
        whole."""
        import json
        models = drawing.Models(self.store)
        for view in ({"edit": False, "states": {}}, {"edit": True, "states": {}},
                     {"edit": True, "states": {"hud.programs.t3code": "open"}}, {"edit": False, "states": {}}):
            got = models.model("hud.programs", view)
            whole = drawing.model(self.store, "hud.programs", view)
            self.assertEqual(json.dumps({**got, "view": None}), json.dumps({**whole, "view": None}))
        self.assertEqual((models.built["hud.programs"], models.based["hud.programs"]), (4, 1))
        from unittest import mock
        with mock.patch.object(drawing, "menu", side_effect=AssertionError("built again")):
            models.model("hud.programs", {"edit": True, "states": {}})  # Each node's menu kept per edit mode and state.
        self.assertEqual(models.built["hud.programs"], 5)

    def test_a_settings_rows_status_from_outside_the_store_builds_the_window_again_when_it_changes(self):
        """The update path merged with main's Settings Services and Linked hosts rows: their status comes from the
        runner or the link (row_extras), not the store, so the kept model must follow what those rows say now, and
        the callables never reach the page."""
        from synapse_hud.core.settings import Registry
        Registry(self.store).apply("setting.linked_hosts", {"op": "add", "fields": {
            "name": "linux-host", "ssh_target": "owner@linux-host", "agent_port": 8851}})
        said = {"state": "stopped", "text": "Not connected"}
        view = {"row_extras": {"setting.linked_hosts": lambda row: {"status": dict(said), "acts": []}}}
        models = drawing.Models(self.store)

        def status():
            m = models.model("hud.settings", view)
            self.assertNotIn("row_extras", m["view"])
            group = next(g for g in m["settings"]["groups"] if g["id"] == "settings.linked_hosts")
            return group["rows"][0]["rows"][0]["status"]
        self.assertEqual(status(), {"state": "stopped", "text": "Not connected"})
        self.assertEqual(status()["text"], "Not connected")
        self.assertEqual(models.built, {"hud.settings": 1})
        said.update(state="running", text="Connected: ok")  # The link came up: nothing in the store changed.
        self.assertEqual(status(), {"state": "running", "text": "Connected: ok"})
        self.assertEqual(models.built, {"hud.settings": 2})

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
