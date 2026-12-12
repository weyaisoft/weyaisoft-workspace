import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sieve_harness.contracts import OBSERVATIONS, Contracts
from sieve_harness.journal import Journal
from sieve_harness.operational_stats import build_report
from sieve_harness.privacy import Redactor, canonical
from sieve_harness.runtime import Runtime
from sieve_harness.stats_reader import read_session
from test_proactive import FixtureCounter, MeasuredProvider
from test_runtime import answer


ROOT = Path(__file__).resolve().parents[1]


def source_contents(root):
    return {str(path.relative_to(root)): path.read_bytes() if path.is_file() else None
            for path in root.rglob("*")}


def finding(kind="phase_concentration", code="largest_observed_phase_turn", refs=()):
    return {"kind": kind, "evidence_refs": list(refs), "message_code": code,
            "next_action": "inspect_phase_boundaries_and_unattributed_time"}


class DiagnosticDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.writer = Journal(self.root / "state", "delivery", Contracts(), Redactor())
        self.addCleanup(self.writer.close)

    def record(self, findings):
        return self.writer.append("runtime.diagnostics.reported", {"findings": findings},
                                  OBSERVATIONS + "diagnostic_result")

    def test_latest_recorded_findings_are_projected_without_analyzer_work(self):
        self.record([finding("insufficient_evidence", "no_measured_pattern")])
        refs = [{"journal_id": "j", "stream_id": "main", "event_id": "e"}]
        latest = self.record([finding(refs=refs)])
        before = source_contents(self.writer.path)
        with patch("sieve_harness.diagnostics.findings", side_effect=AssertionError("analyzer must not run")):
            report = build_report(read_session(self.writer.path))
        self.assertEqual(report["diagnostics"], [finding(refs=refs)])
        self.assertEqual(report["diagnostics"][0]["evidence_refs"], refs)
        self.assertNotIn("no_measured_pattern", canonical(report["diagnostics"]))
        self.assertEqual(before, source_contents(self.writer.path))
        self.assertEqual(latest["event_id"], self.writer.events[-1]["event_id"])

    def test_no_findings_stays_empty_and_report_v1_is_unchanged(self):
        from sieve_harness.stats_projection import build_report as legacy_report
        snapshot = read_session(self.writer.path)
        self.assertEqual(build_report(snapshot)["diagnostics"], [])
        self.assertNotIn("diagnostics", legacy_report(snapshot))

    def test_cli_v2_delivers_recorded_findings_and_v1_stays_compatible(self):
        refs = [{"journal_id": "j", "stream_id": "main", "event_id": "e"}]
        self.record([finding(refs=refs)])
        before = source_contents(self.writer.path)
        base = [sys.executable, "-B", "-m", "sieve_harness.stats", "--session-dir", str(self.writer.path)]
        result = subprocess.run(base + ["--report-version", "2", "--format", "json"], cwd=ROOT,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["diagnostics"], [finding(refs=refs)])
        legacy = subprocess.run(base + ["--format", "json"], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(legacy.returncode, 0, legacy.stderr)
        self.assertNotIn("diagnostics", json.loads(legacy.stdout))
        self.assertEqual(before, source_contents(self.writer.path))


class RecordedEnabledTurnDeliveryTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.work = self.root / "workspace"
        self.work.mkdir()
        self.path = self.root / "config.json"
        self.config = json.loads((ROOT / "templates/runtime-v5.example.json").read_text())
        self.config.update(workspace=str(self.work), state_dir=str(self.root / "state"), instructions="Test.")
        self.config["tools"]["enabled"] = ["read_file"]
        self.config["context"].update(context_window_tokens=2100, headroom_tokens=500, recent_exchanges=1)
        self.config["context"]["auto_compact"] = False
        self.config["observability"]["diagnostics"] = True

    async def runtime(self, responses=()):
        self.path.write_text(json.dumps(self.config))
        provider = MeasuredProvider(responses)
        runtime = await Runtime.open(self.path, None, lambda _: provider, counter_factory=FixtureCounter)
        self.addAsyncCleanup(runtime.close)
        return runtime, provider

    async def test_enabled_turn_findings_reach_the_report_and_cli(self):
        runtime, _ = await self.runtime([answer("READY")])
        self.assertEqual(await runtime.run_turn("Test"), "READY")
        recorded = [event["payload"]["findings"] for event in runtime.journal.events
                    if event["event_type"] == "runtime.diagnostics.reported"]
        self.assertEqual(len(recorded), 1)
        before = source_contents(runtime.journal.path)
        with patch("sieve_harness.diagnostics.findings", side_effect=AssertionError("analyzer must not run")):
            report = build_report(read_session(runtime.journal.path))
        self.assertEqual(report["diagnostics"], recorded[0])
        self.assertTrue(any(item["kind"] == "phase_concentration" for item in report["diagnostics"]))
        self.assertEqual(before, source_contents(runtime.journal.path))
        result = subprocess.run([sys.executable, "-B", "-m", "sieve_harness.stats",
                                 "--session-dir", str(runtime.journal.path),
                                 "--report-version", "2", "--format", "json"],
                                cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["diagnostics"], recorded[0])


if __name__ == "__main__":
    unittest.main()
