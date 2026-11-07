# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
# Quarantined from scripts/tests/test_ci_paths.py with ticket_check.py (InterChat tickets), 2026-11-07.
import unittest
from unittest.mock import patch

CAS_STEP = "Check the CAS image is current"


class CasImageTicketCheckTests(unittest.TestCase):
    # Done 3. Needs ticket 1070's scripts/ticket_check.py; fails today with ModuleNotFoundError, then on the missing row.
    def test_the_generated_files_table_has_the_cas_row(self):
        import ticket_check
        rows = [row for row in ticket_check.GENERATED if row["step"] == CAS_STEP]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["outputs"], ["app/cas-image.json"])
        for pattern in ("packages/cas/**", "crates/capsule-compiler/src/emit.rs"):
            self.assertIn(pattern, rows[0]["inputs"])

    def test_a_draft_changing_the_cas_frame_must_name_the_cas_image(self):
        import ticket_check
        from test_ticket_check import FakeGit

        def draft(scope):
            return (f"CAS: a frame change\n\nGoal: a change.\nPlanning IDs: BRN-0007\nDone when: 1. It works.\n"
                    f"Scope: {scope}\nTests: python -B -m unittest\n")
        with patch.object(ticket_check, "run_git", side_effect=AssertionError("live Git must not be used")):
            stale = [f["message"] for f in ticket_check.check(draft("packages/cas/frame/app.json, packages/cas/manual.md."),
                                                              impact=lambda _: [], git=FakeGit()) if f["kind"] == "stale"]
            self.assertTrue(any("app/cas-image.json" in m for m in stale), stale)
            clean = ticket_check.check(draft("packages/cas/frame/app.json, packages/cas/manual.md, app/cas-image.json."),
                                       impact=lambda _: [], git=FakeGit())
            self.assertFalse(any("app/cas-image.json" in f["message"] for f in clean), clean)


if __name__ == "__main__":
    unittest.main(failfast=True)
