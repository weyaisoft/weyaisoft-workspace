import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from sieve_harness.contracts import load_config
from sieve_harness.development import evaluate, run_task
from sieve_harness.privacy import canonical
from sieve_harness.runtime import Runtime
from test_runtime import ScriptedProvider, answer, call


ROOT = Path(__file__).resolve().parents[1]


class EvaluationBindingTests(unittest.IsolatedAsyncioTestCase):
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
        self.handoff_path = self.root / "run/handoff.json"

    async def run_worker(self, responses):
        original = Runtime.open
        provider = ScriptedProvider(responses)

        async def opening(path, session=None):
            return await original(path, session, provider_factory=lambda _: provider)

        with patch.object(Runtime, "open", opening):
            handoff = await run_task(self.run_args)
        return handoff, provider

    async def completed_handoff(self):
        handoff, _ = await self.run_worker([call("write_file", {"path": "value.txt", "content": "fixed\n"}),
                                            answer("Implemented.")])
        self.assertEqual(handoff["status"], "completed")
        return handoff

    def evaluate_handoff(self, name, handoff_path=None):
        args = argparse.Namespace(task=str(self.task_path), handoff=str(handoff_path or self.handoff_path),
                                  output_dir=str(self.root / name), intervention=[])
        return evaluate(args)

    def rewrite_handoff(self, name, mutate):
        value = json.loads(self.handoff_path.read_text())
        mutate(value)
        target = self.root / name
        target.write_text(json.dumps(value))
        return target

    async def test_unchanged_valid_artifact_is_accepted_without_binding_rejections(self):
        handoff = await self.completed_handoff()
        self.assertRegex(handoff["artifact_revision"], "^[a-f0-9]{64}$")
        value = self.evaluate_handoff("passed")
        self.assertTrue(value["accepted"])
        self.assertNotIn("binding_rejections", value)
        self.assertEqual(value["assertions"][0]["outcome"], "pass")

    async def test_post_handoff_edit_outside_checked_content_blocks_acceptance(self):
        await self.completed_handoff()
        (self.work / "notes.txt").write_text("edited after handoff\n")
        value = self.evaluate_handoff("edited")
        self.assertEqual(value["assertions"][0]["outcome"], "pass")
        self.assertFalse(value["accepted"])
        self.assertEqual(value["binding_rejections"], ["artifact_revision_changed"])

    async def test_changed_base_revision_blocks_acceptance(self):
        await self.completed_handoff()
        (self.work / "notes.txt").write_text("committed later\n")
        subprocess.run(["git", "add", "."], cwd=self.work, check=True)
        subprocess.run(["git", "-c", "user.name=weyaisoft", "-c", "user.email=noreply@weyaisoft.com",
                        "commit", "-qm", "Later commit"], cwd=self.work, check=True)
        value = self.evaluate_handoff("rebased")
        self.assertEqual(value["assertions"][0]["outcome"], "pass")
        self.assertFalse(value["accepted"])
        self.assertIn("base_revision_changed", value["binding_rejections"])

    async def test_changed_branch_blocks_acceptance(self):
        await self.completed_handoff()
        subprocess.run(["git", "checkout", "-q", "-b", "moved"], cwd=self.work, check=True)
        value = self.evaluate_handoff("moved")
        self.assertEqual(value["assertions"][0]["outcome"], "pass")
        self.assertFalse(value["accepted"])
        self.assertEqual(value["binding_rejections"], ["branch_changed"])

    async def test_legacy_unbound_handoff_remains_readable_but_is_not_accepted(self):
        await self.completed_handoff()
        legacy = self.rewrite_handoff("legacy-handoff.json", lambda value: value.pop("artifact_revision"))
        value = self.evaluate_handoff("legacy", legacy)
        self.assertEqual(value["assertions"][0]["outcome"], "pass")
        self.assertFalse(value["accepted"])
        self.assertEqual(value["binding_rejections"], ["artifact_revision_missing"])


if __name__ == "__main__":
    unittest.main()