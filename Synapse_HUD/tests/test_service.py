"""TST-0008 Tool server (IMP-0012): the manual lists exactly the tool records; a call without a valid token, or from a
web page, is refused; each answer is for the calling agent. Plus the brief's proofs: a new tool record appears in the
manual with no code change, an agent cannot loosen a permission or approve its own ask through any tool, and the
matrix matches the data. Temp databases and a free loopback port (never 8840 or 8850); real HTTP, and the stock UTCP
client for one call."""
import http.client
import json
import select
import shutil
import socket
import sys
import tempfile
import time
import unittest
from pathlib import Path

from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import BASE, Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.services import Services
from synapse_hud.core.store import Store
from synapse_hud.service import tokens
from synapse_hud.service.matrix import markdown, matrix
from synapse_hud.service.server import ToolServer
from synapse_hud.service.tools import Tools

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import hud_matrix  # noqa: E402


def node(node_id, kind, parent_id, fields, owner="owner", permissions=None, settings=None):
    return {"id": node_id, "parent_id": parent_id, "kind": kind, "label": node_id, "description": f"{node_id}.",
            "owner": owner, "fields": fields, "settings": settings or {}, "permissions": permissions or []}


def allow_at_defaults(store, caller):
    """An allow rule for caller on the permission defaults: what bypass did before it became a mode the caller only
    reads (issue 343). Asks it would make go ahead; a node's deny still denies and no guard is loosened."""
    base = store.get("store.permissions")
    rules = [*base["permissions"], {"who": caller, "what": "*", "answer": "allow"}]
    store.update("store.permissions", {"permissions": rules}, base["revision"])


class ServiceTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-service-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.perms = Permissions(self.store)
        self.services = Services(self.store, secret=lambda name: self.alpha if name == "secret.hud" else None)
        self.addCleanup(self.services.close)
        self.hud = Behaviours(self.store, self.perms, framework_registry(System(), self.services))
        self.server = ToolServer(self.store, Tools(self.store, self.perms, self.hud), port=0).start()
        self.addCleanup(self.server.close)
        self.assertNotIn(self.server.port, (8840, 8850))
        self.alpha = tokens.issue(self.store, "alpha", "agent")
        self.beta = tokens.issue(self.store, "beta", "agent")
        self.owner = tokens.issue(self.store, "owner", "owner")
        self.store.create(node("dock.control", "dock", None, {"title": "Control"},
                               permissions=[{"who": "agent:beta", "what": "tool:delete", "answer": "deny"}]))
        self.store.create(node("button.ping", "button", "dock.control",
                               {"label": "Ping", "behaviour": "button.ping.run", "does": "Pings."}))
        self.store.create(node("button.ping.run", "behaviour", "button.ping",
                               {"capability": "event.send", "inputs": {"event": "pinged"}}))

    def request(self, method, path, token=None, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.server.port, timeout=30)
        self.addCleanup(conn.close)
        sent = dict(headers or {})
        if token is not None:
            sent["Authorization"] = f"Bearer {token}"
        data = None if body is None else json.dumps(body).encode()
        if data is not None:
            sent["Content-Type"] = "application/json"
        conn.request(method, path, body=data, headers=sent)
        reply = conn.getresponse()
        raw = reply.read()
        return reply.status, (json.loads(raw) if raw else None), dict(reply.getheaders())

    def tool(self, name, args, token):
        status, body, _ = self.request("POST", f"/tools/{name}", token, args)
        return status, body

    def test_manual_lists_exactly_the_tool_records_and_a_new_record_needs_no_code(self):
        status, manual, _ = self.request("GET", "/utcp", self.alpha)
        self.assertEqual(status, 200)
        self.assertEqual(manual["manual_version"], "1.7.0")  # 1.7.0: the agent tools (issue 354).
        records = {r["fields"]["name"]: r for r in self.store.nodes("tool")}
        self.assertEqual({t["name"] for t in manual["tools"]}, set(records))
        self.assertEqual(set(records), {"describe", "find", "act", "create", "move", "delete", "matrix", "answer",
                                        "render", "render_save", "render_label", "render_comment",  # IMP-0011.
                                        "hide",  # Hide everything set to a state (Synapse_Overlay's overlay_hide).
                                        "settings_open",  # Settings opened at a group (REQ-0031).
                                        "settings_get",  # the owner's settings with their version (REQ-0030).
                                        "cameras_list", "camera_window",  # The Cameras key's agent tools.
                                        "screens_list", "screen_show_request",  # The Screens key's agent tools.
                                        "lights_get", "lights_set",  # The Lights key's agent tools.
                                        "attention_post", "attention_get", "attention_list",  # REQ-0017.
                                        "attention_withdraw", "attention_show",
                                        "linked_host_set",  # Linked hosts: a row and its Set up, asked first.
                                        "services_list", "service_request",  # The Services key's agent tools.
                                        "voice_set",  # The voice's Speak and Volume (REQ-0044).
                                        "scene_capture", "scene_snapshot",  # The scene's pictures (REQ-0048).
                                        "mode_active", "modes_list", "mode_request",  # Capture modes (REQ-0046).
                                        "dock_new", "input_post", "output_post",
                                        "feed_clear",  # A publisher's own Feed entries cleared.
                                        "monitor_get", "monitor_panel",  # The stack monitor's agent tools.
                                        "approval_ask", "ask_wait", "grant_redeem",  # A service's own asks.
                                        "approval_mode_get", "approval_mode_request",  # Approval modes.
                                        "container_create", "container_list", "container_get",  # Containers
                                        "container_delete", "item_add", "item_update", "item_move",  # (issue 354).
                                        "item_remove", "events_wait", "event_result",
                                        "scene_get", "part_get", "docks_list", "panels_get",  # The scene's reads,
                                        "skins_list", "skin_set", "theme_save", "skin_save",  # styles,
                                        "frame_reset", "frame_set", "layouts_list", "layout_save",  # frames and
                                        "layout_show",  # container layouts,
                                        "dock_apps", "dock_add", "dock_slot_start", "dock_edit",  # the owner's docks
                                        "overlay_on_request",  # and his Overlay on switch (issue 354).
                                        "io_update", "input_read", "output_read",  # The Feed's streams (issue 344).
                                        "io_access_request", "screen_layout_set"})
        for t in manual["tools"]:
            f = records[t["name"]]["fields"]
            self.assertEqual(t["inputs"]["properties"]["args"], f["input_schema"])
            self.assertEqual(t["outputs"], f["output_schema"])
            self.assertEqual(t["tool_call_template"]["url"], f"{self.server.base_url}/tools/{t['name']}")
        self.assertEqual(manual["manual_version"], self.store.get("config.service")["fields"]["manual_version"])

        describe = self.store.get("tool.describe")
        self.store.create({**{k: v for k, v in describe.items() if k != "revision"}, "id": "tool.look", "label": "look",
                           "fields": {**describe["fields"], "name": "look"}})
        kind = self.store.get("kind.button")
        self.store.update("kind.button", {"fields": {**kind["fields"], "tools": [*kind["fields"]["tools"], "look"]}},
                          kind["revision"])
        _, manual, _ = self.request("GET", "/utcp", self.alpha)
        self.assertIn("look", {t["name"] for t in manual["tools"]})
        status, body = self.tool("look", {"node": "button.ping"}, self.alpha)
        self.assertEqual((status, body["node"]["id"]), (200, "button.ping"))

        # The stock UTCP client reads the generated manual and calls a tool through it.
        self.store.create(node("service.hud", "service", "store.services",
                               {"name": "hud", "manual_url": f"{self.server.base_url}/utcp",
                                "token_variable": "SYNAPSE_HUD_TOKEN", "token_secret": "secret.hud"}))
        reply = self.services.call("hud", "describe", {"node": "dock.control"})
        self.assertEqual(reply["for_you"]["caller"], "agent:alpha")  # Its output schema lists what it answers,
        self.assertEqual(reply["node"]["fields"]["title"], "Control")  # so a call through a service keeps it.
        self.assertEqual(reply["holds"][0]["id"], "button.ping")

    def test_quiz_feed_grants_linkage_retries_and_silent_stop(self):
        from synapse_hud.core.settings import Registry

        feed = self.server.tools.feed
        speech = []
        feed.speak = lambda entry, *route: speech.append((entry["id"], route))
        target = {"target": "screen:fire-hd-10", "speak": "never", "stop": True, "from": "agent:alpha"}
        routes = [dict(target, name="Quiz questions", stream="input", kinds="question"),
                  dict(target, name="Quiz answers", stream="output", kinds="answer"),
                  {"name": "Other answers", "stream": "output", "target": "tablet", "speak": "summary"}]
        settings = self.store.get("store.settings")
        self.store.update(settings["id"], {"settings": {"io_routes": routes, "io_grants": [
            {"principal": "agent:alpha", "input_post": True, "output_post": True},
            {"principal": "agent:beta", "output_post": True}]}}, settings["revision"])
        for key in ("io_grants", "io_routes", "io_keep"):
            self.assertIsNone(Registry(self.store).problem(self.store.get(f"setting.{key}")))
        _, matrix = self.tool("matrix", {}, self.beta)
        self.assertEqual((matrix["for_you"]["input_post"], matrix["for_you"]["output_post"]), ("deny", "allow"))
        question = {"kind": "question", "text": "What is 2 + 2?", "conversation": "ta.quiz.demo-0001",
                    "client_id": "q-hud-demo-0001", "options": [{"id": "A", "text": "3"},
                                                                 {"id": "B", "text": "4"},
                                                                 {"id": "C", "text": "5"}]}
        code, refused = self.tool("input_post", question, self.beta)
        self.assertEqual(code, 403)
        self.assertTrue(refused["error"].startswith("no_grant:"))
        self.assertEqual(self.tool("input_post", dict(question, **{"from": "agent:beta"}), self.alpha)[0], 400)
        self.assertEqual(self.tool("input_post", dict(question, text="\ud800"), self.alpha)[0], 400)
        code, receipt = self.tool("input_post", question, self.alpha)
        self.assertEqual((code, receipt["seq"], receipt["stream"]), (200, 1, "input"))
        self.assertEqual(self.tool("input_post", question, self.alpha), (200, receipt))
        self.assertEqual(self.tool("input_post", dict(question, text="Different"), self.alpha)[0], 409)
        answer = {"kind": "answer", "text": "2 + 2 = 4.", "conversation": question["conversation"],
                  "client_id": "r-hud-demo-0001", "summary": "B. 4", "selected_options": ["B"],
                  "in_reply_to": receipt["id"]}
        self.assertEqual(self.tool("output_post", answer, self.beta)[0], 409)
        self.assertEqual(self.tool("output_post", dict(answer, conversation="wrong"), self.alpha)[0], 409)
        self.assertEqual(self.tool("output_post", dict(answer, selected_options=["D"]), self.alpha)[0], 400)
        code, posted = self.tool("output_post", answer, self.alpha)
        self.assertEqual((code, posted["seq"], posted["stream"]), (200, 1, "output"))
        self.assertEqual(self.tool("output_post", answer, self.alpha), (200, posted))
        view = feed.screen("Fire HD 10", "tablet")
        q, a = [pane["entries"][0] for pane in view["panes"]]
        self.assertEqual(q["options"], question["options"])
        self.assertEqual((a["in_reply_to"], a["selected"]), (q["id"], [question["options"][1]]))
        self.assertEqual([pane["share"] for pane in view["panes"]], [40, 60])
        self.assertEqual(speech, [])
        for other in [feed.screen("Other tablet", "tablet"), feed.screen("Fire HD 10", "tablet", same_name=True)]:
            self.assertEqual([p["entries"] for p in other["panes"]], [[], []])
        self.assertNotIn("panes", feed.screen("Fire HD 10", "tablet", version=view["version"]))
        settings = self.store.get("store.settings")
        self.store.update(settings["id"], {"settings": {"io_routes": [], "io_grants": []}}, settings["revision"])
        self.assertEqual(self.tool("input_post", question, self.alpha)[0], 403)
        self.assertEqual([p["entries"] for p in feed.screen("Fire HD 10", "tablet")["panes"]], [[], []])

    def test_feed_clear_removes_only_the_callers_own_entries_from_every_screen(self):
        feed = self.server.tools.feed
        settings = self.store.get("store.settings")
        self.store.update(settings["id"], {"settings": {"io_routes": [
            {"name": "Quiz questions", "stream": "input", "target": "tablet", "speak": "never"},
            {"name": "Quiz answers", "stream": "output", "target": "tablet", "speak": "never"}], "io_grants": [
            {"principal": "agent:alpha", "input_post": True, "output_post": True},
            {"principal": "agent:beta", "input_post": True, "output_post": True}]}}, settings["revision"])

        def ask(token, n):
            question = {"kind": "question", "text": f"Question {n}?", "conversation": f"c-{n}", "client_id": f"q-{n}"}
            _, got = self.tool("input_post", question, token)
            answer = {"kind": "answer", "text": f"Answer {n}.", "conversation": f"c-{n}", "client_id": f"a-{n}",
                      "in_reply_to": got["id"]}
            self.assertEqual(self.tool("output_post", answer, token)[0], 200)
            return question
        mine = [ask(self.alpha, 1), ask(self.alpha, 2)]
        ask(self.beta, 3)
        before = feed.screen("Fire HD 10", "tablet")
        self.assertEqual(self.tool("feed_clear", {}, self.alpha), (200, {"cleared": {"input": 2, "output": 2}}))
        after = feed.screen("Fire HD 10", "tablet", version=before["version"])
        self.assertIn("panes", after)  # The screen's next read sees the change.
        self.assertEqual([[e["text"] for e in p["entries"]] for p in after["panes"]], [["Question 3?"], ["Answer 3."]])
        self.assertEqual(self.tool("feed_clear", {}, self.alpha), (200, {"cleared": {"input": 0, "output": 0}}))
        self.assertEqual(self.tool("feed_clear", {"all": True}, self.alpha)[0], 400)  # No arguments.
        code, again = self.tool("input_post", dict(mine[0], text="Changed?"), self.alpha)
        self.assertEqual((code, again["seq"]), (200, 4))  # Its client_id is free once cleared.

    def test_matrix_reports_feed_clear_as_the_call_answers_it(self):
        # feed_clear never asks (only the caller's own entries go), so the matrix must not tell agents it asks.
        _, matrix = self.tool("matrix", {}, self.beta)
        self.assertEqual(matrix["for_you"]["feed_clear"], "allow")
        self.assertEqual(self.tool("feed_clear", {}, self.beta), (200, {"cleared": {"input": 0, "output": 0}}))

    def test_feed_clear_does_not_count_entries_already_past_their_keep_time(self):
        feed = self.server.tools.feed
        settings = self.store.get("store.settings")
        self.store.update(settings["id"], {"settings": {"io_keep": 5, "io_grants": [
            {"principal": "agent:alpha", "input_post": True}]}}, settings["revision"])
        now = [time.time()]
        feed.clock = lambda: now[0]
        for text in ("Old?", "New?"):
            self.assertEqual(self.tool("input_post", {"kind": "question", "text": text, "conversation": "c-1"},
                                       self.alpha)[0], 200)
            now[0] += 4 * 60
        # Old? is past io_keep (no screen shows it) but nothing has pruned it yet; New? is still held.
        self.assertEqual(self.tool("feed_clear", {}, self.alpha), (200, {"cleared": {"input": 1, "output": 0}}))

    def test_quiz_feed_counts_selected_labels_after_the_linked_question_is_evicted(self):
        settings = self.store.get("store.settings")
        self.store.update(settings["id"], {"settings": {
            "io_grants": [{"principal": "agent:alpha", "input_post": True, "output_post": True}],
            "io_routes": [{"name": "Quiz answers", "stream": "output", "target": "tablet"}],
        }}, settings["revision"])

        feed = self.store.get("config.feed")  # A stream holds 1,000 bytes (config.feed's bytes_most).
        self.store.update(feed["id"], {"fields": {**feed["fields"], "limits": {**feed["fields"]["limits"],
                                                                                "bytes_most": 1000}}},
                          feed["revision"])
        receipts = []
        for label in ("x" * 650, "y" * 650):
            code, question = self.tool("input_post", {"kind": "question", "text": "Question", "conversation": "quiz",
                "options": [{"id": "A", "text": label}]}, self.alpha)
            self.assertEqual(code, 200)
            code, answer = self.tool("output_post", {"kind": "answer", "text": "Answer", "conversation": "quiz",
                "in_reply_to": question["id"], "selected_options": ["A"]}, self.alpha)
            self.assertEqual(code, 200)
            receipts.append(answer["id"])
        too_large = {"kind": "answer", "text": "Z" * 350, "conversation": "quiz",
                     "in_reply_to": question["id"], "selected_options": ["A"]}
        self.assertEqual(self.tool("output_post", too_large, self.alpha)[0], 413)
        entries = self.server.tools.feed.screen("Fire HD 10", "tablet")["panes"][1]["entries"]
        self.assertEqual([entry["id"] for entry in entries], receipts[1:])
        self.assertEqual(entries[0]["selected"], [{"id": "A", "text": "y" * 650}])

    def test_nan_or_infinity_in_a_body_is_malformed_json(self):
        """Not JSON, and NaN passes a schema's minimum and maximum: settings_get waiting with a NaN timeout_s spun for
        ever (review A of PR 263)."""
        for constant in (float("nan"), float("inf")):
            status, body = self.tool("settings_get", {"keys": ["voice_on"], "after_version": 4611686018427387904,
                                                      "timeout_s": constant}, self.alpha)
            self.assertEqual((status, body["error"].split(":")[0]), (400, "malformed_json"))

    def test_forged_or_missing_token_and_a_web_page_are_refused(self):
        for path, method in (("/utcp", "GET"), ("/tools/describe", "POST")):
            body = {"node": "dock.control"} if method == "POST" else None
            self.assertEqual(self.request(method, path, None, body)[0], 401)
            self.assertEqual(self.request(method, path, "forged-" + self.alpha, body)[0], 401)
            self.assertEqual(self.request(method, path, tokens.digest(self.alpha), body)[0], 401)
            status, reply, _ = self.request(method, path, self.alpha, body, {"Origin": "http://evil.example"})
            self.assertEqual((status, reply["error"].split(":")[0]), (403, "origin_refused"))
            status, reply, _ = self.request(method, path, self.alpha, body,  # DNS rebinding: a page's own name.
                                            {"Host": f"rebound.example:{self.server.port}"})
            self.assertEqual((status, reply["error"].split(":")[0]), (403, "host_refused"))
            status, _, _ = self.request(method, path, self.alpha, body, {"Host": f"localhost:{self.server.port}"})
            self.assertEqual(status, 200)
        tokens.revoke(self.store, "alpha")
        self.assertEqual(self.request("GET", "/utcp", self.alpha)[0], 401)  # Revoked: ends at once.
        status, reply = self.tool("describe", {"node": "dock.control"}, self.beta)
        self.assertEqual(status, 200)
        self.assertNotIn(self.beta, json.dumps(reply))

        config = self.store.get("config.service")
        self.store.update("config.service", {"fields": {**config["fields"], "allowed_origins": ["http://ok.test"]}},
                          config["revision"])
        status, _, headers = self.request("OPTIONS", "/utcp", None, None, {"Origin": "http://ok.test"})
        self.assertEqual((status, headers.get("Access-Control-Allow-Origin")), (204, "http://ok.test"))
        self.assertEqual(self.request("GET", "/utcp", None, None, {"Origin": "http://ok.test"})[0], 401)
        status, _, headers = self.request("GET", "/utcp", self.beta, None, {"Origin": "http://ok.test"})
        self.assertEqual((status, headers.get("Access-Control-Allow-Origin")), (200, "http://ok.test"))

    def test_describe_answers_for_the_asking_agent(self):
        answers = {}
        for name, token in (("alpha", self.alpha), ("beta", self.beta), ("owner", self.owner)):
            status, reply = self.tool("describe", {"node": "button.ping"}, token)
            self.assertEqual(status, 200, reply)
            answers[name] = reply["for_you"]
        reply_where = reply["where"]
        self.assertEqual([w["id"] for w in reply_where], ["dock.control"])
        self.assertEqual(reply["holds"], [{"id": "button.ping.run", "kind": "behaviour", "label": "button.ping.run"}])
        self.assertEqual(reply["kind"]["actions"][0]["name"], "press")
        self.assertEqual(reply["behaviour"]["capability"], "event.send")

        self.assertEqual(answers["alpha"]["caller"], "agent:alpha")
        self.assertEqual(set(answers["alpha"]["can"]), {"describe", "find", "act", "render"})  # render: IMP-0011.
        self.assertEqual(set(answers["alpha"]["needs_approve"]), {"create", "move", "delete", "act press"})
        self.assertEqual(answers["alpha"]["cannot"], [])
        self.assertIn("delete", answers["beta"]["cannot"])  # The dock refuses beta's deletes.
        self.assertNotIn("delete", answers["beta"]["needs_approve"])
        self.assertEqual(set(answers["owner"]["can"]),
                         {"describe", "find", "act", "create", "move", "delete", "act press", "render"})

        status, reply = self.tool("describe", {"node": "principal.alpha"}, self.beta)
        self.assertEqual(status, 200)
        self.assertNotIn("token_sha256", reply["node"]["fields"])  # writeOnly in the principal kind.
        self.assertEqual(self.tool("delete", {"node": "button.ping"}, self.beta)[0], 403)

    def test_agent_cannot_loosen_a_permission_or_approve_its_own_ask(self):
        created = {"record": node("button.new", "button", "dock.control", {"label": "New", "does": "New."})}
        del created["record"]["owner"]
        status, asked = self.tool("create", created, self.alpha)
        self.assertEqual((status, asked["answer"]), (202, "ask"))
        self.assertEqual(self.tool("create", {**created, "grant": "forged"}, self.alpha)[0], 202)
        self.assertIsNone(self.store.get("button.new"))
        status, reply = self.tool("create", {**created, "caller": "owner"}, self.alpha)  # Identity is the token's.
        self.assertEqual((status, reply["error"].split(":")[0]), (400, "bad_args"))
        _, manual, _ = self.request("GET", "/utcp", self.alpha)
        capabilities = {r["fields"]["capability"] for r in self.store.nodes("tool")}
        # Issue 343 brought Synapse_Overlay's approval_ask, ask_wait, grant_redeem, approval_mode_get and
        # approval_mode_request: none answers an ask or sets bypass by itself (tests/test_approvals.py), and still no
        # tool or capability is named to approve, refuse or set bypass.
        for word in ("approve", "refuse", "bypass"):
            self.assertFalse([t["name"] for t in manual["tools"] if word in t["name"]])
            self.assertFalse([c for c in capabilities if word in c])
        self.assertEqual(sorted(t["name"] for t in manual["tools"] if "approval" in t["name"] or "grant" in t["name"]),
                         ["approval_ask", "approval_mode_get", "approval_mode_request", "grant_redeem"])
        grant = self.perms.approve(asked["ask_id"], by="owner")  # Only the owner, on the trusted surface.
        status, reply = self.tool("create", {**created, "grant": grant}, self.alpha)
        self.assertEqual((status, reply["created"]), (200, "button.new"))
        self.assertEqual(self.store.get("button.new")["owner"], "agent:alpha")

        # Even with every ask allowed for it, nothing an agent calls loosens a permission or reaches a principal.
        allow_at_defaults(self.store, "agent:alpha")
        self.store.create(node("button.lapse", "button", "dock.control",
                               {"label": "Lapse", "behaviour": "button.lapse.run", "does": "Lengthens grants."}))
        self.store.create(node("button.lapse.run", "behaviour", "button.lapse",
                               {"capability": "setting.change",
                                "inputs": {"target": BASE, "setting": "grant_lapse_s", "value": 3600}}))
        tries = [
            ("act", {"node": "button.lapse", "action": "press"}),
            ("move", {"node": "store.permissions", "parent_id": "dock.control"}),
            ("delete", {"node": "kind.permission"}),
            ("move", {"node": "principal.alpha", "parent_id": "store.services"}),
            ("create", {"record": {**node("principal.mallory", "principal", "store.principals",
                                          {"principal_type": "owner", "token_sha256": "0" * 64, "revoked": False}),
                                   "owner": None}}),
        ]
        tries[-1][1]["record"].pop("owner")
        for name, args in tries:
            status, reply = self.tool(name, args, self.alpha)
            self.assertIn(status, (400, 403), (name, args, reply))
        self.assertEqual(self.perms.tree.settings(BASE)["values"]["grant_lapse_s"], 300)
        self.assertIsNone(self.store.get("principal.mallory"))
        self.assertIsNone(self.store.get("store.permissions")["parent_id"])
        self.assertEqual(self.store.get("principal.alpha")["parent_id"], "store.principals")
        refused = node("dock.locked", "dock", None, {"title": "Locked"},
                       permissions=[{"who": "agent:*", "what": "*", "answer": "deny"}])
        self.store.create(refused)
        self.store.create(node("button.inside", "button", "dock.locked", {"label": "In", "does": "In."}))
        status, reply = self.tool("move", {"node": "button.inside", "parent_id": "dock.control"}, self.alpha)
        self.assertEqual((status, reply["error"].split(":")[0]), (403, "denied"))  # Out of a deny: no allow loosens it.
        left = self.perms.pending()  # Only the ask the forged grant opened, still waiting for the owner.
        self.assertEqual([(a["caller"], a["action"]) for a in left.values()], [("agent:alpha", "tool:create")])

        bad = {"record": node("button.bad.run", "behaviour", "button.new",
                              {"capability": "setting.change", "inputs": {"setting": "Not A Path"}})}
        bad["record"].pop("owner")
        status, reply = self.tool("create", bad, self.alpha)  # Behaviours.check() before it is written.
        self.assertEqual((status, reply["error"].split(":")[0]), (400, "bad_behaviour"))

    def test_a_move_or_create_the_store_would_refuse_is_refused_before_any_ask(self):
        # IMP-0014 rehearsal: a loop move raised an ask on the trusted surface, then failed after the owner's Approve.
        for name, args in (("move", {"node": "dock.control", "parent_id": "button.ping"}),  # A loop.
                           ("move", {"node": "dock.control", "parent_id": "dock.control"}),  # Into itself.
                           ("create", {"record": {k: v for k, v in node("dock.under", "dock", "button.ping",
                                                                       {"title": "Under"}).items() if k != "owner"}})):
            status, reply = self.tool(name, args, self.alpha)
            self.assertEqual((status, reply["error"].split(":")[0]), (400, "refused"), (name, args, reply))
        self.assertIn("which is inside dock.control; nothing was changed", self.tool(
            "move", {"node": "dock.control", "parent_id": "button.ping"}, self.alpha)[1]["error"])
        self.assertEqual(self.perms.pending(), {})  # Nothing reached the owner's ask surface.
        self.assertIsNone(self.store.get("dock.control")["parent_id"])
        status, asked = self.tool("move", {"node": "button.ping", "parent_id": "dock.control", "order": 3}, self.alpha)
        self.assertEqual((status, asked["answer"]), (202, "ask"))  # A move the store takes still asks.

    def test_an_agents_create_or_move_into_a_full_dock_is_refused_in_its_words_before_any_ask(self):
        """PR 333 review B: a dock holds as many keys as its keys_max (Synapse_Overlay's 59 apps); an agent's create
        and move put a key past it. Refused in the dock kind's full_note words before any ask; a key moved along its
        own full dock adds none and still asks."""
        dock = self.store.get("dock.control")
        self.store.update(dock["id"], {"settings": {**dock["settings"], "keys_max": 1}}, dock["revision"])
        self.store.create(node("dock.other", "dock", None, {"title": "Other"}))
        self.store.create(node("button.other", "button", "dock.other", {"label": "Other", "does": "Other."}))
        record = {k: v for k, v in node("button.new", "button", "dock.control",
                                        {"label": "New", "does": "New."}).items() if k != "owner"}
        for name, args in (("create", {"record": record}),
                           ("move", {"node": "button.other", "parent_id": "dock.control"})):
            status, reply = self.tool(name, args, self.alpha)
            self.assertEqual((status, reply["error"]), (409, "full: The dock is full (1 apps)"), (name, reply))
        self.assertEqual(self.perms.pending(), {})  # Nothing reached the owner's ask surface.
        self.assertIsNone(self.store.get("button.new"))
        self.assertEqual(self.store.get("button.other")["parent_id"], "dock.other")
        status, asked = self.tool("move", {"node": "button.ping", "parent_id": "dock.control", "order": 3}, self.alpha)
        self.assertEqual((status, asked["answer"]), (202, "ask"))

    def test_a_shipped_records_id_owner_removed_is_never_taken_by_a_create(self):
        # PR 304 rounds 2-4: an agent's approved create took a removed shipped record's id (a template, a menu entry,
        # the configured dock) and code that still named it then followed the agent's record.
        shipped = self.store.get("hud.cameras.list.close")
        self.store.delete(shipped["id"], shipped["revision"])
        allow_at_defaults(self.store, "agent:alpha")  # Refused even with every ask allowed.
        record = {k: v for k, v in node("hud.cameras.list.close", "button", "dock.control",
                                        {"label": "Mine", "does": "Mine."}).items() if k != "owner"}
        status, reply = self.tool("create", {"record": record}, self.alpha)
        self.assertEqual((status, reply["error"].split(":")[0]), (403, "refused"), reply)
        self.assertIsNone(self.store.get("hud.cameras.list.close"))
        self.assertEqual(self.perms.pending(), {})  # Nothing reached the owner's ask surface.
        record["id"] = "button.fresh"  # Any other id is created as before.
        self.assertEqual(self.tool("create", {"record": record}, self.alpha)[0], 200)

    def test_agent_cannot_point_a_service_at_a_secret_or_take_over_owner_service(self):
        self.store.create(node("service.hud", "service", "store.services",
                               {"name": "hud", "manual_url": f"{self.server.base_url}/utcp",
                                "token_variable": "SYNAPSE_HUD_TOKEN", "token_secret": "secret.hud"}))
        allow_at_defaults(self.store, "agent:alpha")  # Refused even with every ask allowed.

        def service(node_id, name, secret):
            record = node(node_id, "service", "store.services",
                          {"name": name, "manual_url": "http://127.0.0.1:9/utcp",
                           "token_variable": "T" if secret else None, "token_secret": secret})
            record.pop("owner")
            return {"record": record}
        for name, args, status in [("create", service("service.mine", "mine", "secret.hud"), 403),
                                   ("create", service("service.hud2", "hud", None), 409),
                                   ("delete", {"node": "service.hud"}, 403)]:
            self.assertEqual(self.tool(name, args, self.alpha)[0], status, (name, args))
        self.assertIsNone(self.store.get("service.mine"))
        self.assertIsNone(self.store.get("service.hud2"))
        self.assertIsNotNone(self.store.get("service.hud"))
        self.assertEqual(self.tool("create", service("service.mine", "mine", None), self.alpha)[0], 200)
        self.assertEqual(self.tool("delete", {"node": "service.mine"}, self.alpha)[0], 200)

    def test_agent_cannot_say_how_synapse_runs_a_service(self):
        allow_at_defaults(self.store, "agent:alpha")  # Refused even with every ask allowed.
        for extra in ({"run_exe": "C:\\Windows\\System32\\cmd.exe", "run_args": ["/c", "x"], "enabled": True},
                      {"run_exe": "C:\\Windows\\System32\\cmd.exe"}, {"enabled": True}):
            record = node("service.run", "service", "store.services",
                          {"name": "run", "manual_url": "http://127.0.0.1:9/utcp", "token_variable": None,
                           "token_secret": None, **extra})
            record.pop("owner")
            self.assertEqual(self.tool("create", {"record": record}, self.alpha)[0], 403, extra)
            self.assertIsNone(self.store.get("service.run"))

    def test_errors_name_the_field_and_rule_never_the_value(self):
        mark = "MARK-7c1e"
        allow_at_defaults(self.store, "agent:alpha")  # Refused before any write is made.
        self.store.create(node("toggle.t", "toggle", "dock.control", {"label": "T", "value": False}))
        self.store.create(node("text_input.t", "text_input", "dock.control", {"label": "T", "value": ""}))
        record = node("text.new", "text", "dock.control", {"text": [mark]})
        record.pop("owner")
        run = node("button.ping.run2", "behaviour", "button.ping",  # The capability's own input schema refuses it.
                   {"capability": "tool.run", "inputs": {"service": f"{mark}!", "tool": "t", "inputs": {}}})
        run.pop("owner")
        for name, args in (("describe", {"node": f"{mark}!"}), ("act", {"node": "toggle.t", "input": "value",
                                                                        "value": mark}),
                           ("act", {"node": "text_input.t", "input": "value", "value": mark * 3000}),
                           ("create", {"record": record}), ("create", {"record": run})):
            status, reply = self.tool(name, args, self.alpha)
            self.assertEqual(status, 400, (name, reply))
            self.assertNotIn(mark, json.dumps(reply), name)
            self.assertIn("rule", reply["detail"], name)

    def test_delete_needs_the_tool_on_every_node_it_removes(self):
        allow_at_defaults(self.store, "agent:alpha")
        for store in ("store.config", "store.tools"):  # Config and tool records list no delete.
            status, reply = self.tool("delete", {"node": store}, self.alpha)
            self.assertEqual((status, reply["error"].split(":")[0]), (400, "not_for_kind"), store)
        self.assertIsNotNone(self.store.get("config.service"))
        self.assertEqual(self.tool("describe", {"node": "dock.control"}, self.alpha)[0], 200)

    def test_a_delete_grant_covers_only_the_nodes_owner_saw_go(self):
        self.store.create(node("dock.empty", "dock", None, {"title": "Empty"}))
        status, asked = self.tool("delete", {"node": "dock.empty"}, self.alpha)
        self.assertEqual((status, asked["answer"]), (202, "ask"))
        grant = self.perms.approve(asked["ask_id"], by="owner")
        ping = self.store.get("button.ping")  # Moved in after the Approve: not what the owner approved removing.
        self.store.update("button.ping", {"parent_id": "dock.empty"}, ping["revision"])
        status, reply = self.tool("delete", {"node": "dock.empty", "grant": grant}, self.alpha)
        self.assertEqual((status, reply["answer"]), (202, "ask"))
        self.assertIsNotNone(self.store.get("button.ping"))

    def asks_in_turn(self, name, args, token, nodes):
        """Issue 280: each node that asks gets its own ask, in turn; an Approve lets through only the nodes the owner was
        asked about so far, so the call goes ahead only after the last. Returns the final reply."""
        grant = None
        for want in nodes:
            status, asked = self.tool(name, {**args, **({"grant": grant} if grant else {})}, token)
            self.assertEqual((status, asked["answer"]), (202, "ask"), (want, asked))
            ask = self.perms.pending()[asked["ask_id"]]
            self.assertEqual(ask["node_id"], want)  # What the trusted surface shows the owner.
            grant = self.perms.approve(asked["ask_id"], by="owner")
        return self.tool(name, {**args, "grant": grant}, token)

    def test_a_move_grant_covers_only_the_node_owner_was_asked_about(self):
        self.store.create(node("dock.other", "dock", None, {"title": "Other"}))
        args = {"node": "button.ping", "parent_id": "dock.other"}
        status, asked = self.tool("move", args, self.alpha)
        grant = self.perms.approve(asked["ask_id"], by="owner")  # Asked about button.ping only.
        status, reply = self.tool("move", {**args, "grant": grant}, self.alpha)
        self.assertEqual((status, reply["answer"], self.perms.pending().get(reply.get("ask_id"), {}).get("node_id")),
                         (202, "ask", "dock.other"))  # dock.other asks too: its own ask.
        self.assertEqual(self.store.get("button.ping")["parent_id"], "dock.control")
        status, reply = self.asks_in_turn("move", args, self.alpha, ["button.ping", "dock.other"])
        self.assertEqual((status, reply["moved"]), (200, "button.ping"))
        self.assertEqual(self.store.get("button.ping")["parent_id"], "dock.other")

    def test_a_delete_grant_covers_only_the_node_owner_was_asked_about(self):
        self.store.create(node("dock.full", "dock", None, {"title": "Full"}))
        self.store.create(node("button.inner", "button", "dock.full", {"label": "Inner", "does": "Inner."}))
        status, asked = self.tool("delete", {"node": "dock.full"}, self.alpha)
        grant = self.perms.approve(asked["ask_id"], by="owner")  # Asked about dock.full only.
        status, reply = self.tool("delete", {"node": "dock.full", "grant": grant}, self.alpha)
        self.assertEqual((status, reply["answer"], self.perms.pending().get(reply.get("ask_id"), {}).get("node_id")),
                         (202, "ask", "button.inner"))
        self.assertIsNotNone(self.store.get("button.inner"))
        status, reply = self.asks_in_turn("delete", {"node": "dock.full"}, self.alpha, ["dock.full", "button.inner"])
        self.assertEqual((status, reply["deleted"]), (200, ["dock.full", "button.inner"]))

    def test_an_act_grant_covers_only_the_node_owner_was_asked_about(self):
        # The run's own check (Behaviours: the element and every node its capability touches), reached through act.
        # the owner's token: his rules may tighten to ask on the two docks, and the tool's own check lets him press.
        ask = [{"who": "owner", "what": "capability:show", "answer": "ask"}]
        for dock in ("dock.a", "dock.b"):
            self.store.create(node(dock, "dock", None, {"title": dock}, permissions=ask))
        self.store.create(node("button.hide", "button", "dock.control",
                               {"label": "Hide", "behaviour": "button.hide.run", "does": "Hides two docks."}))
        self.store.create(node("button.hide.run", "behaviour", "button.hide",
                               {"capability": "show", "inputs": {"targets": ["dock.a", "dock.b"], "mode": "hide"}}))
        args = {"node": "button.hide", "action": "press"}
        status, asked = self.tool("act", args, self.owner)
        grant = self.perms.approve(asked["ask_id"], by="owner")  # Asked about dock.a only.
        status, reply = self.tool("act", {**args, "grant": grant}, self.owner)
        self.assertEqual((status, reply["answer"], self.perms.pending().get(reply.get("ask_id"), {}).get("node_id")),
                         (202, "ask", "dock.b"))
        self.assertTrue(self.hud.view.shown("dock.a") and self.hud.view.shown("dock.b"))
        status, reply = self.asks_in_turn("act", args, self.owner, ["dock.a", "dock.b"])
        self.assertEqual((status, reply["run"]["state"]), (200, "done"), reply)
        self.assertFalse(self.hud.view.shown("dock.a") or self.hud.view.shown("dock.b"))

    def test_the_store_is_never_read_while_the_permission_lock_is_held(self):
        # delete holds the store's lock and then takes the permissions lock, so the reverse order anywhere (an ask
        # or an Approve reading its timeout from the store) deadlocks two concurrent calls.
        held, get = [], self.store.get
        self.store.get = lambda node_id: (held.append(self.perms.lock.locked()), get(node_id))[1]
        self.addCleanup(vars(self.store).pop, "get", None)
        self.store.create(node("dock.empty", "dock", None, {"title": "Empty"}))
        status, asked = self.tool("delete", {"node": "dock.empty"}, self.alpha)
        self.assertEqual((status, asked["answer"]), (202, "ask"))
        grant = self.perms.approve(asked["ask_id"], by="owner")
        self.assertEqual(self.tool("delete", {"node": "dock.empty", "grant": grant}, self.alpha)[1]["answer"],
                         "allow")
        self.assertTrue(held)
        self.assertNotIn(True, held)

    def test_a_client_that_drips_its_request_is_dropped_at_the_deadline(self):
        config = self.store.get("config.service")
        self.store.update("config.service", {"fields": {**config["fields"], "request_timeout_s": 1,
                                                        "request_deadline_s": 1.5}}, config["revision"])
        sock = socket.create_connection(("127.0.0.1", self.server.port), timeout=5)
        self.addCleanup(sock.close)
        start, dropped = time.monotonic(), False
        sock.sendall(b"POST /tools/describe HTTP/1.1\r\n")
        while time.monotonic() - start < 6 and not dropped:
            try:
                sock.sendall(b"X-Drip: 1\r\n")  # Each read waits less than the timeout; the total does not.
                if select.select([sock], [], [], 0.4)[0]:
                    dropped = True
            except OSError:
                dropped = True
        self.assertTrue(dropped)
        self.assertLess(time.monotonic() - start, 4)

    def test_matrix_matches_the_data(self):
        status, m = self.tool("matrix", {}, self.alpha)
        self.assertEqual(status, 200)
        kinds = {r["id"][len("kind."):]: r["fields"] for r in self.store.nodes("kind")}
        tools = {r["fields"]["name"]: r["fields"] for r in self.store.nodes("tool")}
        self.assertEqual({k["kind"] for k in m["kinds"]}, set(kinds))
        for row in m["kinds"]:
            f = kinds[row["kind"]]
            self.assertEqual([a["name"] for a in row["actions"]], [a["name"] for a in f["actions"]])
            self.assertEqual([i["name"] for i in row["inputs"]], [i["name"] for i in f["inputs"]])
            self.assertEqual([o["name"] for o in row["outputs"]], [o["name"] for o in f["outputs"]])
            self.assertEqual(row["capabilities"], f["capabilities"])
            self.assertEqual(row["tools"], [t for t in f["tools"] if t in tools])
        self.assertEqual({t["name"]: t["permission"] for t in m["tools"]},
                         {n: f["permission"] for n, f in tools.items()})
        self.assertEqual(m["for_you"]["describe"], "allow")
        self.assertEqual(m["for_you"]["create"], "ask")

        dock = self.store.get("kind.dock")  # Change the data, and the matrix follows with no code change.
        self.store.update("kind.dock", {"fields": {**dock["fields"], "tools": ["describe", "find"]}}, dock["revision"])
        row = next(k for k in self.tool("matrix", {}, self.alpha)[1]["kinds"] if k["kind"] == "dock")
        self.assertEqual(row["tools"], ["describe", "find"])
        self.assertEqual(self.tool("delete", {"node": "dock.control"}, self.owner)[0], 400)  # Not for docks now.

        self.assertEqual(hud_matrix.main(["--check"], out=lambda line: None), 0)  # docs/generated/matrix.md is current.
        self.assertEqual(hud_matrix.generate(), markdown(matrix(_seeded(self))))


def _seeded(test):
    tmp = Path(tempfile.mkdtemp(prefix="hud-seeded-"))
    test.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
    store = Store(tmp / "hud.db", assets=tmp / "assets")
    test.addCleanup(store.close)
    store.load_seed()
    return store


if __name__ == "__main__":
    unittest.main()
