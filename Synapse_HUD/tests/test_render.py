"""IMP-0011 render tool (ARC-0012, REQ-0015): what a render draws (subjects, states and themes as tiles from the same
models the live window draws, without changing the theme in use), and the tool records render, render_save,
render_label and render_comment answered for the calling agent under its permissions. The WebView2 capture is a
separate hidden process (core/capture.py), the one boundary substituted here; TST-0009 runs it for real in a Windows VM
(tests/visual/render_tool_vm.py). Temp databases, real HTTP on a free loopback port."""
import http.client
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from synapse_hud.core import drawing
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import Permissions
from synapse_hud.core.programs import System
from synapse_hud.core.renders import Renders
from synapse_hud.core.services import Services
from synapse_hud.core.store import Store
from synapse_hud.service import build, tokens
from synapse_hud.service.server import ToolServer
from synapse_hud.service.tools import Tools

PNG = b"\x89PNG\r\n\x1a\n"


class FakeCapture:
    """What capture.py answers, made from the job: each tile at a box, each drawn node inside it."""

    def __init__(self):
        self.jobs = []

    def __call__(self, job, timeout_s):
        self.jobs.append(job)
        if job["mode"] == "compare":
            return {"png": PNG + b"compare", "width": 40, "height": 20, "report": {"changes": [[1, 2, 3, 4]]}}
        if job["mode"] == "saved":
            return {"png": PNG + b"saved", "width": 40, "height": 20, "report": {}}
        tiles = []
        for i, t in enumerate(job["sheet"]["tiles"]):
            nodes = {nid: [10, i * 100 + 10, 34, 34] for f in t["frames"] for nid in f["model"]["nodes"]}
            tiles.append({"caption": t["caption"], "box": [0, i * 100, 400, 90], "nodes": nodes, "problems": []})
        png = PNG + json.dumps([t["caption"] for t in tiles]).encode()  # One image per sheet, as a capture makes.
        return {"png": png, "width": 400, "height": 100 * len(tiles),
                "report": {"tiles": tiles, "problems": []}}


class RenderTests(unittest.TestCase):
    def setUp(self):
        tmp = Path(tempfile.mkdtemp(prefix="hud-render-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        self.perms = perms = Permissions(self.store)
        self.services = Services(self.store)
        self.addCleanup(self.services.close)
        hud = Behaviours(self.store, perms, framework_registry(System(), self.services))
        self.capture = FakeCapture()
        self.text = [110]  # Windows' text size the renders read (110% as on the owner's PC).
        self.renders = Renders(self.store, hud, capture=self.capture, text_scale=lambda: self.text[0])
        self.server = ToolServer(self.store, Tools(self.store, perms, hud, renders=self.renders), port=0).start()
        self.addCleanup(self.server.close)
        self.alpha = tokens.issue(self.store, "alpha", "agent")
        self.beta = tokens.issue(self.store, "beta", "agent")

    def tool(self, name, args, token):
        conn = http.client.HTTPConnection("127.0.0.1", self.server.port, timeout=30)
        self.addCleanup(conn.close)
        conn.request("POST", f"/tools/{name}", body=json.dumps(args).encode(),
                     headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        reply = conn.getresponse()
        return reply.status, json.loads(reply.read())

    def test_an_asset_sheet_is_states_by_themes_drawn_from_the_live_models_without_changing_the_theme(self):
        themes = self.store.get("store.themes")
        job, subject = self.renders.plan({"nodes": ["hud.control"], "states": ["normal", "edit", "hover"],
                                          "themes": ["*"], "layers": ["ids", "bounds", "sources", "wiring"]})
        every = self.store.nodes("theme")
        self.assertEqual(len(job["sheet"]["tiles"]), 3 * len(every))
        self.assertEqual(len(every), 21)
        self.assertEqual(self.store.get("store.themes")["revision"], themes["revision"])  # Nothing written.
        normal, edit, hover = job["sheet"]["tiles"][:3]
        self.assertEqual([t["caption"]["state"] for t in (normal, edit, hover)], ["normal", "edit", "hover"])
        first = sorted(every, key=lambda t: t["label"].lower())[0]
        live = drawing.model(self.store, "hud.control", {**normal["frames"][0]["model"]["view"], "text_scale": 110},
                             first["id"])
        self.assertEqual(normal["frames"][0]["model"], live)  # The live window's model, not a lookalike.
        self.assertTrue(edit["frames"][0]["model"]["view"]["edit"])
        buttons = self.store.children("hud.control")
        self.assertEqual(set(hover["frames"][0]["model"]["view"]["force"]),
                         {b["id"] for b in buttons if b["kind"] == "button"})
        self.assertEqual(normal["sources"]["hud.control"]["own"][0].split(".")[0], "placement")
        self.assertTrue(any(w["from"] == "hud.control.theme" and w["capability"] == "open"
                            for w in normal["wiring"]))
        self.assertEqual(subject["themes"][0], first["id"])
        # One element: only its branch of its dock is drawn; a button state from the button's own states.
        job, _ = self.renders.plan({"nodes": ["hud.notifications.voice"], "states": ["on"]})
        model = job["sheet"]["tiles"][0]["frames"][0]["model"]
        self.assertEqual(model["root"], "hud.notifications")
        self.assertEqual(model["nodes"]["hud.notifications"]["children"], ["hud.notifications.voice"])
        self.assertEqual(model["view"]["states"], {"hud.notifications.voice": "on"})

    def test_a_render_draws_text_at_windows_text_size_as_the_live_docks_do(self):
        """PR 292 review: the live docks' text follows Windows' text size (110% on the owner's PC) and renders drew it at
        100%, so a render no longer showed what he sees. A render reads Windows' text size as the host does, for a
        dock, an element, the scene and an icon tile."""
        def sizes():
            job, _ = self.renders.plan({"nodes": ["hud.control", "hud.notifications.voice", "icon.bell"], "scene": True})
            return {f["model"]["vars"]["--m-text"] for t in job["sheet"]["tiles"] for f in t["frames"]}
        self.assertEqual(sizes(), {"17.6px"})  # 16 px at 110%.
        self.text[0] = 125
        self.assertEqual(sizes(), {"20px"})

    def test_render_save_label_comment_and_compare_for_the_calling_agent(self):
        status, made = self.tool("render", {"nodes": ["hud.control"], "states": ["normal", "menu"],
                                            "themes": ["theme.midnight", "theme.daylight"],
                                            "layers": ["ids", "bounds", "problems"]}, self.alpha)
        self.assertEqual(status, 200, made)
        self.assertEqual(len(made["tiles"]), 4)
        self.assertTrue(Path(made["image"]["path"]).is_file())
        self.assertEqual(self.capture.jobs[-1]["sheet"]["tiles"][1]["frames"][0]["model"]["view"]["menu"],
                         "hud.control")
        # Only the agent that made it saves it.
        status, body = self.tool("render_save", {"render": made["render"]}, self.beta)
        self.assertEqual(status, 404, body)
        status, saved = self.tool("render_save", {"render": made["render"], "labels": ["before"],
                                                  "label": "Control dock"}, self.alpha)
        self.assertEqual(status, 200, saved)
        rec = self.store.get(made["render"])
        self.assertEqual((rec["parent_id"], rec["owner"], rec["fields"]["labels"]),
                         ("store.renders", "agent:alpha", ["before"]))
        image = self.store.get(rec["fields"]["image"])
        self.assertEqual(image["fields"]["source"]["file"], made["image"]["file"])
        self.assertEqual(rec["fields"]["subject"]["themes"], ["theme.midnight", "theme.daylight"])
        # Labels: anyone allowed adds one; only the owner removes one.
        status, body = self.tool("render_label", {"render": rec["id"], "add": ["dock v2"]}, self.beta)
        self.assertEqual((status, body["labels"]), (200, ["before", "dock v2"]))
        status, body = self.tool("render_label", {"render": rec["id"], "remove": ["before"]}, self.beta)
        self.assertEqual((status, body["error"].split(":")[0]), (403, "owner_only"))
        # A comment pinned to a button drawn in the render; one pinned to an element it does not hold is refused.
        status, body = self.tool("render_comment", {"render": rec["id"], "text": "Theme icon reads small here.",
                                                    "pin": {"node": "hud.control.theme", "tile": 1}}, self.beta)
        self.assertEqual(status, 200, body)
        comment = self.store.get(body["comment"])
        self.assertEqual((comment["parent_id"], comment["owner"], comment["fields"]["pin"]),
                         (rec["id"], "agent:beta", {"node": "hud.control.theme", "tile": 1}))
        status, body = self.tool("render_comment", {"render": rec["id"], "text": "x",
                                                    "pin": {"node": "hud.programs.t3code"}}, self.beta)
        self.assertEqual(status, 400, body)
        # Before and after against the saved render, then shown with its labels and comments.
        status, after = self.tool("render", {"nodes": ["hud.control"], "compare": rec["id"]}, self.alpha)
        self.assertEqual((status, after["changes"]), (200, [[1, 2, 3, 4]]), after)
        self.assertTrue(self.capture.jobs[-1]["compare"]["before"]["src"].startswith("data:image/png;base64,"))
        status, shown = self.tool("render", {"saved": rec["id"]}, self.beta)
        self.assertEqual(status, 200, shown)
        saved_job = self.capture.jobs[-1]["saved"]
        self.assertEqual(saved_job["labels"], ["before", "dock v2"])
        self.assertEqual(saved_job["comments"][0]["pin"], {"box": [10, 110, 34, 34]})

    def test_a_render_is_refused_where_the_agent_may_not_render(self):
        dock = self.store.get("hud.programs")
        self.store.update("hud.programs", {"permissions": [{"who": "agent:beta", "what": "tool:render",
                                                            "answer": "deny"}]}, dock["revision"])
        status, body = self.tool("render", {"scene": True}, self.beta)
        self.assertEqual((status, body["error"].split(":")[0]), (403, "denied"), body)
        status, body = self.tool("render", {"nodes": ["tool.describe"]}, self.alpha)
        self.assertEqual((status, body["error"].split(":")[0]), (400, "not_for_kind"), body)
        self.assertEqual(len(self.capture.jobs), 0)

    def test_a_render_checks_every_node_it_draws_and_a_pin_the_commenter_may_not_see(self):
        # Review A (IMP-0011): a deny on one key of a dock was skipped when the dock was drawn whole.
        key = self.store.get("hud.control.theme")
        self.store.update(key["id"], {"permissions": [{"who": "agent:beta", "what": "*", "answer": "deny"}]},
                          key["revision"])
        status, body = self.tool("render", {"nodes": ["hud.control"]}, self.beta)
        self.assertEqual((status, body["error"].split(":")[0]), (403, "denied"), body)
        self.assertEqual(len(self.capture.jobs), 0)
        # alpha may draw it; beta may not pin a comment to the key it is refused.
        status, made = self.tool("render", {"nodes": ["hud.control"]}, self.alpha)
        self.assertEqual(status, 200, made)
        status, saved = self.tool("render_save", {"render": made["render"]}, self.alpha)
        self.assertEqual(status, 200, saved)
        status, body = self.tool("render_comment", {"render": made["render"], "text": "x",
                                                    "pin": {"node": "hud.control.theme"}}, self.beta)
        self.assertEqual((status, body["error"].split(":")[0]), (403, "denied"), body)
        self.assertEqual([c for c in self.store.children(made["render"]) if c["kind"] == "comment"], [])

    def ask_on(self, node_id, tool):
        rec = self.store.get(node_id)
        self.store.update(node_id, {"permissions": [{"who": "agent:alpha", "what": tool, "answer": "ask"}]},
                          rec["revision"])

    def asks_in_turn(self, name, args, nodes):
        """Issue 280: each asking node its own ask, in turn; returns the reply to the call with the last grant."""
        grant, seen = None, []
        for _ in nodes:
            status, asked = self.tool(name, {**args, **({"grant": grant} if grant else {})}, self.alpha)
            self.assertEqual((status, asked["answer"]), (202, "ask"), asked)
            seen.append(self.perms.pending()[asked["ask_id"]]["node_id"])  # What the trusted surface shows.
            grant = self.perms.approve(asked["ask_id"], by="owner")
        self.assertEqual(sorted(seen), sorted(nodes))
        return self.tool(name, {**args, "grant": grant}, self.alpha)

    def test_a_render_grant_covers_only_the_node_owner_was_asked_about(self):
        keys = [k["id"] for k in self.store.children("hud.control") if k["kind"] == "button"][:2]
        for key in keys:
            self.ask_on(key, "tool:render")
        status, asked = self.tool("render", {"nodes": ["hud.control"]}, self.alpha)
        first = self.perms.pending()[asked["ask_id"]]["node_id"]
        grant = self.perms.approve(asked["ask_id"], by="owner")  # Asked about one key only.
        status, reply = self.tool("render", {"nodes": ["hud.control"], "grant": grant}, self.alpha)
        self.assertEqual((status, reply["answer"]), (202, "ask"), reply)
        self.assertEqual(self.perms.pending().get(reply.get("ask_id"), {}).get("node_id"), (set(keys) - {first}).pop())
        self.assertEqual(len(self.capture.jobs), 0)
        status, made = self.asks_in_turn("render", {"nodes": ["hud.control"]}, keys)
        self.assertEqual(status, 200, made)
        self.assertEqual(len(self.capture.jobs), 1)

    def test_a_render_comment_grant_covers_only_the_node_owner_was_asked_about(self):
        status, made = self.tool("render", {"nodes": ["hud.control"]}, self.alpha)
        self.assertEqual(self.tool("render_save", {"render": made["render"]}, self.alpha)[0], 200)
        for node_id in (made["render"], "hud.control.theme"):
            self.ask_on(node_id, "tool:render_comment")
        args = {"render": made["render"], "text": "x", "pin": {"node": "hud.control.theme"}}
        status, asked = self.tool("render_comment", args, self.alpha)
        self.assertEqual(self.perms.pending()[asked["ask_id"]]["node_id"], made["render"])
        grant = self.perms.approve(asked["ask_id"], by="owner")  # Asked about the saved render only.
        status, reply = self.tool("render_comment", {**args, "grant": grant}, self.alpha)
        self.assertEqual((status, reply["answer"], self.perms.pending().get(reply.get("ask_id"), {}).get("node_id")),
                         (202, "ask", "hud.control.theme"))
        self.assertEqual([c for c in self.store.children(made["render"]) if c["kind"] == "comment"], [])
        status, body = self.asks_in_turn("render_comment", args, [made["render"], "hud.control.theme"])
        self.assertEqual(status, 200, body)

    def test_an_open_menu_and_a_saved_render_are_checked_for_the_caller_too(self):
        # Review B (IMP-0011): an open menu draws entries held by the default menu record, not by the dock, and a saved
        # render shows whatever its maker could see; neither was checked for the caller.
        status, made = self.tool("render", {"nodes": ["hud.control"]}, self.alpha)
        self.assertEqual(status, 200, made)
        status, saved = self.tool("render_save", {"render": made["render"]}, self.alpha)
        self.assertEqual(status, 200, saved)
        for node_id in ("menu.dock.opacity", "hud.control.theme"):
            node = self.store.get(node_id)
            self.store.update(node_id, {"permissions": [{"who": "agent:beta", "what": "*", "answer": "deny"}]},
                              node["revision"])
        jobs = len(self.capture.jobs)
        status, body = self.tool("render", {"nodes": ["hud.notifications"], "states": ["menu"]}, self.beta)
        self.assertEqual((status, body["error"]), (403, "denied: agent:beta may not tool:render on menu.dock.opacity "
                                                       "(refused at menu.dock.opacity)"), body)
        for args in ({"saved": made["render"]}, {"nodes": ["hud.notifications"], "compare": made["render"]}):
            status, body = self.tool("render", args, self.beta)
            self.assertEqual((status, body["error"].split(":")[0]), (403, "denied"), body)
        self.assertEqual(len(self.capture.jobs), jobs)
        status, body = self.tool("render", {"nodes": ["hud.notifications"]}, self.beta)  # No menu open: drawn.
        self.assertEqual(status, 200, body)

    def test_a_saved_render_image_drawn_as_an_icon_is_checked_as_the_render_is(self):
        # Review A round 2 (IMP-0011): a saved render's image asset, rendered alone or with its store, showed what the
        # render drew without checking those nodes for the caller.
        status, made = self.tool("render", {"nodes": ["hud.control"]}, self.alpha)
        self.assertEqual(status, 200, made)
        status, saved = self.tool("render_save", {"render": made["render"]}, self.alpha)
        self.assertEqual(status, 200, saved)
        key = self.store.get("hud.control.theme")
        self.store.update(key["id"], {"permissions": [{"who": "agent:beta", "what": "*", "answer": "deny"}]},
                          key["revision"])
        jobs = len(self.capture.jobs)
        status, body = self.tool("render", {"nodes": [saved["image"]]}, self.beta)
        self.assertEqual((status, body["error"].split(":")[0]), (403, "denied"), body)
        self.assertEqual(len(self.capture.jobs), jobs)

    def test_a_saved_render_is_hidden_from_an_agent_that_cannot_see_what_it_shows(self):
        # Review A round 2 (IMP-0011, L10): describe and find gave a saved render's tiles, subject and title, which
        # name the nodes it drew, to an agent that cannot see those nodes.
        status, made = self.tool("render", {"nodes": ["icon.bell"]}, self.alpha)
        self.assertEqual(status, 200, made)
        status, saved = self.tool("render_save", {"render": made["render"]}, self.alpha)
        self.assertEqual(status, 200, saved)
        status, body = self.tool("find", {"text": "icon.bell"}, self.beta)
        self.assertIn(made["render"], [n["id"] for n in body["found"]], body)
        assets = self.store.get("store.assets")
        self.store.update(assets["id"], {"fields": {**assets["fields"], "sealed": True}}, assets["revision"])
        for node_id in (made["render"], saved["image"]):
            status, body = self.tool("describe", {"node": node_id}, self.beta)
            self.assertEqual(status, 404, body)
            self.assertNotIn("icon.bell", json.dumps(body))
        status, body = self.tool("find", {"text": "icon.bell"}, self.beta)
        self.assertEqual((status, body["found"]), (200, []), body)

    def test_a_comment_under_a_hidden_saved_render_is_hidden_with_it(self):
        # Review B round 2 (IMP-0011): a comment under a hidden render was still found and described, its pin and the
        # render's title in "where" naming the node the render drew.
        status, made = self.tool("render", {"nodes": ["icon.bell"]}, self.alpha)
        self.assertEqual(status, 200, made)
        status, saved = self.tool("render_save", {"render": made["render"]}, self.alpha)
        self.assertEqual(status, 200, saved)
        status, note = self.tool("render_comment", {"render": made["render"], "text": "Off by a pixel.",
                                                    "pin": {"node": "icon.bell"}}, self.alpha)
        self.assertEqual(status, 200, note)
        assets = self.store.get("store.assets")
        self.store.update(assets["id"], {"fields": {**assets["fields"], "sealed": True}}, assets["revision"])
        status, body = self.tool("find", {"kind": "comment"}, self.beta)
        self.assertEqual((status, body["found"]), (200, []), body)
        status, body = self.tool("describe", {"node": note["comment"]}, self.beta)
        self.assertEqual(status, 404, body)
        self.assertNotIn("icon.bell", json.dumps(body))

    def test_a_service_start_deletes_the_images_of_renders_never_saved(self):
        # Review B (IMP-0011): unsaved renders are kept in memory only, so their images stayed on disk after a restart.
        made = []
        for states in (["normal"], ["hover"]):
            status, body = self.tool("render", {"nodes": ["hud.control"], "states": states}, self.alpha)
            self.assertEqual(status, 200, body)
            made.append(body)
        status, body = self.tool("render_save", {"render": made[0]["render"]}, self.alpha)
        self.assertEqual(status, 200, body)
        store, services, server, _parts = build(self.store.path.parent, port=0)  # The service starting on this runtime.
        server.close(), services.close(), store.close()
        self.assertTrue(Path(made[0]["image"]["path"]).is_file())
        self.assertFalse(Path(made[1]["image"]["path"]).exists())

    def test_render_limits_are_data_and_unsaved_images_do_not_pile_up(self):
        # Review A (IMP-0011): any agent could ask for unbounded tiles or monitor pixels, and every unsaved image
        # stayed on disk for good.
        style = self.store.get("style.render")
        options = {**style["fields"]["options"], "limits": {"tiles": 4, "pixels": 4_000_000, "unsaved": 2}}
        self.store.update(style["id"], {"fields": {**style["fields"], "options": options}}, style["revision"])
        status, body = self.tool("render", {"nodes": ["hud.control"], "themes": ["*"]}, self.alpha)
        self.assertEqual((status, body["error"].split(":")[0]), (400, "refused"), body)
        status, body = self.tool("render", {"scene": True, "monitor": {"width": 3840, "height": 2160}}, self.alpha)
        self.assertEqual((status, body["error"].split(":")[0]), (400, "refused"), body)
        self.assertEqual(len(self.capture.jobs), 0)
        made = []
        for states in (["normal"], ["hover"], ["edit"]):
            status, body = self.tool("render", {"nodes": ["hud.control"], "states": states}, self.alpha)
            self.assertEqual(status, 200, body)
            made.append(body)
        self.assertFalse(Path(made[0]["image"]["path"]).exists())  # The oldest unsaved image is gone...
        status, body = self.tool("render_save", {"render": made[0]["render"]}, self.alpha)
        self.assertEqual(status, 404, body)  # ...and can no longer be saved.
        self.assertTrue(Path(made[2]["image"]["path"]).is_file())
        status, body = self.tool("render_save", {"render": made[1]["render"]}, self.alpha)
        self.assertEqual(status, 200, body)


if __name__ == "__main__":
    unittest.main()
