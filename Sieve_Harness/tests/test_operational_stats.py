import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from sieve_harness.contracts import COUNTED, OBSERVATIONS, Contracts
from sieve_harness.diagnostics import compare, findings
from sieve_harness.journal import Journal
from sieve_harness.operational_stats import build_report
from sieve_harness.privacy import Redactor, canonical
from sieve_harness.stats import render_text
from sieve_harness.stats_reader import StatsError, read_session


ROOT = Path(__file__).resolve().parents[1]


class OperationalStatsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.writer = Journal(Path(self.temp.name) / "state", "operational", Contracts(), Redactor())
        self.addCleanup(self.writer.close)

    def start(self, identity, start, parent=None, domain="first", kind="turn"):
        return self.writer.append("runtime.operation.started", {"operation_id": identity,
            "parent_operation_id": parent, "clock_domain": domain, "kind": kind, "purpose": None,
            "started_ns": start, "references": {}}, OBSERVATIONS + "operation_started")

    def finish(self, identity, end, elapsed, domain="first"):
        return self.writer.append("runtime.operation.finished", {"operation_id": identity,
            "clock_domain": domain, "ended_ns": end, "elapsed_ns": elapsed,
            "status": "completed", "error_code": None}, OBSERVATIONS + "operation_finished")

    def test_overlapping_children_and_distinct_clock_domains_are_not_double_counted(self):
        self.start("parent", 0)
        self.start("a", 10, "parent", kind="provider_request")
        self.start("b", 20, "parent", kind="provider_request")
        self.finish("a", 50, 40)
        self.finish("b", 60, 40)
        self.finish("parent", 100, 100)
        self.start("next-process", 0, domain="restart")
        self.finish("next-process", 25, 25, domain="restart")
        report = build_report(read_session(self.writer.path))
        self.assertEqual(report["operations"]["observed_time_ns"], 125)
        parent = next(item for item in report["operations"]["items"] if item["operation_id"] == "parent")
        self.assertEqual(parent["unattributed_ns"], 50)
        provider = next(item for item in report["operations"]["by_kind"] if item["kind"] == "provider_request")
        self.assertEqual((provider["inclusive_ns"], provider["union_ns"]), (80, 50))

    def test_incomplete_and_orphan_intervals_never_gain_elapsed_time(self):
        self.start("parent", 0)
        self.start("unfinished", 20, "parent")
        self.finish("parent", 100, 100)
        self.finish("orphan", 10000, 9000)
        report = build_report(read_session(self.writer.path))["operations"]
        self.assertEqual((report["unresolved"], report["orphan_terminals"]), (1, 1))
        self.assertEqual(report["coverage"], "partial")
        self.assertEqual(report["observed_time_ns"], 100)
        self.assertIsNone(report["items"][0]["unattributed_ns"])
        self.assertTrue(all(item["elapsed_ns"] is None for item in report["items"][1:]))

    def test_conflicting_clock_and_parent_observations_fail(self):
        self.start("a", 20)
        self.finish("a", 30, 15)
        with self.assertRaisesRegex(StatsError, "inconsistent"):
            build_report(read_session(self.writer.path))

    def test_counter_mismatch_is_visible_with_original_evidence(self):
        self.writer.append("runtime.context.counted", {
            "measurement_id": "count-1", "config_ref": "config", "serialized_sha256": "0" * 64,
            "purpose": "turn", "counter_ref": "synthetic", "input_tokens": 50,
            "capacity_tokens": 1000, "headroom_tokens": 100, "capacity_source": "configured",
            "service_capacity_tokens": None, "source_refs": []}, COUNTED + "count_payload")
        event = self.writer.append("runtime.context.count_compared", {"request_id": "r", "measurement_id": "count-1",
            "counted_tokens": 50, "reported_tokens": 51, "status": "mismatch"}, COUNTED + "comparison_payload")
        snapshot = read_session(self.writer.path)
        report = build_report(snapshot)
        self.assertEqual(report["counting"], {"measurements": 1, "peak_input_tokens": 50,
            "matched": 0, "mismatch": 1, "missing": 0, "orphan_comparisons": 0})
        finding = next(item for item in findings(report, snapshot) if item["kind"] == "count_mismatch")
        self.assertEqual(finding["evidence_refs"][0]["event_id"], event["event_id"])

    def test_real_cli_formats_agree_and_source_bytes_remain_identical(self):
        self.start("a", 0)
        self.finish("a", 12, 12)
        before = {p.name: p.read_bytes() for p in self.writer.path.iterdir()}
        base = [sys.executable, "-B", "-m", "sieve_harness.stats", "--session-dir", str(self.writer.path), "--report-version", "2"]
        result = subprocess.run(base + ["--format", "json"], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        text = subprocess.run(base + ["--format", "text"], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(text.stdout, render_text(report) + "\n")
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.writer.path.iterdir()})

    def test_legitimate_complete_tool_repeats_do_not_become_friction(self):
        for n in range(3):
            self.writer.append("runtime.tool.finished", {"call_id": "call-" + str(n), "attempt_id": "attempt-" + str(n),
                "status": "completed", "message": {"role": "tool", "tool_call_id": "call-" + str(n), "content": "private sentinel"},
                "exit_code": None, "coverage": "complete", "part_id": "p"}, "tool_result_payload")
        snapshot = read_session(self.writer.path)
        result = findings(build_report(snapshot), snapshot)
        self.assertFalse(any(item["kind"] == "tool_friction" for item in result))
        self.assertNotIn("private sentinel", canonical(result))

    def test_selected_baseline_requires_compatible_independent_evidence(self):
        baseline = json.loads((ROOT / "templates/development-baseline.example.json").read_text())
        evaluation = json.loads((ROOT / "templates/development-evaluation.example.json").read_text())
        report = build_report(read_session(self.writer.path))
        candidate, after = copy.deepcopy(baseline), copy.deepcopy(evaluation)
        candidate["baseline_id"] = "candidate"
        candidate["artifact_revision"] = after["artifact_revision"] = "candidate-tree"
        after["accepted"] = False
        after["assertions"][0]["outcome"] = "fail"
        result = compare(baseline, candidate, report, report, evaluation, after)
        self.assertEqual(result["correctness"], "regression")
        self.assertEqual(result["performance"], "insufficient_variability_evidence")
        candidate["comparison_profile"]["input_revision"] = "different-task"
        self.assertEqual(compare(baseline, candidate, report, report, evaluation, after)["correctness"], "insufficient_evidence")
        candidate["comparison_profile"] = copy.deepcopy(baseline["comparison_profile"])
        after["assertions"][0]["outcome"] = "unknown"
        self.assertEqual(compare(baseline, candidate, report, report, evaluation, after)["correctness"], "insufficient_evidence")


if __name__ == "__main__":
    unittest.main()
