import tempfile
import unittest
from pathlib import Path

from sieve_harness.contracts import OBSERVATIONS, Contracts
from sieve_harness.diagnostics import compare
from sieve_harness.journal import Journal
from sieve_harness.operational_stats import attach_evaluation, build_report
from sieve_harness.privacy import Redactor
from sieve_harness.stats_reader import read_session


def usage(total):
    return {"total": total, "reported_count": 1, "missing_count": 0, "invalid_count": 0,
            "unit": "tokens", "basis": "provider_reported"}


def evaluation_fixture(task_id, attempt_id, artifact_revision, accepted=True, outcome="pass"):
    return {"schema_version": 1, "task_id": task_id, "attempt_id": attempt_id,
            "evaluator": "independent_configured_checks", "artifact_revision": artifact_revision,
            "assertions": [{"check_id": "protected-check", "outcome": outcome,
                            "evidence_ref": "protected-check.json", "evaluator_revision": "eval-rev-1"}],
            "accepted": accepted, "interventions": [], "active_effort_seconds": None}


def descriptor_fixture(baseline_id, artifact_revision):
    return {"schema_version": 1, "baseline_id": baseline_id, "task_class": "coding",
            "artifact_revision": artifact_revision, "report_ref": "report.json", "evaluation_ref": "evaluation.json",
            "comparison_profile": {"model": "configured-local-model", "serving_revision": None,
                                   "input_revision": "input-rev-1", "check_revision": "eval-rev-1", "cache_state": "cold"},
            "varied_factors": ["artifact_revision"]}


class ComparisonLineageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.contracts = Contracts()
        self.writer = Journal(Path(self.temp.name) / "state", "lineage", self.contracts, Redactor())
        self.addCleanup(self.writer.close)

    def observed_report(self, task_id, attempt_id, artifact_revision, session_id, elapsed_ns):
        self.writer.append("runtime.development.started", {"schema_version": 1, "task_id": task_id,
            "attempt_id": attempt_id, "parent_task_id": None, "base_revision": "base-rev", "config_ref": "config-rev",
            "session_id": session_id, "branch": None}, "urn:sieve-harness:development:1#/$defs/task_identity")
        self.writer.append("runtime.development.finished", {"schema_version": 1, "task_id": task_id,
            "attempt_id": attempt_id, "session_id": session_id, "base_revision": "base-rev", "status": "completed",
            "changed_paths": ["totals.py"], "summary": "Synthetic completion.", "limitations": [],
            "branch": None, "artifact_revision": artifact_revision}, "urn:sieve-harness:development:1#/$defs/handoff")
        start = max((event["payload"]["ended_ns"] for event in self.writer.events
                     if event["event_type"] == "runtime.operation.finished"), default=0)
        identity = "operation-" + str(len(self.writer.events))
        self.writer.append("runtime.operation.started", {"operation_id": identity,
            "parent_operation_id": None, "clock_domain": "synthetic-clock", "kind": "turn",
            "purpose": "turn", "started_ns": start, "references": {}}, OBSERVATIONS + "operation_started")
        self.writer.append("runtime.operation.finished", {"operation_id": identity,
            "clock_domain": "synthetic-clock", "ended_ns": start + elapsed_ns,
            "elapsed_ns": elapsed_ns, "status": "completed", "error_code": None},
            OBSERVATIONS + "operation_finished")
        return build_report(read_session(self.writer.path), self.contracts)

    def fixture(self, candidate_accepted=True, candidate_outcome="pass"):
        evaluation = evaluation_fixture("task-1", "attempt-1", "a" * 64)
        report = self.observed_report("task-1", "attempt-1", "a" * 64, "lineage", 500)
        attach_evaluation(report, evaluation, self.contracts)
        report["usage"]["input_tokens"] = usage(100)
        report["usage"]["output_tokens"] = usage(0)
        baseline = descriptor_fixture("baseline-1", "a" * 64)
        candidate_evaluation = evaluation_fixture("task-1", "attempt-1", "b" * 64,
            accepted=candidate_accepted, outcome=candidate_outcome)
        candidate_report = self.observed_report("task-1", "attempt-1", "b" * 64, "lineage", 300)
        attach_evaluation(candidate_report, candidate_evaluation, self.contracts)
        candidate_report["usage"]["input_tokens"] = usage(150)
        candidate_report["usage"]["output_tokens"] = usage(0)
        candidate = descriptor_fixture("candidate-1", "b" * 64)
        return baseline, candidate, report, candidate_report, evaluation, candidate_evaluation

    def test_bound_lineage_retains_supported_deltas(self):
        baseline, candidate, before, after, evaluation, candidate_evaluation = self.fixture()
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "no_regression_observed")
        self.assertEqual(result["reasons"], [])
        self.assertEqual(result["observed_deltas"], {"input_tokens": 50, "output_tokens": 0, "observed_time_ns": 300})

    def test_report_from_another_task_or_attempt_is_insufficient_evidence(self):
        baseline, candidate, before, after, evaluation, candidate_evaluation = self.fixture()
        before["task"]["task_id"] = "task-other"
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "insufficient_evidence")
        self.assertIn("report_task_mismatch", result["reasons"])
        self.assertEqual(result["observed_deltas"], {})
        after["task"]["attempt_id"] = "attempt-other"
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "insufficient_evidence")
        self.assertIn("report_attempt_mismatch", result["reasons"])
        self.assertEqual(result["observed_deltas"], {})

    def test_contradictory_artifact_and_session_identity_are_insufficient_evidence(self):
        baseline, candidate, before, after, evaluation, candidate_evaluation = self.fixture()
        before["task"]["artifact_revision"] = "c" * 64
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "insufficient_evidence")
        self.assertIn("report_artifact_mismatch", result["reasons"])
        self.assertEqual(result["observed_deltas"], {})
        after["source"]["session_id"] = "other-session"
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "insufficient_evidence")
        self.assertIn("report_session_mismatch", result["reasons"])
        self.assertEqual(result["observed_deltas"], {})

    def test_missing_legacy_binding_still_compares_correctness_without_deltas(self):
        baseline, candidate, before, after, evaluation, candidate_evaluation = self.fixture()
        before["task"]["artifact_revision"] = None
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "no_regression_observed")
        self.assertEqual(result["reasons"], [])
        self.assertEqual(result["observed_deltas"], {})
        after["task"]["artifact_revision"] = None
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "no_regression_observed")
        self.assertEqual(result["observed_deltas"], {})

    def test_missing_report_task_lineage_remains_readable_without_deltas(self):
        baseline, candidate, before, after, evaluation, candidate_evaluation = self.fixture()
        before["task"] = None
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "no_regression_observed")
        self.assertEqual(result["reasons"], [])
        self.assertEqual(result["observed_deltas"], {})

    def test_contradictory_attached_evaluation_ref_is_insufficient_evidence(self):
        baseline, candidate, before, after, evaluation, candidate_evaluation = self.fixture()
        before["task"]["evaluation_ref"] = "0" * 64
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "insufficient_evidence")
        self.assertIn("report_evaluation_ref_mismatch", result["reasons"])
        self.assertEqual(result["observed_deltas"], {})

    def test_negative_correctness_control_still_reports_regression(self):
        baseline, candidate, before, after, evaluation, candidate_evaluation = self.fixture(
            candidate_accepted=False, candidate_outcome="fail")
        result = compare(baseline, candidate, before, after, evaluation, candidate_evaluation)
        self.assertEqual(result["correctness"], "regression")
        self.assertEqual([item["check_id"] for item in result["failed_assertions"]], ["protected-check"])
        self.assertEqual(result["observed_deltas"], {"input_tokens": 50, "output_tokens": 0, "observed_time_ns": 300})

    def test_fixture_reports_conform_to_the_published_report_contract(self):
        baseline, candidate, before, after, evaluation, candidate_evaluation = self.fixture()
        self.contracts.validate("urn:sieve-harness:metrics-report:2", before)
        self.contracts.validate("urn:sieve-harness:metrics-report:2", after)
        self.contracts.validate("urn:sieve-harness:development:1#/$defs/baseline", baseline)
        self.contracts.validate("urn:sieve-harness:development:1#/$defs/evaluation", evaluation)


if __name__ == "__main__":
    unittest.main()
