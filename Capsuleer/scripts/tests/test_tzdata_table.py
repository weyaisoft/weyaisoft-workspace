# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0039 TST-0024
"""scripts/tzdata_table.py: the committed zone rule table is current, rerunning gives the same bytes, and the table
reads tzdata as zic does (ticket 2559)."""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import tzdata_table

TABLE = json.loads(tzdata_table.OUTPUT.read_text(encoding="utf-8"))


def utc(text):
    return int(datetime.fromisoformat(text).replace(tzinfo=timezone.utc).timestamp())


class TzdataTableTest(unittest.TestCase):
    def test_the_committed_table_is_current_and_a_rerun_writes_the_same_bytes(self):
        with redirect_stdout(io.StringIO()) as out:
            self.assertEqual(tzdata_table.main(["--check"]), 0)
        self.assertIn("PASS tzdata table current (2026f)", out.getvalue())
        with tempfile.TemporaryDirectory() as tmp:
            first, second = Path(tmp, "first.json"), Path(tmp, "second.json")
            with redirect_stdout(io.StringIO()):
                tzdata_table.main(["--output", str(first)])
                tzdata_table.main(["--output", str(second)])
            self.assertEqual(first.read_bytes(), second.read_bytes())
            self.assertEqual(first.read_bytes(), tzdata_table.OUTPUT.read_bytes())

    def test_check_refuses_a_stale_table(self):
        with tempfile.TemporaryDirectory() as tmp:
            stale = Path(tmp, "zones.json")
            stale.write_text(tzdata_table.OUTPUT.read_text(encoding="utf-8").replace('"2026f"', '"2026e"', 1), encoding="utf-8")
            with redirect_stderr(io.StringIO()) as err:
                self.assertEqual(tzdata_table.main(["--check", "--output", str(stale)]), 1)
            self.assertIn("tzdata table differs", err.getvalue())

    def test_the_table_names_its_release_and_source(self):
        self.assertEqual(TABLE["version"], "2026f")
        self.assertEqual(TABLE["source"], "vendor/tzdata/tzdata2026f.tar.gz")
        self.assertEqual(TABLE["transitions_until"], 2037)

    def test_london_changes_at_one_utc_on_the_last_sundays_of_march_and_october(self):
        london = TABLE["zones"]["Europe/London"]
        in_2026 = [t for t in london["transitions"] if utc("2026-01-01T00:00") <= t[0] < utc("2027-01-01T00:00")]
        self.assertEqual(in_2026, [[utc("2026-03-29T01:00"), 3600], [utc("2026-10-25T01:00"), 0]])
        self.assertEqual(london["rule"]["std"], 0)
        # Past the listed transitions the ongoing rule keeps summer time going.
        self.assertEqual(tzdata_table.offset_at(london, utc("2050-07-01T00:00")), 3600)
        self.assertEqual(tzdata_table.offset_at(london, utc("2050-12-01T00:00")), 0)

    def test_a_rule_change_at_a_zone_line_start_is_already_in_force(self):
        # Buenos Aires moved to -4:00 with Argentine summer time on 1999-10-03, the moment a rule set +1:00: zic gives
        # no change of offset there, and nor does the table.
        aires = TABLE["zones"]["America/Argentina/Buenos_Aires"]
        window = [t for t in aires["transitions"] if utc("1999-09-01T00:00") <= t[0] < utc("2000-04-01T00:00")]
        self.assertTrue(all(offset == -10800 for _, offset in window), window)
        for at in ("1999-10-02T12:00", "1999-10-04T12:00", "2000-03-04T12:00"):
            self.assertEqual(tzdata_table.offset_at(aires, utc(at)), -10800, at)

    def test_a_southern_zone_keeps_its_summer_past_the_listed_transitions(self):
        sydney = TABLE["zones"]["Australia/Sydney"]
        self.assertEqual(tzdata_table.offset_at(sydney, utc("2050-01-01T00:00")), 39600)
        self.assertEqual(tzdata_table.offset_at(sydney, utc("2050-07-01T00:00")), 36000)

    def test_links_name_zones(self):
        self.assertEqual(TABLE["links"]["US/Eastern"], "America/New_York")
        self.assertEqual([name for name, target in TABLE["links"].items() if target not in TABLE["zones"]], [])
        self.assertEqual(set(TABLE["links"]) & set(TABLE["zones"]), set())


if __name__ == "__main__":
    unittest.main()
