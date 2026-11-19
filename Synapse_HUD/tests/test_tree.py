"""TST-0003 Tree, cascade and permissions (IMP-0006): a moved node keeps its own settings and inherits the rest; a loop
move is refused; a child cannot loosen a permission; a grant works once, lapses after 5 minutes and is not spent by a
mismatched call. Plus the engine's other two contracts: templates copy with their contents and a delete takes the
subtree, and bypass is the owner's alone. Every test uses a temp database and an injected clock."""
import shutil
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core.permissions import NotAllowed, Permissions
from synapse_hud.core.store import NotFound, RecordInvalid, Store, StoreError
from synapse_hud.core.tree import Tree

FACE = {"label": "T3 Code", "icon": None, "tooltip": "T3 Code", "does": "Starts T3 Code.",
        "states": {"idle": {"label": "T3 Code"}}}


def dock(node_id, parent_id=None, settings=None, permissions=None):
    return {"id": node_id, "parent_id": parent_id, "kind": "dock", "label": node_id, "description": f"{node_id}.",
            "owner": "owner", "fields": {"title": node_id}, "settings": settings or {},
            "permissions": permissions or []}


def button(node_id, parent_id, settings=None, permissions=None):
    return {"id": node_id, "parent_id": parent_id, "kind": "button", "label": "T3 Code",
            "description": "Starts T3 Code or brings it to the front.", "owner": "owner", "fields": FACE,
            "settings": settings or {}, "permissions": permissions or []}


class Engine(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-tree-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.tree = Tree(self.store)
        self.now = 1_000_000.0
        self.perms = Permissions(self.store, clock=lambda: self.now)
        self.tree.create(dock("dock.control", settings={"show": {"when": "hover"}, "keep_above": True,
                                                        "frame": {"opacity": 0.6}}))
        self.tree.create(dock("dock.programs", settings={"orientation": "column", "show": {"when": "always"}}))
        self.tree.create(button("button.t3", "dock.programs", settings={"item_style": "labels"},
                                permissions=[{"who": "agent:*", "what": "tool:move", "answer": "allow"}]))

    def test_a_generation_memo_reads_once_per_committed_write_and_never_gives_an_old_value(self):
        """The window host read the same docks' settings again and again for each drawing (about 10 ms of every Edit
        press in a VM, before any dock was built). Its tree keeps them while the store is unchanged, and never gives
        what a committed write changed, nor keeps what an open write has not committed."""
        from unittest import mock
        tree = Tree(self.store, memo="generation")

        def at():
            return tree.settings("hud.programs")["values"]["placement"].get("offset_x")
        was = at()
        with mock.patch.object(tree, "_cascade", side_effect=AssertionError("read again")):
            self.assertEqual(at(), was)  # Unchanged store: kept.

        def move(by):
            node = self.store.get("hud.programs")
            placement = {**node["settings"]["placement"], "offset_x": (was or 0) + by}
            self.store.update(node["id"], {"settings": {**node["settings"], "placement": placement}}, node["revision"])
        move(5)
        self.assertEqual(at(), (was or 0) + 5)  # A committed write: read again.
        with self.assertRaises(RuntimeError):
            with self.store.tx():
                move(9)
                self.assertEqual(at(), (was or 0) + 9)  # Read through while the write is open...
                raise RuntimeError("rolled back")
        self.assertEqual(at(), (was or 0) + 5)  # ...and not kept once it is undone.

    def test_moved_node_keeps_its_own_settings_and_inherits_the_rest(self):
        before = self.tree.settings("button.t3")
        self.assertEqual(before["values"]["orientation"], "column")
        self.assertEqual(before["sources"]["orientation"], "dock.programs")
        moved = self.tree.move("button.t3", "dock.control", self.store.get("button.t3")["revision"])
        self.assertEqual(moved["permissions"], [{"who": "agent:*", "what": "tool:move", "answer": "allow"}])
        after = self.tree.settings("button.t3")
        values, sources = after["values"], after["sources"]
        self.assertEqual((values["item_style"], sources["item_style"]), ("labels", "button.t3"))  # Its own.
        self.assertEqual((values["show"]["when"], sources["show.when"]), ("hover", "dock.control"))  # New parent.
        self.assertEqual((values["keep_above"], sources["keep_above"]), (True, "dock.control"))
        self.assertEqual((values["orientation"], sources["orientation"]), ("row", "kind.dock"))  # Nothing of the old.
        self.assertEqual((values["frame"]["opacity"], sources["frame.opacity"]), (0.6, "dock.control"))
        self.assertEqual((values["frame"]["locked"], sources["frame.locked"]), (False, "kind.dock"))  # Merged.
        self.assertNotIn("dock.programs", sources.values())
        for parent in ("dock.nowhere", None, "kind.dock"):  # Kinds and placement still hold on a move.
            with self.subTest(parent), self.assertRaises(RecordInvalid):
                self.tree.move("button.t3", parent, moved["revision"])
        self.assertEqual(self.store.get("button.t3")["parent_id"], "dock.control")

    def test_loop_move_is_refused(self):
        self.tree.create(dock("dock.inner", "dock.control"))
        self.tree.create(button("button.inner", "dock.inner"))
        control = self.store.get("dock.control")
        for target in ("dock.control", "dock.inner", "button.inner"):
            with self.subTest(target), self.assertRaises(RecordInvalid) as caught:
                self.tree.move("dock.control", target, control["revision"])
            self.assertIn("inside", str(caught.exception))
            self.assertIn("nothing was changed", str(caught.exception))
        self.assertEqual(str(caught.exception),
                         "dock.control cannot go inside button.inner, which is inside dock.control; nothing was "
                         "changed")
        self.assertEqual(self.store.get("dock.control"), control)
        self.assertEqual(self.store.check(), [])

    def test_child_cannot_loosen_a_permission(self):
        self.store.update("dock.programs", {"permissions": [{"who": "agent:*", "what": "tool:move", "answer": "deny"}]},
                          self.store.get("dock.programs")["revision"])
        denied = self.perms.resolve("agent:t3-1", "tool:move", "button.t3")
        self.assertEqual((denied.answer, denied.source), ("deny", "dock.programs"))  # Its own allow does not count.
        self.tree.move("button.t3", "dock.control", self.store.get("button.t3")["revision"])
        asked = self.perms.resolve("agent:t3-1", "tool:move", "button.t3")
        self.assertEqual((asked.answer, asked.source), ("ask", "store.permissions"))  # The defaults still stand.
        self.assertEqual(self.perms.resolve("agent:t3-1", "tool:describe", "button.t3").answer, "allow")
        self.assertEqual(self.perms.resolve("owner", "tool:move", "button.t3").answer, "allow")
        self.assertEqual(self.perms.resolve("screen:tv", "tool:describe", "button.t3").answer, "deny")  # No rule.
        self.store.update("dock.control", {"permissions": [{"who": "screen:tv", "what": "*", "answer": "allow"}]},
                          self.store.get("dock.control")["revision"])
        self.assertEqual(self.perms.resolve("screen:tv", "tool:describe", "button.t3").answer, "deny")  # Not loosened.
        self.store.update("button.t3", {"permissions": [{"who": "everyone", "what": "*", "answer": "deny"}]},
                          self.store.get("button.t3")["revision"])
        self.assertEqual(self.perms.resolve("owner", "tool:move", "button.t3").answer, "deny")  # Tightening works.

    def test_grant_works_once_lapses_and_is_not_spent_by_a_mismatch(self):
        inputs = {"node": "button.t3", "parent": "dock.control"}
        ask = self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs)
        self.assertEqual(ask.answer, "ask")
        with self.assertRaises(NotAllowed):
            self.perms.approve(ask.ask_id, by="agent:t3-1")
        token = self.perms.approve(ask.ask_id, by="owner")
        self.assertNotIn(token, repr(self.perms.__dict__))  # Kept only as its SHA-256.
        mismatches = [("agent:t3-2", "tool:move", "button.t3", inputs),
                      ("agent:t3-1", "tool:delete", "button.t3", inputs),
                      ("agent:t3-1", "tool:move", "button.t3", {**inputs, "parent": "dock.programs"}),
                      ("agent:t3-1", "tool:move", "dock.programs", inputs)]
        for caller, action, node, given in mismatches:
            with self.subTest(caller=caller, action=action, node=node):
                self.assertEqual(self.perms.request(caller, action, node, given, grant=token).answer, "ask")
        used = self.perms.request("agent:t3-1", "tool:move", "button.t3", dict(reversed(inputs.items())), grant=token)
        self.assertEqual((used.answer, used.via), ("allow", "grant"))  # Same inputs in another key order.
        again = self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs, grant=token)
        self.assertEqual((again.answer, again.via), ("ask", None))  # Spent.
        moved = self.perms.approve(self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs).ask_id, "owner")
        self.tree.move("button.t3", "dock.control", self.store.get("button.t3")["revision"])
        self.assertEqual(self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs, grant=moved).answer,
                         "ask")  # Bound to the node as the owner saw it: moved since, so the grant no longer fits.
        swapped = self.perms.approve(self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs).ask_id,
                                     "owner")
        self.tree.delete("button.t3", self.store.get("button.t3")["revision"])
        self.tree.create(button("button.t3", "dock.control", settings={"item_style": "icons"}))
        self.assertEqual(self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs, grant=swapped).answer,
                         "ask")  # Another node under the same id.
        self.tree.move("button.t3", "dock.programs", self.store.get("button.t3")["revision"])

        def grant_at(seconds_later):
            asked = self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs)
            fresh = self.perms.approve(asked.ask_id, by="owner")
            self.now += seconds_later
            return self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs, grant=fresh).answer

        self.assertEqual(grant_at(299), "allow")
        self.assertEqual(grant_at(300), "ask")  # Lapsed after 5 minutes.
        stale = self.perms.request("agent:t3-1", "tool:move", "button.t3", inputs)
        self.now += 600
        with self.assertRaises(NotFound):  # An ask ends unanswered after ask_timeout_s.
            self.perms.approve(stale.ask_id, by="owner")

    def test_a_chained_grant_lapses_with_the_first_approve(self):
        # PR 286 review A: each Approve in a chain restarted the lapse, so a call went through on the first node's
        # Approve long after grant_lapse_s (300 s by default).
        inputs, nodes = {"node": "button.t3"}, ["button.t3", "dock.programs"]

        def chain(wait_before_second_approve, wait_before_use):
            first = self.perms.request_all("agent:t3-1", ["tool:move"], nodes, inputs)
            grant = self.perms.approve(first.ask_id, by="owner")
            second = self.perms.request_all("agent:t3-1", ["tool:move"], nodes, inputs, grant=grant)
            self.assertEqual((second.answer, second.node_id), ("ask", "dock.programs"))
            self.now += wait_before_second_approve
            grant = self.perms.approve(second.ask_id, by="owner")
            self.now += wait_before_use
            return self.perms.request_all("agent:t3-1", ["tool:move"], nodes, inputs, grant=grant).answer

        self.assertEqual(chain(10, 10), "allow")
        self.assertEqual(chain(250, 60), "ask")  # 310 s after the first Approve, 60 s after the second.

    def test_two_actions_on_one_node_each_get_their_own_ask_unless_its_words_say_what_the_call_does(self):
        # PR 286 review A: the trusted surface names one action ("{caller} asks to {action}"), so an ask covering two
        # had the owner approve an action he was not shown.
        inputs, actions = {"node": "button.t3"}, ["tool:move", "tool:delete"]
        grant, seen = None, []
        for _ in actions:
            asked = self.perms.request_all("agent:t3-1", actions, ["button.t3"], inputs, grant=grant)
            self.assertEqual(asked.answer, "ask", seen)
            seen.append(self.perms.pending()[asked.ask_id]["action"])  # What the trusted surface shows.
            grant = self.perms.approve(asked.ask_id, by="owner")
        self.assertEqual(seen, actions)
        self.assertEqual(self.perms.request_all("agent:t3-1", actions, ["button.t3"], inputs, grant=grant).answer,
                         "allow")
        words = {"what": "Synapse asks", "where": "Move and delete T3 Code"}  # Its own words name the call: one ask.
        asked = self.perms.request_all("agent:t3-1", actions, ["button.t3"], inputs, words=words)
        grant = self.perms.approve(asked.ask_id, by="owner")
        self.assertEqual(self.perms.request_all("agent:t3-1", actions, ["button.t3"], inputs, grant=grant,
                                                words=words).answer, "allow")

    def test_bypass_is_owner_alone(self):
        with self.assertRaises(NotAllowed):
            self.perms.set_approval_mode("agent:t3-1", "bypass", by="agent:t3-1")
        self.perms.set_approval_mode("agent:t3-1", "bypass", by="owner")
        self.assertEqual(self.perms.standing_warnings(), ["agent:t3-1"])
        # Bypass is only a mode the caller reads (issue 343, Synapse_Overlay's): the ask still happens.
        asked = self.perms.request("agent:t3-1", "tool:move", "button.t3", {})
        self.assertEqual((asked.answer, asked.via, asked.ask_id in self.perms.pending()), ("ask", None, True))
        self.store.update("button.t3", {"permissions": [{"who": "agent:*", "what": "*", "answer": "deny"}]},
                          self.store.get("button.t3")["revision"])
        self.assertEqual(self.perms.request("agent:t3-1", "tool:move", "button.t3", {}).answer, "deny")
        self.perms.warning_closed("agent:t3-1")
        self.assertEqual(self.perms.approval_mode("agent:t3-1"), "ask")
        self.assertEqual(self.perms.standing_warnings(), [])

    def test_template_copies_its_contents_and_delete_takes_the_subtree(self):
        self.tree.create(dock("template.dock", "store.templates", settings={"orientation": "column"}))
        self.tree.create(button("template.dock.first", "template.dock"))
        made = self.tree.create_from_template("template.dock", "dock.scripts", "dock.control", "agent:t3-1",
                                              label="Scripts")
        self.assertEqual((made["parent_id"], made["owner"], made["label"]), ("dock.control", "agent:t3-1", "Scripts"))
        self.assertEqual(self.store.get("dock.scripts.first")["parent_id"], "dock.scripts")
        self.assertEqual(self.tree.settings("dock.scripts.first")["sources"]["orientation"], "dock.scripts")
        with self.assertRaises(StoreError):
            self.tree.create_from_template("dock.control", "dock.copy", None, "owner")  # Not a template.
        self.tree.delete("dock.control", self.store.get("dock.control")["revision"])
        for gone in ("dock.control", "dock.scripts", "dock.scripts.first"):
            self.assertIsNone(self.store.get(gone))
        self.assertIsNotNone(self.store.get("template.dock.first"))


if __name__ == "__main__":
    unittest.main()
