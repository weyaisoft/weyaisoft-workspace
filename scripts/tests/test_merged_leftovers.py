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

# Without inherited GIT_* variables: run from a git hook they point git at the hook's repository.
ENV = {**{k: v for k, v in os.environ.items() if not k.startswith("GIT_")}, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t",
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

    def tearDown(self):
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
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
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
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertEqual((removed, left), ([], []))
        for path in (open_work, fresh, main):
            self.assertTrue(path.exists(), path)
        self.assertIn("feat/open", self.branches())

    def test_a_merged_worktree_with_uncommitted_work_is_kept_and_named(self):
        dirty = self.repo.worktree("dirty", "feat/dirty")
        self.repo.merge("feat/dirty")
        (dirty / "scratch.txt").write_text("unsaved\n")
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertTrue((dirty / "scratch.txt").is_file())
        self.assertEqual(len(left), 1)
        self.assertIn("holds work git doesn't have", left[0])
        self.assertIn("feat/dirty", self.branches(), "a checked-out branch is never deleted")

    def test_a_worktree_a_process_works_inside_is_left_whole_and_named(self):
        busy = self.repo.worktree("busy", "feat/busy")
        (busy / "app").mkdir()
        junction(busy / "app" / "node_modules", self.repo.shared)
        self.repo.merge("feat/busy")
        process = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], cwd=busy / "app",
                                   creationflags=merged_leftovers.HIDDEN)
        try:
            removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        finally:
            process.kill()
            process.wait()
        self.assertTrue((busy / "busy.txt").is_file())
        self.assertTrue((busy / "app" / "node_modules" / "pkg" / "index.js").is_file(), "its junction stays")
        self.assertIn("feat/busy", self.branches())
        self.assertEqual((removed, waiting), ([], []))
        self.assertEqual(len(left), 1, "a held worktree is named, for the builder to stop what holds it")
        self.assertIn("a process works in it", left[0])
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertFalse(busy.exists(), (removed, left))

    def test_fresh_branches_and_checkouts_on_main_stay_after_main_moves_on(self):
        fresh = self.repo.worktree("fresh", "feat/fresh", commit=False)
        (fresh / "app").mkdir()
        junction(fresh / "app" / "node_modules", self.repo.shared)
        git(self.repo.root, "branch", "later", "origin/main")
        detached = self.top / "proj-detached"
        git(self.repo.root, "worktree", "add", "-q", "--detach", str(detached), "origin/main")
        (detached / "store.db").write_text("live data\n")
        (self.repo.root / ".git" / "info").mkdir(exist_ok=True)
        with open(self.repo.root / ".git" / "info" / "exclude", "a") as exclude:
            exclude.write("store.db\n")
        self.repo.worktree("other", "feat/other")
        self.repo.merge("feat/other")  # main moves on past where the fresh ones started
        merged_leftovers.sweep(self.repo.root)
        self.assertTrue(fresh.exists())
        self.assertTrue((detached / "store.db").is_file(), "an ignored file in a checkout on main survives")
        self.assertIn("feat/fresh", self.branches())
        self.assertIn("later", self.branches())

    def test_a_merged_worktree_whose_status_git_cannot_read_is_kept_and_named(self):
        broken = self.repo.worktree("broken", "feat/broken")
        self.repo.merge("feat/broken")
        (broken / "unsaved.txt").write_text("unsaved\n")
        index = Path(git(broken, "rev-parse", "--path-format=absolute", "--git-path", "index"))
        index.write_bytes(b"not an index")
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertTrue((broken / "unsaved.txt").is_file())
        self.assertEqual(len(left), 1, (removed, left))
        self.assertIn("can't read its status", left[0])

    def test_a_locked_worktree_stays(self):
        locked = self.repo.worktree("locked", "feat/locked")
        git(self.repo.root, "worktree", "lock", str(locked))
        self.repo.merge("feat/locked")
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertTrue(locked.exists())
        self.assertEqual((removed, left), ([], []))
        self.assertEqual(len(waiting), 1)
        self.assertIn("locked", waiting[0])

    def test_ignored_data_keeps_a_merged_worktree_and_scratch_and_build_output_do_not(self):
        with open(self.repo.root / ".git" / "info" / "exclude", "a") as exclude:
            exclude.write("data/\ntemp/\ntarget/\n__pycache__/\n")
        live = self.repo.worktree("live", "feat/live")
        (live / "data").mkdir()
        (live / "data" / "store.db").write_text("live data\n")
        scratch = self.repo.worktree("scratch", "feat/scratch")
        for folder in ("temp/cas-copy", "target/release", "fork/store/target/debug", "scripts/__pycache__"):
            (scratch / folder).mkdir(parents=True)
            (scratch / folder / "x").write_text("x\n")
        self.repo.merge("feat/live")
        self.repo.merge("feat/scratch")
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertTrue((live / "data" / "store.db").is_file(), "ignored data outside temp/ is kept")
        self.assertEqual(len(left), 1, (removed, left))
        self.assertIn(str(live), left[0])
        self.assertFalse(scratch.exists(), (removed, left))

    def test_what_a_half_done_removal_left_is_cleared_on_the_next_run(self):
        aside = self.top / ".proj-removing-proj-gone"
        (aside / "app").mkdir(parents=True)
        (aside / "app" / "left.txt").write_text("x\n")
        junction(aside / "app" / "node_modules", self.repo.shared)
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertFalse(aside.exists())
        self.assertTrue((self.repo.shared / "pkg" / "index.js").is_file(), "the shared install must survive")
        self.assertEqual((removed, left), ([f"what was left of {aside}"], []))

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
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertIn("branch side", removed)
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
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertFalse(stray.exists())
        self.assertTrue((self.repo.shared / "pkg" / "index.js").is_file())
        self.assertTrue((kept / "notes.txt").is_file())
        self.assertTrue(other.exists())
        self.assertEqual(removed, [f"stray folder {stray}"])
        self.assertEqual(len(left), 1)
        self.assertIn(str(kept), left[0])

    def hold(self, folder):
        """A hidden process working inside folder, which Windows won't let anything remove or rename."""
        process = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], cwd=folder,
                                   creationflags=merged_leftovers.HIDDEN)
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)

    def test_a_merged_branch_git_will_not_delete_is_named(self):
        git(self.repo.root, "branch", "side", "origin/main")
        git(self.repo.root, "checkout", "-q", "side")
        (self.repo.root / "s.txt").write_text("s\n")
        git(self.repo.root, "add", "s.txt")
        git(self.repo.root, "commit", "-qm", "side")
        git(self.repo.root, "checkout", "-q", "--detach", "origin/main")
        self.repo.merge("side")
        (self.repo.root / ".git" / "refs" / "heads" / "side.lock").write_text("")  # another git holds the ref
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertIn("side", self.branches())
        self.assertEqual(left, ["branch side is merged but git would not delete it"])

    def test_a_stray_folder_a_process_holds_is_named_and_cleared_once_it_is_free(self):
        stray = self.top / "proj-held"
        (stray / "app" / "cwd").mkdir(parents=True)
        self.hold(stray / "app" / "cwd")
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertTrue(stray.exists())
        self.assertEqual(len(left), 1, (removed, left))
        self.assertIn(f"stray folder {stray} could not be removed", left[0])
        self.doCleanups()
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertFalse(stray.exists(), (removed, left))

    def test_a_half_done_leftover_a_process_holds_is_named_and_keeps_its_worktree_waiting(self):
        aside = self.top / ".proj-removing-proj-again"
        (aside / "cwd").mkdir(parents=True)
        self.hold(aside / "cwd")
        again = self.repo.worktree("again", "feat/again")
        self.repo.merge("feat/again")
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertTrue(aside.exists())
        self.assertTrue(again.exists(), "a worktree whose aside name is taken stays whole")
        self.assertEqual(waiting, [], "a taken aside name is not a busy worktree")
        self.assertEqual(len(left), 1, (removed, left))
        self.assertIn(f"what is left of a merged worktree in {aside} could not be removed", left[0])
        self.doCleanups()
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertFalse(aside.exists(), (removed, left))
        self.assertFalse(again.exists(), (removed, left))

    def test_a_merged_worktree_inside_the_repository_leaves_nothing_inside_it(self):
        inner = self.repo.root / "wt" / "inner"
        git(self.repo.root, "worktree", "add", "-q", "-b", "feat/inner", str(inner), "origin/main")
        (inner / "inner.txt").write_text("inner\n")
        git(inner, "add", "-A")
        git(inner, "commit", "-qm", "inner")
        self.repo.merge("feat/inner")
        with patch.object(merged_leftovers, "remove_tree", side_effect=OSError("held")):
            removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertEqual([p for p in (self.repo.root / "wt").iterdir()], [], "the aside goes beside the repository")
        self.assertTrue((self.top / ".proj-removing-inner").exists(), (removed, left))
        removed, left, waiting = merged_leftovers.sweep(self.repo.root)
        self.assertFalse((self.top / ".proj-removing-inner").exists(), (removed, left))
        self.assertFalse(inner.exists(), (removed, left))


class Main(unittest.TestCase):
    def run_hook(self, hook, swept=([], [], [])):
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
                                   (["worktree D:/x (feat/x)", "branch feat/x"], [], []))
        sweep.assert_called_once()
        said = json.loads(out)
        self.assertEqual(said["decision"], "block")
        self.assertIn("worktree D:/x (feat/x)", said["reason"])

    def test_stop_blocks_once_and_only_while_something_is_left(self):
        out, _ = self.run_hook({"hook_event_name": "Stop", "stop_hook_active": False}, ([], ["worktree D:/y is dirty"], []))
        self.assertEqual(json.loads(out)["decision"], "block")
        out, _ = self.run_hook({"hook_event_name": "Stop", "stop_hook_active": True}, ([], ["worktree D:/y is dirty"], []))
        said = json.loads(out)
        self.assertNotIn("decision", said, "a turn already held by a Stop hook is never trapped")
        self.assertIn("worktree D:/y is dirty", said["systemMessage"])
        out, _ = self.run_hook({"hook_event_name": "Stop"}, (["branch feat/z"], [], []))
        self.assertNotIn("decision", json.loads(out))
        out, _ = self.run_hook({"hook_event_name": "Stop"}, ([], [], ["worktree D:/w is merged but locked"]))
        said = json.loads(out)
        self.assertNotIn("decision", said, "what waits on a process or a lock never blocks")
        self.assertIn("worktree D:/w is merged but locked", said["systemMessage"])
        out, _ = self.run_hook({"hook_event_name": "Stop"})
        self.assertEqual(out, "")

    def test_its_own_failure_never_blocks(self):
        out = io.StringIO()
        with patch.object(sys, "stdin", io.StringIO("not json")), patch("sys.stdout", out):
            self.assertEqual(merged_leftovers.main(), 0)
        self.assertEqual(out.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
