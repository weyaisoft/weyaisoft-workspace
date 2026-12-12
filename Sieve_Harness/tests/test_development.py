import argparse
import asyncio
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from sieve_harness.contracts import DEVELOPMENT, Contracts, load_config
from sieve_harness.development import evaluate, run_task, snapshot
from sieve_harness.operational_stats import build_report
from sieve_harness.privacy import canonical
from sieve_harness.runtime import Runtime
from sieve_harness.stats_reader import read_session
from test_runtime import ScriptedProvider, answer, call


ROOT = Path(__file__).resolve().parents[1]


class DevelopmentTests(unittest.IsolatedAsyncioTestCase):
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
        self.checker = self.root / "protected-check.py"
        self.checker.write_text("from pathlib import Path\nassert Path('value.txt').read_text() == 'fixed\\n'\n")
        self.task = json.loads((ROOT / "templates/development-task.example.json").read_text())
        self.task.update(workspace=str(self.work), owned_paths=["value.txt"],
            base_revision=subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=self.work, text=True).strip(),
            config_ref=hashlib.sha256(canonical(load_config(self.path)[0]).encode()).hexdigest(),
            checks=[{"check_id": "protected-value", "command": [sys.executable, "-B", str(self.checker)]}])
        self.task_path = self.root / "task.json"
        self.task_path.write_text(json.dumps(self.task))
        self.run_args = argparse.Namespace(task=str(self.task_path), config=str(self.path), output_dir=str(self.root / "run"))

    async def run_worker(self, responses):
        original = Runtime.open
        provider = ScriptedProvider(responses)

        async def opening(path, session=None):
            return await original(path, session, provider_factory=lambda _: provider)

        with patch.object(Runtime, "open", opening):
            handoff = await run_task(self.run_args)
        return handoff, provider

    async def test_real_task_run_handoff_status_and_independent_pass_fail_controls(self):
        handoff, provider = await self.run_worker([call("write_file", {"path": "value.txt", "content": "fixed\n"}), answer("Implemented.")])
        self.assertEqual(handoff["changed_paths"], ["value.txt"])
        self.assertNotIn(str(self.checker), canonical(provider.requests))
        session = self.root / "state" / handoff["session_id"]
        report = build_report(read_session(session))
        self.assertEqual(report["task"]["handoff_status"], "completed")
        self.assertEqual(report["task"]["attempt_id"], self.task["attempt_id"])
        args = argparse.Namespace(task=str(self.task_path), handoff=str(self.root / "run/handoff.json"),
                                  output_dir=str(self.root / "passed"), intervention=[])
        before = evaluate(args)
        self.assertTrue(before["accepted"])
        (self.work / "value.txt").write_text("broken again\n")
        args.output_dir = str(self.root / "failed")
        after = evaluate(args)
        self.assertFalse(after["accepted"])
        self.assertEqual(after["assertions"][0]["outcome"], "fail")
        self.assertEqual(before["assertions"][0]["evaluator_revision"], after["assertions"][0]["evaluator_revision"])
        result = subprocess.run([sys.executable, "-B", "-m", "sieve_harness.development", "status",
            "--session-dir", str(session)], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["task"]["session_id"], handoff["session_id"])
        report_result = subprocess.run([sys.executable, "-B", "-m", "sieve_harness.stats", "--session-dir", str(session),
            "--report-version", "2", "--format", "json", "--evaluation", str(self.root / "passed/evaluation.json")],
            cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(report_result.returncode, 0, report_result.stderr)
        linked = json.loads(report_result.stdout)
        self.assertIs(linked["task"]["accepted"], True)
        self.assertEqual(linked["task"]["artifact_revision"], before["artifact_revision"])
        self.assertIn("intervention_effort", linked["unavailable"])

    async def test_scope_deviations_are_observed_and_not_accepted_as_owned_work(self):
        handoff, _ = await self.run_worker([call("write_file", {"path": "other.txt", "content": "unexpected"}), answer("Done.")])
        self.assertIn("out_of_scope_changes_observed", handoff["limitations"])
        self.assertTrue((self.work / "other.txt").exists())
        args = argparse.Namespace(task=str(self.task_path), handoff=str(self.root / "run/handoff.json"),
                                  output_dir=str(self.root / "evaluation"), intervention=[])
        self.assertFalse(evaluate(args)["accepted"])

    async def test_missing_permission_and_invalid_identity_reject_before_model_calls(self):
        self.task["config_ref"] = "wrong"
        self.task_path.write_text(json.dumps(self.task))
        with patch.object(Runtime, "open", side_effect=AssertionError("runtime was opened")):
            with self.assertRaisesRegex(ValueError, "identity"):
                await run_task(self.run_args)

    async def test_resume_keeps_initial_changes_and_does_not_replay_uncertain_write(self):
        initial = snapshot(self.work)
        runtime = await Runtime.open(self.path, provider_factory=lambda _: ScriptedProvider([
            call("write_file", {"path": "value.txt", "content": "must-not-replay\n"}, "uncertain")]))
        await runtime.emit("runtime.development.started", {"schema_version": 1,
            **{key: self.task[key] for key in ("task_id", "attempt_id", "parent_task_id", "base_revision", "config_ref")},
            "session_id": runtime.session_id, "workspace_snapshot": {key: list(value) for key, value in initial.items()}},
            DEVELOPMENT + "task_identity")
        await runtime.accept_input("Original task")
        await runtime.request(runtime.body())
        runtime.journal.append("runtime.tool.requested", {"call_id": "uncertain", "attempt_id": "old-attempt",
            "name": "write_file", "arguments_json": '{"path":"value.txt","content":"must-not-replay\\n"}'}, "tool_request_payload")
        (self.work / "value.txt").write_text("fixed\n")
        session = runtime.session_id
        await runtime.close()
        self.run_args.session = session
        handoff, _ = await self.run_worker([answer("Observed existing result.")])
        self.assertEqual((self.work / "value.txt").read_text(), "fixed\n")
        self.assertEqual(handoff["changed_paths"], ["value.txt"])
        self.assertEqual(handoff["session_id"], session)
        report = build_report(read_session(self.root / "state" / session))
        self.assertEqual(report["tools"]["outcomes"]["unknown"], 1)


if __name__ == "__main__":
    unittest.main()
