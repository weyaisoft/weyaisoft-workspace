import argparse
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from sieve_harness.contracts import DEVELOPMENT, Contracts, load_config
from sieve_harness.development import run_task, snapshot
from sieve_harness.journal import Journal
from sieve_harness.operational_stats import attach_evaluation, build_report
from sieve_harness.privacy import Redactor, canonical
from sieve_harness.runtime import Runtime
from sieve_harness.stats_reader import StatsError, read_session
from test_runtime import ScriptedProvider, answer, call


ROOT = Path(__file__).resolve().parents[1]
REVISION = "a" * 64
OTHER_REVISION = "b" * 64


def evaluation(revision, accepted=True, rejections=None):
    value = {"schema_version": 1, "task_id": "task-1", "attempt_id": "attempt-1",
             "evaluator": "independent_configured_checks", "artifact_revision": revision,
             "assertions": [{"check_id": "check-1", "outcome": "pass", "evidence_ref": "evidence-1",
                             "evaluator_revision": "evaluator-1"}],
             "accepted": accepted, "interventions": [], "active_effort_seconds": None}
    if rejections is not None:
        value["binding_rejections"] = rejections
    return value


class ReportBindingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.writer = Journal(Path(self.temp.name) / "state", "operational", Contracts(), Redactor())
        self.addCleanup(self.writer.close)

    def observed_task(self, artifact_revision):
        self.writer.append("runtime.development.started", {"schema_version": 1,
            "task_id": "task-1", "attempt_id": "attempt-1", "parent_task_id": None,
            "session_id": "session-1", "base_revision": "base-1", "config_ref": "config-1",
            "branch": "sieve-harness/task"}, DEVELOPMENT + "task_identity")
        handoff = {"schema_version": 1, "task_id": "task-1", "attempt_id": "attempt-1",
                   "session_id": "session-1", "base_revision": "base-1", "status": "completed",
                   "changed_paths": ["value.txt"], "summary": "Implemented.", "limitations": [],
                   "branch": "sieve-harness/task"}
        if artifact_revision is not None:
            handoff["artifact_revision"] = artifact_revision
        self.writer.append("runtime.development.finished", handoff, DEVELOPMENT + "handoff")
        return build_report(read_session(self.writer.path))

    def test_matching_handoff_binding_attaches_evaluation(self):
        report = self.observed_task(REVISION)
        self.assertEqual(report["task"]["artifact_revision"], REVISION)
        attached = attach_evaluation(report, evaluation(REVISION))
        self.assertIs(attached["task"]["accepted"], True)
        self.assertEqual(attached["task"]["artifact_revision"], REVISION)
        self.assertNotIn("task_acceptance", attached["unavailable"])

    def test_mismatched_attachment_is_rejected_without_mutating_report(self):
        report = self.observed_task(REVISION)
        before = copy.deepcopy(report)
        with self.assertRaises(StatsError):
            attach_evaluation(report, evaluation(OTHER_REVISION))
        self.assertEqual(report, before)

    def test_legacy_handoff_without_binding_keeps_explicit_evaluation_behavior(self):
        report = self.observed_task(None)
        self.assertIsNone(report["task"]["artifact_revision"])
        attached = attach_evaluation(report, evaluation(OTHER_REVISION))
        self.assertIs(attached["task"]["accepted"], True)
        self.assertEqual(attached["task"]["artifact_revision"], OTHER_REVISION)

    def test_schema_rejects_accepted_evaluation_with_binding_rejections(self):
        contracts = Contracts()
        with self.assertRaises(ValueError):
            contracts.validate(DEVELOPMENT + "evaluation", evaluation(REVISION, rejections=["branch_changed"]))
        contracts.validate(DEVELOPMENT + "evaluation", evaluation(REVISION, rejections=[]))
        contracts.validate(DEVELOPMENT + "evaluation", evaluation(REVISION))
        contracts.validate(DEVELOPMENT + "evaluation", evaluation(REVISION, accepted=False,
                                                                  rejections=["artifact_revision_changed"]))


class HandoffSnapshotTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.work = self.root / "workspace"
        self.work.mkdir()
        (self.work / "value.txt").write_text("broken\n")
        subprocess.run(["git", "init", "-q", str(self.work)], check=True)
        subprocess.run(["git", "add", "."], cwd=self.work, check=True)
        subprocess.run(["git", "-c", "user.name=weyaisoft", "-c", "user.email=noreply@weyaisoft.com",
                        "commit", "-qm", "Synthetic fixture"], cwd=self.work, check=True)
        self.config = json.loads((ROOT / "templates/runtime-v5.example.json").read_text())
        self.config.update(workspace=str(self.work), state_dir=str(self.root / "state"))
        self.config["context"]["auto_compact"] = False
        self.config["tools"]["enabled"] = ["write_file"]
        self.config["continuity"]["instructions"]["enabled"] = False
        self.path = self.root / "config.json"
        self.path.write_text(json.dumps(self.config))
        self.task = json.loads((ROOT / "templates/development-task.example.json").read_text())
        self.task.update(workspace=str(self.work), owned_paths=["value.txt"],
            base_revision=subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work, text=True).strip(),
            config_ref=hashlib.sha256(canonical(load_config(self.path)[0]).encode()).hexdigest(),
            checks=[])
        self.task_path = self.root / "task.json"
        self.task_path.write_text(json.dumps(self.task))
        self.run_args = argparse.Namespace(task=str(self.task_path), config=str(self.path),
                                           output_dir=str(self.root / "run"))

    async def test_handoff_revision_comes_from_the_observed_after_snapshot(self):
        original = Runtime.open
        provider = ScriptedProvider([call("write_file", {"path": "value.txt", "content": "fixed\n"}),
                                     answer("Implemented.")])

        async def opening(path, session=None):
            return await original(path, session, provider_factory=lambda _: provider)

        with patch.object(Runtime, "open", opening):
            handoff = await run_task(self.run_args)
        self.assertEqual(handoff["changed_paths"], ["value.txt"])
        self.assertEqual(handoff["artifact_revision"],
                         hashlib.sha256(canonical(snapshot(self.work)).encode()).hexdigest())


if __name__ == "__main__":
    unittest.main()
