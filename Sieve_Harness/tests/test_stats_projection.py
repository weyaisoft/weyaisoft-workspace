import copy
from contextlib import redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from sieve_harness.contracts import BUDGET, EXTENSION, Contracts
from sieve_harness.journal import Journal
from sieve_harness.privacy import Redactor, canonical
from sieve_harness.stats import render_text
from sieve_harness.stats_projection import build_report
from sieve_harness.stats_reader import StatsError, read_session


ROOT = Path(__file__).resolve().parents[1]
SENTINEL = "synthetic-private-content-do-not-export"


class StatsProjectionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.contracts = Contracts()
        self.writer = Journal(self.root / "state", "synthetic", self.contracts, Redactor())
        self.addCleanup(self.writer.close)
        self.session = self.writer.path

    def emit(self, kind, payload=None, schema="lifecycle_payload"):
        return self.writer.append("runtime." + kind, payload or {}, schema)

    def requested(self, identity, purpose="turn", version=2):
        body = {"model": "synthetic-model", "messages": [{"role": "user", "content": SENTINEL}],
                "stream": False, "temperature": 0}
        if version < 3:
            body["max_tokens"] = 10
        return self.emit("model.requested", {"request_id": identity, "purpose": purpose,
            "body": body, "config_ref": "synthetic-config", "source_refs": []},
            (BUDGET if version == 3 else EXTENSION) + "request_payload")

    def dispatched(self, request, digest=None):
        p = request["payload"]
        return self.emit("model.dispatched", {"request_id": p["request_id"], "purpose": p["purpose"],
            "serialized_sha256": digest or hashlib.sha256(canonical(p["body"]).encode()).hexdigest()},
            EXTENSION + "dispatch_payload")

    def responded(self, identity, usage=None, purpose="turn", version=2):
        payload = {"request_id": identity, "purpose": purpose, "part_id": "synthetic-part",
                   "usage": usage or {}, "message": {"role": "assistant", "content": SENTINEL}}
        if version == 3:
            payload["finish_reason"] = "stop"
        return self.emit("model.responded", payload,
                         (BUDGET if version == 3 else EXTENSION) + "response_payload")

    def tool_request(self, attempt, call="reused-provider-alias", name="read_file"):
        return self.emit("tool.requested", {"call_id": call, "attempt_id": attempt,
            "name": name, "arguments_json": json.dumps({"path": SENTINEL})}, "tool_request_payload")

    def tool_start(self, attempt, call="reused-provider-alias"):
        return self.emit("tool.started", {"call_id": call, "attempt_id": attempt}, "tool_started_payload")

    def tool_result(self, attempt, status="completed", coverage="complete", call="reused-provider-alias", name=None):
        payload = {"call_id": call, "attempt_id": attempt, "status": status, "exit_code": None,
            "coverage": coverage, "part_id": "synthetic-part", "message": {
                "role": "tool", "tool_call_id": call, "content": SENTINEL}}
        if name:
            payload["evidence"] = {"tool": name, "manifest_revision": "1"}
        return self.emit("tool.finished", payload,
                         EXTENSION + "tool_result_payload" if name else "tool_result_payload")

    def report(self):
        return build_report(read_session(self.session, self.contracts), self.contracts)

    def cli(self, *args):
        return subprocess.run([sys.executable, "-B", "-m", "sieve_harness.stats", *args],
                              cwd=ROOT, capture_output=True, text=True)

    def test_cli_json_text_empty_and_read_only_with_active_writer(self):
        self.emit("session.started")
        request = self.requested("first", version=3)
        self.dispatched(request)
        self.responded("first", {"prompt_tokens": 0, "completion_tokens": 2}, version=3)
        before = {p.name: (p.read_bytes(), p.stat().st_mode) for p in self.session.iterdir()}
        result = self.cli("--session-dir", str(self.session), "--format", "json")
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.contracts.validate("urn:sieve-harness:metrics-report:1", report)
        self.assertEqual(report["requests"]["total"], {
            "requested": 1, "dispatched": 1, "responded": 1, "unresolved": 0,
            "orphan_dispatches": 0, "orphan_responses": 0})
        self.assertEqual(report["usage"]["input_tokens"]["total"], 0)
        text = self.cli("--session-dir", str(self.session), "--format", "text")
        self.assertEqual(text.returncode, 0, text.stderr)
        self.assertEqual(text.stdout, render_text(report) + "\n")
        self.assertNotIn(SENTINEL, result.stdout + result.stderr + text.stdout + text.stderr)
        self.assertEqual(before, {p.name: (p.read_bytes(), p.stat().st_mode) for p in self.session.iterdir()})

    def test_usage_missing_invalid_and_components_do_not_double_count(self):
        self.responded("orphan-1", {"prompt_tokens": 10, "completion_tokens": 0,
            "prompt_tokens_details": {"cached_tokens": 4}, "completion_tokens_details": {"reasoning_tokens": 0}})
        self.responded("orphan-2", {"prompt_tokens": True, "completion_tokens": -1,
                                  "prompt_tokens_details": None, "completion_tokens_details": {}})
        self.responded("orphan-3", {"prompt_tokens": 2.0, "completion_tokens": "3",
                                  "completion_tokens_details": {"reasoning_tokens": False}})
        self.responded("orphan-4")
        r = self.report()
        expected = {
            "input_tokens": (10, 1, 1, 2), "output_tokens": (0, 1, 1, 2),
            "cached_input_tokens": (4, 1, 2, 1), "reasoning_tokens": (0, 1, 2, 1)}
        for name, values in expected.items():
            self.assertEqual(tuple(r["usage"][name][k] for k in
                                   ("total", "reported_count", "missing_count", "invalid_count")), values)
        self.assertEqual(r["requests"]["total"]["orphan_responses"], 4)
        self.assertTrue({"missing_usage", "invalid_usage", "orphan_observations"} <= set(r["warnings"]))

    def test_request_purposes_unresolved_and_bytes_match_independent_observations(self):
        events = []
        for purpose in ("turn", "summary", "assessment"):
            event = self.requested(purpose, purpose)
            events.append(event)
            self.dispatched(event)
            if purpose != "summary":
                self.responded(purpose, {"prompt_tokens": 1}, purpose)
        r = self.report()
        sizes = [len(json.dumps(e["payload"]["body"], sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()) for e in events]
        self.assertEqual(r["request_bytes"]["total"], sum(sizes))
        self.assertEqual(r["request_bytes"]["peak"], max(sizes))
        self.assertEqual(r["requests"]["total"]["requested"], 3)
        self.assertEqual(r["requests"]["summary"]["unresolved"], 1)
        self.assertEqual(r["requests"]["assessment"]["responded"], 1)

    def test_prior_orphan_response_is_not_retroactively_matched(self):
        self.responded("late-request")
        self.requested("late-request")
        r = self.report()["requests"]["total"]
        self.assertEqual((r["orphan_responses"], r["unresolved"]), (1, 1))

    def test_bad_request_digest_purpose_or_repeated_terminal_rejected(self):
        request = self.requested("bad")
        self.dispatched(request, "0" * 64)
        with self.assertRaisesRegex(StatsError, "digest"):
            self.report()
        for events in (
            [("model.requested", request["payload"], EXTENSION + "request_payload"),
             ("model.responded", {"request_id": "bad", "purpose": "summary", "part_id": "part",
                "message": {"role": "assistant", "content": SENTINEL}, "usage": {}}, EXTENSION + "response_payload")],
            [("model.requested", request["payload"], EXTENSION + "request_payload")] * 2,
        ):
            snapshot = read_session(self.session, self.contracts)
            snapshot.events = [{"event_type": "runtime." + k, "payload": p} for k, p, s in events]
            with self.assertRaisesRegex(StatsError, "Conflicting request"):
                build_report(snapshot, self.contracts)

    def test_attempts_reusing_provider_alias_remain_separate_and_reconcile(self):
        for attempt, status, coverage in (("a", "completed", "complete"), ("b", "cancelled", "truncated"),
                                         ("c", "unknown", "partial"), ("d", "failed", "redacted"),
                                         ("e", "timed_out", "complete")):
            self.tool_request(attempt)
            self.tool_start(attempt)
            self.tool_result(attempt, status, coverage, name="read_file")
        self.tool_request("unfinished")
        self.tool_start("orphan-start")
        self.tool_result("orphan-result", name="search_text")
        self.tool_result("orphan-unknown")
        r = self.report()["tools"]
        self.assertEqual((r["requested"], r["started"], r["finished"], r["unresolved"]), (6, 6, 7, 1))
        self.assertEqual((r["orphan_starts"], r["orphan_results"]), (1, 2))
        for field in ("requested", "started", "finished", "unresolved"):
            self.assertEqual(r[field], sum(row[field] for row in r["by_tool"]))
        for field in ("outcomes", "coverage"):
            for key, count in r[field].items():
                self.assertEqual(count, sum(row[field][key] for row in r["by_tool"]))
        self.assertEqual(next(x for x in r["by_tool"] if x["tool"] == "read_file")["manifest_revisions"], ["1"])

    def test_conflicting_tool_identity_and_repeated_result_rejected(self):
        self.tool_request("a")
        self.tool_result("a", name="search_text")
        with self.assertRaisesRegex(StatsError, "tool identity"):
            self.report()
        self.writer.events[-1]["payload"]["evidence"]["tool"] = "read_file"
        snapshot = read_session(self.session, self.contracts)
        snapshot.events[-1]["payload"]["evidence"]["tool"] = "read_file"
        snapshot.events.append(copy.deepcopy(snapshot.events[-1]))
        with self.assertRaisesRegex(StatsError, "tool attempt"):
            build_report(snapshot, self.contracts)

    def test_restart_does_not_close_previous_turn_or_uncertain_action(self):
        self.emit("turn.started")
        self.tool_request("uncertain")
        self.emit("session.resumed")
        self.emit("turn.started")
        self.emit("turn.finished")
        self.emit("turn.failed", {"reason": SENTINEL})
        self.emit("turn.cancelled", {"reason": "cancelled"})
        r = self.report()
        self.assertEqual(r["turns"], {"started": 2, "finished": 1, "failed": 1,
                                      "cancelled": 1, "unresolved": 1, "orphan_terminals": 2})
        self.assertEqual(r["tools"]["unresolved"], 1)
        self.assertIn("task_acceptance", r["unavailable"])
        self.assertNotIn(SENTINEL, json.dumps(r))

    def test_compaction_counts_only_explicit_cancellation(self):
        p = {"compaction_id": "c", "source_snapshot_ref": "snapshot", "prior_context_ref": "prior", "source_refs": []}
        for stage in ("requested", "prepared"):
            self.emit("compaction." + stage, p, "compaction_payload")
        self.emit("compaction.committed", {**p, "new_context_ref": "new", "summary_text": SENTINEL,
            "messages": [], "message_sources": []}, "compaction_commit_payload")
        self.emit("compaction.failed", {**p, "error": "cancelled"}, "compaction_payload")
        self.emit("compaction.failed", {**p, "error": "possibly cancelled: " + SENTINEL}, "compaction_payload")
        self.assertEqual(self.report()["compactions"], {"requested": 1, "prepared": 1, "committed": 1, "failed": 2, "cancelled": 1})

    def test_cli_errors_do_not_echo_invalid_arguments_or_corrupt_source(self):
        for args in (("--session-dir", SENTINEL), ("--session-dir", str(self.session), "--format", SENTINEL),
                     ("--" + SENTINEL,)):
            result = self.cli(*args)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn(SENTINEL, result.stdout + result.stderr)
            self.assertNotIn("Traceback", result.stderr)
        (self.session / "segment-000001.jsonl").write_text('{"' + SENTINEL + '":invalid}\n')
        result = self.cli("--session-dir", str(self.session), "--format", "json")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")
        self.assertNotIn(SENTINEL, result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_cli_has_no_writer_provider_tool_hook_or_process_boundary(self):
        self.emit("session.started")
        script = '''
import importlib.abc, os, sys
class Blocker(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname.split('.')[:2] in [["sieve_harness", x] for x in
            ("runtime", "journal", "provider", "tools", "hooks", "compaction", "assessment")]:
            raise AssertionError("Forbidden runtime import")
sys.meta_path.insert(0, Blocker())
def audit(event, args):
    if event in ("subprocess.Popen", "os.system", "socket.__new__"):
        raise AssertionError("Forbidden process or network boundary")
    if event == "open" and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND):
        raise AssertionError("Forbidden write boundary")
sys.addaudithook(audit)
from sieve_harness.stats import main
raise SystemExit(main(["--session-dir", sys.argv[1], "--format", "json"]))
'''
        result = subprocess.run([sys.executable, "-B", "-c", script, str(self.session)],
                                cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["sessions"]["started"], 1)

    def test_cli_declares_partial_and_growing_prefixes_without_recovery_or_mutation(self):
        from unittest.mock import patch
        from sieve_harness import stats, stats_reader
        self.emit("turn.started")
        segment = self.session / "segment-000001.jsonl"
        tail = b'{"private-incomplete":'
        with segment.open("ab") as target:
            target.write(tail)
        before = segment.read_bytes()
        result = self.cli("--session-dir", str(self.session), "--format", "json")
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertEqual(report["source"]["partial_tail_bytes"], len(tail))
        self.assertEqual(report["turns"]["unresolved"], 1)
        self.assertEqual(segment.read_bytes(), before)
        original = stats_reader._read_prefix
        appended = False

        def append(fd, cutoff):
            nonlocal appended
            data = original(fd, cutoff)
            if not appended:
                appended = True
                with segment.open("ab") as target:
                    target.write(b'"growing"}')
            return data

        output = io.StringIO()
        with patch.object(stats_reader, "_read_prefix", append), redirect_stdout(output):
            self.assertEqual(stats.main(["--session-dir", str(self.session), "--format", "json"]), 0)
        report = json.loads(output.getvalue())
        self.assertEqual(report["source"]["segments"][0]["cutoff_bytes"], len(before))
        self.assertEqual(report["source"]["segments"][0]["sha256"], hashlib.sha256(before).hexdigest())
        self.assertEqual(report["source"]["partial_tail_bytes"], len(tail))
        self.assertFalse((self.session / "segment-000002.jsonl").exists())


if __name__ == "__main__":
    unittest.main()
