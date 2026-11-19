"""Feed parity with Synapse_Overlay (issue 344; docs/reference/overlay-buttons/feed.md section 4): grants with reads,
kinds and own_only; routes' pane; input_read and output_read (waiting, own_only, the reply budget); io_update and
partial entries; io_access_request (always asked, widen-only, dated); views, layouts and styles from config.feed and
the owner's own files; long output, links, the pair and delivery fields; screen_layout_set; the Settings rows. Each test
works on its own copy of one seeded database; nothing runs a server, a window or a device."""
import json
import shutil
import tempfile
import threading
import time
import unittest
from pathlib import Path

from synapse_hud.core import feed_views
from synapse_hud.core.feed import Feed, FeedError
from synapse_hud.core.permissions import OWNER, Permissions
from synapse_hud.core.settings import Registry, SettingsError
from synapse_hud.core.store import Store
from synapse_hud.service.tools import Refused, Tools

A, B, C = "agent:alpha", "agent:beta", "agent:gamma"
ROUTES = [{"name": "Questions", "stream": "input", "target": "tablet"},
          {"name": "Answers", "stream": "output", "target": "tablet"},
          {"name": "PC answers", "stream": "output", "target": "pc", "pane": 2}]


class FeedBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.seeded = Path(tempfile.mkdtemp())
        store = Store(cls.seeded / "hud.db", assets=cls.seeded / "assets")
        store.load_seed()
        store.close()

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.seeded, ignore_errors=True)

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        shutil.copytree(self.seeded, self.dir, dirs_exist_ok=True)
        self.store = Store(self.dir / "hud.db", assets=self.dir / "assets")
        self.addCleanup(shutil.rmtree, self.dir, ignore_errors=True)
        self.addCleanup(self.store.close)
        self.spoken = []
        self.feed = Feed(self.store, speak=lambda entry, *route: self.spoken.append(entry["id"]))
        self.settings(io_grants=[
            {"principal": A, "input_post": True, "output_post": True, "input_read": True, "output_read": True},
            {"principal": B, "output_post": True, "output_read": True, "own_only": True},
            {"principal": C, "input_post": True, "kinds": "question"}], io_routes=ROUTES)

    def settings(self, **values):
        rec = self.store.get("store.settings")
        self.store.update(rec["id"], {"settings": {**rec["settings"], **values}}, rec["revision"])

    def config(self, path, value):
        rec = self.store.get("config.feed")
        fields = json.loads(json.dumps(rec["fields"]))
        here = fields
        for key in path[:-1]:
            here = here[key]
        here[path[-1]] = value
        self.store.update(rec["id"], {"fields": fields}, rec["revision"])

    def ask(self, text="Q?", who=A, **more):
        return self.feed.post("input", who, {"kind": "question", "text": text, "conversation": "c1", **more})

    def answer(self, question, text="A.", who=A, **more):
        return self.feed.post("output", who, {"kind": "answer", "text": text, "conversation": "c1",
                                               "in_reply_to": question["id"], **more})

    def refused(self, code, call, *args, **kw):
        with self.assertRaises(FeedError) as caught:
            call(*args, **kw)
        self.assertEqual(caught.exception.code, code, str(caught.exception))
        return str(caught.exception)


class GrantAndReadTests(FeedBase):
    def test_a_read_needs_its_grant_and_a_kind_outside_the_grant_is_refused(self):
        said = self.refused("no_grant", self.feed.read, "input", B)
        self.assertEqual(said, f"{B} has no grant to read input; ask owner for one with io_access_request")
        said = self.refused("no_grant", self.feed.post, "input", C, {"kind": "message", "text": "hi"})
        self.assertEqual(said, f"{C}'s grant allows only question; ask owner for message with io_access_request")
        self.assertEqual(self.ask(who=C)["stream"], "input")
        self.refused("no_grant", self.feed.post, "input", "agent:nobody", {"kind": "question", "text": "hi"})

    def test_reads_follow_after_and_a_number_past_the_newest_reads_from_the_start(self):
        first, second = self.ask("One?"), self.ask("Two?")
        got = self.feed.read("input", A)
        self.assertEqual(([e["id"] for e in got["entries"]], got["last_seq"], got["more"]),
                         ([first["id"], second["id"]], 2, False))
        self.assertNotIn("client_id", self.feed.read("input", A)["entries"][0])
        self.assertEqual(self.feed.read("input", A, after=1)["entries"][0]["text"], "Two?")
        self.assertEqual(len(self.feed.read("input", A, after=99)["entries"]), 2)  # Synapse restarted since.
        self.assertEqual(self.feed.read("input", A, after=2), {"entries": [], "last_seq": 2, "more": False})
        self.assertEqual(self.feed.read("input", A, sender=C)["entries"], [])

    def test_a_waiting_read_is_woken_by_a_post_and_ends_when_its_grant_goes(self):
        got = {}
        reader = threading.Thread(target=lambda: got.update(self.feed.read("output", A, timeout_s=10)))
        reader.start()
        time.sleep(0.2)
        self.answer(self.ask(), "Woken.")
        reader.join(5)
        self.assertEqual([e["text"] for e in got["entries"]], ["Woken."])
        errors = []

        def wait():
            try:
                self.feed.read("output", A, after=1, timeout_s=20)
            except FeedError as e:
                errors.append(e.code)
        reader = threading.Thread(target=wait)
        started = time.monotonic()
        reader.start()
        time.sleep(0.2)
        self.settings(io_grants=[])  # the owner takes the grant away: the read ends within a tick.
        reader.join(5)
        self.assertEqual(errors, ["no_grant"])
        self.assertLess(time.monotonic() - started, 4)

    def test_own_only_reads_its_own_answers_to_them_and_its_conversations(self):
        mine = self.feed.post("output", B, {"kind": "notice", "text": "Mine.", "conversation": "b-talk"})
        self.feed.post("output", A, {"kind": "result", "text": "In B's talk.", "conversation": "b-talk"})
        self.feed.post("output", A, {"kind": "result", "text": "Elsewhere.", "conversation": "other"})
        texts = [e["text"] for e in self.feed.read("output", B)["entries"]]
        self.assertEqual(texts, ["Mine.", "In B's talk."])
        self.assertEqual(self.feed.read("output", B)["entries"][0]["id"], mine["id"])

    def test_a_reply_holds_at_most_the_budget_and_always_one_entry(self):
        self.config(["limits", "read_budget"], 1000)
        for n in range(3):
            self.ask("x" * 600 + str(n))
        got = self.feed.read("input", A)
        self.assertEqual((len(got["entries"]), got["more"], got["last_seq"]), (1, True, 1))
        got = self.feed.read("input", A, after=got["last_seq"])
        self.assertEqual((len(got["entries"]), got["more"]), (1, True))

    def test_the_matrix_answers_say_what_each_grant_allows(self):
        answers = self.feed.permissions_for(B)
        self.assertEqual((answers["input_read"], answers["output_read"], answers["io_update"],
                          answers["io_access_request"]), ("deny", "allow", "allow", "ask"))


class PostUpdateTests(FeedBase):
    def test_an_output_entry_needs_no_question_but_in_reply_to_must_name_a_held_one_of_yours(self):
        self.assertEqual(self.feed.post("output", A, {"kind": "update", "text": "Working."})["stream"], "output")
        self.refused("question_unavailable", self.feed.post, "output", A,
                     {"kind": "answer", "text": "A.", "in_reply_to": "io-0123456789abcdef"})
        self.refused("bad_options", self.feed.post, "output", A,
                     {"kind": "answer", "text": "A.", "selected_options": ["A"]})
        self.refused("bad_args", self.feed.post, "input", A, {"kind": "question", "text": "Q", "seq": 3})

    def test_io_update_changes_only_its_senders_partial_entry_and_speaks_once_complete(self):
        self.settings(io_routes=[{"name": "Say", "stream": "output", "target": "tablet", "speak": "summary"}])
        live = self.feed.post("output", A, {"kind": "answer", "text": "Part", "partial": True})
        self.assertEqual(self.spoken, [])
        self.refused("not_found", self.feed.update, B, live["id"], {"text": "Hijacked"})
        other = self.feed.post("output", A, {"kind": "notice", "text": "Between."})
        done = self.feed.update(A, live["id"], {"text": "Part and the rest.", "partial": False})
        self.assertEqual((done["seq"], done["partial"]), (3, False))
        self.assertEqual(self.spoken, [other["id"], live["id"]])  # Once, when it was complete.
        self.refused("final", self.feed.update, A, live["id"], {"text": "Again"})
        entries = self.feed.read("output", A)["entries"]
        self.assertEqual([e["id"] for e in entries], [other["id"], live["id"]])  # The changed one moved to the end.
        view = self.feed.screen("Fire", "tablet")
        answers = view["panes"][1]["entries"]
        self.assertEqual([e["text"] for e in answers], ["Part and the rest.", "Between."])  # Kept its place.

    def test_a_stream_holds_config_feeds_entries_most_the_oldest_first_out(self):
        self.config(["limits", "entries_most"], 2)
        ids = [self.ask(f"Q{n}?")["id"] for n in range(3)]
        self.assertEqual([e["id"] for e in self.feed.read("input", A)["entries"]], ids[1:])

    def test_a_route_pane_places_an_entry_and_a_pane_not_taking_it_falls_back(self):
        self.settings(io_routes=[{"name": "Into pane 1", "stream": "output", "target": "tablet", "pane": 1},
                                 {"name": "PC", "stream": "output", "target": "pc", "pane": 2}],
                      io_pc_layout="answers-only")
        self.feed.post("output", A, {"kind": "notice", "text": "Note."})
        view = self.feed.screen("Fire", "tablet")  # Pane 1 (Questions) takes input only: the first that takes it.
        self.assertEqual([len(p["entries"]) for p in view["panes"]], [0, 1])
        pc = self.feed.pc_view()  # Answers only has one pane: pane 2 is not there either.
        self.assertEqual(([len(p["entries"]) for p in pc["panes"]], pc["layout"]), ([1], "answers-only"))


class ViewTests(FeedBase):
    def test_links_clip_pair_question_shown_on_and_version(self):
        self.config(["limits", "text_most"], 100)
        q = self.ask("What?" * 70, client_id="q1")
        long = "word " * 60
        a = self.answer(q, long, links=[{"label": "Site", "url": "https://example.com/x"},
                                        {"label": "Bad", "url": "javascript:alert(1)"},
                                        {"label": "File", "url": "file:///c:/x"}])
        view = self.feed.screen("Fire", "tablet", where=True)
        question, answer = view["panes"][0]["entries"][0], view["panes"][1]["entries"][0]
        self.assertEqual([x["url"] for x in answer["links"]], ["https://example.com/x"])
        self.assertEqual((answer["clipped"], answer["chars"], len(answer["text"])), (True, len(long), 100))
        self.assertEqual((answer["question"]["id"], answer["question"]["clipped"]), (q["id"], True))
        self.assertTrue(question["answered"] and question["paired"] and answer["paired"])
        delivery = self.feed.read("output", A)["entries"][0]["delivery"]
        self.assertEqual(delivery["shown_on"], ["screen:fire/answers"])
        self.assertEqual(self.feed.screen("Fire", "tablet", version=view["version"])["same"], True)
        full = self.feed.screen_full("Fire", "tablet", a["id"])
        self.assertEqual((full["text"], full["clipped"]), (long, False))
        self.assertIsNone(self.feed.screen_full("Fire", "phone", a["id"]))  # Routed to tablets only.
        self.feed.opened(a["id"])
        self.assertTrue(self.feed.read("output", A)["entries"][0]["delivery"]["opened_full"])

    def test_the_speech_state_fills_the_delivery_fields(self):
        a = self.feed.post("output", A, {"kind": "notice", "text": "Note."})
        self.feed.spoken(a["id"], "interrupted", 3, "read")
        d = self.feed.read("output", A)["entries"][0]["delivery"]
        self.assertEqual((d["spoken"], d["spoken_to"], d["stops"]), ("interrupted", 3, [{"why": "read", "at": 3}]))

    def test_read_aloud_takes_only_an_entry_shown_there_and_a_character_of_it(self):
        heard = []
        self.feed.reader = lambda entry, speaker, start: heard.append((entry["text"], speaker, start))
        a = self.feed.post("output", A, {"kind": "notice", "text": "Read me."})
        self.refused("not_found", self.feed.read_aloud, "Fire", "phone", a["id"])
        self.refused("bad_args", self.feed.read_aloud, "Fire", "tablet", a["id"], 99)
        self.feed.read_aloud("Fire", "tablet", a["id"], 5)
        self.assertEqual(heard, [("Read me.", "pc-default", 5)])

    def test_a_layout_named_but_gone_uses_the_default_and_says_why(self):
        view = self.feed.screen("Fire", "tablet", layout_id="nothing-here")
        self.assertEqual((view["layout"], view["note"]), ("split-qa", "No screen layout nothing-here: the tablet one "
                                                                       "is in use"))
        self.assertEqual(self.feed.screen("Fire", "tv", layout_id="tv-captions")["panes"][0]["view"]["style"],
                         "captions")


class LibraryTests(FeedBase):
    def own(self, name, doc):
        folder = self.dir / "io_layouts"
        folder.mkdir(exist_ok=True)
        (folder / name).write_text(json.dumps(doc), encoding="utf-8")

    def test_his_own_file_is_used_and_a_refused_change_keeps_its_last_good_copy(self):
        good = {"schema_version": 1, "views": [{"id": "my-chat", "label": "My chat", "stream": "both",
                                                "style": "chat"}],
                "screen_layouts": [{"id": "my-room", "label": "My room", "arrangement": "full",
                                    "panes": [{"view": "my-chat"}]}]}
        self.own("mine.json", good)
        self.assertEqual(self.feed.screen("Fire", "tablet", layout_id="my-room")["label"], "My room")
        bad = json.loads(json.dumps(good))
        bad["views"][0]["style"] = "no-such-style"
        self.own("mine.json", bad)
        time.sleep(0.01)
        view = self.feed.screen("Fire", "tablet", layout_id="my-room")
        self.assertEqual(view["label"], "My room")  # The last good copy.
        self.assertIn("mine.json was refused (views/my-chat/style: no view style no-such-style)", view["note"])
        self.own("split.json", {"schema_version": 1, "views": [], "screen_layouts": [
            {"id": "half", "label": "Half", "arrangement": "stacked", "panes": [{"view": "answers"}]}]})
        self.assertIn("split.json was refused (screen_layouts/half/panes: stacked takes 2)",
                      self.feed.screen("Fire", "tablet")["note"])
        self.own("shipped-id.json", {"schema_version": 1, "views": [{"id": "answers", "label": "Mine",
                                                                      "stream": "input", "style": "log"}],
                                     "screen_layouts": []})
        views, _, _, _ = feed_views.library(self.store).merged()
        self.assertEqual(views["answers"]["label"], "Answers")  # A shipped id is the shipped one.

    def test_a_template_with_a_script_or_missing_part_refuses_the_styles(self):
        folder = self.dir / "views"
        shutil.copytree(feed_views.PAGES, folder)
        self.assertEqual(feed_views.styles(self.store, folder)[1], None)
        (folder / "chat.html").write_text('<section data-part="pane"></section><article data-part="entry" '
                                          'onclick="x()"></article>', encoding="utf-8")
        listed, note = feed_views.styles(self.store, folder)
        self.assertIn("chat", listed)  # Its last good copy stays in use.
        self.assertIn("chat.html holds a script, style or event handler", note)
        (folder / "chat.html").write_text('<section data-part="pane"></section>', encoding="utf-8")
        self.assertIn("chat.html needs its entry part", feed_views.styles(self.store, folder)[1])

    def test_my_views_and_layouts_are_checked_whole_named_and_written_to_his_file(self):
        reg = Registry(self.store)
        reg.apply("setting.io_my_views", {"op": "add", "fields": {"label": "Quiz answers", "stream": "output",
                                                                   "style": "cards"}})
        row = reg.value(self.store.get("setting.io_my_views"))[0]
        self.assertEqual(row["id"], "quiz-answers")
        with self.assertRaisesRegex(SettingsError, "a split needs Pane 2's view"):
            reg.apply("setting.io_my_layouts", {"op": "add", "fields": {"label": "Desk", "arrangement": "stacked",
                                                                         "pane1_view": "quiz-answers"}})
        reg.apply("setting.io_my_layouts", {"op": "add", "fields": {
            "label": "Desk", "arrangement": "stacked", "pane1_view": "questions", "pane2_view": "quiz-answers",
            "pane1_share": 30, "pane2_kinds": "answer"}})
        with self.assertRaisesRegex(SettingsError, "Quiz answers is used by Desk; change that layout first"):
            reg.apply("setting.io_my_views", {"op": "remove", "row": 0, "label": "Quiz answers"})
        with self.assertRaisesRegex(SettingsError, "Id is changed only by its own controls"):
            reg.apply("setting.io_my_views", {"op": "edit", "row": 0, "label": "Quiz answers",
                                              "fields": {"id": "other"}})
        written = json.loads((self.dir / "io_layouts" / "cog.json").read_text(encoding="utf-8"))
        self.assertEqual(written["screen_layouts"][0]["panes"], [
            {"view": "questions", "share": 30}, {"view": "quiz-answers", "share": 70, "filter": {"kind": ["answer"]}}])
        self.assertEqual(self.feed.screen("Fire", "tablet", layout_id="desk")["arrangement"], "stacked")
        options = reg.options({}, {"options_live": "io_layouts"})
        self.assertEqual([o["id"] for o in options][-1], "desk")

    def test_duplicate_adds_a_copy_of_a_shipped_one_under_a_free_name(self):
        page = feed_views.LibraryPage(self.store, "layouts")
        setting = self.store.get("setting.io_shipped_layouts")
        line = page.rows(setting)[0]["items"][0]
        self.assertEqual((line["label"], line["text"]), ("Questions | Answers",
                                                         "Split, auto · Questions 40% | Answers 60%"))
        for _ in range(2):
            page.apply(setting, {"op": "run", "act": "copy", "row": 0, "label": "Questions | Answers"})
        rows = Registry(self.store).value(self.store.get("setting.io_my_layouts"))
        self.assertEqual([(r["label"], r["id"]) for r in rows],
                         [("Questions | Answers", "questions-answers"), ("Questions | Answers 2", "questions-answers-2")])
        with self.assertRaises(ValueError):
            page.apply(setting, {"op": "run", "act": "copy", "row": 0, "label": "Something else"})


class ToolTests(FeedBase):
    def setUp(self):
        super().setUp()
        self.perms = Permissions(self.store)
        self.tools = Tools(self.store, self.perms, behaviours=None)
        self.tools.feed = self.feed

    def call(self, who, name, args):
        return self.tools.call(who, name, args)

    def grant_of(self, who):
        return next((r for r in Registry(self.store).look()["io_grants"] if r["principal"] == who), None)

    def test_access_is_always_asked_widens_only_and_is_dated(self):
        self.feed.clock = lambda: 1_790_000_000  # 2026-09-21
        self.assertEqual(self.call(A, "io_access_request", {"input_read": True})["status"], "unchanged")
        with self.assertRaisesRegex(Refused, "args"):
            self.call(B, "io_access_request", {"input_read": False})
        self.perms.set_approval_mode(B, "bypass", by=OWNER)  # Bypass never lets it through.
        args = {"input_read": True, "own_only": True, "why": "To follow the quiz."}
        asked = self.call(B, "io_access_request", args)
        self.assertEqual(asked["answer"], "ask")
        words = self.perms.pending()[asked["ask_id"]]["words"]
        self.assertEqual(words["where"], f"{B} asks to read input, only in its own conversations; its grant would "
                                         "then let it read input, send output and read output, any kind, only in "
                                         "its own conversations. Why: To follow the quiz.")
        self.assertNotIn("input_read", self.grant_of(B))
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        done = self.call(B, "io_access_request", {**args, "grant": grant})
        self.assertEqual(done["status"], "done")
        row = self.grant_of(B)
        self.assertEqual((row["input_read"], row["output_post"], row["kinds"], row["own_only"], row["granted"]),
                         (True, True, "", True, "2026-09-21"))
        # own_only stays only if both have it; kinds are the union, and any kind stays any.
        asked = self.call(C, "io_access_request", {"output_read": True, "kinds": ["answer"], "own_only": True})
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        self.call(C, "io_access_request", {"output_read": True, "kinds": ["answer"], "own_only": True,
                                           "grant": grant})
        row = self.grant_of(C)
        self.assertEqual((row["input_post"], row["output_read"], row["kinds"], row["own_only"]),
                         (True, True, "question,answer", False))
        asked = self.call(B, "io_access_request", {"input_post": True})
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        self.call(B, "io_access_request", {"input_post": True, "grant": grant})
        self.assertEqual((self.grant_of(B)["own_only"], self.grant_of(B)["output_read"]), (False, True))

    def test_a_row_changed_since_the_ask_asks_again_and_a_new_principal_gets_a_row(self):
        asked = self.call("agent:delta", "io_access_request", {"output_post": True})
        self.assertEqual(self.perms.pending()[asked["ask_id"]]["words"]["where"], "agent:delta asks to send output.")
        grant = self.perms.approve(asked["ask_id"], by=OWNER)
        self.settings(io_grants=[*Registry(self.store).look()["io_grants"],
                                 {"principal": "agent:delta", "input_read": True}])  # the owner added one meanwhile.
        again = self.call("agent:delta", "io_access_request", {"output_post": True, "grant": grant})
        self.assertEqual(again["answer"], "ask")
        self.assertNotIn("output_post", self.grant_of("agent:delta"))
        grant = self.perms.approve(again["ask_id"], by=OWNER)
        self.call("agent:delta", "io_access_request", {"output_post": True, "grant": grant})
        self.assertEqual((self.grant_of("agent:delta")["output_post"], self.grant_of("agent:delta")["input_read"]),
                         (True, True))

    def test_the_read_and_update_tools_answer_as_the_feed_does(self):
        q = self.call(A, "input_post", {"kind": "transcript", "text": "Hello", "partial": True, "format": "markdown"})
        self.assertEqual(self.call(A, "io_update", {"id": q["id"], "text": "Hello there", "partial": False}),
                         {"id": q["id"], "seq": 2, "stream": "input", "partial": False})
        with self.assertRaisesRegex(Refused, "args"):
            self.call(A, "io_update", {"id": q["id"], "kind": "question"})  # Not a field io_update changes.
        got = self.call(A, "input_read", {"after": 0})
        self.assertEqual([e["text"] for e in got["entries"]], ["Hello there"])
        with self.assertRaises(Refused) as caught:
            self.call(C, "input_read", {})
        self.assertEqual((caught.exception.status, caught.exception.code), (403, "no_grant"))


class PanelTests(FeedBase):
    def test_the_pc_panel_opens_on_a_new_entry_routed_to_pc_and_its_x_holds_until_the_next(self):
        from synapse_hud.core.behaviours import View
        from synapse_hud.core.feed_panel import FeedPanel

        view, redraws = View(), []
        panel = FeedPanel(self.store, view, self.feed, redraw=lambda: redraws.append(1))
        self.assertEqual(panel.values(), {})  # Shut: nothing drawn.
        self.ask()  # Routed to the tablet only.
        self.assertFalse(view.is_open("hud.feed"))
        long = "word " * 200
        first = self.feed.post("output", A, {"kind": "answer", "text": long, "summary": "Short answer.",
                                             "conversation": "c1", "partial": True})
        self.assertTrue(view.is_open("hud.feed"))
        body = panel.values()["hud.feed.view"]
        self.assertEqual(body["sub"], "Questions | Answers")
        self.assertEqual([p["label"] for p in body["panes"]], ["Questions", "Answers"])
        self.assertEqual((body["panes"][0]["rows"], body["panes"][0]["empty"]), ([], "Nothing yet."))
        row = body["panes"][1]["rows"][0]
        self.assertEqual((row["id"], row["label"], row["state"]), (first["id"], "Short answer.", "live"))
        self.assertRegex(row["sub"], r"^agent:alpha · Answer · \d\d:\d\d$")
        question = self.ask("Which layer?")
        self.answer(question, "B")
        rows = panel.values()["hud.feed.view"]["panes"][1]["rows"]
        self.assertEqual(rows[0]["label"], "B")  # Newest first.
        self.assertTrue(rows[0]["sub"].endswith(" · answers: “Which layer?”"))
        view.close("hud.feed")  # the owner's x.
        self.feed.update(A, first["id"], {"text": "done", "partial": False})
        self.assertFalse(view.is_open("hud.feed"))  # A change is not a new entry.
        self.answer(question, "C")
        self.assertTrue(view.is_open("hud.feed"))
        self.assertTrue(redraws)
        self.config(["limits", "rows_most"], 1)
        self.assertEqual(len(panel.values()["hud.feed.view"]["panes"][1]["rows"]), 1)


if __name__ == "__main__":
    unittest.main()
