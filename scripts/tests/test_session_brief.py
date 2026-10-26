# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Behaviour of scripts/session_brief.py, the SessionStart hook's records brief."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "session_brief.py"


def run(root):
    result = subprocess.run([sys.executable, str(SCRIPT), "--root", str(root)], capture_output=True, text=True,
                            check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    payload = json.loads(result.stdout)
    return payload["hookSpecificOutput"]["additionalContext"], payload


class SessionBriefTests(unittest.TestCase):
    def test_lists_the_records_of_this_repository(self):
        text, payload = run(ROOT)
        self.assertEqual(payload["hookSpecificOutput"]["hookEventName"], "SessionStart")
        self.assertIn("bare_python_hangs", text)
        self.assertIn("adopt_app_shell_method", text)
        self.assertIn("patterns.yaml", text)

    def test_reads_sections_and_skips_superseded_decisions(self):
        with tempfile.TemporaryDirectory(dir=ROOT / "temp") as work:
            root = Path(work)
            (root / "memory.yaml").write_text("version: 1\nopen_questions:\n  - id: q1\n    question: Why?\n"
                                              "active_tasks:\n  - id: t1\n    status: blocked\n", encoding="utf-8")
            (root / "decisions.yaml").write_text("decisions:\n  - id: d1\n    title: Keep\n    status: accepted\n"
                                                 "  - id: d0\n    title: Old\n    status: superseded\n", encoding="utf-8")
            (root / "patterns.yaml").write_text("patterns:\n  - id: p1\n    name: A lesson\n", encoding="utf-8")
            text, _ = run(root)
        self.assertIn("- t1 [blocked]", text)
        self.assertIn("- q1", text)
        self.assertIn("- d1: Keep", text)
        self.assertNotIn("d0", text)
        self.assertIn("- p1: A lesson", text)

    def test_missing_files_are_reported_not_fatal(self):
        with tempfile.TemporaryDirectory(dir=ROOT / "temp") as work:
            text, _ = run(Path(work))
        self.assertIn("memory.yaml not found", text)
        self.assertIn("patterns.yaml not found", text)


if __name__ == "__main__":
    unittest.main()
