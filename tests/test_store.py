"""TST-0002 Store and kinds (IMP-0005): shipped records validate; a record breaking its kind's schema is refused; a
stale revision is refused; a newer database is refused. Plus the two store contracts later tickets lean on: a seed
upgrade never overwrites the owner's change, and a new kind is only a new record. Every test uses a temp database."""
import json
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core.store import (MIGRATIONS, SEED, NewerDatabase, RecordInvalid, StaleRevision, Store,
                                    seed_errors)
from synapse_hud.core.tree import Tree

SHIPPED_KINDS = {  # ARC-0004's shipped kinds; theme and skin came with IMP-0008, service IMP-0007, style IMP-0009,
    # config IMP-0012, service_list feat/services.
    "kind", "dock", "button", "menu", "menu_entry", "behaviour", "permission", "tool", "provider", "store", "asset",
    "principal", "render", "comment", "heading", "text", "list", "code", "status", "toggle", "choice", "text_input",
    "number_input", "mark_box", "mark_arrow", "mark_label", "mark_spot", "theme", "skin", "service", "style", "config",
    "service_list"}

DOCK = {"id": "dock.programs", "kind": "dock", "label": "Programs", "description": "the owner's program dock.",
        "owner": "owner", "fields": {"title": "Programs"}, "settings": {"orientation": "row"}}
BUTTON = {"id": "button.t3", "parent_id": "dock.programs", "kind": "button", "label": "T3 Code",
          "description": "Starts T3 Code or brings it to the front.", "owner": "owner",
          "fields": {"label": "T3 Code", "icon": None, "tooltip": "T3 Code", "does": "Starts T3 Code.",
                     "states": {"idle": {"label": "T3 Code"}, "open": {"label": "T3 Code (open)"}}},
          "permissions": [{"who": "agent:*", "what": "action:press", "answer": "ask"}]}


class StoreAndKinds(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-store-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)
        self.report = self.store.load_seed()

    def test_shipped_records_validate(self):
        files = sorted(SEED.rglob("*.json"))
        self.assertEqual(seed_errors(json.loads(f.read_text(encoding="utf-8")) for f in files), [])
        self.assertEqual(len(self.report["added"]), len(files))
        self.assertEqual(self.store.check(), [])
        self.assertEqual({k["id"][5:] for k in self.store.nodes("kind")}, SHIPPED_KINDS)
        self.assertEqual(self.store.load_seed()["added"], [])  # Same shipped set: nothing loaded again.

    def test_record_breaking_its_kind_is_refused(self):
        self.store.create(DOCK)
        bad = {
            "field of the wrong type": {**BUTTON, "fields": {**BUTTON["fields"], "label": 5}},
            "field the kind does not have": {**BUTTON, "fields": {**BUTTON["fields"], "colour": "red"}},
            "unknown kind": {**BUTTON, "kind": "gauge"},
            "setting no kind declares": {**BUTTON, "settings": {"glow": True}},
            "setting of the wrong type": {**BUTTON, "settings": {"orientation": "diagonal"}},
            "permission loosened past its shape": {**BUTTON, "permissions": [{"who": "agent:*", "what": "*",
                                                                             "answer": "maybe"}]},
            "missing parent": {**BUTTON, "parent_id": "dock.nowhere"},
        }
        for name, record in bad.items():
            with self.subTest(name), self.assertRaises(RecordInvalid):
                self.store.create(record)
        self.assertIsNone(self.store.get("button.t3"))
        for node in self.store.nodes("button"):  # The shipped scene's buttons (IMP-0009) go first, so the refusal
            Tree(self.store).delete(node["id"], node["revision"])  # below is for the reference, not for nodes.
        kind = self.store.kind("button")  # Deleting a kind other kinds refer to is refused (no button nodes left).
        with self.assertRaises(RecordInvalid):
            self.store.delete("kind.button", kind["revision"])
        self.assertEqual(self.store.check(), [])
        kind = self.store.kind("button")  # A kind change that would break a stored node is refused too.
        self.store.create(BUTTON)
        tighter = json.loads(json.dumps(kind["fields"]))
        tighter["schema"]["$defs"]["face"]["properties"]["tooltip"] = {"type": "null"}
        with self.assertRaises(RecordInvalid):
            self.store.update("kind.button", {"fields": tighter}, kind["revision"])
        self.assertEqual(self.store.kind("button")["revision"], kind["revision"])

    def test_stale_revision_is_refused(self):
        self.store.create(DOCK)
        first = self.store.create(BUTTON)
        second = self.store.update("button.t3", {"label": "T3"}, first["revision"])
        self.assertEqual(second["revision"], first["revision"] + 1)
        with self.assertRaises(StaleRevision) as caught:
            self.store.update("button.t3", {"label": "Stale"}, first["revision"])
        self.assertEqual(caught.exception.current["label"], "T3")
        with self.assertRaises(StaleRevision):
            self.store.delete("button.t3", first["revision"])
        self.assertEqual(self.store.get("button.t3")["label"], "T3")

    def test_newer_database_is_refused(self):
        self.store.close()
        db = sqlite3.connect(self.tmp / "hud.db")
        db.execute("UPDATE schema_version SET version = ?", (len(MIGRATIONS) + 1,))
        db.commit()
        db.close()
        with self.assertRaises(NewerDatabase):
            Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        db = sqlite3.connect(self.tmp / "hud.db")
        self.assertEqual(db.execute("SELECT version FROM schema_version").fetchone()[0], len(MIGRATIONS) + 1)
        db.close()

    def test_seed_upgrade_keeps_owner_changes(self):
        mine = self.store.get("store.assets")
        self.store.update("store.assets", {"label": "My icons"}, mine["revision"])
        gone = self.store.get("store.services")  # An empty shipped store (templates holds the scene's since IMP-0009).
        self.store.delete("store.services", gone["revision"])
        seed = self.tmp / "seed"
        shutil.copytree(SEED, seed)
        for name, label in (("assets", "Asset library"), ("principals", "Who connects"),
                            ("services", "Services v2")):
            path = seed / "stores" / f"{name}.json"
            rec = json.loads(path.read_text(encoding="utf-8"))
            path.write_text(json.dumps({**rec, "label": label}), encoding="utf-8")
        report = self.store.load_seed(seed)
        self.assertEqual(report["updated"], ["store.principals"])
        self.assertEqual(sorted(report["kept"]), ["store.assets", "store.services"])
        self.assertEqual(self.store.get("store.assets")["label"], "My icons")
        self.assertEqual(self.store.get("store.principals")["label"], "Who connects")
        self.assertIsNone(self.store.get("store.services"))

    def test_a_record_no_longer_shipped_goes_unless_owner_changed_it(self):
        """fix/dock-controls: the dock menu's Lock entry left the seed (the lock is on the title bar, as in
        Synapse_Overlay), but a database loaded before kept it, so the owner's menu would still show it. A record no
        longer shipped is removed when he has not changed it and it holds nothing; one he changed stays."""
        mine = self.store.get("icon.reset")
        self.store.update("icon.reset", {"label": "My reset"}, mine["revision"])
        self.store.create({"id": "owner.docks.entry", "parent_id": "hud.control.docks.menu", "kind": "menu_entry",
                           "label": "Mine", "description": "His own entry.", "owner": "owner",
                           "fields": {"entry_type": "toggle", "label": "Mine", "setting": "keep_above"}})
        seed = self.tmp / "seed"
        shutil.copytree(SEED, seed)
        for path in (seed / "menus" / "menu.dock.click_through.json", seed / "menus" / "menu.dock.reset.json",
                     seed / "assets" / "icon.reset.json", seed / "scene" / "hud.control.docks.menu.json",
                     seed / "scene" / "hud.control.docks.menu.list.json"):
            path.unlink()
        report = self.store.load_seed(seed)
        self.assertEqual(report["removed"], ["hud.control.docks.menu.list", "menu.dock.click_through",
                                             "menu.dock.reset"])
        self.assertIsNone(self.store.get("menu.dock.click_through"))
        self.assertEqual(self.store.get("icon.reset")["label"], "My reset")  # His change: kept.
        self.assertIsNotNone(self.store.get("hud.control.docks.menu"))  # Holds his entry: kept.
        self.assertEqual(self.store.check(), [])

    def test_buttons_a_fill_made_follow_their_templates_change_and_keep_owner_changes(self):
        """fix/program-buttons review: the program buttons the owner's Most used fill had made kept their old menus, so
        his live HUD showed every entry whatever the program's state. A copy of a template takes the template's
        change, key by key, where he has not changed it, and gains an entry the template gained."""
        from types import SimpleNamespace

        from synapse_hud.core import drawing
        from synapse_hud.core.apps import Fill
        old = self.tmp / "old"  # The seed before fix/program-buttons: no states, edit_only, not_at or Remove.
        shutil.copytree(SEED, old)
        (old / "templates" / "template.program_button.menu.remove.json").unlink()
        for path in (old / "templates").glob("template.program_button.menu*.json"):
            rec = json.loads(path.read_text(encoding="utf-8"))
            for key in ("states", "edit_only", "not_at"):
                rec["fields"].pop(key, None)
            if rec["id"].endswith(".close"):
                rec["label"] = rec["fields"]["label"] = "Close {label}"
                rec["fields"]["confirm"] = "Close {label}? Unsaved work still asks first."
            if rec["id"] == "template.program_button.menu":
                rec["fields"]["omit"] = []
            path.write_text(json.dumps(rec), encoding="utf-8")
        store = Store(self.tmp / "live.db", assets=self.tmp / "live-assets")
        self.addCleanup(store.close)
        store.load_seed(old)
        app = {"id": "notepad", "name": "Notepad", "program": r"C:\Windows\System32\notepad.exe"}
        Fill(windows=object())._add(SimpleNamespace(store=store, inputs={"template": "template.program_button"}),
                                    store.get("hud.programs"), [app], {})
        b = "hud.programs.notepad"
        mine = store.get(b + ".menu.restart")
        store.update(mine["id"], {"fields": {**mine["fields"], "label": "Restart it"}}, mine["revision"])

        report = store.load_seed(SEED)
        self.assertIn(b + ".menu.remove", report["copies"])
        close = store.get(b + ".menu.close")["fields"]
        self.assertEqual((close["label"], close["states"], close["confirm"]["title"], close["behaviour"]),
                         ("Close", ["open"], "Close {label}?", b + ".close"))
        restart = store.get(b + ".menu.restart")["fields"]
        self.assertEqual((restart["label"], restart["states"]), ("Restart it", ["open"]))  # His label stays.
        self.assertEqual(store.get(b + ".menu.remove")["owner"], store.get(b)["owner"])
        self.assertEqual(store.check(), [])
        menu = drawing.menu(store, Tree(store), b, {"states": {b: "idle"}})
        self.assertEqual([e["id"] for s in menu["sections"] if s["id"] == "program" for e in s["entries"]],
                         [b + ".menu.run"])

    def test_new_kind_is_only_a_new_record(self):
        gauge = json.loads(json.dumps(self.store.kind("status")))
        gauge.update(id="kind.gauge", label="gauge", description="A dial showing a value between limits.")
        gauge["fields"]["schema"]["properties"] = {"text": {"type": "string"}, "maximum": {"type": "number"}}
        gauge["fields"]["schema"]["required"] = ["maximum"]
        self.store.create(gauge)
        self.store.create(DOCK)
        made = self.store.create({"id": "gauge.cpu", "parent_id": "dock.programs", "kind": "gauge",
                                  "description": "CPU load.", "owner": "agent:t3-123",
                                  "fields": {"label": "CPU", "maximum": 100, "value": 42}})
        self.assertEqual(made["revision"], 1)
        with self.assertRaises(RecordInvalid):
            self.store.create({**made, "id": "gauge.gpu", "fields": {"label": "GPU"}})


if __name__ == "__main__":
    unittest.main()
