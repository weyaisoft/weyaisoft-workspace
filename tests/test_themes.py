"""TST-0005 Themes (IMP-0008): all 21 themes load and validate with every token group, a theme missing a group is
refused, and switching the theme in use is a record change. Every test uses a temp database. The one test that compares
the seed with Synapse_Overlay's own files is skipped when that checkout is not on this machine."""
import copy
import importlib.util
import shutil
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core.store import RecordInvalid, Store
from synapse_hud.core.themes import STORE_ID, theme_in_use, use_theme

ROOT = Path(__file__).resolve().parents[1]
THEMES = ["acrylic-night", "aurora", "catppuccin", "contrast", "daylight", "ember", "fluent-mica", "frost", "graphite",
          "gruvbox", "high-contrast", "jarvis-hud", "midnight", "nord", "paper", "rose-pine-dawn", "soft-clay",
          "synthwave", "terminal-crt", "terminal", "tokyo-night"]
GROUPS = ["palette", "categories", "material", "shape", "depth", "type", "controls", "density", "effects"]  # REQ-0016
PALETTE = ["surface", "raised", "ink", "muted", "line", "accent", "accent_2", "on_accent", "ok", "warn", "bad", "info"]


def import_script():
    spec = importlib.util.spec_from_file_location("import_themes", ROOT / "scripts" / "import_themes.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Themes(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-themes-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()

    def theme(self, name="nord"):
        return copy.deepcopy(self.store.get(f"theme.{name}"))

    def test_all_21_load_and_validate_with_every_group(self):
        self.assertEqual(sorted(n["id"] for n in self.store.nodes("theme")), sorted(f"theme.{t}" for t in THEMES))
        self.assertEqual(self.store.check(), [])
        schema = self.store.kind("theme")["fields"]["schema"]
        self.assertTrue(set(GROUPS) <= set(schema["required"]))  # The kind demands every group...
        for node in self.store.nodes("theme"):
            with self.subTest(node["id"]):
                self.assertTrue(set(GROUPS) <= set(node["fields"]))  # ...and each theme has them.
                self.assertEqual(sorted(node["fields"]["palette"]), sorted(PALETTE))
                self.assertEqual(node["parent_id"], STORE_ID)
        self.assertEqual(sorted(s["fields"]["theme"] for s in self.store.nodes("skin")),
                         sorted(f"theme.{t}" for t in THEMES))  # A skin for each, each pointing at its theme.

    def test_theme_missing_a_group_or_with_a_bad_value_is_refused(self):
        base = self.theme()
        for group in GROUPS:
            with self.subTest(f"without {group}"):
                record = copy.deepcopy(base)
                record.update(id="theme.broken")
                del record["fields"][group]
                with self.assertRaises(RecordInvalid):
                    self.store.create(record)
        for name, change in {"palette colour that is not a colour": ("palette", "ink", "white"),
                             "palette missing a colour": ("palette", "info", None),
                             "unknown material kind": ("material", "kind", "wood"),
                             "unknown font": ("type", "ui", "Comic Sans")}.items():
            with self.subTest(name):
                record = copy.deepcopy(base)
                record.update(id="theme.broken")
                group, key, value = change
                if value is None:
                    del record["fields"][group][key]
                else:
                    record["fields"][group][key] = value
                with self.assertRaises(RecordInvalid):
                    self.store.create(record)
        self.assertIsNone(self.store.get("theme.broken"))
        stored = self.store.get("theme.nord")  # Removing a group from a stored theme is refused too.
        fields = {k: v for k, v in stored["fields"].items() if k != "effects"}
        with self.assertRaises(RecordInvalid):
            self.store.update("theme.nord", {"fields": fields}, stored["revision"])
        self.assertIn("effects", self.store.get("theme.nord")["fields"])

    def test_a_new_theme_is_a_new_record(self):
        record = self.theme()
        record.update(id="theme.mine", label="Mine", owner="owner")
        record.pop("revision", None)
        made = self.store.create(record)
        self.assertEqual(made["revision"], 1)
        use_theme(self.store, "theme.mine")
        self.assertEqual(theme_in_use(self.store)["id"], "theme.mine")

    def test_switching_theme_is_a_record_change(self):
        self.assertEqual(theme_in_use(self.store)["id"], "theme.fluent-mica")  # Nothing picked yet: the kind's default.
        before = {n["id"]: n["revision"] for n in self.store.nodes()}
        for name in THEMES:
            with self.subTest(name):
                use_theme(self.store, f"theme.{name}")
                self.assertEqual(theme_in_use(self.store)["id"], f"theme.{name}")
        after = {n["id"]: n["revision"] for n in self.store.nodes()}
        changed = {i for i in after if after[i] != before[i]}
        self.assertEqual(changed, {STORE_ID})  # Only the one record moved; no theme or skin was touched.
        home = self.store.get(STORE_ID)
        self.assertEqual(home["settings"], {"theme": f"theme.{THEMES[-1]}"})
        with self.assertRaises(RecordInvalid):  # Not a theme record, or not a record at all.
            use_theme(self.store, "skin.nord")
        with self.assertRaises(RecordInvalid):
            use_theme(self.store, "theme.nowhere")
        with self.assertRaises(RecordInvalid):  # And the setting's own schema refuses a non-theme id.
            self.store.update(STORE_ID, {"settings": {"theme": "skin.nord"}}, home["revision"])
        self.assertEqual(theme_in_use(self.store)["id"], f"theme.{THEMES[-1]}")

    def test_seed_matches_synapse_overlays_files(self):
        script = import_script()
        source = script.DEFAULT_SOURCE
        if not (source / script.THEMES_DIR).is_dir():
            self.skipTest(f"{source} is not on this machine")
        files, counts = script.build(source)
        self.assertEqual(sum(f.startswith("themes/") for f in files), 21)
        self.assertEqual(sum(f.startswith("skins/") for f in files), 21)
        self.assertEqual(counts["v1"] + counts["v2"], 21)
        self.assertEqual(len(list((source / script.THEMES_DIR).glob("*.json"))), 21)
        for rel, record in files.items():
            with self.subTest(rel):
                shipped = self.store.get(record["id"])
                self.assertEqual({k: v for k, v in shipped.items() if k != "revision"}, record)


if __name__ == "__main__":
    unittest.main()
