# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Tests for scripts/records_drift.py, the Stop hook that refuses to end a turn while the records lag the work."""
import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import records_drift  # noqa: E402

MEMORY = "active_tasks:\n- id: live_task\n  status: in_progress\n"


class FakeGit:
    """Answers the git commands records_drift runs, from a small description of a repository."""

    def __init__(self, merges=(), changelog="", memory=MEMORY, branches=None, worktrees=()):
        self.merges = list(merges)  # newest first: (sha, subject, files changed)
        self.files = {"origin/main:changelog.yaml": changelog, "origin/main:memory.yaml": memory}
        self.branches = branches or {}  # name: {"changed": [...], "files": {path: text}, "recent": bool}
        self.worktrees = list(worktrees)
        for name, branch in self.branches.items():
            for path, text in branch.get("files", {}).items():
                self.files[f"{name}:{path}"] = text

    def __call__(self, *args):
        if args[0] == "for-each-ref":
            return "\n".join(self.branches) + "\n"
        if args[0] == "rev-list":
            name = args[-1].split("..", 1)[1]
            return "1\n" if self.branches[name].get("changed") else "0\n"
        if args[0] == "show":
            return self.files.get(args[1])
        if args[0] == "diff":
            name = args[2].split("...", 1)[1]
            changed = self.branches[name].get("changed", [])
            if "--" in args:
                return "\n".join(p for p in changed if p == args[-1])
            return "\n".join(changed)
        if args[0] == "log" and args[1] == "origin/main":
            return "".join(f"@@{sha} {subject}\n\n" + "".join(f"{f}\n" for f in files) for sha, subject, files in self.merges)
        if args[0] == "log":
            return "abc\n" if self.branches[args[-1]].get("recent", True) else ""
        if args[0] == "worktree":
            return "".join(f"worktree /w/{b}\nbranch refs/heads/{b}\n\n" for b in self.worktrees)
        raise AssertionError(f"unexpected git call {args}")


def gaps(fake):
    return records_drift.drift("/repo", run=fake, load=yaml.safe_load)


class MergeTests(unittest.TestCase):
    def test_merges_newer_than_the_newest_recorded_one_are_flagged(self):
        fake = FakeGit(merges=[("b" * 40, "Merge pull request #2", ["app/a.ts"]),
                               ("a" * 40, "Merge pull request #1", ["app/b.ts"]),
                               ("9" * 40, "Merge pull request #0", ["app/c.ts"])],
                       changelog=f"- {'a' * 8} logged\n")
        self.assertEqual(gaps(fake), [f"changelog.yaml doesn't record merge {'b' * 8} Merge pull request #2"])

    def test_a_records_merge_counts_as_recorded(self):
        fake = FakeGit(merges=[("c" * 40, "Merge records", ["changelog.yaml", "memory.yaml"]),
                               ("b" * 40, "Merge feature", ["app/a.ts"])])
        self.assertEqual(gaps(fake), [])

    def test_a_merge_recorded_on_an_unmerged_branch_counts(self):
        fake = FakeGit(merges=[("d" * 40, "Merge feature", ["app/a.ts"])],
                       branches={"records/today": {"changed": ["changelog.yaml"],
                                                   "files": {"changelog.yaml": f"- {'d' * 8} feature\n"}}})
        self.assertEqual(gaps(fake), [])


class TaskTests(unittest.TestCase):
    def test_a_verified_task_left_active_is_flagged(self):
        fake = FakeGit(memory="active_tasks:\n- id: done_task\n  status: verified\n")
        self.assertEqual(gaps(fake), ["memory.yaml still lists finished task done_task as active; move it to the changelog"])

    def test_a_branch_that_moves_it_clears_it(self):
        fake = FakeGit(memory="active_tasks:\n- id: done_task\n  status: verified\n",
                       branches={"records/today": {"changed": ["memory.yaml"], "files": {"memory.yaml": MEMORY}}})
        self.assertEqual(gaps(fake), [])

    def test_unreadable_memory_yaml_is_skipped_not_fatal(self):
        self.assertEqual(gaps(FakeGit(memory=": : not yaml [")), [])


class BranchTests(unittest.TestCase):
    def test_a_work_branch_no_task_names_is_flagged(self):
        fake = FakeGit(branches={"feat/zoom": {"changed": ["app/src/map.tsx"]}}, worktrees=["feat/zoom"])
        self.assertEqual(gaps(fake), ["branch feat/zoom has work but no task in memory.yaml or changelog entry names it"])

    def test_a_branch_named_in_memory_passes(self):
        fake = FakeGit(memory=MEMORY + "  evidence: [feat/zoom]\n",
                       branches={"feat/zoom": {"changed": ["app/src/map.tsx"]}}, worktrees=["feat/zoom"])
        self.assertEqual(gaps(fake), [])

    def test_a_branch_named_in_a_changelog_entry_passes(self):
        fake = FakeGit(branches={"feat/zoom": {"changed": ["app/src/map.tsx", "changelog.yaml"],
                                               "files": {"changelog.yaml": "- branch feat/zoom, zoom view"}}},
                       worktrees=["feat/zoom"])
        self.assertEqual(gaps(fake), [])

    def test_records_only_old_and_non_work_branches_pass(self):
        fake = FakeGit(branches={"records/today": {"changed": ["changelog.yaml"]},
                                 "fix/stale": {"changed": ["app/x.ts"], "recent": False}},
                       worktrees=["records/today", "fix/stale", "spike/undo", "seat/cap-w1/ticket-1"])
        self.assertEqual(gaps(fake), [])


class HookTests(unittest.TestCase):
    def run_hook(self, event, found):
        out = io.StringIO()
        with patch.object(records_drift, "git", return_value="/repo\n"), patch.object(records_drift, "drift", side_effect=found):
            code = records_drift.main(io.StringIO(json.dumps(event)), out)
        return code, out.getvalue()

    def test_drift_blocks_the_first_stop(self):
        code, out = self.run_hook({"cwd": "/repo"}, lambda root: ["a gap"])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["decision"], "block")
        self.assertIn("a gap", json.loads(out)["reason"])

    def test_a_second_stop_only_warns(self):
        code, out = self.run_hook({"cwd": "/repo", "stop_hook_active": True}, lambda root: ["a gap"])
        self.assertEqual(code, 0)
        self.assertNotIn("decision", json.loads(out))
        self.assertIn("a gap", json.loads(out)["systemMessage"])

    def test_no_drift_says_nothing(self):
        self.assertEqual(self.run_hook({"cwd": "/repo"}, lambda root: []), (0, ""))

    def test_its_own_failure_never_blocks(self):
        def broken(root):
            raise RuntimeError("no git")
        self.assertEqual(self.run_hook({"cwd": "/repo"}, broken), (0, ""))


if __name__ == "__main__":
    unittest.main(failfast=True)
