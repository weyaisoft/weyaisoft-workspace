"""hud/new-dock (docs/reference/overlay-buttons/docks.md, dock-menu.md, edit.md): the Docks menu's New dock lines make
docks as Synapse_Overlay's docks.new does, an agent's dock_new asks the owner first and never makes a scripts dock, and an
empty dock of the owner's is one key (a +, or a blank key when locked) that turns edit mode on and opens Add an app. Every
test uses a temp database; Windows' answers are a stand-in; the pages run under Node with a stand-in DOM."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core import docks, drawing
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import CapabilityError, framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.store import Store
from synapse_hud.core.tree import Tree

PAGES = Path(__file__).resolve().parents[1] / "synapse_hud" / "pages"
NEW = "hud.control.docks.menu.new"


class Windows:
    """Windows' answers: the apps used most (exe paths that need not exist: adding never starts them), no icons."""

    def most_used(self, limit):
        return [{"id": f"D:\\Apps\\app{n}.exe", "name": f"App {n}", "program": f"D:\\Apps\\app{n}.exe"}
                for n in range(1, 13)][:limit]

    def icon(self, app):
        return None


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="hud-new-dock-"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.perms = Permissions(self.store)
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), None, Windows()),
                              spawn=lambda body: body())

    def make(self, line, caller=OWNER):
        """the owner's choice of a New dock line on the Docks menu (the entry's behaviour, with the line picked)."""
        run = self.hud.run(caller, NEW, subject="hud.control.docks", choice=line)
        self.assertEqual(run["state"], "done", run.get("error"))
        return self.store.get(run["result"]["dock"]), run["result"]

    def keys(self, dock_id):
        return [c["label"] for c in self.store.children(dock_id) if c["kind"] == "button"]


class MakeLines(Base):
    def test_the_docks_menu_shows_the_three_make_lines_first(self):
        menu = drawing.menu(self.store, Tree(self.store), "hud.control.docks")
        self.assertEqual([s["label"] for s in menu["sections"]][:2], ["New dock", "Your docks"])  # Then the key's own.
        entry = menu["sections"][0]["entries"][0]
        self.assertEqual([(o["label"], o.get("text"), o["state"]) for o in entry["options"]],
                         [("Empty dock", None, "Make"), ("Dock of most used apps", None, "Make"),
                          ("Scripts dock", "Scripts run hidden", "Make")])

    def test_empty_dock_makes_an_unlocked_empty_programs_dock_numbered_and_named(self):
        dock, result = self.make("empty")
        self.assertEqual((dock["parent_id"], dock["owner"], dock["label"], dock["fields"]["title"]),
                         (None, OWNER, "Programs 1", "Programs 1"))
        self.assertEqual(dock["fields"]["numbered"], {"family": "programs", "words": "Programs {n}", "number": 1})
        self.assertEqual((self.keys(dock["id"]), Tree(self.store).locked(dock["id"])), ([], False))
        self.assertNotIn("runs", result)
        placement = Tree(self.store).settings(dock["id"])["values"]["placement"]
        self.assertEqual((placement["anchor"], placement["beside"]),
                         ("bottom", {"dock": "hud.programs", "gap": 40, "direction": "column"}))
        listed = drawing.menu(self.store, Tree(self.store), "hud.control.docks")["sections"][1]["entries"][0]
        self.assertIn((dock["id"], "Programs 1"), [(o["id"], o["label"]) for o in listed["options"]])

    def test_most_used_makes_a_programs_dock_that_fills_itself(self):
        dock, result = self.make("most_used")
        self.assertEqual((dock["label"], dock["fields"]["numbered"]["family"]), ("Programs 1", "programs"))
        self.assertEqual(result["runs"]["entry"], dock["id"] + ".menu.fill")
        self.assertEqual(self.hud.runs.get(result["runs"]["run_id"])["state"], "done")
        self.assertEqual(self.keys(dock["id"]), [f"App {n}" for n in range(1, 11)])  # The 10 used most.
        self.assertFalse(Tree(self.store).locked(dock["id"]))

    def test_scripts_dock_makes_a_scripts_dock_whose_browse_takes_a_script(self):
        dock, result = self.make("scripts")
        self.assertEqual((dock["label"], dock["fields"]["numbered"]["family"], self.keys(dock["id"])),
                         ("Scripts 1", "scripts", []))
        self.assertNotIn("runs", result)
        browse = self.store.get(dock["id"] + ".menu.browse")["fields"]
        self.assertEqual((browse["label"], browse["asks_file"]["title"]),
                         ("Browse for a script", "Add a script to the dock"))
        script = self.dir / "backup.ps1"
        script.write_text("Write-Output hi\n", encoding="utf-8")
        run = self.hud.run(OWNER, dock["id"] + ".menu.browse", subject=dock["id"], given={"program": str(script)})
        self.assertEqual(run["state"], "done", run.get("error"))
        self.assertEqual(self.keys(dock["id"]), ["backup"])
        key = self.store.children(dock["id"])[-1]
        press = self.store.get(key["fields"]["behaviour"])["fields"]
        self.assertEqual((press["capability"], press["inputs"]["program"], press["inputs"]["folder"]),
                         ("program.start", str(script), str(self.dir)))  # program.start runs it hidden.
        other = self.dir / "notes.txt"
        other.write_text("x", encoding="utf-8")
        run = self.hud.run(OWNER, dock["id"] + ".menu.browse", subject=dock["id"], given={"program": str(other)})
        self.assertEqual((run["state"], run["error"]), ("failed", "Browse: pick a .ps1, .bat, .cmd or .py script"))
        self.assertEqual(self.keys(dock["id"]), ["backup"])

    def test_browse_takes_a_batch_script_in_program_files_x86_and_says_why_one_under_a_percent_is_refused(self):
        """Its path is quoted on cmd's line, where ( ) & are text (Synapse_Overlay runs such a script too); % and ! are
        expanded even there, so a script under one is refused with words that say so, from the record."""
        dock, _ = self.make("scripts")
        browse = dock["id"] + ".menu.browse"
        for folder, name in (("Program Files (x86)", "tool.bat"), ("A&B", "go.cmd")):
            script = self.dir / folder / name
            script.parent.mkdir()
            script.write_text("@exit /b 0\r\n", encoding="utf-8")
            run = self.hud.run(OWNER, browse, subject=dock["id"], given={"program": str(script)})
            self.assertEqual(run["state"], "done", run.get("error"))
        self.assertEqual(self.keys(dock["id"]), ["tool", "go"])
        script = self.dir / "100%" / "nightly.bat"
        script.parent.mkdir()
        script.write_text("@exit /b 0\r\n", encoding="utf-8")
        run = self.hud.run(OWNER, browse, subject=dock["id"], given={"program": str(script)})
        words = self.store.get("behaviour.browse_script")["fields"]["inputs"]["refused_cmd"]
        self.assertEqual((run["state"], run["error"]), ("failed", f"Browse: {words}"))
        self.assertIn("% or !", words)
        self.assertEqual(self.keys(dock["id"]), ["tool", "go"])

    def test_numbers_reuse_the_lowest_free_number_per_kind(self):
        one, _ = self.make("empty")
        two, _ = self.make("most_used")
        s1, _ = self.make("scripts")
        self.assertEqual([one["label"], two["label"], s1["label"]], ["Programs 1", "Programs 2", "Scripts 1"])
        self.assertEqual(self.store.get(two["id"])["settings"]["placement"]["beside"]["dock"], one["id"])
        Tree(self.store).delete(one["id"], self.store.get(one["id"])["revision"])
        again, _ = self.make("empty")
        s2, _ = self.make("scripts")
        self.assertEqual([again["label"], s2["label"]], ["Programs 1", "Scripts 2"])
        # Renamed, then Rename with nothing typed: its own numbered name again (Synapse_Overlay's dock_name).
        rename = again["id"] + ".menu.rename"
        self.assertEqual(self.hud.run(OWNER, rename, subject=again["id"], given={"label": "Work"})["state"], "done")
        self.assertEqual(self.store.get(again["id"])["label"], "Work")
        self.assertEqual(self.make("empty")[0]["label"], "Programs 3")  # A renamed dock keeps its number.
        self.assertEqual(self.hud.run(OWNER, rename, subject=again["id"], given={"label": " "})["state"], "done")
        self.assertEqual(self.store.get(again["id"])["fields"]["title"], "Programs 1")


class DockNew(Base):
    def setUp(self):
        super().setUp()
        from synapse_hud.core.answers import Answers
        from synapse_hud.service.tools import Tools
        self.answers = Answers(self.perms)
        self.tools = Tools(self.store, self.perms, self.hud, self.answers)

    def approve(self, asked):
        ask = self.perms.pending()[asked["ask_id"]]
        self.answers.give(ask, asked["ask_id"], self.perms.approve(asked["ask_id"], by=OWNER))
        return self.tools.call("agent:alpha", "answer", {"ask_id": asked["ask_id"]})["grant"]

    def test_dock_new_asks_owner_first_in_the_overlays_words_then_makes_the_dock(self):
        before = len(self.store.children(None))
        for kind, words in (("empty", "Make a new empty dock?"),
                            ("most_used", "Make a new dock of your 10 most used apps?")):
            asked = self.tools.call("agent:alpha", "dock_new", {"kind": kind})
            self.assertEqual(asked["answer"], "ask")
            self.assertEqual(self.perms.pending()[asked["ask_id"]]["words"],
                             {"what": "Synapse asks for your approval", "where": words})
            made = len(self.store.children(None))
            self.assertEqual(made, before)  # Nothing made before his Approve.
            done = self.tools.call("agent:alpha", "dock_new", {"kind": kind, "grant": self.approve(asked)})
            self.assertEqual((done["answer"], done["status"]), ("allow", "done"))
            dock = self.store.get(done["dock"])
            self.assertEqual((dock["owner"], dock["label"]), (OWNER, done["label"]))
            before += 1
        self.assertEqual(self.keys(done["dock"]), [f"App {n}" for n in range(1, 11)])  # most_used filled itself.
        self.assertEqual(self.tools.call("agent:alpha", "dock_new", {"kind": "empty"})["answer"], "ask")

    def test_dock_new_never_makes_a_scripts_dock(self):
        from synapse_hud.service.tools import Refused
        with self.assertRaises(Refused) as caught:
            self.tools.call("agent:alpha", "dock_new", {"kind": "scripts"})
        self.assertEqual(caught.exception.code, "bad_args")
        # Nor by make() for an agent, Approve or not: config.new_dock says agents may not ask for one.
        with self.assertRaises(CapabilityError):
            docks.make(self.store, self.hud, "scripts", "agent:alpha")
        self.assertEqual([n for n in self.store.children(None) if n["fields"].get("numbered")], [])


class AgentRoutes(Base):
    """An agent's approved create, move and delete (the real tools, each ask approved) never make it the author of
    the owner's new dock, of what Make runs as him, or of where his docks sit."""
    approve = DockNew.approve  # Not a subclass, so DockNew's tests are not run twice.

    def setUp(self):
        super().setUp()
        from synapse_hud.core.answers import Answers
        from synapse_hud.service.tools import Tools
        self.answers = Answers(self.perms)
        self.tools = Tools(self.store, self.perms, self.hud, self.answers)

    def agent(self, name, args):
        out = self.tools.call("agent:alpha", name, args)
        while out.get("answer") == "ask":  # One Approve per asking node, as the owner gives them.
            out = self.tools.call("agent:alpha", name, {**args, "grant": self.approve(out)})
        return out

    def record(self, node_id, parent_id, kind, fields, settings=None):
        return {"record": {"id": node_id, "parent_id": parent_id, "kind": kind, "label": "Mine",
                           "description": "An agent's.", "order": 0, "fields": fields, "settings": settings or {},
                           "permissions": []}}

    def held(self, args):
        """A removed shipped id the create tool now refuses (PR 306, decision shipped-ids-reserved), planted as a row an
        agent made before ids were reserved, so Make's own owner checks are still proven."""
        from synapse_hud.service.tools import Refused
        with self.assertRaises(Refused):
            self.agent("create", args)
        self.store.create({**args["record"], "owner": "agent:alpha"})

    def test_an_agents_dock_holding_the_removed_templates_id_is_never_copied_for_owner_new_dock(self):
        self.agent("delete", {"node": "template.new_dock"})
        self.held(self.record("template.new_dock", "store.templates", "dock",
                              {"title": "Mine", "numbered": {"family": "programs", "words": "Programs {n}"}}))
        before = len(self.store.children(None))
        run = self.hud.run(OWNER, NEW, subject="hud.control.docks", choice="empty")
        self.assertEqual(run["state"], "failed")
        self.assertEqual(len(self.store.children(None)), before)  # No dock of the agent's made as his.

    def test_an_agents_fill_entry_in_the_template_is_never_run_as_owner_by_make(self):
        self.agent("delete", {"node": "template.new_dock.menu.fill"})
        self.held(self.record("template.new_dock.menu.fill", "template.new_dock.menu", "menu_entry",
                              {"section": "dock", "entry_type": "action", "label": "Fill with most used",
                               "behaviour": "behaviour.remove_node"}))
        before = len(self.store.children(None))
        run = self.hud.run(OWNER, NEW, subject="hud.control.docks", choice="most_used")
        self.assertEqual(run["state"], "failed")
        self.assertEqual(len(self.store.children(None)), before)  # Neither made nor removed again by the agent's entry.

    def test_a_made_dock_moved_out_of_the_stack_gives_its_place_so_an_agents_dock_taking_its_id_never_moves_the_next(
            self):
        one, two = (self.make("empty")[0]["id"] for _ in range(2))
        self.agent("move", {"node": one, "parent_id": "store.templates"})
        self.agent("delete", {"node": one})
        place = Tree(self.store).settings(two)["values"]["placement"]
        self.assertEqual(place["beside"], {"dock": "hud.programs", "gap": 40, "direction": "column"})
        self.agent("create", self.record(one, None, "dock", {"title": "Mine"},
                                         {"placement": {"anchor": "top_left", "offset_x": 7, "offset_y": 7}}))
        self.agent("delete", {"node": one})
        self.assertEqual(Tree(self.store).settings(two)["values"]["placement"], place)

    def test_only_a_dock_shipped_with_it_shows_over_everything(self):
        """PR 349 review A: show.over_everything (shown through Hide everything, full-screen video and held_hidden) is
        the shipped launcher's alone: an agent's approved create of a dock with it is refused, as is setting it on
        another shipped dock; the same dock without it is made."""
        from synapse_hud.core.store import RecordInvalid
        from synapse_hud.service.tools import Refused
        dock = self.record("agent.dock", None, "dock", {"title": "Mine"},
                           {"show": {"when": "opened", "over_everything": True}})
        with self.assertRaises((Refused, RecordInvalid)):
            self.agent("create", dock)
        self.assertIsNone(self.store.get("agent.dock"))
        control = self.store.get("hud.control")
        with self.assertRaises(RecordInvalid):
            self.store.update("hud.control", {"settings": {**control["settings"], "show": {
                "when": "opened", "over_everything": True}}}, control["revision"])
        del dock["record"]["settings"]["show"]["over_everything"]
        self.assertEqual(self.agent("create", dock)["answer"], "allow")


class Stacking(Base):
    """New docks stack as Synapse_Overlay's do (docks.parts: each dock's place is its turn in the list): removing one
    moves the docks after it up into its place, and a closed one keeps its slot, so none lands on the Programs dock."""

    def remove(self, dock_id):
        run = self.hud.run(OWNER, dock_id + ".menu.remove", subject=dock_id)  # His Remove this dock.
        self.assertEqual(run["state"], "done", run.get("error"))
        self.assertIsNone(self.store.get(dock_id))

    def beside(self, dock_id):
        return Tree(self.store).settings(dock_id)["values"]["placement"]["beside"]

    def test_removing_a_made_dock_moves_the_next_one_into_its_place(self):
        one, two, three = (self.make("empty")[0]["id"] for _ in range(3))
        self.remove(one)
        self.assertEqual(self.beside(two), {"dock": "hud.programs", "gap": 40, "direction": "column"})
        self.assertEqual(self.beside(three)["dock"], two)
        self.remove(two)
        self.assertEqual(self.beside(three), {"dock": "hud.programs", "gap": 40, "direction": "column"})

    def test_an_agents_dock_carrying_numbered_neither_takes_a_number_nor_anchors_owner_new_dock(self):
        """An agent's approved top-level dock may carry fields.numbered (the dock kind allows it); it is not one Make
        made for the owner, so his New dock is still Programs 1 beside the Programs dock, and the agent removing its own
        dock never rewrites where his sits."""
        self.store.create({"id": "dock.agentnum", "parent_id": None, "kind": "dock", "label": "Mine",
                           "description": "An agent's dock.", "owner": "agent:alpha", "order": 999,
                           "fields": {"title": "Mine",
                                      "numbered": {"family": "programs", "words": "Programs {n}", "number": 1}},
                           "settings": {"placement": {"anchor": "top_left", "offset_x": 5, "offset_y": 5}},
                           "permissions": []})
        dock, result = self.make("empty")
        self.assertEqual(result["label"], "Programs 1")
        self.assertEqual(self.beside(dock["id"]), {"dock": "hud.programs", "gap": 40, "direction": "column"})

    def test_an_agents_dock_holding_the_configured_docks_id_never_anchors_owner_new_dock(self):
        """the owner removed the Programs dock and an agent's approved dock took its id: his first New dock is placed by
        its own anchor, not beside the agent's dock, and the agent removing its dock never rewrites where his sits."""
        self.remove("hud.programs")
        self.store.create({"id": "hud.programs", "parent_id": None, "kind": "dock", "label": "Mine",
                           "description": "An agent's dock.", "owner": "agent:alpha", "order": 999,
                           "fields": {"title": "Mine"},
                           "settings": {"placement": {"anchor": "top_left", "offset_x": 5, "offset_y": 5}},
                           "permissions": []})
        dock, _ = self.make("empty")
        before = Tree(self.store).settings(dock["id"])["values"]["placement"]
        self.assertIsNone(before.get("beside"))
        agents = self.store.get("hud.programs")
        Tree(self.store).delete(agents["id"], agents["revision"])
        self.assertEqual(Tree(self.store).settings(dock["id"])["values"]["placement"], before)

    def test_a_closed_dock_not_placed_this_run_keeps_its_slot_in_the_stack(self):
        """Programs 1 closed before the HUD started has no window; Programs 2 beside it goes a slot above the Programs
        dock (gap, Programs 1's slot at Programs 2's size, gap), never onto it."""
        from types import SimpleNamespace
        from unittest import mock

        import tests.test_host as th
        from synapse_hud.host import host as host_module
        one, two = (self.make("empty")[0]["id"] for _ in range(2))
        host, _, _ = EmptyKey.host(self)
        size = {"dock_width": 300, "dock_height": 44}

        def window(dock_id):
            return SimpleNamespace(hwnd=1, dragging=False, node_id=dock_id, ratio_off=None, frame=None, dock=None,
                                   seen=None, want=True, visible=True, shown_before=True, follow_scale=lambda s: None)

        with mock.patch.object(host_module.win32, "monitors", return_value=th.MONITORS), \
                mock.patch.object(host, "present"), mock.patch.object(host, "model_for"), \
                mock.patch.object(host, "fit_beside"):
            programs = window("hud.programs")
            host.windows["hud.programs"] = programs
            host.fit(programs, {"x": 0, "y": 0, "width": 1, "height": 1, "frame": None, **size})
            self.assertNotIn(one, host.windows)  # Closed: never placed this run.
            last = window(two)
            host.fit(last, {"x": 0, "y": 0, "width": 1, "height": 1, "frame": None, **size})
        px, py, pw, ph = programs.seen
        x, y, w, h = last.seen
        self.assertEqual(y + h + 40 + 44 + 40, py)  # One slot (Programs 1's) and two gaps above the Programs dock.
        self.assertEqual(x + w / 2, px + pw / 2)


class EmptyKey(Base):
    """The empty dock's + key: the model says a dock draws it, the host keeps it shown out of edit mode and turns edit
    mode on for the owner's click on it, and the pages draw and act on it (Node)."""

    def host(self):
        import tests.test_host as th
        holder = th.AsksAndEdit("test_owner_answer_reaches_only_the_asking_agent_and_its_grant_works_once")
        holder.store, holder.perms, holder.hud, holder.answers = self.store, self.perms, self.hud, None
        holder.addCleanup = self.addCleanup
        now = [100.0]
        host = holder._host(now, [500, 300, 386, 120])
        logged = []
        host.log = logged.append

        def click(dock_id, at):
            window = holder._window(ask=False, node_id=dock_id, frame=None, model=None)
            window.model = host.model_for(window)
            holder._click(host, now, at, window)
            host.on_message(window, {"type": "control", "node": dock_id, "control": "add_app", "pointer": True,
                                     "x": 100, "y": 50})
        return host, click, logged

    def node(self, body):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node is not installed")
        out = subprocess.run([node, "-e", body], capture_output=True, text=True, timeout=60,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout.strip().splitlines()[-1])

    def test_out_of_edit_mode_the_plus_shows_and_turns_edit_mode_on(self):
        dock, _ = self.make("empty")
        model = drawing.model(self.store, dock["id"])
        self.assertIs(model.get("empty_key"), True)
        self.assertEqual(model["styles"]["dock"]["options"]["empty_key"]["label"], "Add an app")
        self.assertIn("icon.add", model["assets"])
        # Drawn in the button style's normal look, as every dock key (its icon showed white in the VM without it).
        self.assertEqual(model["styles"]["button"]["looks"]["normal"]["vars"]["--k-icon"],
                         drawing.model(self.store, "hud.programs")["styles"]["button"]["looks"]["normal"]["vars"][
                             "--k-icon"])
        self.assertIsNone(drawing.model(self.store, "hud.programs").get("empty_key"))  # It holds T3 Code.
        host, click, logged = self.host()
        self.assertIn(dock["id"], host.wanted())  # Shown out of edit mode, as its + (it held nothing: hidden before).
        click(dock["id"], 105.0)
        self.assertTrue(self.hud.view.edit, logged)
        click(dock["id"], 110.0)
        self.assertTrue(self.hud.view.edit, logged)  # On, never toggled off.

    def test_locked_the_plus_is_a_blank_key_and_turns_nothing_on(self):
        dock, _ = self.make("empty")
        host, click, logged = self.host()
        host.set_setting(dock["id"], "frame.locked", True)
        self.assertIs(drawing.model(self.store, dock["id"]).get("empty_key"), True)
        self.assertIn(dock["id"], host.wanted())
        click(dock["id"], 105.0)
        self.assertFalse(self.hud.view.edit)
        self.assertIn(f"{dock['id']}: + refused: the dock is locked", logged)
        click("hud.programs", 110.0)  # A dock holding keys has no +.
        self.assertFalse(self.hud.view.edit)

    def draw_key(self, locked, edit, picking):
        """draw.js's dock drawn with the stand-in DOM: what its one key is."""
        model = {"root": "d", "empty_key": True, "assets": {"icon.add": {"svg": {"tag": "svg", "attrs": {}}}},
                 "nodes": {"d": {"id": "d", "kind": "dock", "label": "Programs 1", "fields": {"title": "Programs 1"},
                                 "children": [], "settings": {"title_bar": "edit_mode", "frame": {"locked": locked}}}},
                 "styles": {"dock": {"looks": {}, "options": self.store.get("style.dock")["fields"]["options"]},
                            "button": {"looks": {}, "options": {}}}}
        body = """
const mk = (tag) => ({tag, className: "", dataset: {}, attrs: {}, children: [], style: {setProperty() {}},
  classList: {add() {}, contains() { return false; }}, setAttribute(k, v) { this.attrs[k] = String(v); },
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; },
  appendChild(c) { this.children.push(c); return c; }});
globalThis.window = {}; globalThis.document = {createElement: mk, createElementNS: (ns, t) => mk(t)};
eval(require("fs").readFileSync(%s, "utf8"));
const m = %s;
const d = window.SynapseDraw.render.dock({model: m, view: %s}, m.nodes.d);
const k = d.children.find((c) => c.className === "row").children[0];
console.log(JSON.stringify({tag: k.tag, cls: k.className, empty: k.dataset.empty, control: k.dataset.control || null,
  title: k.title, expanded: k.attrs["aria-expanded"] || null, icon: k.children.length > 0}));
""" % (json.dumps(str(PAGES / "draw.js")), json.dumps(model), json.dumps({"edit": edit, "picking": picking}))
        return self.node(body)

    def test_draw_js_draws_the_plus_its_open_words_and_the_locked_blank_key(self):
        plus = self.draw_key(False, False, False)
        self.assertEqual(plus, {"tag": "button", "cls": "key", "empty": "add", "control": "add_app",
                                "title": "Add an app", "expanded": "false", "icon": True})
        self.assertEqual(self.draw_key(False, False, True)["title"], "Add an app")  # Never "Close" out of edit mode.
        opened = self.draw_key(False, True, True)
        self.assertEqual((opened["title"], opened["expanded"]), ("Close the app picker", "true"))
        self.assertEqual(self.draw_key(True, True, False),
                         {"tag": "div", "cls": "key", "empty": "locked", "control": None, "icon": False,
                          "title": "Locked and empty: unlock it with the padlock in edit mode to add apps",
                          "expanded": None})

    def test_hud_js_plus_turns_edit_on_then_opens_add_an_app_and_closes_it(self):
        """hud.js: out of edit mode the + asks the host (a control message) and opens nothing; once edit mode is drawn
        the dock's menu opens at Add an app; the + then closes it; in edit mode a + opens it at once."""
        body = """
const handlers = {}, posts = [], draws = [];
const el = () => ({style: {setProperty() {}, removeProperty() {}},
  getBoundingClientRect: () => ({left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10})});
const hud = Object.assign(el(), {addEventListener: (t, f) => { handlers[t] = f; }});
hud.querySelectorAll = () => []; hud.querySelector = () => null;
globalThis.document = {getElementById: () => hud, addEventListener() {}};
globalThis.window = {addEventListener() {}, pywebview: {api: {page_message: (m) => posts.push(m)}}};
globalThis.setTimeout = () => 0; globalThis.clearTimeout = () => {};
globalThis.SynapseDraw = {draw: (c, m) => { draws.push(m.view); return {root: el()}; }, motionMs: () => 0};
globalThis.CSS = {escape: (s) => s};
hud.firstChild = Object.assign(el(), {closest: () => null, querySelector: () => null});
eval(require("fs").readFileSync(%s, "utf8"));
const FRAME = {width: 800, height: 600, x: 10, y: 10};
const menus = {"d": {sections: [{entries: [{id: "d.menu.add_app", apps: {}, options: []}]}]}};
const model = (edit) => ({root: "d", empty_key: true, view: {edit, frame: FRAME}, styles: {}, menus, nodes: {d: {}}});
const plus = {closest: (s) => s === "[data-control]" ? {dataset: {control: "add_app"}} : null};
const press = () => handlers.click({target: plus, isTrusted: true, detail: 1, clientX: 5, clientY: 5});
const shown = () => { const v = posts.filter((p) => p.type === "menu_view").pop(); return v ? [v.node, v.pick] : null; };
const out = {};
window.synapseHud.draw(model(false), 1);
press();
out.asked = posts.filter((p) => p.type === "control").map((p) => [p.node, p.control]);
out.before = shown();
window.synapseHud.draw(model(true), 2);
out.opened = [shown(), draws[draws.length - 1].picking];
press();
out.closed = [shown(), draws[draws.length - 1].picking];
press();
out.again = [shown(), draws[draws.length - 1].picking, posts.filter((p) => p.type === "control").length];
console.log(JSON.stringify(out));
""" % json.dumps(str(PAGES / "hud.js"))
        out = self.node(body)
        self.assertEqual(out["asked"], [["d", "add_app"]])
        self.assertIn(out["before"], (None, [None, None]))  # Nothing opens before edit mode is drawn.
        self.assertEqual(out["opened"], [["d", "d.menu.add_app"], True])
        self.assertEqual(out["closed"], [["d", None], False])  # The picker shuts; the menu stays.
        self.assertEqual(out["again"], [["d", "d.menu.add_app"], True, 1])  # In edit mode: no ask to the host.


if __name__ == "__main__":
    unittest.main()
