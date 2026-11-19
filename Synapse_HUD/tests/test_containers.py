"""hud/agent-tools (issue 354, docs/reference/overlay-buttons/agent-tools.md "containers and items"): agents' containers
and items as Synapse_Overlay's hub.py has them, on the HUD's own docks, and events_wait and event_result. Every test
uses a temp database; a service's manual and calls are a stand-in; runs happen on the test's thread unless a test
waits on the owner's answer."""
import json
import shutil
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

from synapse_hud.core import approvals
from synapse_hud.core import containers as ct
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import CapabilityError, framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.store import Store
from synapse_hud.service.tools import Refused, Tools

TA, OTHER = "agent:training_assistant", "agent:other"
SCHEMA = {"type": "object", "additionalProperties": False,
          "properties": {"q": {"type": "string", "minLength": 1}, "n": {"type": "integer"},
                         "grant": {"type": "string"}}}


class Services:
    """A service's manual and calls: one service, ta, whose tools take q and n."""

    def __init__(self):
        self.calls, self.reply = [], {"ok": True}

    def records(self, name):
        return []

    def view(self, service, tool, fresh=False, owner=None):
        if service != "ta":
            raise CapabilityError(f"there is no service {service}")
        return {"schema": SCHEMA, "body_field": None, "outputs": {}, "bearer": False}

    def call(self, service, tool, inputs, owner=None, **_):
        self.calls.append((service, tool, inputs))
        return self.reply(inputs) if callable(self.reply) else self.reply


SEEDED = None


def setUpModule():  # The seed loaded once; each test works on its own copy of that database.
    global SEEDED
    SEEDED = Path(tempfile.mkdtemp(prefix="hud-containers-seed-"))
    store = Store(SEEDED / "hud.db", assets=SEEDED / "assets")
    store.load_seed()
    store.close()


def tearDownModule():
    shutil.rmtree(SEEDED, ignore_errors=True)


class Base(unittest.TestCase):
    spawn = staticmethod(lambda body: body())

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="hud-containers-"))
        self.addCleanup(shutil.rmtree, self.dir, True)
        shutil.copytree(SEEDED, self.dir, dirs_exist_ok=True)
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.addCleanup(self.store.close)
        self.perms = Permissions(self.store)
        self.services = Services()
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), self.services),
                              spawn=self.spawn)
        self.tools = Tools(self.store, self.perms, self.hud, services=self.services)
        self.hub = self.tools.containers

    def call(self, name, args, caller=TA):
        return self.tools.call(caller, name, args)

    def refused(self, name, args, caller=TA):
        with self.assertRaises(Refused) as e:
            self.call(name, args, caller)
        return e.exception

    def config(self, **values):
        node = self.store.get(ct.CONFIG)
        self.store.update(ct.CONFIG, {"fields": {**node["fields"], **values}}, node["revision"])

    def make(self, cid="p1", items=None, caller=TA, **spec):
        items = items if items is not None else [{"item_id": "t", "type": "heading", "text": "Hello"}]
        return self.call("container_create", {"container_id": cid, "container": spec, "items": items}, caller)

    def node(self, cid, item_id=None, owner=TA):
        node_id = ct.container_node(owner, cid)
        return node_id if item_id is None else ct.item_node(node_id, item_id)

    def events(self, caller=TA, after=0):
        return self.call("events_wait", {"after": after, "timeout_s": 0}, caller)["events"]


class Containers(Base):
    def test_create_draws_a_dock_of_the_callers_with_its_items_in_order(self):
        out = self.make(items=[{"item_id": "t", "type": "heading", "text": "Hi"},
                               {"item_id": "n", "type": "number_input", "label": "Count", "value": 3, "min": 1,
                                "max": 5, "integer": True}])
        self.assertEqual((out["answer"], out["status"]), ("allow", "created"))
        c = out["container"]
        self.assertEqual((c["owner"], c["container_id"], c["part"], c["shared"], c["version"], c["layout"]),
                         ("training_assistant", "p1", "panel", False, 1, "stack"))
        self.assertEqual([(i["item_id"], i["position"], i["version"], i["owner"]) for i in out["items"]],
                         [("t", 0, 1, "training_assistant"), ("n", 1, 1, "training_assistant")])
        self.assertEqual((out["items"][1]["min"], out["items"][1]["max"]), (1, 5))  # Overlay's names back.
        dock = self.store.get(self.node("p1"))
        self.assertEqual((dock["kind"], dock["parent_id"], dock["owner"]), ("dock", None, TA))
        self.assertEqual(self.store.get(self.node("p1", "n"))["fields"]["minimum"], 1)  # The kind's own names.

    def test_the_same_id_again_is_refused_in_overlays_words_and_list_shows_it(self):
        self.make()
        e = self.refused("container_create", {"container_id": "p1"})
        self.assertIn("container p1 already exists", e.detail)
        listed = self.call("container_list", {})["containers"]
        self.assertEqual([(c["owner"], c["container_id"], c["version"]) for c in listed],
                         [("training_assistant", "p1", 1)])

    def test_reserved_ids_are_refused_for_containers_and_items(self):
        e = self.refused("container_create", {"container_id": "camera-1"})
        self.assertIn("belong to Synapse", e.detail)
        e = self.refused("container_create", {"container_id": "p2", "items": [
            {"item_id": "io-voice", "type": "heading", "text": "x"}]})
        self.assertIn("belong to Synapse", e.detail)
        self.assertIsNone(self.store.get(self.node("p2")))  # All or none.

    def test_generic_create_cannot_take_a_containers_id(self):
        e = self.refused("create", {"record": {"id": self.node("p1"), "parent_id": None, "kind": "dock",
                                               "label": "x", "description": "x", "fields": {}}})
        self.assertEqual((e.status, e.code), (403, "refused"))

    def test_another_callers_private_container_is_not_found(self):
        self.make()
        for name, args in (("container_get", {"container_id": "p1", "owner": "training_assistant"}),
                           ("container_delete", {"container_id": "p1", "expected_version": 1}),
                           ("item_add", {"container_id": "p1", "owner": "training_assistant",
                                         "item": {"item_id": "x", "type": "heading", "text": "x"}})):
            self.assertIn("no container p1", self.refused(name, args, OTHER).detail)
        self.assertEqual(self.call("container_list", {}, OTHER)["containers"], [])

    def test_a_shared_container_takes_others_items_and_only_its_owner_removes_any(self):
        self.make(shared=True)
        theirs = {"container_id": "p1", "owner": "training_assistant"}
        self.assertEqual(len(self.call("container_list", {}, OTHER)["containers"]), 1)
        added = self.call("item_add", {**theirs, "item": {"item_id": "o", "type": "text", "text": "mine"}}, OTHER)
        self.assertEqual((added["item"]["owner"], added["container_version"]), ("other", 2))
        e = self.refused("item_update", {**theirs, "item_id": "t", "expected_version": 1,
                                         "item": {"type": "heading", "text": "no"}}, OTHER)
        self.assertIn("item t belongs to training_assistant", e.detail)
        out = self.call("item_remove", {"container_id": "p1", "item_id": "o", "expected_version": 1})
        self.assertEqual((out["status"], out["container_version"]), ("removed", 3))

    def test_a_stale_version_changes_nothing_and_answers_what_is_stored(self):
        self.make()
        out = self.call("container_delete", {"container_id": "p1", "expected_version": 7})
        self.assertEqual((out["status"], out["container"]["version"]), ("conflict", 1))
        out = self.call("item_update", {"container_id": "p1", "item_id": "t", "expected_version": 3,
                                        "item": {"type": "heading", "text": "new"}})
        self.assertEqual((out["status"], out["item"]["text"]), ("conflict", "Hello"))
        out = self.call("item_update", {"container_id": "p1", "item_id": "t", "expected_version": 1,
                                        "item": {"type": "text", "text": "new"}})
        self.assertEqual((out["item"]["type"], out["item"]["version"], out["container_version"]), ("text", 2, 2))
        e = self.refused("item_update", {"container_id": "p1", "item_id": "t", "expected_version": 2,
                                         "item": {"item_id": "u", "type": "text", "text": "x"}})
        self.assertIn("item_id cannot change", e.detail)

    def test_the_cap_is_config_and_refuses_one_more(self):
        self.config(items_max=2)
        self.make(items=[{"item_id": "a", "type": "heading", "text": "a"},
                         {"item_id": "b", "type": "heading", "text": "b"}])
        e = self.refused("item_add", {"container_id": "p1", "item": {"item_id": "c", "type": "text", "text": "c"}})
        self.assertIn("already holds 2 items", e.detail)
        e = self.refused("container_create", {"container_id": "p2", "items": [
            {"item_id": k, "type": "heading", "text": k} for k in "abc"]})
        self.assertIn("at most 2", e.detail)

    def test_moves_shift_the_others_and_part_rules_hold(self):
        self.make(items=[{"item_id": k, "type": "heading", "text": k} for k in "abc"])
        out = self.call("item_move", {"container_id": "p1", "item_id": "c", "expected_version": 1, "position": 0})
        self.assertEqual(out["item"]["position"], 0)
        order = [i["item_id"] for i in self.call("container_get", {"container_id": "p1"})["items"]]
        self.assertEqual(order, ["c", "a", "b"])
        e = self.refused("container_create", {"container_id": "m", "container": {"part": "hud"},
                                              "items": [{"item_id": "x", "type": "code", "text": "x"}]})
        self.assertIn("a hud holds heading, text, status items only", e.detail)
        e = self.refused("container_create", {"container_id": "m", "items": [
            {"item_id": "x", "type": "mark_spot", "x": 0.5, "y": 0.5, "radius": 0.1}]})
        self.assertIn("mark items go in a marks part", e.detail)

    def test_a_toast_needs_a_short_lifetime_and_lapsed_containers_go_without_an_event(self):
        e = self.refused("container_create", {"container_id": "t", "container": {
            "part": "toast", "lifetime": {"until": "seconds", "seconds": 900}}})
        self.assertIn(e.status, (400,))
        now = [1000.0]
        self.hub.clock = lambda: now[0]
        self.make("short", lifetime={"until": "seconds", "seconds": 5})
        self.make("toast", part="toast", lifetime={"until": "seconds", "seconds": 60})
        now[0] += 6
        self.hub.sweep()
        self.assertIsNone(self.store.get(self.node("short")))
        self.assertIsNotNone(self.store.get(self.node("toast")))
        self.hub.start()  # A restart: toasts go too.
        self.assertIsNone(self.store.get(self.node("toast")))
        self.assertEqual(self.events(), [])

    def test_delete_tells_other_item_owners_only(self):
        self.make(shared=True)
        self.call("item_add", {"container_id": "p1", "owner": "training_assistant",
                               "item": {"item_id": "o", "type": "text", "text": "x"}}, OTHER)
        version = self.call("container_get", {"container_id": "p1"})["container"]["version"]
        self.assertEqual(self.call("container_delete", {"container_id": "p1", "expected_version": version})["status"],
                         "deleted")
        self.assertEqual([(e["kind"], e["by"]) for e in self.events(OTHER)], [("closed", "owner")])
        self.assertEqual(self.events(TA), [])
        self.assertIsNone(self.store.get(self.node("p1")))


class Buttons(Base):
    def button(self, action, **extra):
        return {"item_id": "go", "type": "button", "label": "Go", "action": action, **extra}

    def test_an_event_button_tells_its_owner_with_its_controls_values_on_owner_click_only(self):
        self.make(items=[{"item_id": "v", "type": "toggle", "label": "Verbose", "value": False},
                         self.button({"kind": "event", "event": "Go.now"})])
        self.hub.set_value(self.node("p1", "v"), True)  # the owner flipped it.
        run = self.hud.run(OWNER, self.node("p1", "go"))
        self.assertEqual(run["state"], "done")
        [event] = self.events()
        self.assertEqual((event["kind"], event["event"], event["values"], event["container_owner"], event["item_id"]),
                         ("event", "Go.now", {"v": True}, "training_assistant", "go"))
        self.assertEqual(self.call("container_get", {"container_id": "p1"})["container"]["version"], 2)

    def test_a_forged_press_by_another_agent_makes_no_event(self):
        self.make(items=[self.button({"kind": "event", "event": "go"})])
        run = self.hud.run(OTHER, self.node("p1", "go"))
        self.assertNotEqual(run["state"], "done")
        self.assertEqual(self.events(), [])

    def test_a_close_button_closes_its_group_and_says_so(self):
        self.make(group_id="g", items=[self.button({"kind": "close"})])
        self.make("p2", group_id="g")
        self.hud.run(OWNER, self.node("p1", "go"))
        self.assertIsNone(self.store.get(self.node("p1")))
        self.assertIsNone(self.store.get(self.node("p2")))
        self.assertEqual(sorted((e["container_id"], e["by"]) for e in self.events()),
                         [("p1", "button"), ("p2", "button")])

    def test_owner_x_closes_with_by_owner(self):
        self.make()
        self.assertTrue(self.hub.dismiss(self.node("p1")))
        self.assertEqual([(e["kind"], e["by"]) for e in self.events()], [("closed", "owner")])

    def test_a_command_binds_a_control_and_reports_its_result(self):
        self.make(items=[{"item_id": "q", "type": "text_input", "label": "Query", "value": ""},
                         self.button({"kind": "command", "service": "ta", "tool": "find",
                                      "inputs": {"q": {"$control": "q"}, "n": 2}})])
        self.hub.set_value(self.node("p1", "q"), "cats")
        self.hud.run(OWNER, self.node("p1", "go"))
        self.assertEqual(self.services.calls, [("ta", "find", {"q": "cats", "n": 2})])
        done = [e for e in self.events() if e["state"] == "done"][0]
        self.assertEqual((done["kind"], done["tool"], done["inputs"], done["result"], done["approved"]),
                         ("command", "find", {"q": "cats", "n": 2}, {"ok": True}, False))
        shown = self.call("container_get", {"container_id": "p1"})["items"][1]["action"]
        self.assertEqual(shown, {"kind": "command"})  # What it runs is never shown.

    def test_commands_are_checked_when_added(self):
        e = self.refused("container_create", {"container_id": "p1", "items": [
            self.button({"kind": "command", "service": "ta", "tool": "find", "inputs": {"n": "two"}})]})
        self.assertIn("item go:", e.detail)
        e = self.refused("container_create", {"container_id": "p1", "items": [
            self.button({"kind": "command", "service": "ta", "tool": "find", "inputs": {"q": {"$control": "nope"}}})]})
        self.assertIn("$control binding", e.detail)
        e = self.refused("container_create", {"container_id": "p1", "items": [
            self.button({"kind": "command", "service": "ta", "tool": "find", "inputs": {"grant": "x"}})]})
        self.assertIn("grant is Synapse's", e.detail)
        e = self.refused("container_create", {"container_id": "p1", "items": [
            self.button({"kind": "command", "service": "nope", "tool": "find"})]})
        self.assertIn("there is no service nope", e.detail)

    def test_a_long_result_is_paged_to_its_owner_only(self):
        self.config(result_inline=100, result_page=1000)
        self.services.reply = {"text": "x" * 1500}
        self.make(items=[self.button({"kind": "command", "service": "ta", "tool": "find", "inputs": {"q": "a"}})])
        self.hud.run(OWNER, self.node("p1", "go"))
        done = [e for e in self.events() if e["state"] == "done"][0]
        self.assertNotIn("result", done)
        self.assertEqual(done["result_summary"], {"text": "x" * 199 + "…"})
        first = self.call("event_result", {"seq": done["seq"]})
        rest = self.call("event_result", {"seq": done["seq"], "offset": len(first["text"])})
        self.assertEqual((first["more"], rest["more"]), (True, False))
        self.assertEqual(json.loads(first["text"] + rest["text"]), self.services.reply)
        self.assertIn("no long result kept", self.refused("event_result", {"seq": done["seq"]}, OTHER).detail)
        self.assertIn("past the result's end", self.refused("event_result", {"seq": done["seq"],
                                                                             "offset": 99999}).detail)

    def test_a_program_item_asks_owner_first(self):
        out = self.make(items=[self.button({"kind": "program", "program": "C:\\Windows\\notepad.exe"})])
        self.assertEqual(out["answer"], "ask")
        self.assertIsNone(self.store.get(self.node("p1")))
        [ask] = self.perms.pending().values()
        self.assertEqual((ask["caller"], ask["action"]), (TA, "tool:programs"))

    def test_the_program_ask_shows_owner_its_arguments_and_folder(self):  # Review A: he approves what runs.
        self.make(items=[self.button({"kind": "program", "program": "C:\\Windows\\System32\\cmd.exe",
                                      "args": ["/c", "del {cwd}"], "cwd": "C:\\Users"})])
        [ask] = self.perms.pending().values()
        self.assertIn('arguments: ["/c", "del {cwd}"]\n  folder: C:\\Users', ask["words"]["what"])

    def test_the_program_ask_draws_no_line_an_agent_wrote(self):  # Review B: escaped on the trusted surface.
        self.make(items=[self.button({"kind": "program", "program": "C:\\x.exe\nNothing runs. Approve",
                                      "args": ["a\u2028b"], "cwd": "C:\\\u202eUsers"})])
        [ask] = self.perms.pending().values()
        what = ask["words"]["what"]
        self.assertIn("C:\\x.exe\\u000aNothing runs. Approve", what)
        self.assertIn('["a\\u2028b"]', what)
        self.assertIn("C:\\\\u202eUsers", what)
        self.assertFalse({"\u2028", "\u202e"} & set(what))
        self.assertEqual(what.count("\n"), 4)  # Its own: the blank line, then arguments and folder.

    def test_describe_and_find_hide_a_command_buttons_tool_from_all_but_its_owner(self):  # Review B: as scene_get.
        self.make(items=[self.button({"kind": "command", "service": "ta", "tool": "secretdelete"})])
        item, run = self.node("p1", "go"), self.node("p1", "go") + ct.RUN_SUFFIX
        hidden = "Runs one of training_assistant's commands"
        for caller in (OTHER, TA):
            got = self.call("describe", {"node": item}, caller)
            beh = self.call("describe", {"node": run}, caller)["node"]
            found = self.call("find", {"text": "secretdelete"}, caller)["found"]
            if caller == OTHER:
                self.assertTrue(got["node"]["fields"]["does"].startswith(hidden))
                self.assertTrue(beh["description"].startswith(hidden))
                self.assertNotIn("secretdelete", str(got) + str(beh))
                self.assertEqual(found, [])
            else:
                self.assertIn("secretdelete", got["node"]["fields"]["does"])
                self.assertIn("secretdelete", beh["description"])
                self.assertEqual([f["id"] for f in found], [run])

    def test_a_program_ask_too_long_to_show_is_refused_never_cut(self):  # Review B: cap from config.
        self.config(programs_ask_max=300)
        e = self.refused("container_create", {"container_id": "p1", "items": [
            self.button({"kind": "program", "program": "C:\\x.exe", "args": ["a" * 300]})]})
        self.assertIn("more than 300 characters", e.detail)
        self.assertEqual(self.perms.pending(), {})

    def test_scene_get_never_names_a_commands_tool_or_a_programs_path(self):  # Review A: REQ-0048, as the overlay.
        program = str(Path(sys.executable))
        args = {"container_id": "p1", "container": {}, "items": [
            self.button({"kind": "command", "service": "ta", "tool": "find_secret", "inputs": {"q": "a"}}),
            self.button({"kind": "program", "program": program}, item_id="run")]}
        out = self.call("container_create", args)
        self.call("container_create", {**args, "grant": self.perms.approve(out["ask_id"], OWNER)})
        part = self.call("part_get", {"key": "training_assistant/p1"}, OTHER)
        self.assertNotIn("find_secret", str(part))
        self.assertNotIn(program, str(part))
        self.assertIn("not shown to agents", part["items"][1]["does"])


class Approval(Base):
    spawn = staticmethod(lambda body: threading.Thread(target=body, daemon=True).start())

    def test_a_command_answering_needs_approval_asks_owner_then_runs_with_his_grant(self):
        def reply(inputs):
            if "grant" in inputs:
                return {"done": True}
            raise approvals.NeedsApproval("Delete the page", "find", "a" * 64)
        self.services.reply = reply
        self.make(items=[{"item_id": "go", "type": "button", "label": "Go",
                          "action": {"kind": "command", "service": "ta", "tool": "find", "inputs": {"q": "a"}}}])
        self.hud.run(OWNER, self.node("p1", "go"))
        deadline = time.monotonic() + 5
        while not self.perms.pending() and time.monotonic() < deadline:
            time.sleep(0.02)
        [ask_id] = list(self.perms.pending())
        self.perms.approve(ask_id, OWNER)
        while time.monotonic() < deadline:
            done = [e for e in self.events() if e["state"] == "done"]
            if done:
                break
            time.sleep(0.02)
        self.assertTrue(done, self.events())
        self.assertEqual((done[0]["result"], done[0]["approved"]), ({"done": True}, True))
        self.assertIn("waiting", [e["state"] for e in self.events()])


class Events(Base):
    def test_the_budget_splits_a_reply_and_last_seq_carries_on(self):
        self.config(wait_budget=1000)
        self.make(shared=True)
        for n in range(8):  # Eight closed events for OTHER, each a few hundred characters.
            self.make(f"c{n}", shared=True)
            self.call("item_add", {"container_id": f"c{n}", "owner": "training_assistant",
                                   "item": {"item_id": "o", "type": "text", "text": "x"}}, OTHER)
            version = self.call("container_get", {"container_id": f"c{n}"})["container"]["version"]
            self.call("container_delete", {"container_id": f"c{n}", "expected_version": version})
        first = self.call("events_wait", {"after": 0, "timeout_s": 0}, OTHER)
        self.assertTrue(first["more"])
        self.assertLess(len(first["events"]), 8)
        rest = self.call("events_wait", {"after": first["last_seq"], "timeout_s": 0}, OTHER)
        self.assertEqual(len(first["events"]) + len(rest["events"]), 8)
        self.assertFalse(rest["more"])

    def test_a_wait_is_held_to_wait_max_s_and_the_schema_refuses_more(self):
        self.config(wait_max_s=0)
        start = time.monotonic()
        out = self.call("events_wait", {"after": 0, "timeout_s": 200})
        self.assertLess(time.monotonic() - start, 2)
        self.assertEqual(out["events"], [])
        self.assertEqual(self.refused("events_wait", {"timeout_s": 301}).code, "bad_args")


class TrainingAssistantContract(Base):
    """What Training_Assistant's tools/corpus/synapse.py sends and reads, as it would against the HUD."""

    def test_its_spec_validates_against_the_manuals_schema_and_its_calls_work(self):
        spec = {"container_id": "plan-1.place-2",
                "container": {"part": "panel", "region": {"anchor": "right", "size": 0.3}, "monitor": "mon-1"},
                "items": [{"item_id": "b1", "type": "heading", "text": "Step 2"},
                          {"item_id": "b2", "type": "text", "text": "Read it.", "tone": "hint"},
                          {"item_id": "pick", "type": "choice", "label": "Answer",
                           "options": [{"id": "A  first", "label": "First"}, {"id": "B", "label": "Second"}],
                           "value": "A  first"},
                          {"item_id": "say", "type": "button", "label": "Tell", "action": {"kind": "event",
                                                                                          "event": "answered"}},
                          {"item_id": "done", "type": "button", "label": "Done", "action": {"kind": "close"}}]}
        schema = self.store.get("tool.container_create")["fields"]["input_schema"]
        self.assertEqual(list(Draft202012Validator(schema).iter_errors(spec)), [])
        made = self.call("container_create", spec)["container"]
        listed = self.call("container_list", {})["containers"]
        self.assertEqual([(c["owner"], c["container_id"], c["version"]) for c in listed],
                         [("training_assistant", "plan-1.place-2", made["version"])])
        latest = self.call("events_wait", {"after": 0, "timeout_s": 0})
        self.assertEqual((latest["events"], latest["more"]), ([], False))
        self.hud.run(OWNER, self.node("plan-1.place-2", "done"))
        [closed] = self.call("events_wait", {"after": latest["last_seq"], "timeout_s": 0})["events"]
        self.assertEqual((closed["kind"], closed["by"], closed["container_owner"]),
                         ("closed", "button", "training_assistant"))
        e = self.refused("container_delete", {"container_id": "plan-1.place-2", "expected_version": 1})
        self.assertIn("no container", e.detail)  # Its _delete takes this as already gone.


if __name__ == "__main__":
    unittest.main()
