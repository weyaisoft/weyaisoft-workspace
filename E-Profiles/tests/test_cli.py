import json
import os
import subprocess
import sys
import tempfile
import unittest
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "tools" / "eprofiles.py"
MCP = ROOT / "tools" / "eprofiles_mcp.py"
sys.path.insert(0, str(ROOT / "tools"))
# Deterministic, offline tests: lexical retrieval unless a test opts into dense (DenseTest).
os.environ["EPROFILES_RETRIEVAL"] = "lexical"
import collect  # noqa: E402


def run(*args, env=None):
    proc = subprocess.run([sys.executable, str(CLI), *args], capture_output=True, text=True,
                          encoding="utf-8", cwd=ROOT, check=True, env=env)
    return json.loads(proc.stdout)


class DenseTest(unittest.TestCase):
    """Live check of the calibrated embedding service (E9); skipped when it is unreachable."""

    def setUp(self):
        self.env = {k: v for k, v in os.environ.items() if k != "EPROFILES_RETRIEVAL"}
        probe = run("search", "should parallel coding agents share one checkout", "--limit", "3",
                    env=self.env)
        if not probe["meta"]["retrieval"].startswith("dense:"):
            self.skipTest(probe["meta"].get("retrieval_note") or "dense unavailable")

    def test_off_domain_rejected_and_in_domain_found(self):
        off = run("context", "How long should I roast a whole chicken at 200 degrees?",
                  "--engineer", "theo", "--engineer", "poteto", env=self.env)["data"]
        self.assertEqual(off["matches"], [])
        self.assertTrue(off["retrieval"]["retrieval"].startswith("dense:"))
        hits = run("search", "choose default models and reasoning effort for review panels",
                   "--engineer", "poteto", "--limit", "5", env=self.env)["data"]
        self.assertTrue(any(h["record"]["id"].startswith("poteto-dec") for h in hits))


class BootstrapTest(unittest.TestCase):
    def test_roster(self):
        result = run("list")
        self.assertEqual(len(result["data"]), 15)
        self.assertTrue(any(x["id"] == "theo" for x in result["data"]))

    def test_sources_have_honest_status(self):
        sources = run("sources", "poteto")["data"]["sources"]
        self.assertGreaterEqual(len(sources), 4)
        for eng in run("list")["data"]:
            for s in run("sources", eng["id"])["data"]["sources"]:
                if s["status"] == "verified":
                    self.assertTrue(s["verified_at"], s["id"])
                    self.assertTrue(s["rights_reviewed_at"], s["id"])

    def test_unresearched_engineer_returns_no_matches(self):
        unresearched = [e["id"] for e in run("list")["data"]
                        if run("profile", e["id"])["data"]["status"] == "unresearched"]
        if not unresearched:
            self.skipTest("every engineer has records")
        result = run("context", "architecture performance testing", "--engineer", unresearched[0])
        self.assertEqual(result["data"]["matches"], [])
        self.assertEqual(result["data"]["engineers"][0]["status"], "unresearched")

    def test_off_domain_task_returns_nothing(self):
        result = run("context", "plan a wedding seating chart for cousins", "--engineer", "theo",
                     "--engineer", "poteto")
        self.assertEqual(result["data"]["matches"], [])

    def test_optional_budgets_fit_or_say_so(self):
        import advisor
        import eprofiles as ep
        import research_papers as rp
        ids = [e["id"] for e in ep.index()]
        q = "how should code review work for agent-written changes"
        for b in (300, 2500, 6000):
            for name, d in (("context", ep.context(q, ids, None, None, b)),
                            ("decide", advisor.decide(q, ids, (), None, None, b)),
                            ("wwtd", advisor.wwtd(q, ids, (), (), None, None, b)),
                            ("papers", rp.search(q, None, b))):
                size = len(json.dumps(d, ensure_ascii=False))
                self.assertTrue(size <= b or d["budget"].get("exceeded"), (name, b, size))
                if name in ("decide", "wwtd") and not d["unmatched"]:
                    self.assertTrue(d["matched_questions"] if name == "decide" else d["plans"])

    def test_no_default_size_limits(self):
        task = "how many models should review agent-written code"
        ctx = run("context", task)["data"]
        self.assertEqual(ctx["budget"]["max_chars"], 0)
        self.assertEqual(ctx["budget"]["omitted_matches"], 0)
        pk = run("papers", "position bias judge")["data"]
        self.assertEqual((pk["budget"]["max_chars"], pk["omitted"]), (0, 0))
        dc = run("decide", task)["data"]
        self.assertEqual(dc["omitted_questions"], [])

    def test_context_respects_budget_and_links_evidence(self):
        data = run("context", "choose default models for a review panel", "--engineer", "poteto",
                   "--max-chars", "2500")["data"]
        self.assertLessEqual(data["budget"]["used_chars"], 2500)
        decisions = [m for m in data["matches"] if m["type"] == "decisions"]
        for m in decisions:
            self.assertTrue(all(e["url"].startswith("https://") for e in m["evidence"]))

    def test_as_of_hides_later_knowledge(self):
        ids = {h["record"]["id"] for h in run("search", "Fable routing xhigh panel", "--engineer",
                                              "poteto", "--as-of", "2026-11-10", "--limit", "50")["data"]}
        self.assertNotIn("poteto-dec-0003", ids)
        self.assertNotIn("poteto-ev-0009", ids)

    def test_trace_and_timeline(self):
        t = run("trace", "theo-dec-0006")["data"]
        self.assertEqual(t["record_type"], "decisions")
        self.assertTrue(all(e["content_hash"].startswith("sha256:") for e in t["evidence"]))
        self.assertIn("theo-evo-0001", t["related_ids"])
        dates = [x["date"] for x in run("timeline", "theo")["data"] if x["date"]]
        self.assertEqual(dates, sorted(dates))

    def test_validate(self):
        result = run("validate")
        self.assertTrue(result["ok"], result["data"]["problems"])
        self.assertEqual(result["data"]["engineers_checked"], 15)

    def test_verification_status_reaches_agents(self):
        statuses = run("validate")["data"]["verification"]
        self.assertGreater(sum(statuses.values()), 0)
        self.assertIn("verdict", run("trace", "theo-dec-0006")["data"]["verification"])
        self.assertIsNone(run("trace", "theo-ev-0006")["data"]["verification"])
        data = run("context", "choose default models for a review panel", "--engineer",
                   "poteto", "--max-chars", "0")["data"]
        for m in data["matches"]:
            if m["type"] != "evidence":
                self.assertIn("verdict", m["verification"], m["id"])

    def test_no_validated_method_without_artifacts(self):
        for eid in ("theo", "poteto"):
            for m in run("methods", eid)["data"]:
                self.assertNotEqual(m["effectiveness"], "validated", m["id"])


class BucketTest(unittest.TestCase):
    def test_every_decision_and_method_is_bucketed(self):
        for eid in ("theo", "poteto"):
            for kind in ("decisions", "methods"):
                for rec in run(kind, eid)["data"]:
                    self.assertTrue(rec.get("questions"), rec["id"])

    def test_bucket_coverage(self):
        two = ["--engineer", "theo", "--engineer", "poteto"]
        qs = {q["id"]: q for b in run("buckets", *two)["data"] for q in b["questions"]}
        self.assertEqual(qs["q-review-who"]["coverage"], "compared")
        self.assertEqual(qs["q-orchestration"]["coverage"], "single:poteto")
        self.assertNotIn("theo", qs["q-orchestration"]["positions"])
        self.assertIn("theo", qs["q-orchestration"]["gaps"])  # full by default
        self.assertIn("summary", qs["q-orchestration"]["positions"]["poteto"][0])
        compact = {q["id"]: q for b in run("buckets", *two, "--compact")["data"]
                   for q in b["questions"]}
        self.assertEqual(compact["q-orchestration"]["positions"]["poteto"],
                         [r["id"] for r in qs["q-orchestration"]["positions"]["poteto"]])
        one = run("buckets", "--bucket", "agent-code-review")["data"]
        self.assertEqual([b["id"] for b in one], ["agent-code-review"])
        # every question Theo and Poteto both answer has a comparison record
        self.assertFalse([q for q in qs.values() if q["coverage"] == "needs-comparison"])
        # across the whole roster, coverage is always one of the known states
        for b in run("buckets")["data"]:
            for q in b["questions"]:
                self.assertRegex(q["coverage"], r"^(compared|needs-comparison|single:.+|empty)$")

    def test_compare_returns_both_sides_and_inferred_comparison(self):
        data = run("compare", "q-model-pinning")["data"]
        self.assertEqual(set(data["positions"]), {"theo", "poteto"})
        self.assertTrue(all(c["basis"] == "inferred" for c in data["comparisons"]))
        self.assertEqual(data["comparisons"][0]["relation"], "differs")

    def test_context_attaches_comparisons_but_not_in_the_past(self):
        task = "how many models should review agent-written code"
        now = run("context", task, "--engineer", "theo", "--engineer", "poteto")["data"]
        self.assertIn("cmp-0001", {c["id"] for c in now["comparisons"]})
        past = run("context", task, "--engineer", "theo", "--engineer", "poteto",
                   "--as-of", "2026-11-01")["data"]
        self.assertEqual(past["comparisons"], [])

    def test_unknown_question_rejected(self):
        proc = subprocess.run([sys.executable, str(CLI), "compare", "q-nope"], capture_output=True,
                              text=True, encoding="utf-8", cwd=ROOT)
        self.assertEqual(proc.returncode, 1)


class AdvisorTest(unittest.TestCase):
    def test_decide_returns_options_and_inferred_suggestion(self):
        data = run("decide", "set up automated review of agent-written pull requests",
                   "--constraint", "only Anthropic and OpenAI models available",
                   "--engineer", "theo", "--engineer", "poteto")["data"]
        qs = {q["question_id"]: q for q in data["matched_questions"]}
        self.assertIn("q-review-who", qs)
        q = qs["q-review-who"]
        self.assertEqual({o["engineer_id"] for o in q["options"]}, {"theo", "poteto"})
        self.assertEqual(q["suggestion"]["kind"], "fork")
        self.assertEqual(q["comparison"]["id"], "cmp-0001")
        for q in data["matched_questions"]:
            self.assertEqual(q["suggestion"]["basis"], "inferred")
            self.assertIn(q["suggestion"]["confidence"], {"none", "low", "medium"})
            for o in q["options"]:
                self.assertTrue(all(e["url"].startswith("https://") for e in o["evidence"]))

    def test_decide_off_domain_gives_no_suggestion(self):
        data = run("decide", "plan a wedding seating chart for cousins")["data"]
        self.assertTrue(data["unmatched"])
        self.assertEqual(data["matched_questions"], [])

    def test_decide_as_of_hides_later_records(self):
        data = run("decide", "pin model versions or always use the latest", "--as-of",
                   "2026-10-01")["data"]
        ids = {a["id"] for q in data["matched_questions"] for o in q["options"]
               for a in o["approach"]}
        self.assertNotIn("theo-meth-0006", ids)  # tstack published 2026-10-24
        self.assertTrue(all(q["comparison"] is None for q in data["matched_questions"]))

    def test_record_decision_and_outcome(self):
        import advisor
        with tempfile.TemporaryDirectory() as tmp:
            old = advisor.FEEDBACK
            advisor.FEEDBACK = Path(tmp)
            try:
                first = advisor.record_decision({
                    "decision": "review setup", "chosen": "two-provider panel",
                    "question_ids": ["q-review-who"], "influenced_by": ["cmp-0001", "nope-1"]})
                self.assertEqual(first["unknown_influences"], ["nope-1"])
                advisor.record_decision({"decision_id": first["id"], "outcome": "caught 3 bugs"})
                summary = advisor.feedback_summary()
                self.assertEqual((summary["decisions"], summary["with_outcome"]), (1, 1))
                self.assertEqual(summary["influence_counts"]["cmp-0001"], 1)
                with self.assertRaises(ValueError):
                    advisor.record_decision({"decision": "x", "chosen": "y",
                                             "question_ids": ["q-bogus"]})
                with self.assertRaises(ValueError):
                    advisor.record_decision({"decision_id": first["id"]})
                gap = advisor.request_gap({"question": "How does Theo orchestrate agents?",
                                           "engineers": ["theo"]})
                self.assertTrue(gap["id"].startswith("gap-"))
            finally:
                advisor.FEEDBACK = old


class McpTest(unittest.TestCase):
    def test_handshake_and_calls(self):
        msgs = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize",
             "params": {"protocolVersion": "2025-06-18", "capabilities": {},
                        "clientInfo": {"name": "test", "version": "0"}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
                "name": "eprofiles_context", "arguments": {"task": "starter template prettier",
                                                           "engineers": ["theo"]}}},
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {
                "name": "eprofiles_trace", "arguments": {"record_id": "missing"}}},
            {"jsonrpc": "2.0", "id": 5, "method": "nope"},
            {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {
                "name": "eprofiles_compare", "arguments": {"question_id": "q-ask-or-decide"}}},
            {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {
                "name": "eprofiles_decide", "arguments": {
                    "decision": "should the agent ask me or just decide",
                    "engineers": ["theo", "poteto"],
                    "constraints": ["unattended overnight runs"]}}},
        ]
        proc = subprocess.run([sys.executable, str(MCP)], cwd=ROOT, capture_output=True, text=True,
                              encoding="utf-8", input="".join(json.dumps(m) + "\n" for m in msgs),
                              check=True)
        replies = {r["id"]: r for r in map(json.loads, proc.stdout.splitlines())}
        self.assertEqual(set(replies), {1, 2, 3, 4, 5, 6, 7})  # notification gets no reply
        tools = {t["name"]: t for t in replies[2]["result"]["tools"]}
        self.assertFalse(tools["eprofiles_record_decision"]["annotations"]["readOnlyHint"])
        self.assertTrue(tools["eprofiles_decide"]["annotations"]["readOnlyHint"])
        decided = json.loads(replies[7]["result"]["content"][0]["text"])["data"]
        self.assertEqual(decided["matched_questions"][0]["question_id"], "q-ask-or-decide")
        cmp = json.loads(replies[6]["result"]["content"][0]["text"])["data"]
        self.assertEqual(cmp["comparisons"][0]["id"], "cmp-0002")
        self.assertEqual(replies[1]["result"]["protocolVersion"], "2025-06-18")
        self.assertIn("eprofiles_context", {t["name"] for t in replies[2]["result"]["tools"]})
        pack = json.loads(replies[3]["result"]["content"][0]["text"])["data"]
        self.assertIn("theo-dec-0005", {m["id"] for m in pack["matches"]})
        self.assertTrue(replies[4]["result"]["isError"])
        self.assertEqual(replies[5]["error"]["code"], -32601)


class McpModernTest(unittest.TestCase):
    """MCP 2026-07-28: stateless, version in params._meta, server/discover, new error codes."""
    META = {"io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "0"}}

    def test_stateless_requests(self):
        msgs = [
            {"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {"_meta": self.META}},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {"_meta": self.META}},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
                "_meta": self.META, "name": "eprofiles_wwtd",
                "arguments": {"decision": "pin model versions or always use the latest"}}},
            {"jsonrpc": "2.0", "id": 4, "method": "tools/list", "params": {"_meta": {
                **self.META, "io.modelcontextprotocol/protocolVersion": "1900-01-01"}}},
            {"jsonrpc": "2.0", "id": 5, "method": "tools/list", "params": {}},
            {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {
                "_meta": self.META, "name": "no_such_tool", "arguments": {}}},
        ]
        proc = subprocess.run([sys.executable, str(MCP)], cwd=ROOT, capture_output=True, text=True,
                              encoding="utf-8", input="".join(json.dumps(m) + "\n" for m in msgs),
                              check=True)
        r = {x["id"]: x for x in map(json.loads, proc.stdout.splitlines())}
        disc = r[1]["result"]
        self.assertIn("2026-07-28", disc["supportedVersions"])
        self.assertEqual(disc["resultType"], "complete")
        self.assertEqual(disc["_meta"]["io.modelcontextprotocol/serverInfo"]["name"], "eprofiles")
        self.assertIn("eprofiles_wwtd", {t["name"] for t in r[2]["result"]["tools"]})
        self.assertIn("ttlMs", r[2]["result"])
        plan = r[3]["result"]["structuredContent"]["data"]["plans"][0]
        self.assertEqual(plan["question_id"], "q-model-pinning")
        self.assertEqual(r[4]["error"]["code"], -32022)
        self.assertIn("2026-07-28", r[4]["error"]["data"]["supported"])
        self.assertEqual(r[5]["error"]["code"], -32602)
        self.assertEqual(r[6]["error"]["code"], -32602)


class WwtdTest(unittest.TestCase):
    def test_statuses_and_exclusion(self):
        import advisor
        both = ["theo", "poteto"]
        r = advisor.wwtd("set up automated review of agent-written pull requests", both)
        plans = {p["question_id"]: p for p in r["plans"]}
        who = plans["q-review-who"]
        self.assertIn(who["status"], {"no-clear-choice", "clear-choice"})
        self.assertTrue(who["consensus"])
        self.assertIsNotNone(who["alternative"])
        self.assertEqual(plans["q-review-loop"]["status"], "single-source")
        r2 = advisor.wwtd("set up automated review of agent-written pull requests", both,
                          exclude=["poteto"])
        who2 = {p["question_id"]: p for p in r2["plans"]}["q-review-who"]
        self.assertEqual(who2["status"], "only-remaining-option")
        self.assertEqual(who2["pick"]["engineer_id"], "theo")
        self.assertEqual(who2["excluded"], ["poteto"])
        for p in r["plans"]:
            self.assertEqual(p["basis"], "inferred")

    def test_unmatched(self):
        import advisor
        self.assertTrue(advisor.wwtd("plan a wedding seating chart for cousins", ["theo"])["unmatched"])

    def test_skill_copies_identical(self):
        a = (ROOT / ".agents/skills/wwtd/SKILL.md").read_text("utf-8")
        b = (ROOT / ".claude/skills/wwtd/SKILL.md").read_text("utf-8")
        self.assertEqual(a, b, "keep .agents/skills/wwtd and .claude/skills/wwtd in sync")


class CollectorStoreTest(unittest.TestCase):
    def test_dedup_and_revisions(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = collect.COLLECTION, collect.RAW
            collect.COLLECTION, collect.RAW = Path(tmp) / "c", Path(tmp) / "r"
            try:
                kw = dict(upstream_id="x:1", canonical_url="https://example.org/1", actor_id="a",
                          kind="k", title="t", event_at=None, published_at=None, updated_at=None,
                          rights="r", raw_ext=".json")
                store = collect.Store("theo", "theo-source-02")
                store.put(raw_bytes=b"one", **kw)
                store.put(raw_bytes=b"one", **kw)
                store.put(raw_bytes=b"two", **kw)
                self.assertEqual((store.added, store.unchanged, store.revised), (1, 1, 1))
                again = collect.Store("theo", "theo-source-02")
                self.assertEqual(again.latest["x:1"]["revision"], 2)
                store.set_cursor("q1", "2026-01-01")
                store.set_cursor("q2", "2026-02-02")
                self.assertEqual(again.cursor("q1"), "2026-01-01")
                with self.assertRaises(ValueError):
                    collect.Store("theo", "not-a-source")
            finally:
                collect.COLLECTION, collect.RAW = old


class XPostsTest(unittest.TestCase):
    def test_spend_cap_cursor_and_attribution(self):
        class FakeHttp:
            x_token = "t"

            def __init__(self):
                self.urls = []

            def json(self, url):
                self.urls.append(url)
                if "/users/by/username/" in url:
                    return {"data": {"id": "42", "username": "dev"}}, {}
                q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
                start = 1000 - 100 * len(self.urls)
                page = [{"id": str(start - i), "text": f"post {i}",
                         "created_at": "2026-11-01T00:00:00Z"}
                        for i in range(int(q["max_results"]))]
                return {"data": page, "meta": {"next_token": "more"}}, {}

        with tempfile.TemporaryDirectory() as tmp:
            old = collect.COLLECTION, collect.RAW
            collect.COLLECTION, collect.RAW = Path(tmp) / "c", Path(tmp) / "r"
            try:
                store = collect.Store("theo", "theo-source-02")
                http = FakeHttp()
                args = type("A", (), {"username": "dev", "max_posts": 153, "exclude": None})()
                out = collect.x_posts(args, http, store)
                # Hard spend cap: 100 + 53, never a further page although the API offers one.
                self.assertEqual(out["posts_read"], 153)
                self.assertEqual(len(http.urls), 3)  # user lookup + 2 pages
                newest = max(store.latest, key=lambda k: int(k.split(":")[-1]))
                self.assertEqual(store.latest[newest]["actor_id"], "x:dev:42")
                self.assertEqual(store.cursor("x-posts|42|"), newest.split(":")[-1])
                with self.assertRaises(ValueError):
                    collect.x_posts(type("A", (), {"username": "dev", "max_posts": 4,
                                                   "exclude": None})(), http, store)
                self.assertAlmostEqual(out["estimated_cost_usd"],
                                       out["posts_read"] * collect.X_PRICE_PER_POST_READ)
            finally:
                collect.COLLECTION, collect.RAW = old


class XEmbedTest(unittest.TestCase):
    def test_author_filter_dedup_and_missing(self):
        posts = {"111111": {"__typename": "Tweet", "id_str": "111111", "text": "mine",
                            "created_at": "2026-01-02T00:00:00.000Z",
                            "user": {"screen_name": "Dev", "id_str": "42"}},
                 "222222": {"__typename": "Tweet", "id_str": "222222", "text": "theirs",
                            "user": {"screen_name": "other", "id_str": "7"}}}

        class FakeHttp:
            def __init__(self):
                self.urls = []

            def _raw(self, url):
                self.urls.append(url)
                q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
                assert q["token"]  # the embed widget's token is always sent
                t = posts.get(q["id"])
                return (200, json.dumps(t).encode(), {}) if t else (404, b"", {})

        with tempfile.TemporaryDirectory() as tmp:
            old = collect.COLLECTION, collect.RAW
            collect.COLLECTION, collect.RAW = Path(tmp) / "c", Path(tmp) / "r"
            try:
                store = collect.Store("theo", "theo-source-07")
                http = FakeHttp()
                args = type("A", (), {"post": ["https://twitter.com/dev/status/111111", "111111",
                                               "https://x.com/other/status/222222", "333333"],
                                      "posts_from": None, "handle": ["@dev"]})()
                out = collect.x_embed(args, http, store)
                self.assertEqual([p["id"] for p in out["stored"]], ["111111"])
                self.assertEqual(out["skipped_other_author"], [{"id": "222222", "author": "other"}])
                self.assertEqual(out["unavailable"], [{"id": "333333", "status": 404}])
                self.assertEqual(len(http.urls), 3)  # duplicate id fetched once
                env = store.latest["x:post:111111"]
                self.assertEqual(env["actor_id"], "x:Dev:42")
                self.assertTrue(all(collect.X_EMBED_HOST in u for u in http.urls))
                with self.assertRaises(ValueError):
                    collect.x_embed(type("A", (), {"post": ["not-a-post"], "posts_from": None,
                                                   "handle": ["dev"]})(), http, store)
            finally:
                collect.COLLECTION, collect.RAW = old


LORE_ATOM = b"""<?xml version="1.0" encoding="us-ascii"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:thr="http://purl.org/syndication/thread/1.0">
<title>f:a@example.org - search results</title>
<entry><author><name>A Dev</name><email>A@Example.org</email></author><title>Re: x</title>
<updated>2024-03-01T10:00:00Z</updated>
<link href="https://lore.example.org/all/abc@mail.example.org/"/><id>urn:uuid:1</id></entry>
<entry><title>no link</title></entry>
</feed>"""

LORE_RAW = (b"From: A Dev <A@Example.org>\r\nTo: list@example.org\r\n"
            b"Date: Fri, 1 Mar 2024 11:00:00 +0100\r\nMessage-ID: <abc@mail.example.org>\r\n"
            b"In-Reply-To: <parent@example.org>\r\nSubject: Re: x\r\n"
            b"Content-Type: text/plain; charset=utf-8\r\n\r\n"
            b"On Fri, B wrote:\r\n> We should revert it.\r\n>> Older words.\r\n"
            b"No, I'd rather fix it in place.\r\n")


class LoreAdapterTest(unittest.TestCase):
    def test_atom_and_rfc822_parsing(self):
        entries = collect.lore_entries(LORE_ATOM)
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["url"], "https://lore.example.org/all/abc@mail.example.org/")
        self.assertEqual(entries[0]["author_email"], "a@example.org")
        h = collect.parse_rfc822(LORE_RAW)
        self.assertEqual((h["from_addr"], h["message_id"], h["in_reply_to"], h["date"]),
                         ("a@example.org", "abc@mail.example.org", "parent@example.org",
                          "2024-03-01T10:00:00Z"))

    def test_quoted_lines_are_not_the_authors_text(self):
        sys.path.insert(0, str(ROOT / "research" / "extract"))
        import build_records
        text = build_records.email_author_text(LORE_RAW)
        self.assertIn("I'd rather fix it in place.", text)
        self.assertNotIn("We should revert it", text)
        self.assertNotIn("Older words", text)
        self.assertNotIn("Message-ID", text)

    def test_robots_disallow_stops_the_adapter(self):
        http = collect.Http()
        rp = collect.urllib.robotparser.RobotFileParser()
        rp.parse(["User-agent: *", "Disallow: /"])
        http.robots["https://lore.example.org"] = rp
        with self.assertRaises(PermissionError):
            http.get("https://lore.example.org/all/?q=f:a&x=A")
        self.assertEqual(http.used, 0)


NNTP_PARENT = (b"From: B Dev <b@example.org>\r\nDate: Fri, 1 Mar 2024 09:00:00 +0000\r\n"
               b"Message-ID: <parent@example.org>\r\nSubject: x\r\n\r\nWe should revert it.\r\n")


class NntpMessageTest(unittest.TestCase):
    def test_article_parsing_filter_and_one_hop_context(self):
        import io
        canned = (b"220 0 <abc@mail.example.org> article\r\n"
                  + LORE_RAW.replace(b"No, I'd", b"..No, I'd") + b".\r\n")
        client = collect.NntpClient(io.BytesIO(canned), io.BytesIO(), "nntps://news.example:563")
        raw = client.article("abc@mail.example.org")
        self.assertEqual(client.writer.getvalue(), b"ARTICLE <abc@mail.example.org>\r\n")
        self.assertIn(b"\n.No, I'd rather fix it in place.\n", raw)  # dot-stuffing undone
        self.assertEqual(collect.parse_rfc822(raw)["message_id"], "abc@mail.example.org")
        bad = collect.NntpClient(io.BytesIO(b"430 no such article\r\n"), io.BytesIO(), "n")
        with self.assertRaises(RuntimeError):
            bad.article("missing@example.org")
        self.assertEqual(collect.normalize_msgid(
            "https://lore.kernel.org/lkml/ZG%2Fa+nrt4%2FAAUi5z@bombadil.infradead.org/"),
            "ZG/a+nrt4/AAUi5z@bombadil.infradead.org")
        self.assertEqual(collect.normalize_msgid("https://patch.msgid.link/<x@y>"), "x@y")

        class FakeClient:
            label = "nntps://news.example:563"
            asked = []
            msgs = {"abc@mail.example.org": LORE_RAW, "parent@example.org": NNTP_PARENT,
                    "other@example.org": NNTP_PARENT.replace(b"<parent@", b"<other@")}

            def article(self, msgid):
                self.asked.append(msgid)
                return self.msgs[msgid]

            def close(self):
                pass

        with tempfile.TemporaryDirectory() as tmp:
            old = collect.COLLECTION, collect.RAW
            collect.COLLECTION, collect.RAW = Path(tmp) / "c", Path(tmp) / "r"
            try:
                store = collect.Store("theo", "theo-source-02")
                args = type("A", (), {"message_id": ["<abc@mail.example.org>", "other@example.org"],
                                      "host": "news.example", "from_addr": ["a@example.org"],
                                      "parents": True})()
                out = collect.nntp_message(args, collect.Http(), store,
                                           connect=lambda host: FakeClient())
                self.assertEqual(FakeClient.asked, ["abc@mail.example.org", "other@example.org",
                                                    "parent@example.org"])
                self.assertEqual(out["skipped_other_sender"],
                                 [{"message_id": "other@example.org", "from": "b@example.org"}])
                env = store.latest["email:abc@mail.example.org"]
                self.assertEqual(env["actor_id"], "email:a@example.org")
                self.assertEqual(env["canonical_url"],
                                 "https://lore.kernel.org/all/abc@mail.example.org/")
                self.assertTrue(env["payload_pointer"].endswith(".eml"))
                ctx = store.latest["email:parent@example.org"]
                self.assertEqual(ctx["context_for"], "abc@mail.example.org")
                self.assertNotIn("email:other@example.org", store.latest)
            finally:
                collect.COLLECTION, collect.RAW = old


ARXIV_RAW = b"""<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><GetRecord><record><metadata>
<arXivRaw xmlns="http://arxiv.org/OAI/arXivRaw/"><id>2401.00001</id>
<version version="v1"><date>Mon, 1 Jan 2024 10:00:00 GMT</date><size>10kb</size></version>
<version version="v2"><date>Tue, 2 Jul 2024 10:00:00 GMT</date><size>1kb</size></version>
<title>A  Paper</title><authors>A. One, B. Two</authors>
<comments>This paper has been withdrawn by the authors</comments>
<license>http://creativecommons.org/licenses/by/4.0/</license>
<abstract>We   show X.</abstract></arXivRaw></metadata></record></GetRecord></OAI-PMH>"""


class PapersTest(unittest.TestCase):
    def test_arxiv_metadata_versions_and_withdrawal(self):
        m = collect.arxiv_metadata(ARXIV_RAW)
        self.assertEqual([v["version"] for v in m["versions"]], ["v1", "v2"])
        self.assertEqual(m["versions"][1]["date"], "2024-07-02T10:00:00Z")
        self.assertTrue(m["withdrawn_signal"])
        self.assertEqual((m["title"], m["abstract"]), ("A Paper", "We show X."))
        err = b'<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><error code="idDoesNotExist">x</error></OAI-PMH>'
        with self.assertRaises(RuntimeError):
            collect.arxiv_metadata(err)

    def test_store_for_papers_uses_its_own_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = collect.COLLECTION, collect.RAW
            collect.COLLECTION, collect.RAW = Path(tmp) / "c", Path(tmp) / "r"
            try:
                store = collect.Store("arxiv-1603.09320", "arxiv-1603.09320-arxiv", subject="papers")
                store.put(upstream_id="a", canonical_url="https://arxiv.org/abs/1", actor_id="x",
                          kind="paper_text", title=None, event_at=None, published_at=None,
                          updated_at=None, rights="r", raw_bytes=b"t", raw_ext=".txt")
                self.assertTrue((Path(tmp) / "c" / "papers" / "arxiv-1603.09320").exists())
                with self.assertRaises(ValueError):
                    collect.Store("arxiv-1603.09320", "theo-source-02", subject="papers")
            finally:
                collect.COLLECTION, collect.RAW = old

    def test_link_and_claim_rules(self):
        import research_papers as rp
        import eprofiles as ep
        rp.reset_cache()
        data = rp.load()
        ok_art = {"artifact": {"repo": "o/r", "commit": "abc"}}
        self.assertTrue(rp.resolves("artifact:o/r", ep.find_record, ok_art))
        self.assertFalse(rp.resolves("artifact:o/r", ep.find_record, {}))
        self.assertTrue(rp.resolves("experiment:E8", ep.find_record))
        self.assertFalse(rp.resolves("experiment:E999", ep.find_record))
        self.assertTrue(rp.resolves("antirez-dec-0009", ep.find_record))
        self.assertFalse(rp.resolves("nobody-dec-0001", ep.find_record))
        # 'validated' without independent replication is rejected (peer review is not proof)
        pid = next(iter(data["papers"]), None)
        if pid:
            fake = {"id": pid + "-claim-9999", "paper_id": pid, "basis": "demonstrated-experiment",
                    "effectiveness": "validated", "replication": "code-available",
                    "evidence_ids": [], "versions": []}
            data["claims"][fake["id"]] = fake
            try:
                problems = rp.validate(ep.find_record)
                self.assertTrue(any("needs replication" in p for p in problems))
                self.assertTrue(any(fake["id"] + ": no evidence_ids" in p for p in problems))
            finally:
                rp.reset_cache()

    def test_repository_papers_validate(self):
        out = run("validate")
        self.assertEqual([p for p in out["data"]["problems"] if "claim" in p or "link" in p], [])

    def test_paper_ids_drill_down_everywhere(self):
        claim = "arxiv-1603.09320-claim-0005"
        self.assertEqual(run("trace", claim)["data"]["type"], "claim")
        self.assertEqual(run("papers", "--id", claim)["data"]["type"], "claim")
        link = run("trace", claim)["data"]["links"][0]["link"]
        self.assertEqual(run("trace", link)["data"]["type"], "link")
        ev = run("trace", claim)["data"]["record"]["evidence_ids"][0]
        self.assertIn(claim, run("trace", ev)["data"]["used_by"])

    def test_claim_pack_shows_code_releases(self):
        pack = run("papers", "HNSW hierarchy high dimensional")["data"]
        repos = {c["repo"] for item in pack["claims"] for c in item.get("code", [])}
        self.assertIn("https://github.com/nmslib/hnswlib", repos)

    def test_claim_search_hybrid_and_low_coverage(self):
        import eprofiles as ep
        import research_papers as rp
        claims = sorted(rp.load()["claims"])
        cal = rp._claims_calibration()
        fake = {"model": cal["model"], "url": "x"}
        orig = ep._dense_config, ep.dense_search
        try:
            ep._dense_config = lambda: (fake, None)
            # One claim far above the floor and unrelated by words: fusion must include it.
            ep.dense_search = lambda cfg, docs, cid, q: {
                c: (0.9 if c == claims[0] else 0.1) for c in claims}
            hits, backend, best = rp.ranked_claims("zzqx unrelated words")
            self.assertTrue(backend["retrieval"].startswith("hybrid-claims"))
            self.assertEqual([h[1] for h in hits], [claims[0]])
            self.assertEqual(rp.search("zzqx unrelated words")["result"], "matches")
            # Lexical hits but nothing semantically close: flagged, claims still returned.
            ep.dense_search = lambda cfg, docs, cid, q: {c: 0.2 for c in claims}
            pack = rp.search("position bias judge")
            self.assertEqual(pack["result"], "low-coverage")
            self.assertTrue(pack["claims"])
            self.assertIn("next", pack)
            # Service failure degrades to lexical and says so.
            def boom(*a):
                raise OSError("down")
            ep.dense_search = boom
            pack = rp.search("position bias judge")
            self.assertEqual(pack["retrieval"], "lexical-claims")
            self.assertIn("dense unavailable", pack["retrieval_reason"])
        finally:
            ep._dense_config, ep.dense_search = orig

    def test_match_adjacent_cutoff_and_weak_matches(self):
        out = run("match", "Add an LLM-judge step for agent pull requests",
                  "--role", "design the review loop and when it stops",
                  "--role", "state estimation and sensor fusion mathematics")["data"]
        cut = out["adjacent_cutoff"]
        self.assertEqual(cut["backend"], "lexical")  # tests force lexical retrieval
        loop, offdomain = out["roles"]
        floor = loop["adjacent_min_similarity"]
        self.assertGreaterEqual(floor, cut["min_best_similarity"])
        for c in loop["candidates"]:
            if c["tier"] == "adjacent":
                self.assertGreaterEqual(c["records"][0]["similarity"], floor)
        for w in loop["weak_matches"]:
            self.assertLess(w["similarity"], floor)
        everyone = sorted(e["id"] for e in run("list")["data"])

        def listed(role):
            return sorted([c["engineer_id"] for c in role["candidates"]] +
                          role["candidates_not_shown"] +
                          [w["engineer_id"] for w in role["weak_matches"]] + role["no_evidence"] +
                          role["paper_linked_without_role_evidence"])
        self.assertEqual(listed(loop), everyone)
        self.assertEqual(offdomain["candidates"], [])
        # per_role limits shown candidates without moving the rest into no_evidence
        one = run("match", "x", "--role", "choose between an opinionated formatter and a "
                  "configurable linter for code style enforcement", "--per-role", "1")["data"]["roles"][0]
        self.assertEqual(len(one["candidates"]), 1)
        self.assertTrue(one["candidates_not_shown"])
        self.assertEqual(listed(one), everyone)


if __name__ == "__main__":
    unittest.main()
