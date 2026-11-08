# trace: BRN-0006 REQ-0006 ARC-0006 IMP-0006 TST-0006
"""Behaviour of scripts/git_hooks.py and the .githooks shims on throwaway Git repositories under temp/."""
from __future__ import annotations

import io
import os
from contextlib import redirect_stdout
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import git_hooks as gh
from git_test_support import isolate_git_environment

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
# Fake secrets, assembled so this file holds none of them whole.
GITHUB = "gh" + "p_" + "A1b2C3d4" * 5
AWS = "AK" + "IA" + "ABCDEFGHIJKLMNOP"
KEY = "-----BEGIN " + "OPENSSH PRIVATE KEY-----"
PASSWORD = 'password = "' + "hunter2hunter2" + '"'


def diff_of(path, lines, start=1):
    return f"+++ b/{path}\n@@ -0,0 +{start},{len(lines)} @@\n" + "".join(f"+{line}\n" for line in lines)


class ScanTests(unittest.TestCase):
    def test_finds_each_kind_with_its_line_and_masks_the_value(self):
        diff = diff_of("app/config.py", ["x = 1", f"token = '{GITHUB}'", AWS, KEY, PASSWORD], start=10)
        findings = gh.scan_diff(diff)
        self.assertEqual([(f[0], f[1], f[2]) for f in findings], [
            ("app/config.py", 11, "GitHub token"), ("app/config.py", 12, "AWS access key"),
            ("app/config.py", 13, "private key"), ("app/config.py", 14, "credential assignment")])
        shown = " ".join(f[3] for f in findings)
        for secret in (GITHUB, AWS, "hunter2hunter2"):
            self.assertNotIn(secret, shown)

    def test_skips_allowlisted_and_removed_lines_and_reads_quoted_paths(self):
        diff = (f"+++ b/a.py\n@@ -1 +1 @@\n-{AWS}\n+{AWS}  # pragma: allowlist secret\n"
                f'diff --git "a/odd name\\t.py" "b/odd name\\t.py"\n+++ "b/odd name\\t.py"\n@@ -0,0 +1 @@\n+{GITHUB}\n')
        self.assertEqual([f[2] for f in gh.scan_diff(diff)], ["GitHub token"])

    def test_added_content_starting_with_plus_plus_is_not_a_file_header(self):
        diff = f"diff --git a/c.c b/c.c\n+++ b/c.c\n@@ -0,0 +1,2 @@\n+++ counter;\n+{GITHUB}\n"
        self.assertEqual([(f[0], f[1], f[2]) for f in gh.scan_diff(diff)], [("c.c", 2, "GitHub token")])

    def test_ordinary_lines_pass(self):
        lines = ["tokens 776535", "password_field = form.get('password')", "secret: null",
                 "reviewed_sha256: " + "ab" * 32, "sk-short"]
        self.assertEqual(gh.scan_diff(diff_of("notes.yaml", lines)), [])

    def test_secret_file_names(self):
        names = [".env", "config/.env.production", "deploy/prod.pem", "home/id_ed25519", ".env.example",
                 "keymap.json", "scripts/monkey.py", "docs/.env.sample"]
        self.assertEqual(gh.secret_files(names), [".env", "config/.env.production", "deploy/prod.pem",
                                                  "home/id_ed25519"])

    def test_pushes_to_check_skips_deletions_and_marks_head(self):
        lines = ["refs/heads/a 1111 refs/heads/a 0000", "refs/heads/gone 0000 refs/heads/gone 2222", "junk"]
        self.assertEqual(gh.pushes_to_check(lines, "1111"), [("refs/heads/a", "1111", True)])


class HookEnvironmentTests(unittest.TestCase):
    @unittest.skipIf(os.environ.get("CAPSULEER_HOOK_ENV_TEST_CHILD"), "outer run owns the hook-environment regression")
    def test_full_suite_leaves_linked_worktree_config_and_indexes_unchanged(self):
        self.assert_suite_leaves_outer_repository_unchanged()

    @unittest.skipIf(os.environ.get("CAPSULEER_HOOK_ENV_TEST_CHILD"), "outer run owns the hook-environment regression")
    def test_records_drift_tests_leave_linked_worktree_config_and_indexes_unchanged(self):
        # A fast guard for the module that once ran its fixture git with the inherited GIT_DIR and GIT_WORK_TREE,
        # setting core.worktree and user.* in the repository the suite ran from; the full-suite check above is
        # the authority for every other module.
        self.assert_suite_leaves_outer_repository_unchanged("-p", "test_records_drift.py")

    def assert_suite_leaves_outer_repository_unchanged(self, *discover_args):
        """Run script tests from a linked worktree of an outer fixture repository, with the Git variables a hook
        there would inherit, and check the outer repository's config and both indexes are byte-for-byte unchanged."""
        (ROOT / "temp").mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=ROOT / "temp") as folder:
            outer = Path(folder) / "outer"
            outer.mkdir()
            clean = gh.git_environment()

            def git(*args):
                result = subprocess.run(["git", "-C", str(outer), *args], capture_output=True, text=True,
                                        env=clean, creationflags=HIDDEN)
                self.assertEqual(result.returncode, 0, result.stderr)
                return result.stdout.strip()

            git("init", "-q", "-b", "main")
            git("config", "user.name", "Outer fixture")
            git("config", "user.email", "outer@example.invalid")
            git("config", "core.hooksPath", str(Path(folder) / "no-hooks"))
            (outer / "canary.txt").write_text("committed\n", encoding="utf-8")
            git("add", "canary.txt")
            git("commit", "-qm", "Outer baseline")
            linked = Path(folder) / "linked"
            git("worktree", "add", "-q", "-b", "linked", str(linked))
            git_dir = Path(git("-C", str(linked), "rev-parse", "--absolute-git-dir"))
            (linked / "canary.txt").write_text("staged\n", encoding="utf-8")
            git("-C", str(linked), "add", "canary.txt")
            watched = [outer / ".git/config", outer / ".git/index", git_dir / "index"]
            before = {path: path.read_bytes() for path in watched}
            polluted = dict(clean, GIT_DIR=str(git_dir), GIT_COMMON_DIR=str(outer / ".git"),
                            GIT_WORK_TREE=str(linked), GIT_INDEX_FILE=str(git_dir / "index"),
                            GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="user.name", GIT_CONFIG_VALUE_0="Hook override",
                            CAPSULEER_HOOK_ENV_TEST_CHILD="1")
            result = subprocess.run([sys.executable, "-B", "-m", "unittest", "discover", "-s", "scripts/tests",
                                     *discover_args, "-f"],
                                    cwd=ROOT, env=polluted, capture_output=True, text=True, creationflags=HIDDEN)
            self.assertEqual({path: path.read_bytes() for path in watched}, before,
                             "the suite changed the outer repository's config or index")
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_fixture_git_ignores_inherited_git_overrides(self):
        fixture = RepoTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.addCleanup(fixture.tearDown)
        polluted = dict(os.environ, GIT_DIR=str(fixture.root / "missing.git"),
                        GIT_INDEX_FILE=str(fixture.root / "missing-index"), GIT_FUTURE_OVERRIDE="unexpected",
                        CAPSULEER_KEEP_ENV="preserved")
        with patch.dict(os.environ, polluted, clear=True):
            self.assertEqual(fixture.git("rev-parse", "--show-toplevel").stdout.strip(), fixture.root.as_posix())
            self.assertEqual(os.environ["GIT_FUTURE_OVERRIDE"], "unexpected")


class RepoTests(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        (ROOT / "temp").mkdir(exist_ok=True)
        self._tmp = tempfile.TemporaryDirectory(dir=ROOT / "temp")
        self.root = Path(self._tmp.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Hook tests")
        self.git("config", "user.email", "hook-tests@example.invalid")

    def tearDown(self):
        self._tmp.cleanup()

    def git(self, *args, check=True, input=None):
        result = subprocess.run(["git", "-C", str(self.root), *args], capture_output=True, text=True, input=input,
                                env=gh.git_environment(), creationflags=HIDDEN)
        if check:
            self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def quiet(self, fn, *args):
        out = io.StringIO()
        with redirect_stdout(out):
            code = fn(*args)
        return code, out.getvalue()

    def test_pre_commit_refuses_staged_secrets_and_passes_clean_changes(self):
        (self.root / "settings.py").write_text(f"KEY = '{GITHUB}'\n", encoding="utf-8")
        (self.root / ".env").write_text("A=1\n", encoding="utf-8")
        self.git("add", "settings.py", ".env")
        code, out = self.quiet(gh.pre_commit, self.root)
        self.assertEqual(code, 1)
        self.assertIn("settings.py:1 looks like a GitHub token", out)
        self.assertIn(".env looks like a secrets file", out)
        self.assertNotIn(GITHUB, out)
        self.git("rm", "-q", "--cached", ".env")
        (self.root / "settings.py").write_text("KEY = os.environ['KEY']\n", encoding="utf-8")
        self.git("add", "settings.py")
        self.assertEqual(self.quiet(gh.pre_commit, self.root)[0], 0)

    def test_pre_commit_scans_the_index_selected_by_git(self):
        source = self.root / "settings.py"
        source.write_text("KEY = os.environ['KEY']\n", encoding="utf-8")
        self.git("add", "settings.py")
        self.git("commit", "-qm", "Clean baseline")
        index = self.root / ".git/index"
        alternate = self.root / ".git/commit-index"
        alternate.write_bytes(index.read_bytes())
        normal_before = index.read_bytes()
        source.write_text(f"KEY = '{GITHUB}'\n", encoding="utf-8")
        env = dict(gh.git_environment(), GIT_INDEX_FILE=str(alternate))
        result = subprocess.run(["git", "add", "settings.py"], cwd=self.root, env=env,
                                capture_output=True, text=True, creationflags=HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        with patch.dict(os.environ, env, clear=True):
            code, out = self.quiet(gh.pre_commit, self.root)
        self.assertEqual(code, 1)
        self.assertIn("settings.py:1 looks like a GitHub token", out)
        self.assertNotIn(GITHUB, out)
        self.assertEqual(index.read_bytes(), normal_before)
        # The inverse must also work: a clean commit index wins over secrets in the ordinary index.
        alternate.write_bytes(normal_before)
        self.git("add", "settings.py")
        with patch.dict(os.environ, env, clear=True):
            self.assertEqual(self.quiet(gh.pre_commit, self.root)[0], 0)

    def test_pre_commit_still_scans_with_other_diff_prefix_settings(self):
        for setting in ("diff.noprefix", "diff.mnemonicPrefix"):
            self.git("config", setting, "true")
        (self.root / "settings.py").write_text(f"KEY = '{GITHUB}'\n", encoding="utf-8")
        self.git("add", "settings.py")
        code, out = self.quiet(gh.pre_commit, self.root)
        self.assertEqual(code, 1)
        self.assertIn("settings.py:1 looks like a GitHub token", out)

    def test_pre_commit_scans_the_staged_bytes_not_a_diff_driver_view(self):
        (self.root / ".gitattributes").write_text("settings.py diff=hide\n", encoding="utf-8")
        self.git("config", "diff.hide.textconv", "true")  # a driver that shows nothing at all
        (self.root / "settings.py").write_text(f"KEY = '{GITHUB}'\n", encoding="utf-8")
        self.git("add", ".gitattributes", "settings.py")
        code, out = self.quiet(gh.pre_commit, self.root)
        self.assertEqual(code, 1)
        self.assertIn("settings.py:1 looks like a GitHub token", out)

    def test_pre_commit_scans_files_marked_binary(self):
        (self.root / ".gitattributes").write_text("settings.py -diff\n", encoding="utf-8")
        (self.root / "settings.py").write_text(f"KEY = '{GITHUB}'\n", encoding="utf-8")
        self.git("add", ".gitattributes", "settings.py")
        code, out = self.quiet(gh.pre_commit, self.root)
        self.assertEqual(code, 1)
        self.assertIn("settings.py:1 looks like a GitHub token", out)

    def test_pre_commit_scans_a_symlink_replaced_by_a_file(self):
        target = self.git("hash-object", "-w", "--stdin", input="elsewhere.py").stdout.strip()
        self.git("update-index", "--add", "--cacheinfo", f"120000,{target},settings.py")
        self.git("commit", "-q", "-m", "settings.py is a symlink")
        (self.root / "settings.py").write_text(f"KEY = '{GITHUB}'\n", encoding="utf-8")
        self.git("rm", "-q", "--cached", "settings.py")
        self.git("add", "settings.py")  # staged as a type change (T): symlink to regular file
        self.assertIn("T\tsettings.py", self.git("diff", "--cached", "--name-status").stdout)
        code, out = self.quiet(gh.pre_commit, self.root)
        self.assertEqual(code, 1)
        self.assertIn("settings.py:1 looks like a GitHub token", out)

    def test_pre_commit_refuses_when_git_cannot_produce_the_diff(self):
        self.git("config", "diff.orderFile", str(self.root / "no-such-order-file"))
        (self.root / "settings.py").write_text(f"KEY = '{GITHUB}'\n", encoding="utf-8")
        self.git("add", "settings.py")
        code, out = self.quiet(gh.pre_commit, self.root)
        self.assertEqual(code, 1)
        self.assertIn("couldn't read the staged changes", out)

    def test_pre_push_checks_only_a_clean_head(self):
        (self.root / "a.txt").write_text("a\n", encoding="utf-8")
        self.git("add", "a.txt")
        self.git("commit", "-q", "-m", "a")
        head = self.git("rev-parse", "HEAD").stdout.strip()
        code, out = self.quiet(gh.pre_push, self.root, [f"refs/heads/other {'1' * 40} refs/heads/other {'0' * 40}"])
        self.assertEqual(code, 0)
        self.assertIn("isn't the checked-out HEAD", out)
        (self.root / "b.txt").write_text("b\n", encoding="utf-8")
        code, out = self.quiet(gh.pre_push, self.root, [f"refs/heads/main {head} refs/heads/main {'0' * 40}"])
        self.assertEqual(code, 0)
        self.assertIn("working tree has changes", out)
        self.assertEqual(self.quiet(gh.pre_push, self.root, [f"(delete) {'0' * 40} refs/heads/x {head}"]), (0, ""))

    def test_pre_push_clears_git_variables_only_for_check_processes(self):
        (self.root / "a.txt").write_text("a\n", encoding="utf-8")
        self.git("add", "a.txt")
        self.git("commit", "-qm", "Baseline")
        head = self.git("rev-parse", "HEAD").stdout.strip()
        env = dict(os.environ, GIT_DIR=str(self.root / ".git"), GIT_INDEX_FILE=str(self.root / ".git/index"),
                   GIT_FUTURE_OVERRIDE="unexpected", CAPSULEER_KEEP_ENV="preserved")
        real_run, checks = gh.run, []

        def observe(args, **kwargs):
            if args[0] == "git":
                self.assertIsNone(kwargs.get("env"))
                self.assertEqual(os.environ["GIT_INDEX_FILE"], env["GIT_INDEX_FILE"])
                return real_run(args, **kwargs)
            checks.append(args)
            self.assertFalse(any(key.upper().startswith("GIT_") for key in kwargs["env"]))
            return real_run([sys.executable, "-B", "-c",
                             "import os; assert not any(k.upper().startswith('GIT_') for k in os.environ); "
                             "assert os.environ['CAPSULEER_KEEP_ENV'] == 'preserved'"], **kwargs)

        with patch.dict(os.environ, env, clear=True), patch.object(gh, "run", observe):
            code, out = self.quiet(gh.pre_push, self.root, [f"refs/heads/main {head} refs/heads/main {'0' * 40}"])
        self.assertEqual(code, 0, out)
        # This fixture has no origin/main, so Git can't say what changed and capc runs too.
        self.assertEqual(checks, [
            [sys.executable, "-B", "scripts/validate_traceability.py", "--base", "origin/main"],
            [sys.executable, "-B", "scripts/failure_log.py"],
            [sys.executable, "-B", "scripts/cas_pipeline.py"],
        ])

    # trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0027 ARC-0009 TST-0010
    def test_pre_push_runs_capc_only_after_capsule_schema_or_compiler_changes_and_stops_at_its_refusal(self):
        (self.root / "a.txt").write_text("a\n", encoding="utf-8")
        self.git("add", "a.txt")
        self.git("commit", "-qm", "Baseline")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        real_run = gh.run

        def push(path, capc_code=0):
            target = self.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("{}\n", encoding="utf-8")
            self.git("add", path)
            self.git("commit", "-qm", path)
            head = self.git("rev-parse", "HEAD").stdout.strip()
            scripts = []

            def observe(args, **kwargs):
                if args[0] == "git":
                    return real_run(args, **kwargs)
                scripts.append(args[2])
                code = capc_code if args[2] == "scripts/cas_pipeline.py" else 0
                return subprocess.CompletedProcess(args, code, "capc: R_UNKNOWN_HOME in cas.app\n" if code else "", "")

            with patch.object(gh, "run", observe):
                code, out = self.quiet(gh.pre_push, self.root, [f"refs/heads/main {head} refs/heads/main {'0' * 40}"])
            return code, out, scripts

        code, out, scripts = push("packages/cas/failures.yaml")
        self.assertEqual(code, 0, out)
        self.assertNotIn("scripts/cas_pipeline.py", scripts)
        self.assertIn("capc was not run", out)
        code, out, scripts = push("packages/cas/frame.json")
        self.assertEqual((code, scripts[-1]), (0, "scripts/cas_pipeline.py"), out)
        code, out, _ = push("crates/capsule-compiler/src/new.rs", capc_code=1)
        self.assertEqual(code, 1)
        self.assertIn("CAS capsules failed, so nothing was pushed", out)
        self.assertIn("R_UNKNOWN_HOME in cas.app", out)

    def test_shim_stops_without_the_validation_venv(self):
        self.git("config", "core.hooksPath", (ROOT / ".githooks").as_posix())
        (self.root / "a.txt").write_text("a\n", encoding="utf-8")
        self.git("add", "a.txt")
        result = self.git("commit", "-q", "-m", "a", check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("pre-commit: no validation venv", result.stderr)


if __name__ == "__main__":
    unittest.main(failfast=True)
