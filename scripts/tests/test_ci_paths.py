# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
"""CI routing and real Git diffs, including deleted and renamed source paths."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import call
from unittest.mock import patch

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import ci_paths
from git_test_support import isolate_git_environment


class PathTests(unittest.TestCase):
    def test_records_only_and_empty_changes_skip_compiled_checks(self):
        for paths in ([], ["memory.yaml", "PRD/traceability.yaml"], ["README.md", "scripts/update_trace_hashes.py"]):
            with self.subTest(paths=paths):
                self.assertFalse(ci_paths.needs_compiled_checks(paths))

    def test_github_configuration_runs_every_step(self):
        self.assertTrue(ci_paths.needs_compiled_checks([".github/workflows/traceability.yml"]))

    def test_filter_changes_run_every_step(self):
        self.assertTrue(ci_paths.needs_compiled_checks(["scripts/ci_paths.py"]))

    def test_filter_test_changes_run_every_step(self):
        self.assertTrue(ci_paths.needs_compiled_checks(["scripts/tests/test_ci_paths.py"]))

    def test_main_push_bypasses_the_diff_even_for_records_only_changes(self):
        with patch.object(ci_paths, "changed_paths", return_value=["memory.yaml"]) as diff:
            with patch("builtins.print") as output:
                self.assertEqual(ci_paths.main(["--event", "push", "--base", "previous-main"]), 0)
            diff.assert_not_called()
            self.assertEqual(output.call_args_list, [call("compiled=true"), call("app=true")])

    # trace: BRN-0007 REQ-0023 REQ-0027 REQ-0036 ARC-0012 IMP-0013 TST-0011
    def test_app_routing_keeps_records_and_compiled_inputs_separate(self):
        for path in ("app/src/App.tsx", "app/vendor/npm/package.tgz"):
            with self.subTest(path=path):
                self.assertTrue(ci_paths.needs_app_checks([path]))
                self.assertFalse(ci_paths.needs_compiled_checks([path]))
        for path in ("memory.yaml", "PRD/traceability.yaml", "app-other/file"):
            with self.subTest(path=path):
                self.assertFalse(ci_paths.needs_app_checks([path]))
                self.assertFalse(ci_paths.needs_compiled_checks([path]))
        for path in (".github/workflows/traceability.yml", "scripts/ci_paths.py", "scripts/tests/test_ci_paths.py"):
            with self.subTest(path=path):
                self.assertTrue(ci_paths.needs_app_checks([path]))
                self.assertTrue(ci_paths.needs_compiled_checks([path]))

    def test_crate_schema_and_every_other_compiled_input(self):
        for path in ("crates/capsule-compiler/src/lib.rs", "capsuleer-schemas/schemas/capsule.schema.json",
                     "vendor/crates/a/Cargo.toml", "Cargo.toml", "Cargo.lock", ".cargo/config.toml",
                     "tools/worldgen/generate.mjs"):
            with self.subTest(path=path):
                self.assertTrue(ci_paths.needs_compiled_checks([path]))

    # trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0027 ARC-0009 TST-0010
    def test_cas_capsules_and_the_capc_pipeline_run_compiled_checks_but_the_failure_log_does_not(self):
        for path in ("packages/cas/frame.json", "packages/cas/frame/app.json", "scripts/cas_pipeline.py",
                     "scripts/tests/test_cas_pipeline.py"):
            with self.subTest(path=path):
                self.assertTrue(ci_paths.needs_compiled_checks([path]))
        self.assertFalse(ci_paths.needs_compiled_checks(["packages/cas/failures.yaml", "scripts/failure_log.py",
                                                        "packages/cas-not/a.json", "packages/other/a.json"]))

    def test_mixed_changes_still_run_compiled_checks(self):
        self.assertTrue(ci_paths.needs_compiled_checks(["memory.yaml", "tools/worldgen/README.md", "PRD/prd.yaml"]))

    def test_prefix_lookalikes_are_not_compiled_inputs(self):
        self.assertFalse(ci_paths.needs_compiled_checks(["crates-not-code/file", "docs/Cargo.lock", "tools.md",
                                                        "capsuleer-schemas-not/code", ".cargo-not/config"]))

    def test_git_child_starts_hidden(self):
        with patch.object(ci_paths.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, b"", b"")) as run:
            self.assertEqual(ci_paths.changed_paths("base"), [])
        self.assertEqual(run.call_args.kwargs["creationflags"], getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def test_workflow_keeps_required_job_and_unconditional_python_gates(self):
        workflow = yaml.load((ROOT / ".github/workflows/traceability.yml").read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
        self.assertEqual(set(workflow["on"]), {"pull_request", "push"})
        self.assertEqual(workflow["on"]["push"]["branches"], ["main"])
        job = workflow["jobs"]["traceability"]
        self.assertEqual(job["name"], "Traceability")
        selection = next(step for step in job["steps"] if step.get("id") == "paths")
        self.assertEqual(selection["env"]["TRACE_EVENT"], "${{ github.event_name }}")
        self.assertIn('--event "$TRACE_EVENT"', selection["run"])
        self.assertEqual(selection["env"]["TRACE_BASE"], "${{ github.event.pull_request.base.sha || github.event.before }}")
        self.assertNotIn("if", selection)
        for step in job["steps"]:
            self.assertNotIn("continue-on-error", step)
            if "uses" in step:
                self.assertRegex(step["uses"], r"^[^@]+@[0-9a-f]{40}$")
            run = step.get("run", "")
            if "cargo " in run or (run.startswith("node ") and run != "node screen-check.mjs") or "cas_pipeline.py" in run:
                self.assertEqual(step.get("if"), "steps.paths.outputs.compiled == 'true'")
            if "validate_traceability.py" in run or "unittest discover" in run or "failure_log.py" in run:
                self.assertNotIn("if", step)
            if "validate_traceability.py" in run:
                self.assertEqual(step["env"]["TRACE_BASE"], selection["env"]["TRACE_BASE"])
        runs = [step.get("run", "") for step in job["steps"]]
        self.assertIn("python -B scripts/failure_log.py", runs)
        self.assertGreater(runs.index("python -B scripts/cas_pipeline.py"), runs.index("cargo build --offline"))
        app_runs = ["npm ci --offline --cache vendor/npm", "npm run build", "npm test", "node screen-check.mjs"]
        app_steps = [step for step in job["steps"] if step.get("run") in app_runs]
        self.assertEqual([step["run"] for step in app_steps], app_runs)
        for step in app_steps:
            self.assertEqual(step.get("if"), "steps.paths.outputs.app == 'true'")
            self.assertEqual(step.get("working-directory"), "app")
        self.assertEqual(app_steps[-1]["env"]["CAPSULEER_CHROME"], "1")
        node_setup = next(step for step in job["steps"] if step.get("uses", "").startswith("actions/setup-node@"))
        self.assertEqual(node_setup["if"], "steps.paths.outputs.compiled == 'true' || steps.paths.outputs.app == 'true'")


class GitDiffTests(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        (ROOT / "temp").mkdir(exist_ok=True)
        self.work = self.enterContext(tempfile.TemporaryDirectory(prefix="ci-paths-", dir=ROOT / "temp"))
        self.root = Path(self.work)
        for args in (("init", "-q", "-b", "main"), ("config", "user.name", "CI tests"),
                     ("config", "user.email", "ci-tests@example.invalid"), ("config", "core.autocrlf", "false")):
            self.git(*args)
        self.write("crates/old.rs", "old\n")
        self.write("PRD/record.md", "old\n")
        self.commit()
        self.base = self.git("rev-parse", "HEAD")

    def git(self, *args):
        result = subprocess.run(["git", "-C", str(self.root), *args], capture_output=True, text=True,
                                creationflags=ci_paths.HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8", newline="\n")

    def commit(self):
        self.git("add", ".")
        self.git("commit", "-qm", "Fixture")

    def cli(self, base=None):
        return subprocess.run([sys.executable, "-B", str(ROOT / "scripts/ci_paths.py"), "--base", base or self.base],
                              cwd=self.root, capture_output=True, text=True, creationflags=ci_paths.HIDDEN)

    def test_records_only_cli_output(self):
        self.write("PRD/record.md", "changed\n")
        self.commit()
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "compiled=false\napp=false\n")

    def test_app_only_cli_output(self):
        self.write("app/vendor/npm/package.tgz", "fixture\n")
        self.commit()
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "compiled=false\napp=true\n")

    def test_workflow_change_selects_both(self):
        self.write(".github/workflows/traceability.yml", "fixture\n")
        self.commit()
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "compiled=true\napp=true\n")

    def test_rename_out_of_crates_keeps_deleted_source_path(self):
        self.git("mv", "crates/old.rs", "PRD/moved.md")
        self.commit()
        paths = ci_paths.changed_paths(self.base, root=self.root)
        self.assertEqual(set(paths), {"crates/old.rs", "PRD/moved.md"})
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "compiled=true\napp=false\n")

    def test_diff_handles_whitespace_paths_and_deleted_schema(self):
        name = "tools/a space.txt" if os.name == "nt" else "tools/a space\nand newline.txt"
        self.write(name, "new\n")
        self.commit()
        self.assertIn(name, ci_paths.changed_paths(self.base, root=self.root))
        self.assertEqual(self.cli().stdout, "compiled=true\napp=false\n")
        self.write("capsuleer-schemas/removed.json", "{}\n")
        self.commit()
        before_delete = self.git("rev-parse", "HEAD")
        (self.root / "capsuleer-schemas/removed.json").unlink()
        self.commit()
        self.assertEqual(self.cli(before_delete).stdout, "compiled=true\napp=false\n")

    def test_missing_base_fails_instead_of_skipping_checks(self):
        result = self.cli("missing-ref")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main(failfast=True)
