"""hud_service control logic on a temporary runtime folder: mutex, state file, stop, and the tool server answering on
the port it records. No window is ever opened."""
import http.client
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import hud_service  # noqa: E402
from synapse_hud import lifecycle  # noqa: E402


class Control(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.runtime = Path(self._dir.name)

    def test_names_differ_from_the_real_ones_and_between_folders(self):
        other = tempfile.TemporaryDirectory()
        self.addCleanup(other.cleanup)
        self.assertNotEqual(lifecycle.names(self.runtime), (lifecycle.MUTEX, lifecycle.STOP))
        self.assertNotEqual(lifecycle.names(self.runtime), lifecycle.names(other.name))
        self.assertEqual(lifecycle.names(lifecycle.RUNTIME), (lifecycle.MUTEX, lifecycle.STOP))

    def test_mutex_allows_one_claim_and_stop_event_is_seen(self):
        self.assertFalse(lifecycle.running(self.runtime))
        self.assertFalse(lifecycle.request_stop(self.runtime))
        claim = lifecycle.Claim.take(self.runtime)
        self.assertIsNotNone(claim)
        try:
            self.assertTrue(lifecycle.running(self.runtime))
            self.assertIsNone(lifecycle.Claim.take(self.runtime))
            self.assertTrue(lifecycle.request_stop(self.runtime))
            claim.wait_for_stop()  # Returns at once: the event is set.
        finally:
            claim.release()
        self.assertFalse(lifecycle.running(self.runtime))

    def test_state_file(self):
        self.assertIsNone(lifecycle.read_state(self.runtime))
        lifecycle.write_state(self.runtime, state="idle")
        self.assertEqual(lifecycle.read_state(self.runtime)["state"], "idle")
        lifecycle.state_path(self.runtime).write_text("not json", encoding="utf-8")
        self.assertIsNone(lifecycle.read_state(self.runtime))
        lifecycle.clear_state(self.runtime)
        lifecycle.clear_state(self.runtime)  # Clearing twice is fine.

    def test_status_and_stop_when_not_running(self):
        lines = []
        self.assertEqual(hud_service.status(self.runtime, out=lines.append), 1)
        self.assertEqual(hud_service.stop(self.runtime, out=lines.append), 0)
        self.assertEqual(lines, ["not running", "not running"])

    def test_start_status_stop_round_trip_hidden(self):
        lines = []
        try:
            self.assertEqual(hud_service.start(self.runtime, out=lines.append, port=0, windows=False), 0)  # Free port.
            self.assertEqual(hud_service.start(self.runtime, out=lines.append, port=0, windows=False), 0)
            self.assertEqual(hud_service.status(self.runtime, out=lines.append), 0)
            port = lifecycle.read_state(self.runtime)["port"]
            self.assertNotIn(port, (None, 8840, 8850))
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            conn.request("GET", "/utcp")
            self.assertEqual(conn.getresponse().status, 401)  # The tool server answers, and wants a token.
            conn.close()
        finally:
            self.assertEqual(hud_service.stop(self.runtime, out=lines.append), 0)
        self.assertFalse(lifecycle.running(self.runtime))
        self.assertIsNone(lifecycle.read_state(self.runtime))
        self.assertTrue(lines[0].startswith("started: pid"))
        self.assertTrue(lines[1].startswith("already running"))
        self.assertEqual(lines[-1], "stopped")
        self.assertRegex((self.runtime / "crash.log").read_text(encoding="utf-8"), r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d started")

    def test_a_log_dates_each_line_and_rolls_over_keeping_three_old_files_as_the_overlays(self):
        from synapse_hud.__main__ import _log_file
        path = self.runtime / "host.log"
        write = _log_file(path, max_bytes=100, kept=3)
        for n in range(30):
            write(f"line {n:02d} " + "x" * 40)
        self.assertEqual(sorted(p.name for p in self.runtime.iterdir()),
                         ["host.log", "host.log.1", "host.log.2", "host.log.3"])
        self.assertRegex(path.read_text(encoding="utf-8"), r"(?m)^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d line 29 x")
        self.assertIn("line 27 ", (self.runtime / "host.log.1").read_text(encoding="utf-8"))  # Newest old file is .1.
        self.assertNotIn("line 00 ", "".join(p.read_text(encoding="utf-8") for p in self.runtime.iterdir()))


if __name__ == "__main__":
    unittest.main()
