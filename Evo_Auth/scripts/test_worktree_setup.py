"""Worktree setup finds the Git folder of a project that sits below its checkout's top (monorepo issue 202).

Run by name, from the project folder:
<python> -m unittest -f scripts.test_worktree_setup.ProjectBelowCheckoutTop.test_git_dir_found_from_project_folder_in_linked_worktree
"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fleet_worktree_setup as setup  # noqa: E402


class ProjectBelowCheckoutTop(unittest.TestCase):
    def test_git_dir_found_from_project_folder_in_linked_worktree(self):
        with tempfile.TemporaryDirectory() as scratch:
            top = Path(scratch).resolve() / "Evo_Auth" / "branch"
            project = top / "Evo_Auth"
            project.mkdir(parents=True)
            own = Path(scratch).resolve() / "main.git" / "worktrees" / "branch"
            own.mkdir(parents=True)
            (top / ".git").write_text("gitdir: " + own.as_posix() + "\n", encoding="utf-8")
            self.assertEqual(setup.git_dir(project), own)
            self.assertEqual(setup.folder_of(project), own / "fleet-setup")

    def test_git_dir_still_found_when_project_is_the_git_root(self):
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch).resolve()
            (root / ".git").mkdir()
            self.assertEqual(setup.git_dir(root), root / ".git")


if __name__ == "__main__":
    unittest.main()
