"""The bell, the attention panel and Mute (REQ-0017, REQ-0018, REQ-0019; docs/reference/overlay-buttons/bell.md and
mute-the-voice.md): attention items through the tools, each agent reaching only its own; the owner's real click in the
panel answering, dismissing and showing; the bell's count, ring and chime; the Notifications dock coming back while
something needs him and its timers; Mute flipping Speak; an answer line reaching the poster's thread once; an agent's
attention_show moving the bell or opening the panel on its item, behind the agents_call switch. The windows
themselves are proven in the Windows VM (docs/evidence/bell-mute/), never on the owner's PC."""
import base64
import http.client
import json
import re
import shutil
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from synapse_hud.core.answers import Answers
from synapse_hud.core.attention import Attention, bell_off, bell_placement, quiet
from synapse_hud.core.attention_pages import POLICY, AttentionPages
from synapse_hud.core.behaviours import Behaviours
from synapse_hud.core.capabilities import framework_registry
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.settings import Registry
from synapse_hud.core.store import Store
from synapse_hud.service import tokens
from synapse_hud.service.providers import Providers
from synapse_hud.service.server import ToolServer
from synapse_hud.service.tools import Refused, Tools

LIST, PANEL, BELL, VOICE = "hud.attention.list", "hud.attention", "hud.notifications.bell", "hud.notifications.voice"
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\0" * 16).decode("ascii")
NOON = 1_800_000_000.0  # A fixed wall clock.


class Base(unittest.TestCase):
    def setUp(self):
        from synapse_hud.host import win32
        from synapse_hud.host.host import Host
        tmp = Path(tempfile.mkdtemp(prefix="hud-attention-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        self.store = Store(tmp / "hud.db", assets=tmp / "assets")
        self.addCleanup(self.store.close)
        self.store.load_seed()
        t3 = self.store.get("provider.t3")  # The fake host command below stands in for T3's own program.
        self.store.update(t3["id"], {"fields": {**t3["fields"], "command": {"env": None, "argv": ["t3"]}}},
                          t3["revision"])
        self.wall = [NOON]
        self.now = [100.0]
        self.perms = Permissions(self.store)
        self.behaviours = Behaviours(self.store, self.perms, framework_registry())
        self.attention = Attention(self.store, clock=lambda: self.wall[0])
        self.sent = []  # (argv, stdin) of each host command the providers ran.

        def run(argv, stdin, timeout):
            self.sent.append((list(argv[1:]), stdin))
            if argv[1:3] == ["thread", "show"]:
                return 0, json.dumps({"thread": {"threadId": argv[-1], "title": "Bell work", "activeRunId": None},
                                      "messages": []}), ""
            return 0, "", ""
        self.providers = Providers(self.store, self.perms, run=run, environ={})
        self.attention.listeners.append(self.providers.item_answered)
        self.providers.outcomes.append(lambda key, outcome, why: key.startswith("item-") and self.attention.delivered(
            key[len("item-"):], outcome, why))
        self.tools = Tools(self.store, self.perms, self.behaviours, Answers(self.perms), attention=self.attention,
                           providers=self.providers)
        self.host = Host(self.store, self.perms, self.behaviours, Answers(self.perms), clock=lambda: self.now[0],
                         attention=self.attention, wall=lambda: self.wall[0])
        self.host.clicks = win32.Clicks(clock=lambda: self.now[0], ticks=lambda: round(self.now[0] * 1000))
        patches = [mock.patch(f"synapse_hud.host.host.win32.{t}", side_effect=v)
                   for t, v in (("rect", lambda hwnd: [400, 200, 600, 500]), ("scale", lambda hwnd: 1.0),
                                ("root", lambda hwnd: hwnd), ("animations_on", lambda: True))]
        patches.append(mock.patch("synapse_hud.host.host.CATCH_UP_S", 0))
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.window = SimpleNamespace(hwnd=1, press=None, mark=None, turns=threading.Condition(), turn=0, ask=False,
                                      node_id=PANEL, frame=None, model=None, shown_n=0, visible=True, seq=1)

    def post(self, caller="agent:alpha", **args):
        return self.tools.call(caller, "attention_post", args)

    def look(self, **values):
        node = self.store.get("store.settings")
        self.store.update(node["id"], {"settings": {**node["settings"], **values}}, node["revision"])

    def press(self, message, real=True):
        """the owner's real click (raw press and release where the page got it) on what the panel drew."""
        self.window.model = self.host.model_for(self.window)
        self.now[0] += 5
        self.host.clicks.record(not real, 500, 250, ["down"], hit=1)
        self.host.on_message(self.window, {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50})
        self.now[0] += 0.1
        self.host.clicks.record(not real, 500, 250, ["up"])
        self.now[0] += 0.1
        self.host.on_message(self.window, {"type": "press", "node": LIST, "pointer": True, "x": 100, "y": 50,
                                           **message})

    def panel(self):
        return self.host.current_view()["values"][LIST]


class AgentTools(Base):
    def test_post_get_list_withdraw_reach_only_the_callers_own_items(self):
        ask = self.post(kind="ask", title="Which branch first?", choices=["a", "b"], allow_text=True)
        self.assertEqual(ask["status"], "open")
        self.assertEqual(self.post(kind="notify", title="Build done", urgency="fyi")["status"], "open")
        review = self.post(kind="review", title="Look at this", media=[{"type": "image/png", "data": PNG}])
        got = self.tools.call("agent:alpha", "attention_get", {"id": ask["id"]})
        self.assertEqual((got["kind"], got["from"], got["urgency"], got["choices"]), ("ask", "alpha", "needs_you",
                                                                                     ["a", "b"]))
        self.assertNotIn("token_sha256", json.dumps(got))
        item = self.store.get("attention." + review["id"])
        self.assertEqual(item["owner"], "agent:alpha")
        self.assertEqual(len(self.store.children(item["id"])), 1)  # Its image, an asset under it.
        with self.assertRaises(Refused):  # Another agent never reaches it.
            self.tools.call("agent:beta", "attention_get", {"id": ask["id"]})
        self.assertEqual(self.tools.call("agent:beta", "attention_list", {})["items"], [])
        self.assertEqual(len(self.tools.call("agent:alpha", "attention_list", {})["items"]), 3)
        with self.assertRaises(Refused):
            self.tools.call("agent:beta", "attention_withdraw", {"id": ask["id"]})
        self.assertEqual(self.tools.call("agent:alpha", "attention_withdraw", {"id": ask["id"]})["status"],
                         "withdrawn")
        self.assertEqual([i["status"] for i in self.tools.call("agent:alpha", "attention_list",
                                                               {"status": "withdrawn"})["items"]], ["withdrawn"])
        # Agents cannot see or change the store directly: it is sealed and its kind has no generic tools.
        with self.assertRaises(Refused):
            self.tools.call("agent:alpha", "describe", {"node": item["id"]})
        self.assertEqual(self.tools.call("agent:alpha", "find", {"kind": "attention_item"})["found"], [])

    def test_posts_are_checked_against_the_schema_and_limits(self):
        for args in ({"kind": "notify", "title": "x", "choices": ["a"]},  # A notify takes no choices.
                     {"kind": "ask", "title": "x"},  # An ask needs its choices.
                     {"kind": "review", "title": "x"},  # A review needs its media.
                     {"kind": "notify", "title": " padded"},
                     {"kind": "notify", "title": "x", "grant_for": {"tool": "t", "inputs_sha256": "0" * 64}}):
            with self.assertRaises(Refused, msg=args) as e:
                self.post(**args)
            self.assertEqual(e.exception.code, "bad_args")
        with self.assertRaises(Refused) as e:  # Not a PNG.
            self.post(kind="review", title="x", media=[{"type": "image/png", "data": base64.b64encode(b"GIF89a....")
                                                        .decode()}])
        self.assertIn("the data is not image/png", e.exception.detail)
        for when, why in (("2020-01-01T00:00:00Z", "already past"), ("2030-01-01T00:00:00Z", "more than 30 days")):
            with self.assertRaises(Refused) as e:
                self.post(kind="notify", title="x", expires_at=when)
            self.assertIn(why, e.exception.detail)
        self.look(default_expiry=2)
        got = self.post(kind="notify", title="x")
        item = self.store.get("attention." + got["id"])
        self.assertEqual(item["fields"]["expires_at"], NOON + 2 * 3600)  # the owner's default expiry.

    def test_expiry_and_closing_fyis(self):
        ask = self.post(kind="ask", title="x", choices=["a"], expires_at="2027-01-15T08:00:10Z")
        fyi = self.post(kind="notify", title="fyi", urgency="fyi")
        self.wall[0] += 61  # Past Close FYIs after (60 s by default) and past the ask's expiry.
        self.attention.sweep()
        self.assertEqual(self.tools.call("agent:alpha", "attention_get", {"id": ask["id"]})["status"], "expired")
        got = self.tools.call("agent:alpha", "attention_get", {"id": fyi["id"]})
        self.assertEqual((got["status"], got["answer"]["surface"]), ("answered", "auto"))


class Panel(Base):
    def test_the_bell_opens_and_shuts_the_panel_and_a_real_click_answers(self):
        self.assertEqual(self.behaviours.run(OWNER, BELL)["state"], "done")
        self.assertTrue(self.behaviours.view.is_open(PANEL))
        self.assertIn(PANEL, self.host.wanted())
        self.behaviours.run(OWNER, BELL)
        self.assertFalse(self.behaviours.view.is_open(PANEL))

        ask = self.post(kind="ask", title="Which branch first?", choices=["main", "dev"])
        self.post(kind="notify", title="Build done", urgency="urgent")
        listed = self.panel()
        self.assertEqual((listed["mode"], listed["sub"]), ("list", "2 open"))
        self.assertEqual([r["title"] for g in listed["groups"] for r in g["rows"]], ["Build done",
                                                                                    "Which branch first?"])
        self.assertEqual(listed["groups"][0]["label"], "From alpha")
        self.press({"act": "show", "item": ask["id"]}, real=False)  # Another program's made-up click: nothing.
        self.assertEqual(self.panel()["mode"], "list")
        self.press({"act": "show", "item": ask["id"]})
        detail = self.panel()
        self.assertEqual(detail["mode"], "detail")
        self.assertEqual([a["label"] for a in detail["item"]["acts"]], ["main", "dev"])
        self.assertEqual(detail["item"]["where"], "alpha reads your answer itself.")
        self.press({"act": "answer", "item": ask["id"], "n": 1, "label": "main"})  # Not the answer drawn at 1.
        self.assertEqual(self.attention.item(ask["id"])["fields"]["status"], "open")
        self.press({"act": "answer", "item": ask["id"], "n": 0, "label": "main", "comment": "why"})
        self.assertEqual(self.panel()["notice"], "this ask takes no comment")
        self.press({"act": "answer", "item": ask["id"], "n": 1, "label": "dev"})
        got = self.tools.call("agent:alpha", "attention_get", {"id": ask["id"]})
        self.assertEqual((got["status"], got["answer"]["choice"], got["answer"]["surface"]),
                         ("answered", "dev", "panel"))
        self.assertEqual(self.panel()["mode"], "list")
        self.host.update_bell()  # As each sync does.
        self.assertEqual(self.host.current_view()["values"][BELL], 1)  # The count falls.

    def test_reject_needs_a_comment_and_a_notify_is_dismissed(self):
        review = self.post(kind="review", title="Mock", media=[{"type": "image/png", "data": PNG}])
        note = self.post(kind="notify", title="Done")
        self.press({"act": "show", "item": review["id"]})
        item = self.panel()["item"]
        self.assertEqual(item["comment"]["label"], "Comment (needed to reject)")
        self.assertTrue(item["media"][0]["src"].startswith("data:image/png;base64,"))
        self.press({"act": "answer", "item": review["id"], "n": 1, "label": "Reject"})
        self.assertEqual(self.panel()["notice"], "Say why in the comment box to reject.")
        self.assertEqual(self.panel()["mode"], "detail")  # Still on the item.
        self.press({"act": "answer", "item": review["id"], "n": 1, "label": "Reject", "comment": "Too dark"})
        got = self.attention.view(self.attention.item(review["id"]))
        self.assertEqual((got["answer"]["choice"], got["answer"]["text"]), ("Reject", "Too dark"))
        self.press({"act": "show", "item": note["id"]})
        self.assertEqual(self.panel()["item"]["acts"], [{"act": "dismiss", "n": 0, "label": "Dismiss"}])
        self.press({"act": "dismiss", "item": note["id"], "n": 0, "label": "Dismiss"})
        self.assertEqual(self.attention.item(note["id"])["fields"]["answer"]["choice"], "dismissed")
        self.assertEqual(self.panel()["empty"], "No open items.")

    def test_a_mock_is_its_own_sandboxed_page_whose_policy_lets_its_style_apply_and_nothing_else(self):
        """the owner's call (2026-11-16, option 2): an HTML mock is not written into the dock page (whose policy blocks its
        styles); it is its own page on the tool server, sent with its own policy and framed with an empty sandbox, as
        Synapse_Overlay's mocks show. A mock with a style, a script and a remote image: the style applies, the script
        and the image do not. The dock page's own policy gains frame-src for 127.0.0.1 and nothing else. The address
        dies when the item closes, and a wrong key, host or origin is refused. (The browser itself: the VM proof.)"""
        server = ToolServer(self.store, self.tools, port=0)
        server.mocks = AttentionPages(self.attention, server.port)
        self.attention.port = server.port
        server.start()
        self.addCleanup(server.close)
        html = (b'<style>h1{color:#b3261e}</style><h1 style="margin:4px">Sign in</h1>'
                b'<script>document.title="ran"</script><img src="https://example.com/x.png">')
        review = self.post(kind="review", title="Sign-in mock",
                           media=[{"type": "text/html", "data": base64.b64encode(html).decode("ascii")}])
        self.press({"act": "show", "item": review["id"]})
        drawn = self.panel()["item"]["media"]
        self.assertEqual([m["type"] for m in drawn], ["mock"])
        self.assertNotIn("html", drawn[0])  # The dock page gets the mock's address, never its markup.
        src = drawn[0]["src"]
        self.assertRegex(src, r"^http://127\.0\.0\.1:\d+/attention/mock\?i=[0-9a-f]{16}&m=0&k=[0-9a-f]{64}$")
        path = src.split(str(server.port), 1)[1]

        def get(p, **headers):
            conn = http.client.HTTPConnection("127.0.0.1", server.port, timeout=10)
            self.addCleanup(conn.close)
            conn.request("GET", p, headers=headers)
            reply = conn.getresponse()
            return reply.status, reply.getheader("Content-Security-Policy"), reply.read()

        status, policy, body = get(path)
        self.assertEqual((status, body), (200, html))  # The mock as the agent sent it.
        rules = {d.split()[0]: d.split()[1:] for d in (x.strip() for x in policy.split(";")) if d}
        self.assertEqual(policy, POLICY)
        self.assertEqual(rules["default-src"], ["'none'"])  # Scripts (no script-src) and every fetch: none.
        self.assertNotIn("script-src", rules)
        self.assertEqual(rules["style-src"], ["'unsafe-inline'"])  # Its <style> and style= apply.
        self.assertEqual(rules["img-src"], ["data:"])  # The remote image does not load.
        self.assertEqual((rules["base-uri"], rules["form-action"], rules["sandbox"]), (["'none'"], ["'none'"], []))
        page = Path("synapse_hud/pages/hud.html").read_text(encoding="utf-8")
        dock = re.search(r'Content-Security-Policy" content="([^"]+)"', page).group(1)
        self.assertEqual(dock, "default-src 'none'; script-src 'self'; style-src 'self'; img-src data: "
                               "http://127.0.0.1:*; connect-src 'none'; frame-src http://127.0.0.1:*; base-uri 'none'; "
                               "form-action 'none'")
        self.assertIn('f.setAttribute("sandbox", "")', Path("synapse_hud/pages/draw.js").read_text(encoding="utf-8"))

        self.assertEqual(get(path.replace(src[-64:], "0" * 64))[0], 403)  # Not this mock's key.
        self.assertEqual(get(path, Host="example.com")[0], 403)
        self.assertEqual(get(path, Origin="http://example.com")[0], 403)
        self.press({"act": "answer", "item": review["id"], "n": 0, "label": "Approve"})
        self.assertEqual(get(path)[0], 404)  # The item closed: its address is dead.

    def test_the_panel_opens_on_its_list_not_the_item_shown_before_it_shut(self):
        """Synapse_Overlay toggle_panel clears the selection on open. A sync works the view out once for every dock,
        so the panel opening in it must be drawn from the cleared selection, not from the view made before."""
        from synapse_hud.host.host import Window

        def opened(dock_id):
            window = Window(self.host, dock_id)
            self.addCleanup(window.close)
            self.host.windows[dock_id] = window
            return window
        ask = self.post(kind="ask", title="Which branch first?", choices=["main", "dev"])
        self.behaviours.run(OWNER, BELL)
        with mock.patch.object(self.host, "_open", side_effect=opened):
            self.host.sync()
            self.press({"act": "show", "item": ask["id"]})
            self.assertEqual(self.panel()["mode"], "detail")
            self.behaviours.run(OWNER, BELL)  # Shut.
            self.host.sync()
            self.behaviours.run(OWNER, BELL)  # Open again.
            self.host.sync()
        self.assertEqual(self.host.windows[PANEL].model["view"]["values"][LIST]["mode"], "list")

    def test_an_item_gone_since_it_was_drawn_says_so(self):
        ask = self.post(kind="ask", title="x", choices=["a"])
        self.window.model = self.host.model_for(self.window)
        self.tools.call("agent:alpha", "attention_withdraw", {"id": ask["id"]})
        self.now[0] += 5
        self.host.clicks.record(False, 500, 250, ["down"], hit=1)
        self.host.on_message(self.window, {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50})
        self.now[0] += 0.1
        self.host.clicks.record(False, 500, 250, ["up"])
        self.now[0] += 0.1
        self.host.on_message(self.window, {"type": "press", "node": LIST, "act": "show", "item": ask["id"],
                                           "pointer": True, "x": 100, "y": 50})
        self.assertEqual(self.panel()["notice"], "That item is no longer open.")

    def test_at_most_25_listed_urgent_first_and_seen_once_shown(self):
        for n in range(27):
            self.post(kind="notify", title=f"n{n}", urgency="fyi")
        self.wall[0] += 1
        self.post(kind="notify", title="loud", urgency="urgent")
        listed = self.panel()
        rows = [r for g in listed["groups"] for r in g["rows"]]
        self.assertEqual((len(rows), rows[0]["title"], rows[0]["chip"], rows[0]["tone"]),
                         (25, "loud", "Urgent", "warning"))
        self.assertEqual(listed["more"], "3 more not shown. Answer these to see them.")
        self.window.model = self.host.model_for(self.window)
        self.host.attention_seen(self.window, {"seq": 1})
        seen = [n for n in self.attention.open_items() if n["fields"]["seen_at"] is not None]
        self.assertEqual(len(seen), 25)  # The three not shown stay unseen.

    def test_an_answer_goes_to_the_posting_thread_once(self):
        tokens.issue(self.store, "in_t3", "agent")
        identity = {"provider": "provider.t3", "target": "thread-1"}
        ask = self.tools.call("agent:in_t3", "attention_post", {"kind": "ask", "title": "Go?", "choices": ["Yes"]},
                              identity=identity, token=tokens.record_for(self.store, "agent:in_t3")["fields"]
                              ["token_sha256"])
        self.assertEqual(self.panel()["groups"][0]["label"], "Thread: Bell work")  # Its title, from t3.
        self.press({"act": "show", "item": ask["id"]})
        self.assertEqual(self.panel()["item"]["where"], "Your answer goes to the T3 thread “Bell work”.")
        self.press({"act": "answer", "item": ask["id"], "n": 0, "label": "Yes"})
        self.assertEqual(self.providers.step(), {"item-" + ask["id"]: "sent"})
        self.assertEqual(self.providers.step(), {})
        sends = [s for s in self.sent if s[0][:2] == ["thread", "send"]]
        self.assertEqual(sends, [(["thread", "send", "thread-1", "-"],
                                  f"[Synapse] item {ask['id']}: Yes")])  # The overlay's line (answer_line).
        self.assertEqual(self.tools.call("agent:in_t3", "attention_get", {"id": ask["id"]})["delivery"]["state"],
                         "sent")
        # Posted without a thread, the agent reads it itself: nothing is sent.
        note = self.post(kind="ask", title="Solo?", choices=["Yes"])
        self.press({"act": "show", "item": note["id"]})
        self.press({"act": "answer", "item": note["id"], "n": 0, "label": "Yes"})
        self.assertEqual(self.providers.step(), {})

    def test_a_line_still_pending_is_sent_after_a_restart(self):
        """Synapse_Overlay keeps an answer line waiting to be sent with its item (attention_items.delivery), so a
        restart before it went still sends it, once."""
        tokens.issue(self.store, "in_t3", "agent")
        ask = self.tools.call("agent:in_t3", "attention_post", {"kind": "ask", "title": "Go?", "choices": ["Yes"]},
                              identity={"provider": "provider.t3", "target": "thread-1"},
                              token=tokens.record_for(self.store, "agent:in_t3")["fields"]["token_sha256"])
        self.press({"act": "show", "item": ask["id"]})
        self.press({"act": "answer", "item": ask["id"], "n": 0, "label": "Yes"})  # The service stops before a step.
        attention = Attention(self.store, clock=lambda: self.wall[0])  # The next start, as service.build wires it.
        providers = Providers(self.store, self.perms, run=self.providers.run, environ={})
        attention.listeners.append(providers.item_answered)
        providers.outcomes.append(lambda key, outcome, why: attention.delivered(key[len("item-"):], outcome, why))
        attention.resend()
        self.assertEqual(providers.step(), {"item-" + ask["id"]: "sent"})
        self.assertEqual([s for s in self.sent if s[0][:2] == ["thread", "send"]],
                         [(["thread", "send", "thread-1", "-"], f"[Synapse] item {ask['id']}: Yes")])
        self.assertEqual(attention.get("agent:in_t3", ask["id"])["delivery"]["state"], "sent")
        attention.resend()
        self.assertEqual(providers.step(), {})  # Sent: never again.


class Bell(Base):
    def test_count_ring_quiet_hours_and_reduce_motion(self):
        view = self.host.current_view()
        self.assertEqual((view["states"][BELL], view["values"][BELL]), ("clear", 0))
        self.post(kind="notify", title="fyi", urgency="fyi")
        self.host.update_bell()
        self.assertEqual(self.host.current_view()["states"][BELL], "open")  # An FYI: counted, still.
        self.post(kind="ask", title="x", choices=["a"])
        self.host.update_bell()
        self.assertEqual((self.host.current_view()["states"][BELL], self.host.current_view()["values"][BELL]),
                         ("ringing", 2))
        self.look(quiet_hours="00:00-23:59")
        self.host.update_bell()
        self.assertEqual(self.host.current_view()["states"][BELL], "open")  # Quiet: needs_you does not ring.
        self.post(kind="notify", title="!", urgency="urgent")
        self.host.update_bell()
        self.assertEqual(self.host.current_view()["states"][BELL], "ringing")  # Urgent rings even then.
        self.look(motion_reduce="always")
        self.host.update_bell()
        self.assertEqual(self.host.current_view()["states"][BELL], "open")
        self.look(motion_reduce="never", bell_animation=False)
        self.host.update_bell()
        self.assertEqual(self.host.current_view()["states"][BELL], "open")
        face = self.store.get(BELL)["fields"]["states"]
        self.assertEqual((face["clear"]["label"], face["open"]["label"]), ("Attention: nothing open",
                                                                            "Attention: {value} open"))

    def test_chime_once_per_new_item_that_needs_owner_only_with_sound_on(self):
        self.post(kind="ask", title="old", choices=["a"])
        self.look(bell_sound=True)
        self.host.update_bell()  # At start, what is open counts as chimed.
        self.assertNotIn("chime", self.host.current_view())
        self.post(kind="notify", title="fyi", urgency="fyi")
        self.host.update_bell()
        self.assertNotIn("chime", self.host.current_view())  # An FYI never chimes.
        self.post(kind="ask", title="new", choices=["a"])
        self.host.update_bell()
        self.assertEqual(self.host.current_view()["chime"], {"node": BELL, "n": 1})
        self.host.update_bell()
        self.assertEqual(self.host.current_view()["chime"]["n"], 1)  # Once.
        self.now[0] += 6
        self.assertNotIn("chime", self.host.current_view())  # A window drawn later never plays an old one.
        self.look(bell_sound=False)
        self.post(kind="ask", title="quiet", choices=["a"])
        self.host.update_bell()
        self.assertNotIn("chime", self.host.current_view())

    def test_closed_notifications_come_back_while_something_needs_owner(self):
        from synapse_hud.core.capabilities import set_shown
        set_shown(self.store, self.behaviours.view, "hud.notifications", "close")
        self.assertNotIn("hud.notifications", self.host.wanted())
        self.post(kind="notify", title="fyi", urgency="fyi")
        self.assertNotIn("hud.notifications", self.host.wanted())  # An FYI does not bring it back.
        self.post(kind="ask", title="x", choices=["a"])
        self.assertIn("hud.notifications", self.host.wanted())

    def test_the_bells_timers(self):
        self.assertFalse(bell_off(1000, 0, True, 0, 5))  # 0: never.
        self.assertFalse(bell_off(59, 0, True, 1, 0))
        self.assertTrue(bell_off(60, 0, False, 1, 0))
        self.assertTrue(bell_off(60, 0, True, 1, 2))  # Hidden two minutes, back one, while unseen.
        self.assertFalse(bell_off(180, 0, True, 1, 2))
        self.assertTrue(bell_off(240, 0, True, 1, 2))
        self.post(kind="notify", title="x")
        self.look(bell_hide_after=1)
        self.assertIn("hud.notifications", self.host.wanted())
        self.wall[0] += 61
        self.assertNotIn("hud.notifications", self.host.wanted())
        self.behaviours.run(OWNER, BELL)  # Never while its panel is open.
        self.assertIn("hud.notifications", self.host.wanted())
        self.behaviours.run(OWNER, BELL)
        self.behaviours.view.hide_everything("hide", ["hud.notifications.hide"])  # Nor while it is the way back.
        self.assertIn("hud.notifications", self.host.wanted())

    def test_quiet_hours_cross_midnight(self):
        import time as t
        at = t.mktime((2027, 1, 1, 23, 30, 0, 0, 0, -1))
        self.assertTrue(quiet("22:00-07:00", at))
        self.assertFalse(quiet("22:00-07:00", at - 3 * 3600))
        self.assertFalse(quiet("", at))


DOCK = "hud.notifications"
GRID = {"cell": 32, "frame": 12, "gap": 8, "corner": "top_right", "inset": 12}  # The dock kind's shipped grid.


class Show(Base):
    """attention_show (Synapse_Overlay attention.show; docs/reference/overlay-buttons/bell.md, Agents): the bell moved
    to one of the layout's bell_places or the panel opened on the item, while agents_call is on; home again when the
    item closes, the owner opens the bell, the switch goes off or the layout has no such place; his own place wins."""

    def ask(self, caller="agent:alpha"):
        return self.post(caller, kind="ask", title="Which branch?", choices=["a", "b"])["id"]

    def show(self, caller="agent:alpha", **args):
        return self.tools.call(caller, "attention_show", args)

    def moved(self):
        return self.host.bell_moved(DOCK, self.host.settings(DOCK))

    def refused(self, caller="agent:alpha", **args):
        with self.assertRaises(Refused) as e:
            self.show(caller, **args)
        return e.exception.detail

    def test_the_bell_moves_to_a_bell_place_and_goes_home_when_the_item_is_answered(self):
        item = self.ask()
        self.assertEqual(self.show(id=item, bell="top"), {"answer": "allow", "id": item, "bell": "top"})
        self.assertEqual(self.attention.bell_at(), ("top", None))
        # One gap in, in the row past the grid group's first on its edge: inset 12 + cell 32 + frame 12 + gap 8.
        self.assertEqual(self.moved(), {"anchor": "top", "offset_x": 0, "offset_y": 64})
        self.attention.answer(item, 0)
        self.assertIsNone(self.attention.bell_at())  # Closed: the bell goes home (its own placement again).
        self.assertIsNone(self.moved())

    def test_bell_places_one_gap_in_and_past_the_grid_group_on_its_edge(self):
        self.assertEqual(bell_placement("bottom_left", GRID), {"anchor": "bottom_left", "offset_x": 8, "offset_y": -8})
        self.assertEqual(bell_placement("top_right", GRID), {"anchor": "top_right", "offset_x": -12, "offset_y": 64})
        self.assertEqual(bell_placement("left", GRID, "\\\\.\\DISPLAY2"),
                         {"anchor": "left", "offset_x": 8, "offset_y": 0, "monitor": "\\\\.\\DISPLAY2"})
        self.assertEqual(bell_placement("centre", GRID), {"anchor": "centre", "offset_x": 0, "offset_y": 0})
        self.assertEqual(bell_placement("bottom", {**GRID, "corner": "bottom_left"})["offset_y"], -64)

    def test_refusals_move_nothing(self):
        item = self.ask()
        words = self.store.get("kind.attention_item")["fields"]["default_settings"]["attention_call_words"]
        self.assertEqual(self.refused(id=item), words["nothing"])
        fyi = self.post(kind="notify", title="fyi", urgency="fyi")["id"]
        self.assertEqual(self.refused(id=fyi, bell="top"), words["fyi"])
        self.assertIn("no open item", self.refused("agent:beta", id=item, bell="top"))  # Only the caller's own.
        self.attention.monitors = lambda: [{"name": "\\\\.\\DISPLAY1", "primary": True}]
        self.assertEqual(self.refused(id=item, bell="top", monitor="DISPLAY9"), "no monitor DISPLAY9")
        with self.assertRaises(Refused) as e:
            self.show(id=item, bell="middle")
        self.assertEqual(e.exception.code, "bad_args")
        self.look(agents_call=False)
        self.assertEqual(self.refused(id=item, bell="top"), words["off"])
        self.look(agents_call=True)
        from synapse_hud.core import layouts
        layouts.use(self.store, "layout.gaming")  # Gaming has no centre, as the overlay's.
        self.assertIn("top_left, top, top_right", self.refused(id=item, bell="centre"))
        self.assertEqual(self.attention.calls, [])
        self.assertIsNone(self.attention.bell_at())

    def test_the_switch_going_off_and_a_layout_without_the_place_send_it_home(self):
        from synapse_hud.core import layouts
        item = self.ask()
        self.show(id=item, bell="centre")
        self.look(agents_call=False)
        self.assertIsNone(self.attention.bell_at())
        self.look(agents_call=True)
        self.show(id=item, bell="centre")
        layouts.use(self.store, "layout.gaming")
        self.assertIsNone(self.attention.bell_at())
        self.assertEqual(self.attention.calls, [])
        mine = layouts.save_new(self.store)  # A layout the owner saves keeps the places of the one in use.
        self.assertEqual(self.store.get(mine)["fields"]["bell_places"],
                         self.store.get("layout.gaming")["fields"]["bell_places"])

    def test_a_place_owner_gave_the_bell_wins(self):
        item = self.ask()
        dock = self.store.get(DOCK)
        self.store.update(DOCK, {"settings": {**dock["settings"], "placement": {
            "anchor": "bottom_left", "offset_x": 40, "offset_y": -40}}}, dock["revision"])  # His edit-mode move.
        self.assertEqual(self.show(id=item, bell="top")["bell"], "kept_by_owner")
        self.assertIsNone(self.attention.bell_at())
        self.assertIsNone(self.moved())

    def test_owner_place_wins_when_the_agent_names_the_primary_monitor(self):
        """The dock names no monitor, so it is on the primary: an agent naming that monitor by its device name still
        meets the owner's own place there (review A); another monitor, where he kept none, still takes the bell."""
        item = self.ask()
        self.attention.monitors = lambda: [{"name": "\\\\.\\DISPLAY1", "primary": True},
                                           {"name": "\\\\.\\DISPLAY2", "primary": False}]
        dock = self.store.get(DOCK)
        self.store.update(DOCK, {"settings": {**dock["settings"], "placement": {
            "anchor": "bottom_left", "offset_x": 40, "offset_y": -40}}}, dock["revision"])  # His edit-mode move.
        self.assertEqual(self.show(id=item, bell="top", monitor="\\\\.\\display1")["bell"], "kept_by_owner")
        self.assertIsNone(self.attention.bell_at())
        self.assertEqual(self.show(id=item, bell="top", monitor="\\\\.\\DISPLAY2")["bell"], "top")
        self.assertEqual(self.attention.bell_at(), ("top", "\\\\.\\DISPLAY2"))

    def test_owner_place_kept_on_the_primary_wins_when_the_dock_is_on_another_monitor(self):
        """The dock now names DISPLAY2; the place the owner kept for it on the primary is under "primary" in the layout's
        frames, so an agent naming the primary by its device name meets it (review B)."""
        item = self.ask()
        self.attention.monitors = lambda: [{"name": "\\\\.\\DISPLAY1", "primary": True},
                                           {"name": "\\\\.\\DISPLAY2", "primary": False}]
        dock = self.store.get(DOCK)
        self.store.update(DOCK, {"settings": {**dock["settings"], "placement": {
            **(dock["settings"].get("placement") or {}), "monitor": "\\\\.\\DISPLAY2"}}}, dock["revision"])
        from synapse_hud.core import layouts
        layout, _ = layouts.in_use(self.store)
        self.store.update(layout["id"], {"fields": {**layout["fields"], "frames": {"primary": {DOCK: {
            "placement": {"anchor": "bottom_left", "offset_x": 40, "offset_y": -40}}}}}}, layout["revision"])
        self.assertEqual(self.show(id=item, bell="top", monitor="\\\\.\\DISPLAY1")["bell"], "kept_by_owner")
        self.assertIsNone(self.attention.bell_at())

    def test_open_brings_up_the_panel_on_the_item_unless_he_reads_another(self):
        first, second = self.ask(), self.ask()
        self.assertEqual(self.show(id=first, open=True)["panel"], "open")
        self.assertTrue(self.behaviours.view.is_open(PANEL))
        self.assertEqual(self.attention.take_open_on(), first)  # The host opens the panel on it.
        self.attention.ui[LIST] = {"selected": first, "notice": None}
        self.assertEqual(self.show(id=second, open=True)["panel"], "busy")  # Reading the first: the second is listed.
        self.assertEqual(self.attention.ui[LIST]["selected"], first)
        self.attention.ui[LIST]["selected"] = None  # Back on the list: the panel goes to the item.
        self.assertEqual(self.show(id=second, open=True)["panel"], "open")
        self.assertEqual(self.attention.ui[LIST]["selected"], second)

    def test_owner_opening_the_bell_sends_it_home_and_opens_on_the_called_item(self):
        item = self.ask()
        self.show(id=item, bell="bottom")
        self.assertFalse(self.behaviours.view.is_open(PANEL))
        self.attention.bell_pressed(opening=True)
        self.assertIsNone(self.attention.bell_at())
        self.assertEqual(self.attention.calls, [])
        self.assertEqual(self.attention.take_open_on(), item)
        self.show(id=item, bell="bottom")
        self.attention.bell_pressed(opening=False)  # Shutting it: home, and nothing to open on later.
        self.assertIsNone(self.attention.take_open_on())
        self.assertIsNone(self.attention.bell_at())


    def test_owner_real_press_on_the_bell_goes_through_the_window_host(self):
        """The host's press on a bell button tells the items first, then runs its open behaviour."""
        item = self.ask()
        self.show(id=item, bell="bottom")
        self.window.node_id = DOCK
        self.window.model = self.host.model_for(self.window)
        self.now[0] += 5
        self.host.clicks.record(False, 500, 250, ["down"], hit=1)
        self.host.on_message(self.window, {"type": "down", "button": 0, "pointer": True, "x": 100, "y": 50})
        self.now[0] += 0.1
        self.host.clicks.record(False, 500, 250, ["up"])
        self.now[0] += 0.1
        self.host.on_message(self.window, {"type": "press", "node": BELL, "pointer": True, "x": 100, "y": 50})
        self.assertTrue(self.behaviours.view.is_open(PANEL))
        self.assertEqual((self.attention.calls, self.attention.bell_at()), ([], None))
        self.assertEqual(self.attention.take_open_on(), item)


class Mute(Base):
    def test_mute_flips_speak_and_its_key_shows_it_however_it_was_set(self):
        self.assertEqual(self.host.current_view()["states"][VOICE], "on")
        self.assertEqual(self.behaviours.run(OWNER, VOICE)["state"], "done")
        self.assertFalse(Registry(self.store).look()["voice_on"])
        self.assertEqual(self.host.current_view()["states"][VOICE], "off")
        face = self.store.get(VOICE)["fields"]["states"]
        self.assertEqual((face["off"]["label"], face["off"]["icon"], face["off"]["look"]),
                         ("Unmute the voice", "icon.mute", "off"))
        Registry(self.store).apply("setting.voice_on", {"op": "set", "value": True})  # The settings window's Speak.
        self.assertEqual(self.host.current_view()["states"][VOICE], "on")
        self.assertEqual(self.behaviours.run("agent:alpha", VOICE)["state"], "waiting")  # An agent asks the owner.

    def test_right_click_on_the_bell_mute_and_hide_opens_the_button_menu(self):
        """the owner, 19 November 2026: right-click on all keys, so the bell and Mute can be moved like any key (Synapse_
        Overlay's Notifications keys had no right-click menu)."""
        from synapse_hud.core import drawing
        menus = drawing.model(self.store, "hud.notifications", self.host.current_view())["menus"]
        for key in (BELL, VOICE, "hud.notifications.hide"):
            self.assertIs(menus[key].get("right_click"), True, key)

    def test_hide_everything_still_leaves_only_its_key(self):
        self.post(kind="ask", title="x", choices=["a"])
        self.behaviours.run(OWNER, "hud.notifications.hide")
        self.assertEqual(self.host.wanted(), ["hud.notifications"])
        hidden = self.host.hidden_keys("hud.notifications")
        self.assertTrue({BELL, VOICE} <= set(hidden) and "hud.notifications.hide" not in hidden)


if __name__ == "__main__":
    unittest.main()
