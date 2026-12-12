"""Scoped regression tests for the public-content checker, using disposable Git repositories."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECKER = Path(__file__).with_name("check_public_content.py")


class PublicContentTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "primary"
        self.root.mkdir()
        self.git(self.root, "init", "-q")
        self.git(self.root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                 "commit", "--allow-empty", "-qm", "initial")
        self.worktree = Path(self.temp.name) / "linked"
        self.git(self.root, "worktree", "add", "-qb", "fixture", str(self.worktree))

    def git(self, cwd, *args):
        return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True)

    def check(self, cwd, *args):
        return subprocess.run([sys.executable, str(CHECKER), *args], cwd=cwd, capture_output=True, text=True)

    def stage(self, cwd, text):
        (cwd / "example.txt").write_text(text, encoding="utf-8")
        self.git(cwd, "add", "example.txt")

    def test_linked_worktree_inherits_primary_patterns(self):
        (self.root / ".public-content-patterns").write_text("SYNTHETIC_PRIMARY_MARKER\n", encoding="utf-8")
        self.stage(self.worktree, "SYNTHETIC_PRIMARY_MARKER\n")
        result = self.check(self.worktree)
        self.assertEqual(result.returncode, 1)
        self.assertIn("example.txt:1", result.stderr)
        self.assertNotIn("SYNTHETIC_PRIMARY_MARKER", result.stderr)

    def test_worktree_patterns_add_to_primary_patterns(self):
        (self.root / ".public-content-patterns").write_text("SYNTHETIC_PRIMARY_MARKER\n", encoding="utf-8")
        (self.worktree / ".public-content-patterns").write_text("SYNTHETIC_LOCAL_MARKER\n", encoding="utf-8")
        self.stage(self.worktree, "SYNTHETIC_PRIMARY_MARKER\nSYNTHETIC_LOCAL_MARKER\n")
        result = self.check(self.worktree)
        self.assertEqual(result.returncode, 1)
        self.assertIn("2 line(s)", result.stderr)

    def test_plus_prefixed_added_content_is_scanned(self):
        (self.root / ".public-content-patterns").write_text("SYNTHETIC_MARKER\n", encoding="utf-8")
        self.stage(self.worktree, "++ SYNTHETIC_MARKER\n+++ SYNTHETIC_MARKER\n")
        result = self.check(self.worktree)
        self.assertEqual(result.returncode, 1)
        self.assertIn("example.txt:1", result.stderr)
        self.assertIn("example.txt:2", result.stderr)

    def test_commit_message_uses_shared_patterns(self):
        (self.root / ".public-content-patterns").write_text("SYNTHETIC_MARKER\n", encoding="utf-8")
        message = self.worktree / "message.txt"
        message.write_text("SYNTHETIC_MARKER\n", encoding="utf-8")
        self.assertEqual(self.check(self.worktree, "--check-msg", str(message)).returncode, 1)

    def test_missing_and_empty_configuration_warn(self):
        self.stage(self.worktree, "ordinary text\n")
        for configure_empty in (False, True):
            if configure_empty:
                (self.root / ".public-content-patterns").write_text("# no patterns\n", encoding="utf-8")
            result = self.check(self.worktree)
            self.assertEqual(result.returncode, 0)
            self.assertIn("skipping", result.stderr)

    def test_clean_content_passes(self):
        (self.root / ".public-content-patterns").write_text("SYNTHETIC_MARKER\n", encoding="utf-8")
        self.stage(self.worktree, "ordinary text\n")
        result = self.check(self.worktree)
        self.assertEqual(result.returncode, 0)
        self.assertNotIn("skipping", result.stderr)


if __name__ == "__main__":
    unittest.main()
