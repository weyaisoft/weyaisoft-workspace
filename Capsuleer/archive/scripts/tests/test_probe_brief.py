# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002 TST-0002
"""Tests for scripts/probe_brief.py's reading of each gate's failures (pattern probe_the_brief_on_main).

The output lines are the shapes the runners print: cargo's --no-fail-fast summary, vitest's FAIL lines and
node --test's TAP report."""
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import probe_brief

CRATES = {"capsule-compiler": "crates/capsule-compiler", "capsule-store": "fork/capsule-store"}


class FailingFilesTests(unittest.TestCase):
    def test_cargo_names_each_failing_test_target_and_library(self):
        output = ("error: 3 targets failed:\n    `-p capsule-compiler --test status_ports`\n"
                  "    `-p capsule-store --test catalogue_revisions`\n    `-p capsule-compiler --lib`\n")
        self.assertEqual(probe_brief.failing_files("cargo", output, CRATES), [
            "crates/capsule-compiler/src/", "crates/capsule-compiler/tests/status_ports.rs",
            "fork/capsule-store/tests/catalogue_revisions.rs"])

    def test_cargo_with_one_failure_uses_the_rerun_hint(self):
        output = "error: test failed, to rerun pass `-p capsule-compiler --test parse_limits`\n"
        self.assertEqual(probe_brief.failing_files("cargo", output, CRATES),
                         ["crates/capsule-compiler/tests/parse_limits.rs"])

    def test_vitest_fail_lines_name_app_files(self):
        output = (" FAIL   browser  frame-browser.test.mjs > at 320 px CAS's header keeps its name\n"
                  " FAIL  src/layouts.test.tsx > applies a layout\n ✓ src/theme.test.tsx (9 tests)\n")
        self.assertEqual(probe_brief.failing_files("app", output),
                         ["app/frame-browser.test.mjs", "app/src/layouts.test.tsx"])

    def test_node_tap_names_failing_schema_test_files(self):
        # node --test's TAP names the test; the file is in the failure's location line (seen on node 26.3).
        output = ("ok 1 - a passing case\n  ---\n  location: 'D:\\\\x\\\\capsuleer-schemas\\\\example-coverage.test.mjs:5:1'\n"
                  "not ok 2 - probe fails on purpose\n  ---\n  duration_ms: 1.2\n"
                  "  location: 'D:\\\\x\\\\capsuleer-schemas\\\\status-ports.test.mjs:3:1'\n  ...\n")
        self.assertEqual(probe_brief.failing_files("node", output), ["capsuleer-schemas/status-ports.test.mjs"])

    def test_unittest_failures_and_import_errors_name_script_test_files(self):
        output = ("FAIL: test_held_back (test_dev_store_refresh.HeldBackTests.test_held_back)\n"
                  "ERROR: test_cli (test_ticket_check.CliTests.test_cli)\n"
                  "ERROR: test_probe_brief (unittest.loader._FailedTest.test_probe_brief)\n"
                  "Ran 470 tests in 61.2s\nFAILED (failures=1, errors=2)\n")
        self.assertEqual(probe_brief.failing_files("py", output), [
            "scripts/tests/test_dev_store_refresh.py", "scripts/tests/test_probe_brief.py",
            "scripts/tests/test_ticket_check.py"])

    def test_a_passing_run_names_nothing(self):
        for gate, output in (("cargo", "test result: ok. 33 passed\n"), ("app", " ✓ map-browser.test.mjs (8 tests)\n"),
                             ("node", "ok 1 - frame-examples.test.mjs\n"), ("screen", "demo-image.json: 375px passed\n"),
                             ("py", "Ran 470 tests in 61.2s\n\nOK\n")):
            self.assertEqual(probe_brief.failing_files(gate, output, CRATES), [], gate)

    def test_a_screen_check_failure_names_the_checker(self):
        self.assertEqual(probe_brief.failing_files("screen", "screen-check: 1440px: control x is unreachable\n"),
                         ["app/screen-check.mjs"])


if __name__ == "__main__":
    unittest.main()
