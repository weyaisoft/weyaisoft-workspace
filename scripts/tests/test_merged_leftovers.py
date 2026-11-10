# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Tests for scripts/merged_leftovers.py, the hook that clears merged worktrees, branches and stray folders.

Each test makes a bare origin and a clone named `proj` in a temp folder, with worktrees beside it (`proj-*`) as the
builder makes them, merges some branches into origin's main, and runs the hook's sweep or main."""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import merged_leftovers  # noqa: E402

ENV = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t",
       "GIT_COMMITTER_EMAIL": "t@t"}


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, env=ENV, capture_output=True, text=True, check=True,
                          creationflags=merged_leftovers.HIDDEN).stdout.strip()


def junction(link, target):
    import _winapi
    _winapi.CreateJunction(str(target), str(link))


class Repo:
    def __init__(self, top):
        self.top = top
        git(top, "init", "-q", "--bare", "-b", "main", "origin.git")
        git(top, "clone", "-q", "origin.git", "proj")
        self.root = top / "proj"
        (self.root / "a.txt").write_text("a\n")
        git(self.root, "add", "a.txt")
        git(self.root, "commit", "-qm", "start")
        git(self.root, "push", "-q", "origin", "main")
        git(self.root, "remote", "set-head", "origin", "main")
        git(self.root, "checkout", "-q", "--detach")  # the main checkout is detached, as the builder's is
        self.shared = top / "shared-install"
        (self.shared / "pkg").mkdir(parents=True)
        (self.shared / "pkg" / "index.js").write_text("x\n")

    def worktree(self, name, branch, commit=True):
        path = self.top / f"proj-{name}"
        git(self.root, "worktree", "add", "-q", "-b", branch, str(path), "origin/main")
        if commit:
            (path / f"{name}.txt").write_text(name + "\n")
            git(path, "add", "-A")
            git(path, "commit", "-qm", name)
        return path

    def merge(self, branch):
        git(self.root, "checkout", "-q", "--detach", "origin/main")
        git(self.root, "merge", "-q", "--no-ff", branch, "-m", f"merge {branch}")
        git(self.root, "push", "-q", "origin", "HEAD:main")
        git(self.root, "checkout", "-q", "--detach", "origin/main")


@unittest.skipUnless(os.name == "nt", "junctions are a Windows feature")
class Sweep(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.top = Path(self.temp.name)
        self.repo = Repo(self.top)
        self.idle = patch.object(merged_leftovers, "in_use", return_value=set())
        self.idle.start()

    def tearDown(self):
        self.idle.stop()
        for link in self.top.rglob("node_modules"):
            if merged_leftovers.is_link(link):
                os.rmdir(link)
        self.temp.cleanup()

    def branches(self):
        return git(self.repo.root, "for-each-ref", "--format=%(refname:short)", "refs/heads").split()

    def test_a_merged_clean_worktree_goes_with_its_branch_and_never_reaches_through_its_junction(self):
        done = self.repo.worktree("done", "feat/done")
        (done / "app").mkdir()
        junction(done / "app" / "node_modules", self.repo.shared)
        self.repo.merge("feat/done")
        removed, left = merged_leftovers.sweep(self.repo.root)
        self.assertFalse(done.exists(), (removed, left))
        self.assertTrue((self.repo.shared / "pkg" / "index.js").is_file(), "the shared install must survive")
        self.assertNotIn("feat/done", self.branches())
        self.assertEqual(left, [])
        self.assertEqual(len(removed), 2, removed)

    def test_unmerged_fresh_and_default_branch_worktrees_stay(self):
        open_work = self.repo.worktree("open", "feat/open")
        fresh = self.repo.worktree("fresh", "feat/fresh", commit=False)
        main = self.top / "proj-main"
        git(self.repo.root, "worktree", "add", "-q", str(main), "main")
        removed, left = merged_leftovers.sweep(self.repo.root)
        self.assertEqual((removed, left), ([], []))
        for path in (open_work, fresh, main):
            self.assertTrue(path.exists(), path)
        self.assertIn("feat/open", self.branches())

    def test_a_merged_worktree_with_uncommitted_work_is_kept_and_named(self):
        dirty = self.repo.worktree("dirty", "feat/dirty")
        self.repo.merge("feat/dirty")
        (dirty / "scratch.txt").write_text("unsaved\n")
        removed, left = merged_leftovers.sweep(self.repo.root)
        self.assertTrue((dirty / "scratch.txt").is_file())
        self.assertEqual(len(left), 1)
        self.assertIn("uncommitted", left[0])
        self.assertIn("feat/dirty", self.branches(), "a checked-out branch is never deleted")

    def test_a_worktree_a_running_process_names_is_left_for_later(self):
        busy = self.repo.worktree("busy", "feat/busy")
        self.repo.merge("feat/busy")
        with patch.object(merged_leftovers, "in_use", return_value={busy}):
            removed, left = merged_leftovers.sweep(self.repo.root)
        self.assertTrue(busy.exists())
        self.assertEqual((removed, left), ([], []))

    def test_a_merged_branch_with_no_worktree_is_deleted_and_an_unmerged_one_kept(self):
        git(self.repo.root, "checkout", "-q", "-b", "side")
        (self.repo.root / "s.txt").write_text("s\n")
        git(self.repo.root, "add", "s.txt")
        git(self.repo.root, "commit", "-qm", "side")
        git(self.repo.root, "checkout", "-q", "--detach", "origin/main")
        self.repo.merge("side")
        git(self.repo.root, "branch", "fresh", "origin/main")
        git(self.repo.root, "checkout", "-q", "-b", "keep")
        (self.repo.root / "k.txt").write_text("k\n")
        git(self.repo.root, "add", "k.txt")
        git(self.repo.root, "commit", "-qm", "keep")
        git(self.repo.root, "checkout", "-q", "--detach", "origin/main")
        merged_leftovers.sweep(self.repo.root)
        branches = self.branches()
        self.assertNotIn("side", branches)
        self.assertIn("keep", branches)
        self.assertIn("fresh", branches, "a branch at main's tip has no work yet, so it stays")

    def test_stray_sibling_folders_of_junctions_go_and_ones_with_files_are_named(self):
        stray = self.top / "proj-leftover"
        (stray / "app").mkdir(parents=True)
        junction(stray / "app" / "node_modules", self.repo.shared)
        kept = self.top / "proj-notes"
        kept.mkdir()
        (kept / "notes.txt").write_text("mine\n")
        other = self.top / "other-project"
        other.mkdir()
        removed, left = merged_leftovers.sweep(self.repo.root)
        self.assertFalse(stray.exists())
        self.assertTrue((self.repo.shared / "pkg" / "index.js").is_file())
        self.assertTrue((kept / "notes.txt").is_file())
        self.assertTrue(other.exists())
        self.assertEqual(removed, [f"stray folder {stray}"])
        self.assertEqual(len(left), 1)
        self.assertIn(str(kept), left[0])


class Main(unittest.TestCase):
    def run_hook(self, hook, swept=([], [])):
        out = io.StringIO()
        with patch.object(sys, "stdin", io.StringIO(json.dumps(hook))), patch("sys.stdout", out), \
                patch.object(merged_leftovers, "repo_root", return_value=Path(".")), \
                patch.object(merged_leftovers, "sweep", return_value=swept) as sweep:
            self.assertEqual(merged_leftovers.main(), 0)
        return out.getvalue(), sweep

    def test_a_bash_call_that_merged_nothing_does_no_work(self):
        out, sweep = self.run_hook({"hook_event_name": "PostToolUse", "tool_name": "Bash",
                                    "tool_input": {"command": "git status"}})
        self.assertEqual(out, "")
        sweep.assert_not_called()

    def test_after_a_merge_it_says_what_it_cleared(self):
        out, sweep = self.run_hook({"hook_event_name": "PostToolUse", "tool_name": "Bash",
                                    "tool_input": {"command": "gh pr merge 5 --merge --admin"}},
                                   (["worktree D:/x (feat/x)", "branch feat/x"], []))
        sweep.assert_called_once()
        said = json.loads(out)
        self.assertEqual(said["decision"], "block")
        self.assertIn("worktree D:/x (feat/x)", said["reason"])

    def test_stop_blocks_only_while_something_is_left(self):
        out, _ = self.run_hook({"hook_event_name": "Stop", "stop_hook_active": True}, ([], ["worktree D:/y is dirty"]))
        self.assertEqual(json.loads(out)["decision"], "block")
        out, _ = self.run_hook({"hook_event_name": "Stop"}, (["branch feat/z"], []))
        self.assertNotIn("decision", json.loads(out))
        out, _ = self.run_hook({"hook_event_name": "Stop"})
        self.assertEqual(out, "")

    def test_its_own_failure_never_blocks(self):
        out = io.StringIO()
        with patch.object(sys, "stdin", io.StringIO("not json")), patch("sys.stdout", out):
            self.assertEqual(merged_leftovers.main(), 0)
        self.assertEqual(out.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
