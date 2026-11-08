# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Tests for scripts/records_drift.py, the Stop hook that refuses to end a turn while the records lag the work.

The drift checks run against a real Git repository built in a temp folder, so they prove the parsing of Git's own
output; origin/main is a ref set with update-ref, and active branches are checked out in real worktrees."""
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import git_hooks  # noqa: E402
import records_drift  # noqa: E402
from git_test_support import isolate_git_environment  # noqa: E402

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
NOW = int(time.time())  # git compares commit dates with the real clock, so they are dated back from now
DAY = 86_400


class Repo:
    """A throwaway repository with main, origin/main and worktrees for branches."""

    def __init__(self, test):
        # An inherited GIT_DIR or GIT_WORK_TREE would point these fixture commands, and records_drift's own git
        # calls, at the repository the suite runs from instead of this one.
        isolate_git_environment(test)
        self.tmp = tempfile.TemporaryDirectory()
        test.addCleanup(self.tmp.cleanup)
        self.root = os.path.join(self.tmp.name, "repo")
        os.mkdir(self.root)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.email", "t@example.com")
        self.git("config", "user.name", "t")
        self.commit({"changelog.yaml": "entries: []\n", "memory.yaml": "active_tasks: []\n"}, "start", age=10)

    def git(self, *args, cwd=None, age=0):
        date = f"@{NOW - age * DAY} +0000"
        env = {**git_hooks.git_environment(), "GIT_AUTHOR_DATE": date, "GIT_COMMITTER_DATE": date}
        done = subprocess.run(["git", "-C", cwd or self.root, *args], capture_output=True, text=True, env=env,
                              creationflags=HIDDEN, check=True)
        return done.stdout.strip()

    def commit(self, files, message, cwd=None, age=0):
        cwd = cwd or self.root
        for path, text in files.items():
            Path(cwd, path).parent.mkdir(parents=True, exist_ok=True)
            Path(cwd, path).write_text(text, encoding="utf-8")
            self.git("add", path, cwd=cwd)
        self.git("commit", "-q", "-m", message, cwd=cwd, age=age)
        return self.git("rev-parse", "HEAD", cwd=cwd)

    def merge(self, branch, files, subject, age=0):
        """A branch from main with these files, merged into main with --no-ff; returns the merge commit."""
        self.git("checkout", "-q", "-b", branch)
        self.commit(files, f"work on {branch}", age=age)
        self.git("checkout", "-q", "main")
        self.git("merge", "-q", "--no-ff", "-m", subject, branch, age=age)
        return self.git("rev-parse", "HEAD")

    def publish(self):
        self.git("update-ref", "refs/remotes/origin/main", "main")

    def worktree(self, branch, age=0):
        path = os.path.join(self.tmp.name, branch.replace("/", "-"))
        self.git("worktree", "add", "-q", "-b", branch, path, "origin/main")
        return path


def gaps(repo):
    return records_drift.drift(repo.root, run=lambda *a: records_drift.git(repo.root, *a), load=yaml.safe_load)


class MergeTests(unittest.TestCase):
    def setUp(self):
        self.repo = Repo(self)

    def test_merges_newer_than_the_newest_recorded_one_are_flagged(self):
        old = self.repo.merge("feat/a", {"app/a.ts": "a"}, "Merge pull request #1 from x/feat-a", age=3)
        self.repo.commit({"changelog.yaml": f"- {old[:8]} feature a\n"}, "record a", age=3)
        new = self.repo.merge("feat/b", {"app/b.ts": "b"}, "Merge pull request #2 from x/a@@b", age=1)
        self.repo.publish()
        self.assertEqual(gaps(self.repo), [f"changelog.yaml doesn't record merge {new[:8]} Merge pull request #2 from x/a@@b"])

    def test_a_records_merge_counts_as_recorded(self):
        self.repo.merge("feat/a", {"app/a.ts": "a"}, "Merge feature", age=2)
        self.repo.merge("records/today", {"changelog.yaml": "- notes\n"}, "Merge records", age=1)
        self.repo.publish()
        self.assertEqual(gaps(self.repo), [])

    def test_a_merge_recorded_on_an_active_branch_counts(self):
        new = self.repo.merge("feat/a", {"app/a.ts": "a"}, "Merge feature", age=1)
        self.repo.publish()
        tree = self.repo.worktree("records/today")
        self.repo.commit({"changelog.yaml": f"- {new[:8]} feature a\n"}, "record", cwd=tree)
        self.assertEqual(gaps(self.repo), [])

    def test_no_origin_main_means_nothing_to_check(self):
        self.repo.merge("feat/a", {"app/a.ts": "a"}, "Merge feature")
        self.assertEqual(gaps(self.repo), [])


class TaskTests(unittest.TestCase):
    def setUp(self):
        self.repo = Repo(self)

    def test_a_verified_task_left_active_is_flagged(self):
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: done_task\n  status: verified\n"}, "verify", age=1)
        self.repo.publish()
        self.assertEqual(gaps(self.repo), ["memory.yaml still lists finished task done_task as active; move it to the changelog"])

    def test_an_older_branch_copy_does_not_hide_it(self):
        # The review's case: a branch cut before the task was verified holds an older memory.yaml without it.
        self.repo.publish()
        tree = self.repo.worktree("records/old")
        self.repo.commit({"memory.yaml": "active_tasks: []\nnote: old\n"}, "old memory", cwd=tree, age=3)
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: done_task\n  status: verified\n"}, "verify", age=2)
        self.repo.publish()
        self.repo.commit({"changelog.yaml": "- records/old\n"}, "recent", cwd=tree, age=1)
        self.assertIn("memory.yaml still lists finished task done_task as active; move it to the changelog", gaps(self.repo))

    def test_a_newer_branch_copy_cut_before_it_does_not_hide_it(self):
        # The re-review's case: the branch left main before the task was verified, then changed memory.yaml later.
        self.repo.publish()
        tree = self.repo.worktree("feat/other")
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: done_task\n  status: verified\n"}, "verify", age=2)
        self.repo.publish()
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: other\n  status: open\n", "changelog.yaml": "- feat/other\n"},
                         "note other", cwd=tree, age=1)
        self.assertIn("memory.yaml still lists finished task done_task as active; move it to the changelog", gaps(self.repo))

    def test_a_branch_copy_does_not_bring_back_a_task_main_moved(self):
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: done_task\n  status: verified\n"}, "verify", age=3)
        self.repo.publish()
        tree = self.repo.worktree("feat/other")
        self.repo.commit({"memory.yaml": "active_tasks: []\n"}, "move it", age=2)
        self.repo.publish()
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: done_task\n  status: verified\n- id: other\n  status: open\n",
                          "changelog.yaml": "- feat/other\n"}, "note other", cwd=tree, age=1)
        self.assertEqual(gaps(self.repo), [])

    def test_a_task_a_branch_verified_itself_is_flagged(self):
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: t\n  status: in_progress\n"}, "start", age=2)
        self.repo.publish()
        tree = self.repo.worktree("records/today")
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: t\n  status: verified\n"}, "verify", cwd=tree, age=1)
        self.assertEqual(gaps(self.repo), ["memory.yaml still lists finished task t as active; move it to the changelog"])

    def test_a_task_without_an_id_does_not_stop_the_other_checks(self):
        new = self.repo.merge("feat/a", {"app/a.ts": "a"}, "Merge feature", age=1)
        self.repo.commit({"memory.yaml": "active_tasks:\n- status: verified\n- id: x\n  status: verified\n"}, "odd", age=1)
        self.repo.publish()
        self.assertEqual(gaps(self.repo), [f"changelog.yaml doesn't record merge {new[:8]} Merge feature",
                                           "memory.yaml still lists finished task x as active; move it to the changelog"])

    def test_a_newer_branch_copy_that_moves_it_clears_it(self):
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: done_task\n  status: verified\n"}, "verify", age=2)
        self.repo.publish()
        tree = self.repo.worktree("records/today")
        self.repo.commit({"memory.yaml": "active_tasks: []\n"}, "move it", cwd=tree, age=1)
        self.assertEqual(gaps(self.repo), [])

    def test_unreadable_memory_yaml_is_skipped_not_fatal(self):
        self.repo.commit({"memory.yaml": ": : not yaml ["}, "broken", age=1)
        self.repo.publish()
        self.assertEqual(gaps(self.repo), [])


class BranchTests(unittest.TestCase):
    def setUp(self):
        self.repo = Repo(self)
        self.repo.publish()

    def work(self, branch, files, age=1):
        tree = self.repo.worktree(branch)
        self.repo.commit(files, f"work on {branch}", cwd=tree, age=age)

    def test_a_work_branch_no_record_names_is_flagged(self):
        self.work("feat/zoom", {"app/src/map.tsx": "x"})
        self.assertEqual(gaps(self.repo), ["branch feat/zoom has work but no task in memory.yaml or changelog entry names it"])

    def test_any_kind_counts_as_work(self):
        self.work("docs/manual", {"docs/a.md": "x"})
        self.assertEqual(gaps(self.repo), ["branch docs/manual has work but no task in memory.yaml or changelog entry names it"])

    def test_a_longer_name_in_the_records_does_not_count(self):
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: t\n  evidence: [feat/zoom-out, prefix/feat/zoom]\n"}, "note", age=2)
        self.repo.publish()
        self.work("feat/zoom", {"app/src/map.tsx": "x"})
        self.assertEqual(gaps(self.repo), ["branch feat/zoom has work but no task in memory.yaml or changelog entry names it"])

    def test_a_branch_named_in_memory_or_its_own_changelog_passes(self):
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: t\n  evidence: [feat/zoom]\n"}, "note", age=2)
        self.repo.publish()
        self.work("feat/zoom", {"app/src/map.tsx": "x"})
        self.work("fix/menu", {"app/src/menu.tsx": "x", "changelog.yaml": "- branch fix/menu\n"})
        self.assertEqual(gaps(self.repo), [])

    def test_a_name_at_a_sentence_end_or_after_origin_counts(self):
        self.repo.commit({"memory.yaml": "active_tasks:\n- id: t\n  evidence: [work is on feat/zoom., see origin/fix/menu]\n"},
                         "note", age=2)
        self.repo.publish()
        self.work("feat/zoom", {"app/src/map.tsx": "x"})
        self.work("fix/menu", {"app/src/menu.tsx": "x"})
        self.assertEqual(gaps(self.repo), [])

    def test_an_old_unrecorded_branch_is_still_flagged(self):
        self.work("fix/stale", {"app/x.ts": "x"}, age=30)
        self.assertEqual(gaps(self.repo), ["branch fix/stale has work but no task in memory.yaml or changelog entry names it"])

    def test_records_only_and_non_work_branches_pass(self):
        self.work("records/today", {"changelog.yaml": "- notes\n"})
        self.work("spike/undo", {"app/y.ts": "y"})
        self.work("seat/cap-w1/ticket-1", {"app/z.ts": "z"})
        self.assertEqual(gaps(self.repo), [])


class HookTests(unittest.TestCase):
    def run_hook(self, stdin, found):
        out = io.StringIO()
        with patch.object(records_drift, "git", return_value="/repo\n"), patch.object(records_drift, "drift", side_effect=found):
            code = records_drift.main(io.StringIO(stdin), out)
        return code, out.getvalue()

    def test_drift_blocks_the_first_stop(self):
        code, out = self.run_hook(json.dumps({"cwd": "/repo"}), lambda root: ["a gap"])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["decision"], "block")
        self.assertIn("a gap", json.loads(out)["reason"])

    def test_a_second_stop_only_warns(self):
        code, out = self.run_hook(json.dumps({"cwd": "/repo", "stop_hook_active": True}), lambda root: ["a gap"])
        self.assertEqual(code, 0)
        self.assertNotIn("decision", json.loads(out))
        self.assertIn("a gap", json.loads(out)["systemMessage"])

    def test_no_drift_says_nothing(self):
        self.assertEqual(self.run_hook(json.dumps({"cwd": "/repo"}), lambda root: []), (0, ""))

    def test_its_own_failures_never_block(self):
        def no_yaml(root):
            raise ImportError("No module named 'yaml'")
        self.assertEqual(self.run_hook(json.dumps({"cwd": "/repo"}), no_yaml), (0, ""))
        self.assertEqual(self.run_hook("not json", lambda root: ["a gap"]), (0, ""))


if __name__ == "__main__":
    unittest.main(failfast=True)
