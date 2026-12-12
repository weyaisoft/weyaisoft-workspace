import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
HOOK = ROOT / ".githooks/post-checkout"
PREPARE = ROOT / "scripts/prepare_agent_session.py"
PROJECTS = ("Capsuleer", "E-Profiles", "Evo_Auth", "Sieve_Core", "Sieve_Harness", "Synapse_HUD")
SHARED = ("research", "testing-evaluating", "implementation", "reviewing", "debugging",
          "data-schemas", "prd-spec", "cleanup", "orchestration")


class SessionPreparationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.repo = self.base / "primary"
        self.repo.mkdir()
        self.put(".githooks/post-checkout", HOOK.read_text())
        self.put("scripts/prepare_agent_session.py", PREPARE.read_text())
        self.put("AGENTS.md", "# Shared fixture rules\n")
        self.put("CLAUDE.md", "@AGENTS.md\n")
        self.put(".gitignore", "/.claude/\n")
        self.put("Alpha/CLAUDE.md", "@../AGENTS.md\n# Alpha fixture\n")
        self.put("Beta/CLAUDE.md", "# Unrelated fixture\n")
        self.put("Alpha/.claude/settings.json", json.dumps({"env": {"FIXTURE_PATH": "$CLAUDE_PROJECT_DIR/fixture"}}))
        self.put(".agents/skills/shared/SKILL.md", "---\nname: shared\ndescription: Shared fixture procedure\n---\n\nShared body.\n")
        self.put("Alpha/.claude/skills/local/SKILL.md", "---\nname: local\ndescription: Project fixture procedure\n---\n\nLocal body.\n")
        (self.repo / ".githooks/post-checkout").chmod(0o755)
        self.git(self.repo, "init", "-q")
        self.git(self.repo, "add", ".")
        self.git(self.repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                 "commit", "-qm", "initial")
        self.git(self.repo, "config", "core.hooksPath", ".githooks")

    def put(self, name, content):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def git(self, root, *args):
        return subprocess.run(["git", "-C", str(root), *args], text=True,
                              capture_output=True, check=True)

    def worktree(self):
        path = self.base / "Alpha/feature"
        path.parent.mkdir()
        self.git(self.repo, "worktree", "add", "-qb", "fixture", str(path))
        self.addCleanup(self.git, self.repo, "worktree", "remove", str(path))
        return path

    def run_prepare(self, root, project="Alpha"):
        return subprocess.run([sys.executable, "-B", str(PREPARE), "--root", str(root),
                               "--project", project], text=True, capture_output=True)

    def test_actual_worktree_with_tracked_root_wrapper_prepares_project(self):
        root = self.worktree()
        self.assertTrue((root / ".claude/settings.json").is_file())
        settings = json.loads((root / ".claude/settings.json").read_text())
        self.assertEqual(settings["env"]["FIXTURE_PATH"], "$CLAUDE_PROJECT_DIR/Alpha/fixture")
        selected = (root / ".claude/project-instructions.md").read_text()
        self.assertIn("@../Alpha/CLAUDE.md", selected)
        self.assertNotIn("Beta", selected)
        self.assertEqual((root / "CLAUDE.md").read_text(), "@AGENTS.md\n")
        for name, expected in [("shared", root / ".agents/skills/shared/SKILL.md"),
                               ("local", root / "Alpha/.claude/skills/local/SKILL.md")]:
            path = root / ".claude/skills" / name / "SKILL.md"
            target = re.search(r"\]\(([^)]+)\)", path.read_text()).group(1)
            self.assertEqual((path.parent / target).resolve(), expected)
            self.assertTrue(expected.is_file())

    def test_no_project_settings_still_prepares_instructions_and_skills(self):
        (self.repo / "Alpha/.claude/settings.json").unlink()
        result = self.run_prepare(self.repo)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.repo / ".claude/settings.json").exists())
        self.assertTrue((self.repo / ".claude/project-instructions.md").is_file())
        self.assertTrue((self.repo / ".claude/skills/shared/SKILL.md").is_file())

    def test_existing_settings_selection_and_skills_are_preserved(self):
        self.put(".claude/settings.json", '{"custom":true}\n')
        self.put(".claude/project-instructions.md", "Custom selection\n")
        self.put(".claude/skills/local/SKILL.md", "Custom skill\n")
        before = {p: p.read_bytes() for p in (self.repo / ".claude").rglob("*") if p.is_file()}
        for _ in range(2):
            result = self.run_prepare(self.repo)
            self.assertEqual(result.returncode, 0, result.stderr)
        for path, data in before.items():
            self.assertEqual(path.read_bytes(), data)

    def test_unrecognized_worktree_does_not_select_a_project(self):
        root = self.base / "unrecognized"
        self.git(self.repo, "worktree", "add", "-qb", "unrecognized", str(root))
        self.addCleanup(self.git, self.repo, "worktree", "remove", str(root))
        self.assertFalse((root / ".claude").exists())

    def test_non_initial_checkout_does_not_prepare_session(self):
        result = subprocess.run(["sh", str(HOOK), "1" * 40, "2" * 40, "1"], cwd=self.repo,
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0)
        self.assertFalse((self.repo / ".claude").exists())

    def test_invalid_project_and_external_output_are_rejected(self):
        result = self.run_prepare(self.repo, "../outside")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Invalid project", result.stderr)
        outside = self.base / "outside"
        outside.mkdir()
        try:
            (self.repo / ".claude").symlink_to(outside, target_is_directory=True)
        except OSError:
            self.skipTest("Directory symlinks unavailable")
        result = self.run_prepare(self.repo)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(list(outside.iterdir()), [])

    def test_setup_launcher_is_retained_with_a_root_wrapper(self):
        self.put("Alpha/scripts/fleet_hook.sh", 'printf setup > "${0%/*}/setup-observed"\n')
        self.git(self.repo, "add", "Alpha/scripts/fleet_hook.sh")
        self.git(self.repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                 "commit", "-qm", "setup fixture")
        root = self.worktree()
        marker = root / "Alpha/scripts/setup-observed"
        self.addCleanup(marker.unlink, missing_ok=True)
        self.assertTrue(marker.is_file())
        self.assertTrue((root / ".claude/settings.json").is_file())


class MaintainedPolicyTests(unittest.TestCase):
    def test_root_and_all_project_entry_points_resolve_common_policy(self):
        self.assertIn("@AGENTS.md", (ROOT / "CLAUDE.md").read_text())
        for project in PROJECTS:
            entry = ROOT / project / "CLAUDE.md"
            self.assertIn("@../AGENTS.md", entry.read_text(), project)
            self.assertEqual((entry.parent / "../AGENTS.md").resolve(), ROOT / "AGENTS.md")

    def test_shared_and_both_project_skill_surfaces_resolve_one_source(self):
        for name in SHARED:
            source = ROOT / ".agents/skills" / name / "SKILL.md"
            self.assertTrue(source.is_file(), name)
        for project in ("Capsuleer", "Evo_Auth", "Synapse_HUD"):
            for surface in (".agents/skills", ".claude/skills"):
                for name in SHARED[:-1]:
                    path = ROOT / project / surface / name / "SKILL.md"
                    text = path.read_text()
                    target = re.search(r"\]\(([^)]+)\)", text).group(1)
                    self.assertEqual((path.parent / target).resolve(),
                                     ROOT / ".agents/skills" / name / "SKILL.md")
                    self.assertNotIn("## Children", text)
                workflow = ROOT / project / surface / "workflow/SKILL.md"
                self.assertIn("monorepo orchestration procedure", workflow.read_text())

    def test_explicit_local_review_delegation_and_retention_are_present(self):
        self.assertIn("a separate agent does it", (ROOT / "E-Profiles/AGENTS.md").read_text())
        harness = (ROOT / "Sieve_Harness/AGENTS.md").read_text()
        self.assertIn("Delegation requires an explicit request", harness)
        self.assertIn("runtime state", harness)
        for project in ("Capsuleer", "Evo_Auth", "Synapse_HUD"):
            self.assertTrue((ROOT / project / "agents.json").is_file())
            self.assertIn("review", json.loads((ROOT / project / "agents.json").read_text())["roles"])


if __name__ == "__main__":
    unittest.main()
