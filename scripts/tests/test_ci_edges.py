# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
"""Edges of scripts/ci.py beyond #1957's acceptance tests: real bash children, Windows' bash, refused syntax."""
import contextlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import ci  # noqa: E402


class Tree(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="ci edges ")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.workflow = self.root / "traceability.yml"

    def write(self, steps):
        self.workflow.write_text("jobs:\n  traceability:\n    steps:\n" + textwrap.indent(textwrap.dedent(steps), "      "),
                                 encoding="utf-8")

    def main(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.ExitStack() as stack:
            for name, value in (("ROOT", self.root), ("WORKFLOW", self.workflow), ("APP", self.root / "app"),
                                ("RUNTIME", self.root / "runtime.wasm")):
                stack.enter_context(mock.patch.object(ci, name, value))
            stack.enter_context(contextlib.redirect_stdout(out))
            stack.enter_context(contextlib.redirect_stderr(err))
            code = ci.main(["--event", "push", "--base", "base-ref", *argv])
        return code, out.getvalue(), err.getvalue()


class RealChildTests(Tree):
    def test_steps_run_in_bash_with_the_workflow_environment_and_stop_at_the_first_failure(self):
        try:
            ci.bash()
        except ci.Refused as error:
            self.skipTest(str(error))
        self.write("""\
            - name: Write the runner's files
              env:
                LITERAL: kept
              run: |
                set -euo pipefail
                echo "identity=1" >> "$GITHUB_OUTPUT"
                python -c "import sys; print(sys.executable)" > "$RUNNER_TEMP/python.txt"
                test "$LITERAL" = kept
                test "$TRACE_BASE" = base-ref
                test "$TRACE_EVENT" = push
                cp "$RUNNER_TEMP/python.txt" python.txt
            - name: Fail after a long output
              run: |
                for n in $(seq 1 60); do echo "line-$n"; done
                false
                echo never-reached
            - name: Never run
              run: touch never.txt
            """)
        code, out, err = self.main()
        self.assertEqual(code, 1, out + err)
        self.assertIn("Write the runner's files", out)
        # `python` in a step is the interpreter running ci.py, not whatever else is on PATH.
        self.assertEqual(Path((self.root / "python.txt").read_text().strip()).parent, Path(sys.executable).parent)
        self.assertIn("exit code 1", err)
        self.assertIn("line-60", err)
        self.assertNotIn("  line-20\n", err)
        self.assertNotIn("  never-reached", err)  # bash -e stopped the script at `false`
        self.assertFalse((self.root / "never.txt").exists())


class RefusalTests(Tree):
    def refused(self, steps, words):
        self.write(steps)
        with mock.patch.object(subprocess, "run") as run:
            code, out, err = self.main("--list")
        self.assertEqual(code, 1, out + err)
        self.assertIn(words, err)
        self.assertNotIn("Traceback", out + err)
        run.assert_not_called()

    def test_an_unknown_condition_is_refused_rather_than_guessed(self):
        self.refused("""\
            - name: Odd
              if: runner.os == 'Linux'
              run: echo hi
            """, "runner.os == 'Linux'")

    def test_an_unknown_expression_in_env_or_run_is_refused(self):
        self.refused("""\
            - name: Odd
              env:
                TOKEN: ${{ secrets.TOKEN }}
              run: echo hi
            """, "TOKEN")
        self.refused("""\
            - name: Odd
              run: echo ${{ github.sha }}
            """, "GitHub expression")

    def test_a_step_key_ci_does_not_run_locally_is_refused(self):
        self.refused("""\
            - name: Odd
              shell: pwsh
              run: echo hi
            """, "shell")


class WindowsBashTests(unittest.TestCase):
    """The Windows lookup over a fake Git layout in a temp folder; the host's PATH, Git and bash never matter."""
    def layout(self, folder, git, bash=True):
        git = Path(folder) / git
        git.parent.mkdir(parents=True, exist_ok=True)
        git.write_text("", encoding="utf-8")
        found = Path(folder) / "Git/bin/bash.exe"
        if bash:
            found.parent.mkdir(parents=True, exist_ok=True)
            found.write_text("", encoding="utf-8")
        return {"git": str(git), "bash": r"C:\Windows\System32\bash.exe"}, found

    def test_windows_uses_gits_bash_not_one_earlier_on_path(self):
        for git in ("Git/bin/git.exe", "Git/cmd/git.exe"):
            with self.subTest(git=git), tempfile.TemporaryDirectory() as folder:
                which, bash = self.layout(folder, git)
                with mock.patch.object(shutil, "which", side_effect=which.get):
                    self.assertEqual(Path(ci.bash(windows=True)).resolve(), bash.resolve())

    def test_windows_git_without_its_bash_refuses_with_what_to_install(self):
        with tempfile.TemporaryDirectory() as folder:
            which, _ = self.layout(folder, "Git/bin/git.exe", bash=False)
            with mock.patch.object(shutil, "which", side_effect=which.get):
                with self.assertRaisesRegex(ci.Refused, "Git for Windows"):
                    ci.bash(windows=True)

    def test_windows_without_git_refuses_with_what_to_install(self):
        with mock.patch.object(shutil, "which", return_value=None):
            with self.assertRaisesRegex(ci.Refused, "Git for Windows"):
                ci.bash(windows=True)


if __name__ == "__main__":
    unittest.main()
