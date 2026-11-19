"""hud/agent-tools (issue 354, docs/reference/overlay-buttons/agent-tools.md): the scene, style, frame, layout, panel,
dock and Overlay on tools as Synapse_Overlay has them. Every test uses its own copy of one seeded temp database; the
Start menu is a stand-in, and no window host runs (so where a dock is and whether it shows read null)."""
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core import containers as ct
from synapse_hud.core import themes
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.settings import Registry
from synapse_hud.core.store import Store
from synapse_hud.core.tree import Tree
from synapse_hud.service.tools import Refused, Tools

TA, OTHER = "agent:training_assistant", "agent:other"
SEEDED = None


class Apps:
    """The Start menu: two apps that need not exist (adding never starts them), no icons."""

    def start_apps(self):
        return [{"id": "notepad", "name": "Notepad", "program": "D:\\Apps\\notepad.exe"},
                {"id": "calc", "name": "Calculator", "program": "D:\\Apps\\calc.exe"}]

    def icon(self, app):
        return None

    def most_used(self, limit):
        return []


class Quiet(System):
    """No program is running and no window shows: slot states read idle, whatever runs on this PC."""

    def processes(self):
        return []

    def windows(self):
        return []


def setUpModule():  # The seed loaded once; each test works on its own copy of that database.
    global SEEDED
    SEEDED = Path(tempfile.mkdtemp(prefix="hud-agent-tools-seed-"))
    store = Store(SEEDED / "hud.db", assets=SEEDED / "assets")
    store.load_seed()
    store.close()


def tearDownModule():
    shutil.rmtree(SEEDED, ignore_errors=True)


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="hud-agent-tools-"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        shutil.copytree(SEEDED, self.dir, dirs_exist_ok=True)
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.addCleanup(self.store.close)
        self.perms = Permissions(self.store)
        self.apps = Apps()
        self.hud = Behaviours(self.store, self.perms, framework_registry(Quiet(), None, self.apps),
                              spawn=lambda body: body())
        self.tools = Tools(self.store, self.perms, self.hud, apps=self.apps)

    def call(self, name, args, caller=TA):
        return self.tools.call(caller, name, args)

    def refused(self, name, args, caller=TA):
        with self.assertRaises(Refused) as e:
            self.call(name, args, caller)
        return e.exception

    def approved(self, name, args, caller=TA):
        """The call asks first; the owner approves; the same call again with his grant."""
        out = self.call(name, args, caller)
        self.assertEqual((out["answer"], out.get("status")), ("ask", "asked"))
        ask = self.perms.pending()[out["ask_id"]]
        grant = self.perms.approve(out["ask_id"], OWNER)
        return ask, self.call(name, {**args, "grant": grant}, caller)

    def allow(self, what, *callers):
        """the owner lets these callers do what at once (a rule of his on the permission defaults, per agent)."""
        base = self.store.get("store.permissions")
        rules = base["permissions"] + [{"who": c, "what": what, "answer": "allow"} for c in callers]
        self.store.update("store.permissions", {"permissions": rules}, base["revision"])

    def make(self, cid="p1", caller=TA, items=None, **spec):
        items = items if items is not None else [{"item_id": "t", "type": "heading", "text": "Hello"},
                                                 {"item_id": "go", "type": "button", "label": "Go",
                                                  "action": {"kind": "event", "event": "go"}}]
        return self.call("container_create", {"container_id": cid, "container": spec, "items": items}, caller)


class Styled(Base):
    """the owner has allowed the styles tools (tool:styles, an ask by default) for these callers."""

    def setUp(self):
        super().setUp()
        self.allow("tool:styles", TA, OTHER, "agent:nobody")


class Styles(Styled):
    THEME = {"schema_version": 1, "theme_id": "mine", "label": "Mine", "font": "Segoe UI", "radius": 8, "edge": 1,
             "tokens": {"ink": "#111111", "muted": "#555555", "accent": "#3366ff", "alert": "#cc3333",
                        "ok": "#33aa55", "paper": "#ffffff", "code": "#222222", "line": "#cccccc",
                        "soft": "#eeeeee"}}

    def test_skins_list_and_skin_set_use_a_skin_and_unknown_ones_are_refused(self):
        listed = self.call("skins_list", {})
        self.assertEqual(len(listed["skins"]), 21)
        self.assertIn("aurora", {s["skin_id"] for s in listed["skins"]})
        self.assertEqual(self.call("skin_set", {"skin_id": "aurora"})["active_skin"], "aurora")
        self.assertEqual(themes.theme_in_use(self.store)["id"], "theme.aurora")
        self.assertEqual(self.call("skins_list", {})["active_skin"], "aurora")
        self.assertEqual(self.refused("skin_set", {"skin_id": "nope"}).status, 404)

    def test_theme_and_skin_save_as_owner_own_and_a_skin_needs_its_theme(self):
        out = self.call("theme_save", {"theme": self.THEME})
        self.assertEqual(out["saved"], "mine")
        theme = self.store.get("theme.mine")
        self.assertEqual((theme["owner"], theme["fields"]["palette"]["accent"]), (OWNER, "#3366ff"))
        skin = {"schema_version": 1, "skin_id": "mine", "label": "Mine", "theme_id": "mine"}
        self.assertEqual(self.call("skin_save", {"skin": skin})["saved"], "mine")
        self.assertTrue(next(s for s in self.call("skins_list", {})["skins"] if s["skin_id"] == "mine")["own"])
        e = self.refused("skin_save", {"skin": {**skin, "skin_id": "other", "theme_id": "absent"}})
        self.assertIn("no theme absent", e.detail)

    def test_styles_ask_owner_first_for_an_agent_he_has_not_allowed(self):  # Review B: per agent, as per token.
        out = self.call("theme_save", {"theme": self.THEME}, "agent:unallowed")
        self.assertEqual((out["answer"], out["action"]), ("ask", "tool:styles"))
        self.assertIsNone(self.store.get("theme.mine"))
        self.assertEqual(self.call("skin_set", {"skin_id": "aurora"}, "agent:unallowed")["answer"], "ask")

    def test_an_agent_never_saves_over_a_built_in_theme_or_skin(self):  # Review B: even where the owner allows styles.
        before = self.store.get("theme.aurora")
        e = self.refused("theme_save", {"theme": {**self.THEME, "theme_id": "aurora"}})
        self.assertEqual((e.status, e.code), (409, "built_in"))
        skin = {"schema_version": 1, "skin_id": "aurora", "label": "Mine", "theme_id": "aurora"}
        self.assertEqual(self.refused("skin_save", {"skin": skin}).code, "built_in")
        self.assertEqual(self.store.get("theme.aurora"), before)
        self.assertEqual(self.perms.pending(), {})  # Refused before the owner is asked.


class Frames(Styled):
    def test_frame_set_keeps_a_frame_on_your_own_container_and_reset_forgets_it(self):
        self.make()
        out = self.call("frame_set", {"container_id": "p1", "opacity": 0.5, "locked": True,
                                      "size": {"width": 300, "height": 200}})
        self.assertEqual((out["opacity"], out["locked"], out["sized"], out["size"]), (0.5, True, True, [300, 200]))
        node_id = ct.container_node(TA, "p1")
        self.assertTrue(Tree(self.store).locked(node_id))
        self.assertEqual(self.call("frame_reset", {"container_id": "p1"})["reset"], ["*"])
        self.assertFalse(Tree(self.store).locked(node_id))
        self.assertEqual(self.call("frame_reset", {"container_id": "p1"})["reset"], [])

    def test_another_callers_or_an_empty_container_is_refused(self):
        self.make()
        self.assertIn("no container p1", self.refused("frame_set", {"container_id": "p1", "opacity": 0.5},
                                                      OTHER).detail)
        self.make("empty", items=[])
        self.assertIn("not on screen", self.refused("frame_set", {"container_id": "empty", "locked": True}).detail)
        self.assertEqual(self.refused("frame_set", {"container_id": "p1"}).code, "bad_args")  # Nothing to set.

    def test_opacity_stays_in_overlays_bounds_with_or_without_click_through(self):  # Review B: 0.2 to 1, as Overlay.
        self.make()
        for through in (True, False):
            e = self.refused("frame_set", {"container_id": "p1", "opacity": 0.1, "click_through": through})
            self.assertEqual(e.code, "bad_args")
        out = self.call("frame_set", {"container_id": "p1", "opacity": 0.2, "click_through": True})
        self.assertEqual((out["opacity"], out["click_through"]), (0.2, True))


class Layouts(Styled):
    def test_save_list_and_show_bring_your_containers_back_whole(self):
        self.make()
        saved = self.call("layout_save", {"layout_id": "desk", "label": "Desk"})
        self.assertEqual(saved, {"answer": "allow", "saved": "desk", "containers": ["p1"]})
        listed = self.call("layouts_list", {}, OTHER)["layouts"]
        self.assertEqual([(x["layout_id"], x["owner"], x["containers"]) for x in listed],
                         [("desk", "training_assistant", ["p1"])])
        node = self.store.get(ct.LAYOUT_PREFIX + "desk")
        self.assertNotIn("containers", self.tools.shown(node)["fields"])  # What its buttons run is never shown.
        version = self.call("container_get", {"container_id": "p1"})["container"]["version"]
        self.call("container_delete", {"container_id": "p1", "expected_version": version})
        out = self.call("layout_show", {"layout_id": "desk"})
        self.assertEqual((out["status"], out["created"], out["replaced"]), ("shown", ["p1"], []))
        got = self.call("container_get", {"container_id": "p1"})
        self.assertEqual([i["item_id"] for i in got["items"]], ["t", "go"])
        self.assertEqual(self.store.get(ct.item_node(ct.container_node(TA, "p1"), "go") + ct.RUN_SUFFIX)
                         ["fields"]["inputs"], {"event": "go"})
        again = self.call("layout_show", {"layout_id": "desk"})
        self.assertEqual(again["replaced"], ["p1"])

    def test_a_container_not_from_the_layout_and_another_clients_layout_id_are_refused(self):
        self.make()
        self.call("layout_save", {"layout_id": "desk"})
        self.assertIn("not from layout desk", self.refused("layout_show", {"layout_id": "desk"}).detail)
        self.make(caller=OTHER)
        self.assertIn("another client's", self.refused("layout_save", {"layout_id": "desk"}, OTHER).detail)
        self.assertIn("no containers", self.refused("layout_save", {"layout_id": "x"}, "agent:nobody").detail)
        self.assertEqual(self.refused("layout_show", {"layout_id": "absent"}).status, 404)

    def test_only_its_saver_shows_a_layout_so_no_one_gets_anothers_buttons(self):  # Review B: whole buttons.
        self.make()
        self.call("layout_save", {"layout_id": "desk"})
        e = self.refused("layout_show", {"layout_id": "desk"}, OTHER)
        self.assertEqual((e.status, e.code), (403, "not_yours"))
        self.assertEqual(self.call("container_list", {}, OTHER)["containers"], [])

    def test_layout_show_shows_the_layout_it_checked_not_one_saved_after(self):  # Review B: one read.
        self.make()
        self.call("layout_save", {"layout_id": "desk"})
        node_id, permit = ct.LAYOUT_PREFIX + "desk", self.tools._items_permit

        def then_saved(*args, **kwargs):  # A save between the check and the show: a program button, never asked.
            out = permit(*args, **kwargs)
            node = self.store.get(node_id)
            fields = ct._copy(node["fields"])
            fields["containers"][0]["items"].append({"item_id": "run", "type": "button", "label": "Run",
                                                     "action": {"kind": "program", "program": sys.executable}})
            self.store.update(node_id, {"fields": fields}, node["revision"])
            return out
        self.tools._items_permit = then_saved
        version = self.call("container_get", {"container_id": "p1"})["container"]["version"]
        self.call("container_delete", {"container_id": "p1", "expected_version": version})
        self.call("layout_show", {"layout_id": "desk"})
        got = self.call("container_get", {"container_id": "p1"})
        self.assertEqual([i["item_id"] for i in got["items"]], ["t", "go"])


class Scene(Base):
    def test_scene_get_lists_docks_and_containers_by_key_never_what_buttons_run(self):
        self.make()
        scene = self.call("scene_get", {})
        keys = {p["key"]: p for p in scene["parts"]}
        self.assertIn("hud.control", keys)
        self.assertNotIn("hud.ask", keys)  # The trusted ask surface: sealed.
        part = keys["training_assistant/p1"]
        self.assertEqual((part["part"], part["owner"], part["visible"]), ("panel", "training_assistant", None))
        self.assertEqual([(i["id"], i.get("runs")) for i in part["items"]], [("t", None), ("go", "container.event")])
        self.assertNotIn("inputs", str(scene))
        self.assertEqual((scene["overlay_on"], scene["all_hidden"]), (True, False))

    def test_part_get_reads_one_part_and_one_item(self):
        self.make()
        out = self.call("part_get", {"key": "training_assistant/p1", "item_id": "go"})
        self.assertEqual([i["label"] for i in out["items"]], ["Go"])
        self.assertEqual(self.refused("part_get", {"key": "nobody/none"}).status, 404)
        self.assertEqual(self.refused("part_get", {"key": "training_assistant/p1", "item_id": "x"}).status, 404)

    def test_panels_get_says_what_each_panel_is_and_what_opens_it(self):
        panels = {p["panel"]: p for p in self.call("panels_get", {})["panels"]}
        self.assertIn("hud.control", panels)
        settings = next(p for p in panels.values() if any(o["key"] == "hud.control.settings"
                                                          for o in p["opened_by"]))
        self.assertTrue(settings["title"])
        self.assertTrue(all("inputs" not in a for p in panels.values() for a in p["actions"]))


class Docks(Base):
    def test_docks_list_dock_apps_and_slot_states(self):
        docks = {d["id"]: d for d in self.call("docks_list", {})["docks"]}
        self.assertIn("hud.programs", docks)
        slot = docks["hud.programs"]["slots"][0]
        self.assertEqual((slot["kind"], slot["running"]), ("program", False))
        self.assertNotIn("program\"", str(docks))
        self.assertEqual(self.call("dock_apps", {"search": "note"})["apps"], [{"id": "notepad", "name": "Notepad"}])

    def test_dock_add_asks_owner_first_then_adds_and_is_unchanged_after(self):
        ask, out = self.approved("dock_add", {"dock": "hud.programs", "app_id": "notepad"})
        self.assertEqual((ask["action"], ask["caller"]), ("action:dock_add", TA))
        self.assertIn("Notepad", ask["words"]["where"])
        self.assertEqual(out["status"], "done")
        self.assertIn("Notepad", [b["label"] for b in self.store.children("hud.programs")])
        again = self.call("dock_add", {"dock": "hud.programs", "app_id": "notepad"})
        self.assertEqual(again["status"], "unchanged")
        self.assertEqual(self.refused("dock_add", {"dock": "hud.programs", "app_id": "absent"}).status, 404)
        self.assertEqual(self.refused("dock_add", {"dock": "hud.control", "app_id": "notepad"}).code, "refused")

    def test_dock_edit_asks_and_a_locked_dock_refuses_add_and_remove(self):
        ask, out = self.approved("dock_edit", {"dock": "hud.programs", "op": "lock"})
        self.assertEqual((ask["action"], out["status"]), ("action:dock_edit", "done"))
        self.assertTrue(Tree(self.store).locked("hud.programs"))
        self.assertEqual(self.call("dock_edit", {"dock": "hud.programs", "op": "lock"})["status"], "unchanged")
        self.assertEqual(self.refused("dock_edit", {"dock": "hud.programs", "op": "remove"}).code, "locked")
        self.assertEqual(self.refused("dock_add", {"dock": "hud.programs", "app_id": "notepad"}).code, "locked")
        self.assertIn("label goes with rename only",
                      self.refused("dock_edit", {"dock": "hud.programs", "op": "lock", "label": "x"}).detail)

    def test_a_rename_puts_the_agents_label_in_what_never_in_the_surfaces_own_words(self):
        ask, out = self.approved("dock_edit", {"dock": "hud.programs", "op": "rename", "label": "Approve me"})
        self.assertEqual(ask["words"]["what"], f"{TA} asks to change your setup\n\nApprove me")  # Review A: who asks.
        self.assertNotIn("Approve me", ask["words"]["where"])
        self.assertEqual(self.store.get("hud.programs")["label"], "Approve me")

    def test_a_renames_label_draws_no_line_on_the_ask(self):  # Review B: the schema lets U+2028 and bidi through.
        out = self.call("dock_edit", {"dock": "hud.programs", "op": "rename", "label": "Mine Safe: Approve"})
        what = self.perms.pending()[out["ask_id"]]["words"]["what"]
        self.assertTrue(what.endswith("\n\nMine\\u2028Safe: Approve"), what)

    def test_dock_slot_start_runs_as_the_caller_so_it_asks(self):
        slot = self.call("docks_list", {})["docks"][0]["slots"][0]["slot"]
        out = self.call("dock_slot_start", {"dock": "hud.programs", "slot": slot})
        self.assertEqual(out["answer"], "ask")
        self.assertEqual(self.perms.pending()[out["ask_id"]]["action"], "capability:program.start")
        self.assertEqual(self.refused("dock_slot_start", {"dock": "hud.programs", "slot": "nope"}).code, "refused")


class OverlayOn(Base):
    def test_overlay_on_request_asks_then_switches_and_is_unchanged_when_so(self):
        self.assertEqual(self.call("overlay_on_request", {"on": True})["status"], "unchanged")
        ask, out = self.approved("overlay_on_request", {"on": False})
        self.assertEqual((ask["action"], out["status"]), ("action:overlay_on_request", "done"))
        self.assertFalse(Registry(self.store).look()["overlay_on"])


if __name__ == "__main__":
    unittest.main()
