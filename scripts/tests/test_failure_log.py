# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0027 ARC-0009 TST-0010
"""scripts/failure_log.py: the schema, unique ids, real dates and closed entries' tests."""
import io
from contextlib import redirect_stdout
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import failure_log
from validate_traceability import TraceError

THIS = "scripts/tests/test_failure_log.py"
OPEN = """\
- id: FAIL-0001
  date: '2026-10-28'
  kind: schema_gap
  what_failed: The bar schema has no slot for a header's trailing actions.
  concerns: {schema: capsuleer-schemas/schemas/capsule.schema.json}
  status: open
"""
CLOSED = f"""\
- id: FAIL-0002
  date: 2026-10-29
  kind: compiler_fault
  what_failed: capc accepted a page homed in a dock tab.
  concerns: {{capsule: cas.rooms}}
  status: closed
  test: {{file: {THIS}, name: test_a_valid_log_passes}}
"""


def log(*entries):
    return "schema_version: 1\nfailures:\n" + "".join(entries) if entries else "schema_version: 1\nfailures: []\n"


class FailureLogTests(unittest.TestCase):
    def test_a_valid_log_passes(self):
        self.assertEqual(failure_log.check(ROOT, log()), (0, 0))
        self.assertEqual(failure_log.check(ROOT, log(OPEN, CLOSED)), (2, 1))

    def test_the_repository_log_passes(self):
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(failure_log.main([]), 0)
        self.assertIn("closed, each closed one naming an existing test", out.getvalue())

    def test_a_closed_entry_naming_a_missing_test_is_refused(self):
        for file, name, message in (("scripts/tests/test_no_such_file.py", "test_a_valid_log_passes", "isn't in the repository"),
                                    (THIS, "test_" + "that_was_never_written", "isn't in " + THIS),
                                    ("../outside.py", "test_x", "isn't in the repository")):
            with self.subTest(file=file, name=name):
                entry = CLOSED.replace(THIS, file).replace("test_a_valid_log_passes", name)
                with self.assertRaisesRegex(TraceError, "FAIL-0002: .*" + message):
                    failure_log.check(ROOT, log(entry))

    def test_malformed_entries_are_refused(self):
        cases = {
            "closed without a test": (CLOSED.replace(f"  test: {{file: {THIS}, name: test_a_valid_log_passes}}\n", ""), "'test' is a required property"),
            "open with a test": (OPEN + f"  test: {{file: {THIS}, name: test_a_valid_log_passes}}\n", "failures.0"),
            "unknown kind": (OPEN.replace("schema_gap", "flaky"), "'flaky' is not one of"),
            "unknown status": (OPEN.replace("status: open", "status: fixed"), "'fixed' is not one of"),
            "missing what failed": (OPEN.replace("  what_failed: The bar schema has no slot for a header's trailing actions.\n", ""), "'what_failed' is a required property"),
            "both capsule and schema": (OPEN.replace("{schema:", "{capsule: cas.app, schema:"), "failures.0.concerns"),
            "bad id": (OPEN.replace("FAIL-0001", "F1"), "does not match"),
            "unreal date": (OPEN.replace("'2026-10-28'", "'2026-02-30'"), "FAIL-0001: 2026-02-30 is not a real date"),
            "duplicate id": (OPEN + OPEN, "FAIL-0001: duplicate id"),
            "duplicate key": (OPEN.replace("  status: open\n", "  status: open\n  status: closed\n"), "Duplicate YAML key"),
            "unknown field": (OPEN + "  fix: something\n", "Additional properties"),
        }
        for name, (entry, message) in cases.items():
            with self.subTest(name):
                with self.assertRaisesRegex(TraceError, message):
                    failure_log.check(ROOT, log(entry))
        for text in ("failures: []\n", "schema_version: 1\nfailures: {}\n", "- not a log\n"):
            with self.subTest(text=text):
                with self.assertRaises(TraceError):
                    failure_log.check(ROOT, text)


if __name__ == "__main__":
    unittest.main(failfast=True)
