# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
"""Tests for the delivery audit's helpers in scripts/delivery: UK time across the clock changes, and where Claude Code
keeps a checkout's transcripts."""
import calendar
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "delivery"))
import paths  # noqa: E402
import ukt  # noqa: E402


def utc(*parts):
    return calendar.timegm((*parts, 0, 0, 0)[:9])


class UkTime(unittest.TestCase):
    def test_gmt_after_the_october_change(self):
        # 2026 clocks went back at 01:00 UTC on Sunday 25 October.
        self.assertEqual(ukt.uk(utc(2026, 10, 25, 0, 59))[1], "BST")
        self.assertEqual(ukt.uk(utc(2026, 10, 25, 1, 0))[1], "GMT")
        self.assertEqual(ukt.uk(utc(2026, 11, 9, 9, 22))[0].hour, 9)

    def test_bst_after_the_march_change(self):
        # 2026 clocks went forward at 01:00 UTC on Sunday 29 March.
        self.assertEqual(ukt.uk(utc(2026, 3, 29, 0, 59))[1], "GMT")
        local, zone = ukt.uk(utc(2026, 3, 29, 1, 0))
        self.assertEqual((zone, local.hour), ("BST", 2))

    def test_day_follows_uk_midnight(self):
        self.assertEqual(ukt.ukday(utc(2026, 7, 1, 23, 30)), "2026-07-02")
        self.assertEqual(ukt.ukday(utc(2026, 12, 1, 23, 30)), "2026-12-01")


class TranscriptFolder(unittest.TestCase):
    def test_each_non_alphanumeric_becomes_a_dash(self):
        self.assertEqual(paths.claude_project_dir(r"D:\Projects\Capsuleer").name, "D--Projects-Capsuleer")
        self.assertEqual(paths.claude_project_dir("D:/Projects/Capsuleer-g13").name, "D--Projects-Capsuleer-g13")

    def test_transcripts_come_from_the_main_checkout(self):
        main = paths.main_checkout()
        self.assertTrue((main / ".git").is_dir())
        self.assertEqual(paths.transcripts_dir(), paths.claude_project_dir(main))

    def test_output_stays_in_temp(self):
        self.assertEqual(paths.OUT.relative_to(paths.REPO_ROOT).as_posix(), "temp/delivery")


if __name__ == "__main__":
    unittest.main()
