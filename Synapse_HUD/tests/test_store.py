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
    # config IMP-0012; setting_group, setting and settings_view with the settings window (REQ-0030, REQ-0031);
    # monitor_view, monitor_tab, monitor_card and monitor_source with the stack monitor panel (REQ-0033, REQ-0034);
    # service_list feat/services; layout and layout_list with Layout (REQ-0027); camera_list and camera_view
    # feat/cameras; screen_list feat/screens; light_list feat/lights; attention_item and attention_list feat/bell-mute;
    # linked_hosts feat/linked-hosts; voice, voice_model, voice_pack, voice_page and speech_rules with the voice
    # (REQ-0044); video_hide hud/video-hide (REQ-0024); hotkeys hud/hotkeys (REQ-0032); scene_capture
    # hud/scene-capture (REQ-0048); mode, mode_list and mode_state hud/capture-modes (REQ-0046); monitor_alert
    # hud/monitor-parity (decision monitor-alerts); new_dock hud/new-dock; feed and feed_view hud/feed (issue 344);
    # launcher hud/launcher (REQ-0049).
    "kind", "dock", "button", "menu", "menu_entry", "behaviour", "permission", "tool", "provider", "store", "asset",
    "principal", "render", "comment", "heading", "text", "list", "code", "status", "toggle", "choice", "text_input",
    "number_input", "mark_box", "mark_arrow", "mark_label", "mark_spot", "theme", "skin", "service", "style", "config",
    "setting_group", "setting", "settings_view", "monitor_view", "monitor_tab", "monitor_card", "monitor_source",
    "service_list", "layout", "layout_list", "camera_list", "camera_view", "screen_list", "light_list",
    "attention_item", "attention_list", "linked_hosts", "voice", "voice_model", "voice_pack", "voice_page",
    "speech_rules", "video_hide", "hotkeys", "scene_capture", "mode", "mode_list", "mode_state", "monitor_alert",
    "new_dock", "feed", "feed_view", "launcher", "containers", "agent_tools", "container_layout",  # Those three: hud/agent-tools.
    "monitor_bars", "monitor_bar", "monitor_readout", "auto_hide", "approvals", "approval_modes"}  # Missed (issue 338).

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

    def test_an_unchanged_seed_is_not_validated_again_and_a_changed_one_is(self):
        """Audit item 6 (docs/evidence/overlay-better): every start re-validated all shipped records (about 6 s) before
        it saw the shipped set was the one already loaded. The same set now skips the check; a changed set is still
        checked whole and, refused, nothing of it is loaded."""
        from unittest import mock

        from synapse_hud.core import store as store_module
        with mock.patch.object(store_module, "seed_errors", side_effect=AssertionError("validated again")):
            self.assertFalse(any(self.store.load_seed().values()))  # Nothing loaded, nothing refused.

        def renamed(rec):
            return {**rec, "label": "Renamed"} if rec.get("id") == "hud.control" else None
        seed = self._seed_copy("renamed", renamed)
        with mock.patch.object(store_module, "seed_errors", return_value=["hud.control: refused"]):
            with self.assertRaises(RecordInvalid):
                self.store.load_seed(seed)
        self.assertNotEqual(self.store.get("hud.control")["label"], "Renamed")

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

    def test_a_retired_shipped_id_stays_reserved_until_the_seed_ships_it_again(self):
        # PR 306 review B: a record the seed stopped shipping was deleted without a tombstone, so an agent's create
        # could take its id before a later seed shipped it again (decision shipped-ids-reserved).
        seed = self.tmp / "seed"
        shutil.copytree(SEED, seed)
        (seed / "menus" / "menu.dock.click_through.json").unlink()
        self.assertIn("menu.dock.click_through", self.store.load_seed(seed)["removed"])
        self.assertTrue(self.store.shipped_removed("menu.dock.click_through"))
        self.assertIn("menu.dock.click_through", self.store.load_seed(SEED)["added"])  # Shipped again: back.
        self.assertFalse(self.store.shipped_removed("menu.dock.click_through"))

    def test_a_shipped_id_an_agent_holds_goes_to_the_shipped_record_and_owner_own_stays(self):
        # PR 306 review B: an agent's row made with an id a later seed ships was kept as if the owner had made it, so
        # code naming the shipped record followed the agent's. Their row and its subtree go; his row stays.
        settings = self.store.get("hud.control.settings")
        press = self.store.get("hud.control.settings.press")
        seed = self.tmp / "seed"
        shutil.copytree(SEED, seed)
        for new_id in ("hud.control.agents", "hud.control.mine"):
            (seed / "scene" / f"{new_id}.json").write_text(json.dumps(
                {**{k: v for k, v in settings.items() if k != "revision"}, "id": new_id}), encoding="utf-8")
        self.store.create({**{k: v for k, v in settings.items() if k != "revision"}, "id": "hud.control.agents",
                           "label": "Agent's", "owner": "agent:x"})
        self.store.create({**{k: v for k, v in press.items() if k != "revision"}, "id": "hud.control.agents.press",
                           "parent_id": "hud.control.agents", "owner": "agent:x"})
        self.store.create({**{k: v for k, v in settings.items() if k != "revision"}, "id": "hud.control.mine",
                           "label": "Mine", "owner": "owner"})
        report = self.store.load_seed(seed)
        held = self.store.get("hud.control.agents")  # The shipped record in place of the agent's row.
        self.assertEqual((held["owner"], held["label"]), ("synapse", settings["label"]))
        self.assertIsNone(self.store.get("hud.control.agents.press"))
        self.assertIn("hud.control.agents", report["added"])
        self.assertEqual(report["replaced"], ["hud.control.agents", "hud.control.agents.press"])
        self.assertIn("hud.control.mine", report["kept"])
        self.assertEqual(self.store.get("hud.control.mine")["label"], "Mine")
        self.assertEqual(self.store.check(), [])

    def test_owner_rows_under_an_agents_row_holding_a_shipped_id_stay_under_the_shipped_record(self):
        # PR 306 review A round 3: the agent's whole subtree went, the owner's rows placed under it with it.
        seed = self.tmp / "seed"
        shutil.copytree(SEED, seed)
        shipped = {**DOCK, "id": "dock.shipped", "owner": "synapse", "label": "Shipped"}
        (seed / "scene" / "dock.shipped.json").write_text(json.dumps(shipped), encoding="utf-8")
        self.store.create({**DOCK, "id": "dock.shipped", "owner": "agent:x"})
        self.store.create({**DOCK, "id": "dock.shipped.inner", "parent_id": "dock.shipped", "owner": "agent:x"})
        self.store.create({**BUTTON, "id": "button.direct", "parent_id": "dock.shipped"})
        self.store.create({**BUTTON, "id": "button.deep", "parent_id": "dock.shipped.inner"})
        report = self.store.load_seed(seed)
        self.assertEqual(self.store.get("dock.shipped")["owner"], "synapse")
        self.assertIsNone(self.store.get("dock.shipped.inner"))
        self.assertEqual(self.store.get("button.direct")["parent_id"], "dock.shipped")  # As it was.
        deep = self.store.get("button.deep")  # Its parent was the agent's: under the nearest that stays.
        self.assertEqual((deep["parent_id"], deep["owner"], deep["revision"]), ("dock.shipped", "owner", 2))
        self.assertEqual(report["replaced"], ["dock.shipped", "dock.shipped.inner"])
        self.assertEqual(self.store.check(), [])

    def test_owner_row_under_a_nested_agents_row_holding_a_shipped_id_stays_under_that_shipped_record(self):
        # PR 306 review B round 4: with an agent's row holding a shipped id inside another holding one, the outer was
        # handled first (seed file order) and the owner's button under the inner moved to the outer, though the inner's
        # shipped record comes back with the same id.
        seed = self.tmp / "seed"
        shutil.copytree(SEED, seed)
        for name, rec in (("a_dock.outer", {**DOCK, "id": "dock.outer"}),
                          ("b_dock.inner", {**DOCK, "id": "dock.inner", "parent_id": "dock.outer"})):
            (seed / "scene" / f"{name}.json").write_text(json.dumps({**rec, "owner": "synapse"}), encoding="utf-8")
        self.store.create({**DOCK, "id": "dock.outer", "owner": "agent:x"})
        self.store.create({**DOCK, "id": "dock.inner", "parent_id": "dock.outer", "owner": "agent:x"})
        self.store.create({**BUTTON, "id": "button.mine", "parent_id": "dock.inner"})
        report = self.store.load_seed(seed)
        self.assertEqual(report["replaced"], ["dock.inner", "dock.outer"])
        mine = self.store.get("button.mine")
        self.assertEqual((mine["parent_id"], mine["revision"]), ("dock.inner", 1))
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
                         [b + ".menu.run", b + ".menu.left", b + ".menu.remove"])  # Moves on every key (issue 325).

    def _seed_copy(self, name, change):
        """data/seed copied to tmp/name with change(path -> record or None) applied to each file it returns for."""
        seed = self.tmp / name
        shutil.copytree(SEED, seed)
        for path in seed.rglob("*.json"):
            rec = change(json.loads(path.read_text(encoding="utf-8")))
            if rec is not None:
                path.write_text(json.dumps(rec), encoding="utf-8")
        return seed

    def _moved_control(self, old_show, pre_fix=False):
        """A store loaded from a seed whose hud.control has show old_show, with Control moved by the owner (his offsets
        and his held_hidden, as on his PC on 16 November). pre_fix: the row as a store from before seed_body has it.
        The old seed places Control as it shipped before the grid placement (top_right -16, 16), as his store has it."""
        def old(rec):
            if rec["id"] == "hud.control":
                return {**rec, "settings": {**rec["settings"], "show": old_show,
                                            "placement": {"anchor": "top_right", "offset_x": -16, "offset_y": 16}}}
        store = Store(self.tmp / "live.db", assets=self.tmp / "live-assets")
        self.addCleanup(store.close)
        store.load_seed(self._seed_copy("old", old))
        mine = store.get("hud.control")
        settings = {**mine["settings"], "placement": {**mine["settings"]["placement"], "offset_x": -662,
                                                      "offset_y": 0},
                    "show": {**mine["settings"]["show"], "held_hidden": False}}
        store.update("hud.control", {"settings": settings}, mine["revision"])
        if pre_fix:
            store.db.execute("UPDATE nodes SET seed_body = NULL WHERE id = 'hud.control'")
        return store

    def test_moved_control_gets_a_setting_the_seed_adds_and_keeps_his_offsets(self):
        """fix/seed-upgrade-merge: PR 124 shipped settings.show.closable false on hud.control, but the owner had moved
        Control, so load_seed kept his whole copy: Control stayed closable, he closed all three docks and had no way
        back. A shipped change now reaches a record he changed, key by key."""
        store = self._moved_control({})
        report = store.load_seed(SEED)
        self.assertIn("hud.control", report["merged"])
        settings = store.get("hud.control")["settings"]
        self.assertEqual(settings["show"], {"closable": False, "held_hidden": False})
        self.assertEqual(settings["placement"], {"anchor": "top_right", "offset_x": -662, "offset_y": 0})
        self.assertEqual(settings["sizing"], {"mode": "fit", "span": 10})  # Key spacing reaches his moved Control.
        self.assertEqual(store.check(), [])
        self.assertEqual(store.load_seed(self._seed_copy("same", lambda rec: None))["merged"], [])  # Nothing new.

    def test_a_store_from_before_the_fix_gets_keys_the_seed_adds_and_keeps_his(self):
        """the owner's store has no seed_body for a record he changed before this fix and the seed changed since, so
        what shipped before is not known: every key he has stays his and the keys the seed adds arrive."""
        store = self._moved_control({}, pre_fix=True)
        self.assertIn("hud.control", store.load_seed(SEED)["merged"])
        settings = store.get("hud.control")["settings"]
        self.assertEqual(settings["show"], {"closable": False, "held_hidden": False})
        self.assertEqual((settings["placement"]["offset_x"], settings["placement"]["offset_y"]), (-662, 0))
        self.assertEqual(store.check(), [])

    def test_a_key_owner_changed_stays_his_while_keys_he_left_follow_the_seed(self):
        store = self._moved_control({"closable": False, "when": "always", "hide_under_pointer": False})
        mine = store.get("hud.control")
        store.update("hud.control", {"settings": {**mine["settings"], "show": {**mine["settings"]["show"],
                                                                                "when": "hover"}}},
                     mine["revision"])

        def new(rec):  # The seed renames the title, changes when (his) and drops hide_under_pointer (not his).
            if rec["id"] == "hud.control":
                return {**rec, "fields": {"title": "Controls"},
                        "settings": {**rec["settings"], "show": {"closable": False, "when": "needs_owner"}}}
        store.load_seed(self._seed_copy("new", new))
        rec = store.get("hud.control")
        self.assertEqual(rec["fields"], {"title": "Controls"})
        self.assertEqual(rec["settings"]["show"], {"closable": False, "when": "hover", "held_hidden": False})
        self.assertEqual(rec["settings"]["placement"]["offset_x"], -662)
        self.assertEqual(store.check(), [])

    def test_a_moved_dock_keeps_his_whole_placement_when_the_seed_adds_beside(self):
        """Reviewer A (L1): the owner moved Notifications (offset_x -348) under a seed without placement.beside; the seed
        then shipped beside hud.control. Merged key by key, beside landed alongside his offsets, which then counted from
        Control and put the dock 348 px from where he left it. A placement is one unit: his stays whole."""
        def old(rec):
            if rec["id"] == "hud.notifications":
                return {**rec, "settings": {**rec["settings"], "placement": {"anchor": "top_right", "offset_x": -410,
                                                                             "offset_y": 16}}}
        shipped = json.loads((SEED / "scene" / "hud.notifications.json").read_text(encoding="utf-8"))
        self.assertIn("beside", shipped["settings"]["placement"])
        for pre_fix in (False, True):
            with self.subTest(pre_fix=pre_fix):
                store = Store(self.tmp / f"n{pre_fix}.db", assets=self.tmp / "n-assets")
                self.addCleanup(store.close)
                store.load_seed(self._seed_copy(f"old{pre_fix}", old))
                mine = store.get("hud.notifications")
                his = {"anchor": "top_right", "offset_x": -348, "offset_y": 0}
                store.update("hud.notifications", {"settings": {**mine["settings"], "placement": his}},
                             mine["revision"])
                if pre_fix:
                    store.db.execute("UPDATE nodes SET seed_body = NULL WHERE id = 'hud.notifications'")
                store.load_seed(SEED)
                self.assertEqual(store.get("hud.notifications")["settings"]["placement"], his)
                self.assertEqual(store.check(), [])

    def test_a_changed_style_dock_gets_a_var_the_seed_adds(self):
        """A reviewer found a style.dock the owner had changed would lose a new var (d-icon-scale) and draw icons wrong."""
        mine = self.store.get("style.dock")
        fields = json.loads(json.dumps(mine["fields"]))
        fields["vars"]["d-gap"] = "9px"
        self.store.update("style.dock", {"fields": fields}, mine["revision"])

        def new(rec):
            if rec["id"] == "style.dock":
                rec["fields"]["vars"]["d-added-scale"] = 0.75  # A var the shipped seed does not have yet.
                return rec
        self.assertIn("style.dock", self.store.load_seed(self._seed_copy("new", new))["merged"])
        vars_ = self.store.get("style.dock")["fields"]["vars"]
        self.assertEqual((vars_["d-added-scale"], vars_["d-gap"]), (0.75, "9px"))
        self.assertEqual(self.store.check(), [])

    def test_a_merge_its_kind_refuses_keeps_his_record_and_the_load_carries_on(self):
        """Review L2: the owner pointed Reset at another behaviour; the seed then turned Reset into a setting entry.
        Merged, his behaviour and the shipped setting both stand, which a menu entry's schema refuses (one or the
        other), and load_seed raised so the HUD would not start. His record stays as it was and is named."""
        mine = self.store.get("menu.dock.reset")
        his = {**mine["fields"], "behaviour": "behaviour.remove_node"}
        self.store.update("menu.dock.reset", {"fields": his}, mine["revision"])

        def new(rec):
            if rec["id"] == "menu.dock.reset":
                fields = {k: v for k, v in rec["fields"].items() if k != "behaviour"}
                return {**rec, "fields": {**fields, "entry_type": "toggle", "setting": "frame.click_through"}}
            if rec["id"] == "style.dock":  # A merge elsewhere in the same load still goes in.
                rec["fields"]["vars"]["d-icon-scale"] = 0.6
                return rec
        report = self.store.load_seed(self._seed_copy("new", new))
        self.assertEqual(list(report["kept_whole"]), ["menu.dock.reset"])
        self.assertTrue(report["kept_whole"]["menu.dock.reset"])  # Why, for the host log.
        self.assertNotIn("menu.dock.reset", report["merged"])
        self.assertEqual(self.store.get("menu.dock.reset")["fields"], his)
        self.assertEqual(self.store.get("style.dock")["fields"]["vars"]["d-icon-scale"], 0.6)
        self.assertEqual(self.store.check(), [])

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
