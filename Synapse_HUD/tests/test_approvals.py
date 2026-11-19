"""Approvals (issue 343, docs/reference/overlay-buttons/approvals.md): approval modes set only by the owner and kept across
a restart with their standing warnings; the approval mode tools and events; a service's own asks (approval_ask,
ask_wait, grant_redeem); a button's or a kept item's tool that answers needs_approval. Temp databases, an injected
clock; the only stand-in is the service's UTCP client (its replies scripted), so Services.call itself is exercised."""
import shutil
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

from synapse_hud.core.answers import Answers
from synapse_hud.core.approvals import Approvals, free_step
from synapse_hud.core.approvals import config as approvals_config
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.kept import Kept, KeptError
from synapse_hud.core.permissions import OWNER, NotAllowed, Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.settings import Registry
from synapse_hud.core.store import Store
from synapse_hud.service import tokens
from synapse_hud.service.tools import Refused, Tools

DIGEST = "a" * 64
INPUTS = {"type": "object", "additionalProperties": False, "properties": {"path": {"type": "string"}}}
GRANTED = {"type": "object", "additionalProperties": False,
           "properties": {"path": {"type": "string"}, "grant": {"type": "string"}}}


class Client:
    def __init__(self, owner):
        self.owner = owner

    def call_tool(self, name, body):
        self.owner.calls.append((name, body))
        return self.owner.replies.pop(0)


class ScriptedServices(Services):
    """Services with its UTCP client stood in for: each call answers the next scripted reply."""

    def __init__(self, store, schema=GRANTED):
        super().__init__(store)
        self.replies, self.calls, self.schema = [], [], schema

    def setup(self, name, owner=None, **kw):
        return ("http://127.0.0.1:1/utcp", None, None)

    def _read(self, name, setup, hold=False):
        return {"setup": setup, "client": Client(self), "token": None, "users": 1 if hold else 0, "retired": False,
                "tools": {t: {"schema": self.schema, "body_field": None, "bearer": False,
                              "outputs": {"type": "object", "properties": {"done": {"type": "boolean"}}}}
                          for t in ("wipe", "kept_list", "kept_delete")}}

    def _run(self, value, timeout, *, bearer=None):
        if hasattr(value, "close"):  # Not a scripted reply: a coroutine of the real client.
            value.close()
            raise AssertionError("no real UTCP call in these tests")
        return value


def needs(tool="wipe", digest=DIGEST, what="Wipe C:\\private?"):
    return {"status": "needs_approval", "what": what, "approval": {"tool": tool, "inputs_sha256": digest}}


class ApprovalTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="hud-approvals-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.now = 1_000_000.0
        self.open()
        tokens.issue(self.store, "alpha", "agent")
        tokens.issue(self.store, "beta", "agent")

    def open(self):
        """The service's parts on the temp runtime, as a (re)start makes them."""
        self.store = Store(self.tmp / "hud.db", assets=self.tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.perms = Permissions(self.store, clock=lambda: self.now, wall=lambda: 1_800_000_000.0)
        self.services = ScriptedServices(self.store)
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), self.services),
                              clock=lambda: self.now)
        self.tools = Tools(self.store, self.perms, self.hud, Answers(self.perms, clock=lambda: self.now))
        self.approvals = Approvals(self.store, self.perms, self.hud)
        self.approvals.start()
        self.reg = Registry(self.store)
        self.reg.live["approvals"] = self.approvals.page

    def call(self, name, args, caller="agent:alpha"):
        return self.tools.call(caller, name, args)

    def only_ask(self):
        pending = self.perms.pending()
        self.assertEqual(len(pending), 1, pending)
        return next(iter(pending.items()))

    def settled(self, run_id, states=("done", "failed", "cancelled")):
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            run = self.hud.runs.get(run_id)
            if run["state"] in states:
                return run
            time.sleep(0.01)
        self.fail(f"run {run_id} stayed {self.hud.runs.get(run_id)['state']}")

    def warning_docks(self):
        return sorted(n["id"] for n in self.store.children(None) if n["id"].startswith("hud.bypass."))

    # Approval modes ---------------------------------------------------------------------------------------------------

    def test_settings_bypass_asks_owner_first_and_only_his_approve_sets_it(self):
        rows = self.reg.rows(self.store.get("setting.approval_modes"))
        self.assertEqual([(r["field"], r["value"]) for r in rows], [("agent:alpha", "ask"), ("agent:beta", "ask")])
        self.assertEqual([o["label"] for o in rows[0]["options"]], ["Ask", "Bypass"])
        self.assertEqual(self.reg.apply("setting.approval_modes", {"op": "set", "field": "agent:beta",
                                                                   "value": "bypass"}), "asked")
        ask_id, ask = self.only_ask()
        self.assertEqual(self.perms.approval_mode("agent:beta"), "ask")  # Nothing until his Approve.
        self.assertIn("Let agent:beta act without asking you first (bypass)?", ask["words"]["what"])
        self.perms.refuse(ask_id, by=OWNER)  # His Refuse, as the trusted surface makes it.
        self.assertEqual(self.hud.resume(ask_id, None)["state"], "cancelled")
        self.assertEqual(self.perms.approval_mode("agent:beta"), "ask")
        self.reg.apply("setting.approval_modes", {"op": "set", "field": "agent:beta", "value": "bypass"})
        ask_id, _ = self.only_ask()
        run = self.hud.resume(ask_id, self.perms.approve(ask_id, by=OWNER))
        self.assertEqual(run["state"], "done", run)
        self.assertEqual(self.perms.approval_mode_info("agent:beta"), {"mode": "bypass", "since": 1_800_000_000.0})
        rows = self.reg.rows(self.store.get("setting.approval_modes"))
        self.assertEqual(rows[0]["field"], "agent:beta")  # Bypass first.
        self.assertEqual(self.hud.events.read("agent:beta")[-1],
                         {"type": "approval_mode", "mode": "bypass", "since": 1_800_000_000.0, "by": "owner",
                          "seq": self.hud.events.read("agent:beta")[-1]["seq"]})
        self.reg.apply("setting.approval_modes", {"op": "set", "field": "agent:beta", "value": "ask"})  # At once.
        self.assertEqual((self.perms.approval_mode("agent:beta"), self.perms.pending()), ("ask", {}))
        with self.assertRaisesRegex(ValueError, "the list changed"):  # Only a client the group lists.
            self.reg.apply("setting.approval_modes", {"op": "set", "field": "agent:gamma", "value": "ask"})

    def test_bypass_is_never_set_without_owner_approve_even_by_a_rule_that_allows_it(self):
        with self.assertRaises(NotAllowed):
            self.perms.set_approval_mode("agent:alpha", "bypass", by="agent:alpha")
        node = self.store.get("config.approvals")  # the owner's own rule made allow by mistake: still no bypass.
        rules = [{**r, "answer": "allow"} if r["who"] == "owner" else r for r in node["permissions"]]
        self.store.update("config.approvals", {"permissions": rules}, node["revision"])
        run = self.hud.run(OWNER, "behaviour.approval_bypass", given={"caller": "agent:alpha", "mode": "bypass"})
        self.assertEqual(run["state"], "failed", run)
        self.assertIn("only the owner's Approve", run["error"])
        rules = [{**r, "answer": "allow"} if r["what"] == "action:approval_mode_request" else r for r in rules]
        node = self.store.get("config.approvals")
        self.store.update("config.approvals", {"permissions": rules}, node["revision"])
        self.assertEqual(self.call("approval_mode_request", {"mode": "bypass"})["status"], "asked")
        self.assertEqual(self.call("approval_mode_request", {"mode": "bypass", "grant": "x" * 43})["status"],
                         "asked")  # A forged grant is no grant.
        self.assertEqual(self.perms.approval_mode("agent:alpha"), "ask")

    def test_an_agent_asks_for_bypass_and_only_owner_approve_sets_it(self):
        self.assertEqual(self.call("approval_mode_get", {}), {"answer": "allow", "mode": "ask", "since": None})
        asked = self.call("approval_mode_request", {"mode": "bypass"})
        self.assertEqual((asked["answer"], asked["status"]), ("ask", "asked"))
        _, ask = self.only_ask()
        self.assertEqual(ask["node_id"], "config.approvals")
        self.assertIn("Let agent:alpha act without asking you first", ask["words"]["what"])
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        self.assertEqual(self.call("answer", {"ask_id": asked["ask_id"]}, "agent:beta")["answer"], "unknown")
        self.tools.answers.give(ask, asked["ask_id"], grant)  # As the trusted surface hands it over.
        self.assertEqual(self.call("answer", {"ask_id": asked["ask_id"]})["grant"], grant)
        # The grant is the agent's to spend on its own call only:
        self.assertEqual(self.call("approval_mode_request", {"mode": "bypass"}, "agent:beta")["status"], "asked")
        done = self.call("approval_mode_request", {"mode": "bypass", "grant": grant})
        self.assertEqual((done["status"], done["mode"]), ("applied", "bypass"))
        self.assertEqual(self.warning_docks(), [self.approvals.warnings.dock_id("agent:alpha")])
        self.assertEqual(self.call("approval_mode_request", {"mode": "bypass"})["status"], "applied")  # Already on.
        self.assertEqual(self.call("approval_mode_request", {"mode": "ask"})["mode"], "ask")  # Ask: at once.
        self.assertEqual(self.warning_docks(), [])
        with self.assertRaises(Refused) as e:  # the owner answers on the surface; he never calls these.
            self.call("approval_mode_request", {"mode": "bypass"}, OWNER)
        self.assertEqual(e.exception.code, "refused")

    def test_a_caller_in_bypass_still_gets_every_ask(self):
        """Lead's ruling (issue 343), as Synapse_Overlay: bypass is only a mode the client reads; a setup request in
        bypass still asks the owner, and nothing is made before his Approve."""
        self.perms.set_approval_mode("agent:alpha", "bypass", OWNER)
        self.assertEqual(self.call("approval_mode_get", {})["mode"], "bypass")  # The mode it reads.
        docks = len(self.store.nodes("dock"))
        asked = self.call("dock_new", {"kind": "empty"})
        self.assertEqual(asked["answer"], "ask")
        _, ask = self.only_ask()
        self.assertEqual((ask["caller"], ask["action"]), ("agent:alpha", "action:dock_new"))
        self.assertEqual(len(self.store.nodes("dock")), docks)
        self.assertEqual(self.tools.answer("agent:alpha", "action:dock_new", "config.new_dock"), "ask")

    def test_bypass_is_kept_across_a_restart_with_its_warning_and_closing_it_sets_ask(self):
        self.perms.set_approval_mode("agent:alpha", "bypass", OWNER)
        dock = self.approvals.warnings.dock_id("agent:alpha")
        self.assertTrue(self.hud.view.is_open(dock))
        self.assertTrue(self.store.get(dock)["settings"]["keep_above"])
        self.assertEqual(self.store.get(dock)["fields"]["title"], "Bypass is on for agent:alpha")
        self.store.close()
        self.open()  # A restart: modes read back, the warning shown again.
        self.assertEqual(self.perms.approval_mode("agent:alpha"), "bypass")
        self.assertTrue(self.hud.view.is_open(dock))
        with self.assertRaises(Refused):  # Agents can neither see the warning nor the stored modes.
            self.call("describe", {"node": dock})
        with self.assertRaises(Refused):
            self.call("describe", {"node": "state.approval_modes"})
        self.assertEqual(self.approvals.warning_closed(dock), "agent:alpha")
        self.assertEqual(self.perms.approval_mode("agent:alpha"), "ask")
        self.assertIsNone(self.store.get(dock))
        self.assertEqual(self.hud.events.read("agent:alpha")[-1]["by"], "owner")
        self.assertIsNone(self.approvals.warning_closed("hud.control"))  # Any other dock: no caller.

    def test_a_new_bypass_warning_never_lands_on_one_still_shown(self):
        """Review A: beta's warning was made second (one step down); alpha's went; gamma's, second by name, was made
        one step down too, on top of beta's."""
        for caller in ("agent:alpha", "agent:beta"):
            self.perms.set_approval_mode(caller, "bypass", OWNER)
        self.perms.set_approval_mode("agent:alpha", "ask", OWNER)
        self.perms.set_approval_mode("agent:gamma", "bypass", OWNER)
        offsets = [self.store.get(d)["settings"]["placement"]["offset_y"] for d in self.warning_docks()]
        self.assertEqual(len(offsets), 2)
        self.assertEqual(len(set(offsets)), 2, offsets)

    def test_a_zero_step_still_makes_every_warning(self):
        """Review B: step_y 0 is the schema's minimum; the second warning looked for a free step for ever (inside the
        store's transaction, so the service hung)."""
        found = []
        look = threading.Thread(target=lambda: found.append(free_step(0, {0}, 0)), daemon=True)
        look.start()
        look.join(5)
        self.assertEqual(found, [0], "a free step was looked for for ever")
        self.assertEqual(free_step(0, {0, 72}, 72), 144)
        # Review A (round 3): the warning's own making, not only the helper, stops at step 0.
        self.perms.set_approval_mode("agent:alpha", "bypass", OWNER)
        first = self.store.get(self.approvals.warnings.dock_id("agent:alpha"))["settings"]["placement"]["offset_y"]

        class Taken(set):
            looks = 0

            def __contains__(self, y):
                Taken.looks += 1
                if Taken.looks > 100:
                    raise AssertionError("a free step was looked for for ever")
                return set.__contains__(self, y)

        warning = {**approvals_config(self.store)["warning"], "step_y": 0}
        dock = self.approvals.warnings.dock_id("agent:beta")
        self.approvals.warnings._make(dock, "agent:beta", warning, Taken({first}))
        self.assertEqual(self.store.get(dock)["settings"]["placement"]["offset_y"], first)

    def test_owner_closing_the_warning_as_an_agent_asks_for_bypass_again_leaves_it_at_ask(self):
        """Review B: approval_mode_request read bypass as on, then set bypass as the owner, so his x landing between the
        two was undone without his Approve."""
        self.perms.set_approval_mode("agent:alpha", "bypass", OWNER)
        read = self.perms.approval_mode

        def closed_just_after(caller):
            mode = read(caller)
            self.approvals.warning_closed(self.approvals.warnings.dock_id(caller))  # the owner's x lands here.
            return mode

        self.perms.approval_mode = closed_just_after
        try:
            self.call("approval_mode_request", {"mode": "bypass"})
        finally:
            del self.perms.approval_mode
        self.assertEqual((self.perms.approval_mode("agent:alpha"), self.warning_docks()), ("ask", []))

    def test_owner_closing_the_warning_as_settings_picks_bypass_again_leaves_it_at_ask(self):
        """Review A (round 3): Settings' Bypass read bypass as on, then wrote bypass, so his x landing between the two
        was undone without the ask Bypass makes on the trusted surface."""
        self.perms.set_approval_mode("agent:alpha", "bypass", OWNER)
        read = self.perms.approval_mode

        def closed_just_after(caller):
            mode = read(caller)
            if sys._getframe(1).f_code.co_name == "apply":  # Apply's own read, not the list's sort.
                self.approvals.warning_closed(self.approvals.warnings.dock_id(caller))  # the owner's x lands here.
            return mode

        self.perms.approval_mode = closed_just_after
        try:
            self.reg.apply("setting.approval_modes", {"op": "set", "field": "agent:alpha", "value": "bypass"})
        finally:
            del self.perms.approval_mode
        self.assertEqual((self.perms.approval_mode("agent:alpha"), self.warning_docks()), ("ask", []))

    # A service's own asks ---------------------------------------------------------------------------------------------

    def test_approval_ask_wait_and_redeem_hand_the_grant_once_and_spend_it_once(self):
        asked = self.call("approval_ask", {"tool": "wipe", "inputs_sha256": DIGEST, "what": "Wipe it?",
                                           "detail": "All of it."})
        self.assertEqual(asked["status"], "pending")
        ask_id, ask = self.only_ask()
        self.assertEqual(ask["words"], {"what": "Wipe it?\n\nAll of it.",
                                        "where": "alpha asks for your approval · Tool: wipe"})
        self.assertEqual(self.call("ask_wait", {"ask_id": ask_id, "timeout_s": 0})["status"], "pending")
        with self.assertRaises(Refused) as e:  # Only the caller's own ask.
            self.call("ask_wait", {"ask_id": ask_id, "timeout_s": 0}, "agent:beta")
        self.assertEqual(e.exception.detail, f"no ask {ask_id} of yours")
        threading.Timer(0.05, self.perms.approve, (ask_id,), {"by": OWNER}).start()
        got = self.call("ask_wait", {"ask_id": ask_id, "timeout_s": 5})  # Woken by his Approve.
        self.assertEqual((got["status"], got["grant_expires_in_s"]), ("approved", 300))
        grant = got["grant"]
        self.assertNotIn("grant", self.call("ask_wait", {"ask_id": ask_id, "timeout_s": 0}))  # Handed over once.
        self.assertEqual(self.hud.events.read("agent:alpha")[-1]["status"], "approved")
        self.assertNotIn(grant, str(self.hud.events.read("agent:alpha")))  # Never in an event.
        for caller, tool, digest in (("agent:beta", "wipe", DIGEST), ("agent:alpha", "other", DIGEST),
                                     ("agent:alpha", "wipe", "b" * 64)):
            self.assertFalse(self.call("grant_redeem", {"grant": grant, "tool": tool, "inputs_sha256": digest},
                                       caller)["granted"])  # A mismatch spends nothing.
        args = {"grant": grant, "tool": "wipe", "inputs_sha256": DIGEST}
        self.assertTrue(self.call("grant_redeem", args)["granted"])
        self.assertFalse(self.call("grant_redeem", args)["granted"])  # Once.
        with self.assertRaises(Refused) as e:
            self.call("grant_redeem", {**args, "grant": "not a grant!"})
        self.assertEqual(e.exception.detail, "grant: not a grant")  # Never repeated.

    def test_a_service_ask_ends_denied_or_timed_out_and_its_grant_lapses(self):
        first = self.call("approval_ask", {"tool": "wipe", "inputs_sha256": DIGEST, "what": "Wipe?"})["ask_id"]
        self.perms.refuse(first, by=OWNER)
        self.assertEqual(self.call("ask_wait", {"ask_id": first, "timeout_s": 0})["reason"], "Denied")
        second = self.call("approval_ask", {"tool": "wipe", "inputs_sha256": DIGEST, "what": "Wipe?",
                                            "timeout_s": 5})["ask_id"]
        self.now += 6
        self.assertEqual(self.call("ask_wait", {"ask_id": second, "timeout_s": 0})["reason"], "Timed out")
        self.assertEqual(self.hud.events.read("agent:alpha")[-1]["reason"], "Timed out")
        third = self.call("approval_ask", {"tool": "wipe", "inputs_sha256": DIGEST, "what": "Wipe?"})["ask_id"]
        self.perms.approve(third, by=OWNER)
        grant = self.call("ask_wait", {"ask_id": third, "timeout_s": 0})["grant"]
        self.now += 300  # grant_lapse_s
        self.assertFalse(self.call("grant_redeem", {"grant": grant, "tool": "wipe", "inputs_sha256": DIGEST})
                         ["granted"])
        with self.assertRaises(NotAllowed):  # No agent answers an ask.
            self.perms.approve(third, by="agent:alpha")

    def test_a_restart_ends_every_pending_ask_and_lapses_every_grant(self):
        pending = self.call("approval_ask", {"tool": "wipe", "inputs_sha256": DIGEST, "what": "Wipe?"})["ask_id"]
        approved = self.call("approval_ask", {"tool": "wipe", "inputs_sha256": DIGEST, "what": "Wipe?"})["ask_id"]
        self.perms.approve(approved, by=OWNER)
        grant = self.call("ask_wait", {"ask_id": approved, "timeout_s": 0})["grant"]
        self.store.close()
        self.open()
        self.assertEqual(self.perms.pending(), {})
        with self.assertRaises(Refused):
            self.call("ask_wait", {"ask_id": pending, "timeout_s": 0})
        self.assertFalse(self.call("grant_redeem", {"grant": grant, "tool": "wipe", "inputs_sha256": DIGEST})
                         ["granted"])

    # needs_approval ---------------------------------------------------------------------------------------------------

    def press(self):
        self.store.create({"id": "hud.programs.wipe", "parent_id": "hud.programs", "kind": "button", "label": "Wipe",
                           "description": "Wipes.", "owner": OWNER,
                           "fields": {"label": "Wipe", "behaviour": "hud.programs.wipe.run", "does": "Wipes."},
                           "settings": {}, "permissions": []})
        self.store.create({"id": "hud.programs.wipe.run", "parent_id": "hud.programs.wipe", "kind": "behaviour",
                           "label": "Run", "description": "Runs it.", "owner": OWNER,
                           "fields": {"capability": "tool.run",
                                      "inputs": {"service": "vault", "tool": "wipe", "inputs": {"path": "C:\\x"}}},
                           "settings": {}, "permissions": []})
        return self.hud.run(OWNER, "hud.programs.wipe")["run_id"]

    def test_a_buttons_tool_that_needs_approval_asks_and_runs_again_with_the_grant(self):
        self.services.replies = [needs(digest="c" * 64), {"done": True, "secret": "dropped"}]
        run_id = self.press()
        waiting = self.settled(run_id, ("waiting",))
        ask_id, ask = self.only_ask()
        self.assertEqual((waiting["ask_id"], ask["service"], ask["tool"], ask["inputs_sha256"]),
                         (ask_id, "vault", "wipe", "c" * 64))  # Bound to the approval's own digest.
        self.assertEqual(ask["words"]["what"], "Wipe C:\\private?")
        self.assertNotIn("Wipe C:", str(self.hud.events.read(OWNER)))  # The service's words: only on the surface.
        self.perms.approve(ask_id, by=OWNER)
        done = self.settled(run_id)
        self.assertEqual((done["state"], done["result"], done["approved"]), ("done", {"done": True}, True))
        sent = self.services.calls[1][1]
        self.assertEqual(sent["path"], "C:\\x")
        self.assertTrue(self.perms.redeem("agent:vault", sent["grant"], "wipe", "c" * 64)["granted"])

    def test_a_refused_lapsed_or_malformed_needs_approval_never_runs_the_tool_again(self):
        self.services.replies = [needs()]
        run_id = self.press()
        self.settled(run_id, ("waiting",))
        self.perms.refuse(self.only_ask()[0], by=OWNER)
        done = self.settled(run_id)
        self.assertEqual((done["state"], done["reason"], done["approved"]), ("cancelled", "Denied", False))
        self.assertEqual(len(self.services.calls), 1)
        for reply, said in ((needs(tool="other"), "does not name wipe"), ({**needs(), "what": ""}, "did not say")):
            self.services.replies, self.services.calls = [reply], []
            done = self.settled(self.hud.run(OWNER, "hud.programs.wipe")["run_id"])
            self.assertEqual(done["state"], "failed")
            self.assertIn(said, done["error"])
        self.services.replies = [needs(), needs()]  # Approved, and it asks again: failed, not a loop.
        run_id = self.hud.run(OWNER, "hud.programs.wipe")["run_id"]
        self.settled(run_id, ("waiting",))
        self.perms.approve(self.only_ask()[0], by=OWNER)
        self.assertIn("still needs approval", self.settled(run_id)["error"])
        self.services.schema = INPUTS  # A tool whose inputs take no grant cannot take an approval.
        self.services.replies, self.services.calls = [needs()], []
        run_id = self.hud.run(OWNER, "hud.programs.wipe")["run_id"]
        self.settled(run_id, ("waiting",))
        self.perms.approve(self.only_ask()[0], by=OWNER)
        self.assertEqual(self.settled(run_id)["error"], "wipe cannot take an approval")
        self.assertEqual(len(self.services.calls), 1)

    def test_a_kept_items_delete_that_needs_approval_asks_owner_first(self):
        kept = Kept(self.store, self.services, spawn=lambda work: work())
        kept.permissions = self.perms
        self.services.schema = {"type": "object"}  # overlay-kept.v1's inputs, and a grant.
        self.services.replies = [needs(tool="kept_delete")]
        threading.Timer(0.05, lambda: self.perms.refuse(self.only_ask()[0], by=OWNER)).start()
        with self.assertRaisesRegex(KeptError, r"^not approved \(Denied\)$"):
            kept._call("vault", "kept_delete", {"scope": "item", "ids": ["1"]})
        self.services.replies = [needs(tool="kept_delete"), {"done": True}]
        threading.Timer(0.05, lambda: self.perms.approve(self.only_ask()[0], by=OWNER)).start()
        self.assertEqual(kept._call("vault", "kept_delete", {"scope": "item", "ids": ["1"]}), {"done": True})
        self.assertIn("grant", self.services.calls[-1][1])


class HostTests(unittest.TestCase):
    """The window host's side: a bypass warning's x, and the owner's click on a service's own ask."""

    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-approvals-host-"))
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
        self.approvals = Approvals(self.store, self.perms, self.hud)

    def host(self, now, rect):
        from unittest import mock

        from synapse_hud.host import win32
        from synapse_hud.host.host import Host
        host = Host(self.store, self.perms, self.hud, self.answers, clock=lambda: now[0], approvals=self.approvals)
        host.clicks = win32.Clicks(clock=lambda: now[0], ticks=lambda: round(now[0] * 1000))
        for target, value in (("rect", lambda hwnd: list(rect)), ("scale", lambda hwnd: 1.0),
                              ("root", lambda hwnd: hwnd)):
            patcher = mock.patch(f"synapse_hud.host.host.win32.{target}", side_effect=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch("synapse_hud.host.host.CATCH_UP_S", 0)
        patcher.start()
        self.addCleanup(patcher.stop)
        return host

    def test_owner_closing_a_bypass_warning_with_its_x_sets_that_client_back_to_ask(self):
        from tests.test_host import AsksAndEdit
        now = [100.0]
        host = self.host(now, [500, 300, 300, 120])
        self.perms.set_approval_mode("agent:alpha", "bypass", OWNER)
        dock = self.approvals.warnings.dock_id("agent:alpha")
        self.assertIn(dock, host.wanted())  # Shown, kept above.
        window = AsksAndEdit._window(ask=False, node_id=dock, frame=None, model=None, shown_n=1)
        close = {"pointer": True, "x": 100, "y": 50, "type": "control", "node": dock, "control": "close"}
        window.model = host.model_for(window)
        host.on_message(window, close)  # Not his real click: nothing.
        self.assertEqual(self.perms.approval_mode("agent:alpha"), "bypass")
        AsksAndEdit._click(host, now, 105.0, window)
        host.on_message(window, close)
        self.assertEqual(self.perms.approval_mode("agent:alpha"), "ask")
        self.assertNotIn(dock, host.wanted())
        self.assertEqual(self.hud.events.read("agent:alpha")[-1]["by"], "owner")

    def test_repeated_short_asks_never_keep_another_ask_off_the_surface(self):
        """Review A (round 3): the surface showed the ask soonest to expire, so an agent asking again and again with
        timeout_s 1 took every turn and each lapsed before a click could answer it; another caller's ask never showed.
        The oldest pending ask shows first, as docs/reference/overlay-buttons/approvals.md says."""
        from types import SimpleNamespace
        host = self.host([100.0], [500, 300, 300, 120])
        host.ask_window = SimpleNamespace(ask=True, want=False, visible=False, hwnd=0, drawn=None, frame=None, seq=0,
                                          draw=lambda model: True)
        clock = [1000.0]
        self.perms.clock = lambda: clock[0]

        def short():
            return self.tools.call("agent:alpha", "approval_ask", {"tool": "wipe", "inputs_sha256": DIGEST, "what": "Wipe?",
                                              "timeout_s": 1})["ask_id"]

        first = short()
        other = self.tools.call("agent:beta", "approval_mode_request", {"mode": "bypass"})["ask_id"]
        host.sync_ask(True)
        self.assertEqual(host.ask_shown, first)
        clock[0] += 1  # The short one lapses; its caller asks again at once.
        short()
        host.sync_ask(True)
        self.assertEqual(host.ask_shown, other)

    def test_owner_click_on_a_service_ask_hands_the_grant_only_to_ask_wait(self):
        from tests.test_host import DRAWN, FRAME, AsksAndEdit
        now = [100.0]
        host = self.host(now, [500, 300, 300, 120])
        ask_id = self.tools.call("agent:alpha", "approval_ask", {"tool": "wipe", "inputs_sha256": DIGEST,
                                                                 "what": "Wipe?"})["ask_id"]
        window = AsksAndEdit._window(ask=True, visible=True, frame=FRAME, seq=1, drawn=DRAWN, node_id="hud.ask")
        host.ask_shown = ask_id
        host.ask_seen(window, {**DRAWN, "ask": ask_id, "seq": 1})
        AsksAndEdit._click(host, now, 105.0, window)
        host.answer(window, {"type": "press", "node": "hud.ask.approve", "pointer": True, "ask": ask_id,
                             "x": 100, "y": 50})
        self.assertEqual(self.tools.call("agent:alpha", "answer", {"ask_id": ask_id})["answer"], "unknown")
        got = self.tools.call("agent:alpha", "ask_wait", {"ask_id": ask_id, "timeout_s": 0})
        self.assertEqual(got["status"], "approved")
        self.assertTrue(self.tools.call("agent:alpha", "grant_redeem", {"grant": got["grant"], "tool": "wipe",
                                                                        "inputs_sha256": DIGEST})["granted"])


if __name__ == "__main__":
    unittest.main()
