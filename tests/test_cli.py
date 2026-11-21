import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "tools" / "eprofiles.py"
MCP = ROOT / "tools" / "eprofiles_mcp.py"
sys.path.insert(0, str(ROOT / "tools"))
import collect  # noqa: E402


def run(*args):
    proc = subprocess.run([sys.executable, str(CLI), *args], capture_output=True, text=True,
                          encoding="utf-8", cwd=ROOT, check=True)
    return json.loads(proc.stdout)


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
        self.assertIn("theo", qs["q-orchestration"]["gaps"])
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


if __name__ == "__main__":
    unittest.main()
