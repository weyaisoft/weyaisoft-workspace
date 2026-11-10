# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
"""Acceptance tests for #1957; no real check, installer, Git diff or service is run.

Test seams: ci.main(argv), ci.ROOT and ci.WORKFLOW; children use subprocess.run.
ROOT/WORKFLOW point at a disposable tree, and ci_paths.changed_paths supplies its diff.
The fake accepts the workflow's run string directly or as a shell's -c/-lc argument.
GitHub `uses` actions provision CI infrastructure, not local checks. The `paths` run
step is evaluated through imported ci_paths functions, never launched as a child.
Every other applicable `run` step, including shell snippets, remains in YAML order.
"""
import contextlib
import importlib.util
import io
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import ci_paths  # noqa: E402

WORKFLOW = ROOT / ".github/workflows/traceability.yml"
CREATE_NO_WINDOW = 0x08000000
WASM_BUILD = "cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline"


def workflow_steps(path):
    return yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)["jobs"]["traceability"]["steps"]


def expected_steps(path, event, paths, *, compiled=None, app=None):
    """An independent oracle over the YAML's current condition vocabulary, not a command list."""
    compiled = event == "push" or ci_paths.needs_compiled_checks(paths) if compiled is None else compiled
    app = event == "push" or ci_paths.needs_app_checks(paths) if app is None else app
    terms = {"github.event_name == 'push'": event == "push",
             "steps.paths.outputs.compiled == 'true'": compiled,
             "steps.paths.outputs.app == 'true'": app}
    result = []
    for step in workflow_steps(path):
        if "run" not in step or step.get("id") == "paths":
            continue
        condition = step.get("if")
        if condition and not any(all(terms[term] for term in clause.split(" && "))
                                 for clause in condition.split(" || ")):
            continue
        result.append(step)
    return result


def command_text(command):
    if isinstance(command, str):
        return command.strip()
    argv = [str(arg) for arg in command]
    for flag in ("-c", "-lc"):
        if flag in argv:
            return argv[argv.index(flag) + 1].strip()
    return " ".join(argv).strip()


class FakeRunner:
    def __init__(self, failure_at=None, code=7, error=None, stderr=""):
        self.calls = []
        self.failure_at, self.code, self.error = failure_at, code, error
        self.stderr = stderr

    def __call__(self, command, **kwargs):
        index = len(self.calls)
        self.calls.append((command_text(command), kwargs))
        if self.error:
            raise self.error
        code = self.code if index == self.failure_at else 0
        output = "\n".join(f"captured-line-{n:04d}" for n in range(1, 66)) + "\n" if code else ""
        text = kwargs.get("text") or kwargs.get("encoding") or kwargs.get("universal_newlines")
        error_output = self.stderr if code else ""
        stdout, stderr = (output, error_output) if text else (output.encode(), error_output.encode())
        if code and kwargs.get("check"):
            raise subprocess.CalledProcessError(code, command, output=stdout, stderr=stderr)
        return subprocess.CompletedProcess(command, code, stdout=stdout, stderr=stderr)


class CiAcceptanceTests(unittest.TestCase):
    def setUp(self):
        script = ROOT / "scripts/ci.py"
        self.assertTrue(script.is_file(), "#1957 requires scripts/ci.py")
        spec = importlib.util.spec_from_file_location("capsuleer_ci_under_test", script)
        self.ci = importlib.util.module_from_spec(spec)
        # dataclass and similar decorators may look their module up while it is imported.
        with mock.patch.dict(sys.modules, {spec.name: self.ci}):
            spec.loader.exec_module(self.ci)
        self.tmp = tempfile.TemporaryDirectory(prefix="local ci ")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.workflow = self.root / ".github/workflows/traceability.yml"
        self.workflow.parent.mkdir(parents=True)
        shutil.copyfile(WORKFLOW, self.workflow)
        self.app = self.root / "app"
        (self.app / "node_modules/vite/bin").mkdir(parents=True)
        (self.app / "node_modules/vite/bin/vite.js").write_text("// fixture\n", encoding="utf-8")
        for name in ("vitest/vitest.mjs", "typescript/bin/tsc", ".bin/vite", ".bin/vitest", ".bin/tsc"):
            entry = self.app / "node_modules" / name
            entry.parent.mkdir(parents=True, exist_ok=True)
            entry.write_text("// fixture\n", encoding="utf-8")
        shutil.copyfile(ROOT / "app/package.json", self.app / "package.json")
        self.runtime = self.root / "target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm"
        self.runtime.parent.mkdir(parents=True)
        self.runtime.write_bytes(b"\0asm")

    def patch_selector(self, stack, name, **kwargs):
        original = getattr(ci_paths, name)
        replacement = stack.enter_context(mock.patch.object(ci_paths, name, **kwargs))
        # Support both `import ci_paths` and `from ci_paths import ...` without prescribing syntax.
        for alias, value in vars(self.ci).items():
            if value is original:
                stack.enter_context(mock.patch.object(self.ci, alias, replacement))
        return replacement

    def invoke(self, *args, paths=(), runner=None, hidden=None, diff_error=None, impacted=0):
        runner = runner if runner is not None else FakeRunner()
        out, err = io.StringIO(), io.StringIO()
        with contextlib.ExitStack() as stack:
            # The impacted-tests stage has its own tests (test_impacted_tests.py); here it only has to be called.
            self.impacted = stack.enter_context(mock.patch.object(self.ci.impacted_tests, "main",
                                                                  return_value=impacted))
            stack.enter_context(mock.patch.object(self.ci, "ROOT", self.root))
            stack.enter_context(mock.patch.object(self.ci, "WORKFLOW", self.workflow))
            stack.enter_context(mock.patch.object(self.ci, "APP", self.app, create=True))
            stack.enter_context(mock.patch.object(self.ci, "RUNTIME", self.runtime, create=True))
            self.diff = self.patch_selector(stack, "changed_paths", return_value=list(paths), side_effect=diff_error)
            stack.enter_context(mock.patch.object(subprocess, "run", runner))
            stack.enter_context(mock.patch("shutil.which", return_value="fake-tool"))
            # The fake runner never starts bash, so the host's Git install mustn't matter (on Windows ci.bash looks
            # for Git's bin/bash.exe beside git); test_ci_edges.py covers the real lookup.
            stack.enter_context(mock.patch.object(self.ci, "bash", return_value="bash"))
            if hidden is not None:
                stack.enter_context(mock.patch.object(self.ci, "HIDDEN", hidden))
            stack.enter_context(contextlib.redirect_stdout(out))
            stack.enter_context(contextlib.redirect_stderr(err))
            try:
                code = self.ci.main(list(args))
            except SystemExit as error:
                code = error.code
        return code, out.getvalue(), err.getvalue(), runner

    def assert_run_matches_yaml(self, event, paths):
        code, out, err, runner = self.invoke("--event", event, "--base", "topic-base", paths=paths)
        self.assertEqual(code, 0, out + err)
        steps = expected_steps(self.workflow, event, paths)
        self.assertTrue(steps)
        self.assertEqual([command for command, _ in runner.calls], [step["run"].strip() for step in steps])
        for step, (_, kwargs) in zip(steps, runner.calls):
            cwd = self.root / step.get("working-directory", ".")
            self.assertEqual(Path(kwargs["cwd"]).resolve(), cwd.resolve(), step["name"])
            for key, value in step.get("env", {}).items():
                if "${{" not in value:
                    self.assertEqual(kwargs["env"][key], value, step["name"])
            self.assertEqual(kwargs["env"]["TRACE_BASE"], "topic-base")
        return steps, out

    # Done 1 and 5: event routing, YAML commands and order, cwd/env, imported selection.
    def test_pr_commands_match_workflow_and_ci_paths_for_representative_diffs(self):
        for paths in ([], ["memory.yaml"], ["app/src/App.tsx"], ["crates/capsule-runtime/src/lib.rs"],
                      [".github/workflows/traceability.yml"], ["packages/cas/frame/app.json"]):
            with self.subTest(paths=paths):
                self.assert_run_matches_yaml("pr", paths)

    def test_push_runs_every_workflow_check_even_for_empty_or_records_only_diff(self):
        for paths in ([], ["memory.yaml"], ["app/README.md"]):
            with self.subTest(paths=paths):
                self.assert_run_matches_yaml("push", paths)
                self.diff.assert_not_called()

    def test_pr_uses_imported_selection_functions_instead_of_a_copied_filter(self):
        with contextlib.ExitStack() as stack:
            compiled = self.patch_selector(stack, "needs_compiled_checks", return_value=True)
            app = self.patch_selector(stack, "needs_app_checks", return_value=True)
            code, out, err, runner = self.invoke("--event", "pr", "--base", "base", paths=["memory.yaml"])
        self.assertEqual(code, 0, out + err)
        compiled.assert_called()
        app.assert_called()
        expected = expected_steps(self.workflow, "pr", (), compiled=True, app=True)
        self.assertEqual([command for command, _ in runner.calls], [s["run"].strip() for s in expected])

    def test_default_base_is_origin_main_and_explicit_base_reaches_the_imported_git_diff(self):
        for extra, base in (((), "origin/main"), (("--base", "a-base-with/slashes"), "a-base-with/slashes")):
            with self.subTest(base=base):
                code, out, err, runner = self.invoke("--event", "pr", *extra)
                self.assertEqual(code, 0, out + err)
                self.diff.assert_called_once()
                args, kwargs = self.diff.call_args
                self.assertEqual(kwargs.get("base", args[0] if args else None), base)
                for _, kwargs in runner.calls:
                    self.assertEqual(kwargs["env"]["TRACE_BASE"], base)

    def test_failed_git_comparison_refuses_to_guess_checks_or_start_children(self):
        error = subprocess.CalledProcessError(128, ["git", "diff", "invalid-base"], stderr=b"unknown revision")
        code, out, err, runner = self.invoke("--event", "pr", "--base", "invalid-base", diff_error=error)
        self.assertNotEqual(code, 0)
        self.assertEqual(runner.calls, [])
        self.assertNotIn("Traceback", out + err)
        self.assertIn("invalid-base", out + err)
        self.assertEqual(out.splitlines()[-1], "ci: gate failed", "a refused gate still says it is over")

    # Done 2: failure output is bounded and subsequent steps never run.
    def test_failure_stops_at_the_first_failed_step_and_reports_command_exit_and_last_40_lines(self):
        runner = FakeRunner(failure_at=1)
        code, out, err, _ = self.invoke("--event", "push", "--base", "base", runner=runner)
        self.assertNotEqual(code, 0)
        self.assertEqual(len(runner.calls), 2)
        failed = expected_steps(self.workflow, "push", ())[1]
        report = out + err
        self.assertIn(failed["name"], report)
        self.assertIn(failed["run"].strip(), report)
        self.assertRegex(report, r"(?i)(exit|code)[^\n]*\b7\b")
        self.assertEqual(re.findall(r"captured-line-\d{4}", report),
                         [f"captured-line-{n:04d}" for n in range(26, 66)])

    def test_first_step_failure_runs_no_other_step(self):
        code, out, err, runner = self.invoke("--event", "push", runner=FakeRunner(failure_at=0))
        self.assertNotEqual(code, 0)
        self.assertEqual(len(runner.calls), 1)

    def test_failure_report_includes_stderr(self):
        runner = FakeRunner(failure_at=0, stderr="compiler stderr sentinel\n")
        code, out, err, _ = self.invoke("--event", "push", runner=runner)
        self.assertNotEqual(code, 0)
        self.assertEqual(len(runner.calls), 1)
        self.assertIn("compiler stderr sentinel", out + err)

    def test_launch_error_is_reported_without_a_traceback_or_later_steps(self):
        code, out, err, runner = self.invoke("--event", "push", runner=FakeRunner(error=FileNotFoundError("missing bash")))
        self.assertNotEqual(code, 0)
        self.assertEqual(len(runner.calls), 1)
        self.assertIn("missing bash", out + err)
        self.assertNotIn("Traceback", out + err)

    def test_success_reports_each_step_as_it_starts_its_time_a_total_and_one_end_line(self):
        steps, out = self.assert_run_matches_yaml("push", ())
        said = out.splitlines()
        for step in steps:
            lines = [line for line in said if step["name"] in line]
            # A step says when it starts, so a log read mid-step names it, then says its time when it ends.
            self.assertEqual([line.split()[0] for line in lines], ["run", "ok"], step["name"])
            self.assertRegex(lines[1], r"\d+(?:\.\d+)?\s*(?:s\b|seconds?\b)")
        self.assertRegex(out, rf"workflow steps: {len(steps)} passed in \d+(?:\.\d+)?s")
        # Only the last line says the gate is over; the workflow total doesn't read as the end.
        self.assertEqual(said[-1], "ci: gate passed")
        self.assertEqual([line for line in said if line.startswith("ci: gate")], ["ci: gate passed"])

    # Done 3: Windows launches and actionable missing-build messages.
    def test_every_child_receives_create_no_window_on_windows(self):
        self.assertEqual(self.ci.HIDDEN, getattr(subprocess, "CREATE_NO_WINDOW", 0))
        code, out, err, runner = self.invoke("--event", "push", hidden=CREATE_NO_WINDOW)
        self.assertEqual(code, 0, out + err)
        self.assertTrue(runner.calls)
        for _, kwargs in runner.calls:
            self.assertEqual(kwargs.get("creationflags"), CREATE_NO_WINDOW)

    def app_test_only(self):
        document = yaml.load(self.workflow.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
        steps = document["jobs"]["traceability"]["steps"]
        document["jobs"]["traceability"]["steps"] = [s for s in steps if s.get("id") == "paths" or s.get("run") == "npm test"]
        self.workflow.write_text(yaml.safe_dump(document, sort_keys=False), encoding="utf-8")

    def test_missing_app_dependencies_names_offline_install_before_running_app_step(self):
        self.app_test_only()
        shutil.rmtree(self.app / "node_modules")
        code, out, err, runner = self.invoke("--event", "push")
        self.assertNotEqual(code, 0)
        self.assertIn("npm ci --offline --cache vendor/npm", out + err)
        self.assertNotIn("Traceback", out + err)
        self.assertEqual(runner.calls, [])

    def test_missing_runtime_names_offline_wasm_build_before_running_app_step(self):
        self.app_test_only()
        self.runtime.unlink()
        code, out, err, runner = self.invoke("--event", "push")
        self.assertNotEqual(code, 0)
        self.assertIn(WASM_BUILD, out + err)
        self.assertNotIn("Traceback", out + err)
        self.assertEqual(runner.calls, [])

    def test_pr_without_app_steps_does_not_require_app_builds(self):
        shutil.rmtree(self.app / "node_modules")
        self.runtime.unlink()
        self.assert_run_matches_yaml("pr", ["memory.yaml"])

    # Done 4 and 5: a dry listing follows the YAML, including newly added checks.
    def test_list_matches_selected_yaml_order_and_starts_no_children(self):
        for event, paths in (("pr", ["memory.yaml"]), ("pr", ["Cargo.toml"]), ("push", [])):
            with self.subTest(event=event, paths=paths):
                code, out, err, runner = self.invoke("--event", event, "--base", "base", "--list", paths=paths)
                self.assertEqual(code, 0, out + err)
                self.assertEqual(runner.calls, [])
                positions = [out.index(step["name"]) for step in expected_steps(self.workflow, event, paths)]
                self.assertEqual(positions, sorted(positions))
                excluded = [s for s in workflow_steps(self.workflow) if "run" in s and s.get("id") != "paths"
                            and s not in expected_steps(self.workflow, event, paths)]
                for step in excluded:
                    self.assertNotIn(step["name"], out)

    def test_list_needs_no_installed_app_or_runtime(self):
        shutil.rmtree(self.app / "node_modules")
        self.runtime.unlink()
        code, out, err, runner = self.invoke("--event", "push", "--list")
        self.assertEqual(code, 0, out + err)
        self.assertEqual(runner.calls, [])

    def test_new_workflow_command_is_listed_and_run_without_a_second_command_list(self):
        document = yaml.load(self.workflow.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
        step = {"name": "Future workflow check", "run": "python -B scripts/future_check.py --sentinel"}
        document["jobs"]["traceability"]["steps"].insert(4, step)
        self.workflow.write_text(yaml.safe_dump(document, sort_keys=False), encoding="utf-8")
        code, out, err, runner = self.invoke("--event", "pr", "--list")
        self.assertEqual(code, 0, out + err)
        self.assertIn(step["name"], out)
        self.assertEqual(runner.calls, [])
        self.assert_run_matches_yaml("pr", ())

    def test_pr_runs_the_impacted_tests_after_the_quick_gates_and_returns_their_result(self):
        for result in (0, 1):
            with self.subTest(result=result):
                code, out, err, runner = self.invoke("--event", "pr", "--base", "topic-base",
                                                     paths=["memory.yaml"], impacted=result)
                self.assertEqual(code, result, out + err)
                self.impacted.assert_called_once_with(["--base", "topic-base"])
                # The end line comes after the impacted tests and carries their result.
                self.assertEqual(out.splitlines()[-1], "ci: gate passed" if result == 0 else "ci: gate failed")

    def test_push_and_failed_quick_gates_skip_the_impacted_tests(self):
        code, out, err, runner = self.invoke("--event", "push", "--base", "topic-base")
        self.assertEqual(code, 0, out + err)
        self.impacted.assert_not_called()
        code, out, err, runner = self.invoke("--event", "pr", "--base", "topic-base", paths=["memory.yaml"],
                                             runner=FakeRunner(failure_at=0))
        self.assertNotEqual(code, 0)
        self.impacted.assert_not_called()

    def test_pr_list_also_lists_the_impacted_tests(self):
        code, out, err, runner = self.invoke("--event", "pr", "--base", "topic-base", "--list",
                                             paths=["memory.yaml"])
        self.assertEqual(code, 0, out + err)
        self.assertIn("then the tests the change reaches:", out)
        self.impacted.assert_called_once_with(["--base", "topic-base", "--list"])

    def test_invalid_event_is_rejected_before_running_anything(self):
        code, out, err, runner = self.invoke("--event", "typo")
        self.assertNotEqual(code, 0)
        self.assertEqual(runner.calls, [])


class CiDocumentationTests(unittest.TestCase):
    # Done 6: independently red until each entry point documents the local command.
    def check_readme(self, path):
        text = (ROOT / path).read_text(encoding="utf-8")
        paragraphs = re.split(r"\n\s*\n", text)
        matching = [p for p in paragraphs if "scripts/ci.py" in p]
        self.assertTrue(matching, f"{path} needs the short local-checks paragraph")
        joined = "\n".join(matching)
        for option in ("--event", "pr", "push", "--base", "--list"):
            self.assertIn(option, joined, path)

    def test_scripts_readme_explains_local_pr_push_base_and_list(self):
        self.check_readme("scripts/README.md")

    def test_prd_readme_explains_local_pr_push_base_and_list(self):
        self.check_readme("PRD/README.md")


if __name__ == "__main__":
    unittest.main()
