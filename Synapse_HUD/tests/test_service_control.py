"""hud_service control logic on a temporary runtime folder: mutex, state file, stop, and the tool server answering on
the port it records. No window is ever opened."""
import http.client
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock
from pathlib import Path

import psutil

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import hud_service  # noqa: E402
from synapse_hud import lifecycle, supervisor  # noqa: E402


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
        said = [line[20:] for line in (self.runtime / "service.log").read_text(encoding="utf-8").splitlines()]
        life = [s for s in said if s.split(":")[0] in ("starting", "started", "stopping", "stopped")]
        self.assertEqual([s.split(":")[0] for s in life], ["starting", "started", "stopping", "stopped"])  # Overlay's.
        self.assertIn(f"started: port {port}", life)

    def test_a_start_made_while_the_watcher_waits_waits_its_restart_wait_too(self):
        hold = lifecycle.Claim.watch(self.runtime)  # A watcher waiting restart_wait_s to start the HUD again.
        self.addCleanup(hold.release)
        hud = []

        def come_up():  # The HUD it starts, after a wait longer than start's own.
            hud.append(lifecycle.Claim.take(self.runtime))
            lifecycle.write_state(self.runtime, state="running", port=1)
        timer = threading.Timer(1.0, come_up)
        timer.start()
        self.addCleanup(lambda: (timer.join(), [c.release() for c in hud if c]))
        lines = []
        self.assertEqual(hud_service.start(self.runtime, wait_s=0.3, out=lines.append,
                                           values=lambda runtime: (1.5, 5, 300)), 0)
        self.assertTrue(lines[0].startswith("running: pid"), lines)

    def test_a_killed_watcher_is_replaced_by_one_that_watches_the_same_hud(self):
        lines = []
        try:
            self.assertEqual(hud_service.start(self.runtime, out=lines.append, port=0, windows=False), 0)
            pid = lifecycle.read_state(self.runtime)["pid"]
            watcher = _watcher(self.runtime)
            watcher.kill()
            watcher.wait(10)
            self.assertTrue(hud_service._wait(lambda: lifecycle.watched(self.runtime)
                                              and _watcher(self.runtime) not in (None, watcher), 20))
            self.assertEqual(lifecycle.read_state(self.runtime)["pid"], pid)  # The same HUD, not a new one.
            self.assertEqual(hud_service.status(self.runtime, out=lines.append), 0)
            self.assertNotIn("not watched", lines[-1])
        finally:
            self.assertEqual(hud_service.stop(self.runtime, out=lines.append), 0)
        self.assertFalse(lifecycle.watched(self.runtime))
        log = (self.runtime / "service.log").read_text(encoding="utf-8")
        self.assertIn(f"the watcher (pid {watcher.pid}) ended while the HUD ran; starting a new one", log)
        self.assertIn(f"watching the running HUD (pid {pid})", log)
        self.assertIn("the HUD stopped cleanly", log)

    def test_what_a_killed_hud_started_is_ended_before_the_next_starts_its_own(self):
        from synapse_hud import children
        sleep, flags = [sys.executable, "-c", "import time; time.sleep(60)"], 0x08000000  # CREATE_NO_WINDOW
        started = children.Children(self.runtime).track(subprocess.Popen, "a test service")(sleep, creationflags=flags)
        other = subprocess.Popen(sleep, creationflags=flags)  # Not the HUD's: never ended.
        self.addCleanup(lambda: [p.kill() or p.wait(10) for p in (started, other)])
        self.assertTrue(hud_service._wait(lambda: psutil.Process(started.pid).children(), 10))
        tree = psutil.Process(started.pid).children(recursive=True)  # What it started (the venv's interpreter).
        gone = subprocess.Popen(sleep, creationflags=flags)  # The HUD that recorded it, killed.
        hud = [gone.pid, psutil.Process(gone.pid).create_time()]
        gone.kill()
        gone.wait(10)
        entries = json.loads(children.path(self.runtime).read_text(encoding="utf-8"))
        for entry in entries:
            entry["hud"] = hud
        entries.append({"pid": other.pid, "created": psutil.Process(other.pid).create_time() - 5, "what": "reused",
                        "hud": hud})
        children.path(self.runtime).write_text(json.dumps(entries), encoding="utf-8")  # A pid given out again.
        lines = []
        self.assertEqual(children.end_left(self.runtime, lines.append), [started.pid])
        self.assertIsNotNone(started.wait(10))
        self.assertTrue(tree)
        self.assertEqual(psutil.wait_procs(tree, timeout=10)[1], [])  # None of what it started is left.
        self.assertIsNone(other.poll())
        self.assertFalse(children.path(self.runtime).exists())
        self.assertIn(f"ended a test service (pid {started.pid})", lines[0])

    def test_what_a_running_hud_started_is_never_ended_from_a_copy_of_its_runtime_folder(self):
        from synapse_hud import children
        sleep, flags = [sys.executable, "-c", "import time; time.sleep(60)"], 0x08000000  # CREATE_NO_WINDOW
        started = children.Children(self.runtime).track(subprocess.Popen, "a test service")(sleep, creationflags=flags)
        self.addCleanup(lambda: started.kill() or started.wait(10))
        copy = self.runtime / "copy"  # Another HUD's runtime folder, copied from this running one's.
        copy.mkdir()
        children.path(copy).write_bytes(children.path(self.runtime).read_bytes())
        self.assertEqual(children.end_left(copy, [].append), [])
        self.assertIsNone(started.poll())

    def test_a_new_watcher_that_ends_before_it_takes_the_watch_is_not_started_again(self):
        claim = lifecycle.Claim.take(self.runtime)
        self.addCleanup(claim.release)
        newer = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], creationflags=0x08000000)
        self.addCleanup(lambda: newer.kill() or newer.wait(10))  # Started after this "HUD": not its watcher.

        class Ends:  # A watcher that cannot start: it ends at once each time.
            pid = 0

            def wait(self, timeout=None):
                return 1
        started, lines = [], []

        def start(command):
            started.append(command)
            if len(started) == 3:  # Ends the test without the fix; with it, there is no second.
                lifecycle.request_stop(self.runtime)
            return Ends()
        supervisor.keep_watched(self.runtime, claim, newer.pid, port=0, windows=False, start=start, log=lines.append)
        self.assertEqual(len(started), 1)
        self.assertIn("ended before it took the watch; not starting another", lines[-1])

    def test_a_lifecycle_line_that_cannot_be_written_is_dropped_so_the_stop_still_closes_everything(self):
        from synapse_hud.__main__ import _log_file, _quiet
        folder = self.runtime / "service.log"
        folder.mkdir()  # A path that cannot be opened as a file: every write raises OSError.
        with self.assertRaises(OSError):
            _log_file(folder)("stopping")
        _quiet(_log_file(folder))("stopping")  # Dropped: the closes after it in the stop still run.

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


class LogonTask(unittest.TestCase):
    """The logon task (as Synapse_Overlay's overlay_service.py logon-on): the XML schtasks is given; no real call."""

    def test_the_task_runs_the_watcher_here_at_owner_logon_without_elevation_one_copy(self):
        import xml.etree.ElementTree as ET
        ns = {"t": "http://schemas.microsoft.com/windows/2004/02/mit/task"}
        root = ET.fromstring(hud_service.task_xml(r"PC\owner & co").encode("utf-16"))
        self.assertEqual(root.find("t:Triggers/t:LogonTrigger/t:UserId", ns).text, r"PC\owner & co")  # Escaped, kept.
        self.assertEqual(root.find("t:Principals/t:Principal/t:RunLevel", ns).text, "LeastPrivilege")
        self.assertEqual(root.find("t:Principals/t:Principal/t:LogonType", ns).text, "InteractiveToken")
        self.assertEqual(root.find("t:Settings/t:MultipleInstancesPolicy", ns).text, "IgnoreNew")
        self.assertEqual(root.find("t:Settings/t:ExecutionTimeLimit", ns).text, "PT0S")
        self.assertEqual(root.find("t:Settings/t:DisallowStartIfOnBatteries", ns).text, "false")
        run = root.find("t:Actions/t:Exec", ns)
        self.assertEqual(run.find("t:Command", ns).text, f'"{hud_service.PYTHONW}"')
        self.assertEqual(run.find("t:Arguments", ns).text, "-m synapse_hud.supervisor")  # The watcher, not the HUD.
        self.assertEqual(run.find("t:WorkingDirectory", ns).text, str(lifecycle.ROOT))

    def test_logon_on_and_off_call_schtasks_hidden_on_the_synapse_hud_task(self):
        calls = []

        def run(args, **kw):
            seen = Path(args[args.index("/XML") + 1]).read_text(encoding="utf-16") if "/XML" in args else None
            calls.append((args, kw, seen))
            return subprocess.CompletedProcess(args, 0, stdout="SUCCESS", stderr="")
        said = []
        env = {"USERDOMAIN": "PC", "USERNAME": "owner"}
        self.assertEqual(hud_service.logon_on(run=run, out=said.append, environ=env), 0)
        self.assertEqual(hud_service.logon_off(run=run, out=said.append), 0)
        (on, on_kw, xml), (off, off_kw, _) = calls
        self.assertEqual(on[1:5] + on[6:], ["/Create", "/TN", "Synapse HUD", "/XML", "/F"])
        self.assertIn(r"<UserId>PC\owner</UserId>", xml)
        self.assertEqual(off[1:], ["/Delete", "/TN", "Synapse HUD", "/F"])
        for kw in (on_kw, off_kw):
            self.assertEqual(kw["creationflags"], hud_service.CREATE_NO_WINDOW)  # Every child process starts hidden.
        self.assertEqual(said, ["SUCCESS", "SUCCESS"])
        failed = lambda args, **kw: subprocess.CompletedProcess(args, 1, stdout="", stderr="ERROR: Access is denied.")
        self.assertEqual(hud_service.logon_off(run=failed, out=said.append), 1)
        self.assertEqual(said[-1], "ERROR: Access is denied.")

    def test_the_logon_task_refuses_another_runtime_folder_port_or_no_windows(self):
        from unittest import mock
        with mock.patch.object(hud_service, "logon_on") as on:  # A broken refusal must never make a real task.
            for extra in (["--runtime", "elsewhere"], ["--port", "0"], ["--no-windows"]):
                with self.assertRaises(SystemExit):
                    hud_service.main(["logon-on", *extra])
        on.assert_not_called()


def _watcher(runtime):
    """The watcher process for runtime: the interpreter running synapse_hud.supervisor (not its venv launcher)."""
    found = [p for p in psutil.process_iter(["cmdline"]) if "synapse_hud.supervisor" in (p.info["cmdline"] or [])
             and str(Path(runtime).resolve()) in (p.info["cmdline"] or [])]
    inner = [p for p in found if not any(q.pid != p.pid and _ppid(q) == p.pid for q in found)]
    return inner[0] if inner else None


def _ppid(p):
    try:
        return p.ppid()
    except psutil.Error:
        return None


class _Hud:
    """A HUD process as the watcher sees it: it comes up (writes its running record) and is killed before the watcher
    looks (the record is left behind), or with early, exits once the watcher has seen it up; on_exit is called first
    (a stop asked while it ran)."""

    def __init__(self, runtime, code, early=False, on_exit=None):
        self.runtime, self.code, self.early, self.on_exit = runtime, code, early, on_exit
        lifecycle.write_state(self.runtime, state="running")

    def wait(self, timeout=None):
        if self.early:
            self.early = False
            raise subprocess.TimeoutExpired("hud", timeout)
        if self.on_exit:
            self.on_exit()
        return self.code


class Watcher(unittest.TestCase):
    """synapse_hud/supervisor.py: the HUD started again after an unexpected stop (item 8 of
    docs/evidence/overlay-better/README.md), never after a clean one, and not forever. No process is started."""

    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.runtime, self.lines, self.started = Path(self._dir.name), [], []

    def run_watch(self, codes, values, **hud):
        def start(command):
            self.started.append(command)
            return _Hud(self.runtime, codes[min(len(self.started), len(codes)) - 1], **hud)
        return supervisor.watch(self.runtime, port=0, windows=False, start=start, values=values, log=self.lines.append)

    def test_an_unexpected_exit_starts_the_hud_again_after_the_config_records_wait(self):
        from synapse_hud.core.store import Store
        store = Store(self.runtime / "hud.db", assets=self.runtime / "assets")
        store.load_seed()
        config = store.get("config.service")
        self.assertEqual({k: config["fields"][k] for k in ("restart_wait_s", "restart_limit", "restart_window_s")},
                         {"restart_wait_s": 1, "restart_limit": 5, "restart_window_s": 300})  # The shipped values.
        store.update("config.service", {"fields": {**config["fields"], "restart_wait_s": 0.25}}, config["revision"])
        store.close()
        self.assertEqual(self.run_watch([3221225477, 0], supervisor.restart_values, early=True), 0)  # A native fault.
        self.assertEqual(len(self.started), 2)
        self.assertIn("--no-windows", self.started[0])
        self.assertIn("the HUD stopped unexpectedly (exit code 3221225477); starting it again in 0.25 s "
                      "(restart 1 of 5 within 300 s)", self.lines[0])
        self.assertIn("running again", self.lines[1])
        self.assertIn("stopped cleanly", self.lines[-1])
        self.assertFalse(lifecycle.watched(self.runtime))

    def test_a_clean_stop_or_a_stop_asked_stays_stopped(self):
        self.assertEqual(self.run_watch([0], lambda runtime: self.fail("values are read only to restart")), 0)
        self.assertEqual(len(self.started), 1)
        self.assertIn("stopped cleanly; not starting it again", self.lines[-1])
        self.started.clear()  # A stop asked, then the HUD dies on its way down: still not started again.
        self.assertEqual(self.run_watch([1], lambda runtime: (0, 5, 300),
                                        on_exit=lambda: self.assertTrue(lifecycle.request_stop(self.runtime))), 0)
        self.assertEqual(len(self.started), 1)
        self.assertIn("after a stop was asked; not starting it again", self.lines[-1])

    def test_a_hud_that_keeps_dying_is_given_up_on_and_the_log_says_so(self):
        self.assertEqual(self.run_watch([1], lambda runtime: (0, 2, 300)), 1)
        self.assertEqual(len(self.started), 3)  # The first start and two restarts.
        self.assertIn("after 2 restarts within 300 s; giving up (restart_limit 2)", self.lines[-1])
        self.assertFalse(lifecycle.watched(self.runtime))
        self.assertIsNone(lifecycle.read_state(self.runtime))

    def test_a_record_left_by_an_unclean_shutdown_is_not_taken_for_the_first_hud_coming_up(self):
        lifecycle.write_state(self.runtime, state="running", port=8850)  # Left by a HUD killed at shutdown.

        class Fails:  # The logon task's first HUD: it fails before it comes up (no running record of its own).
            def wait(self, timeout=None):
                return 2
        start = lambda command: self.started.append(command) or Fails()  # noqa: E731
        self.assertEqual(supervisor.watch(self.runtime, port=0, windows=False, start=start,
                                          values=lambda runtime: (0, 5, 300), log=self.lines.append), 2)
        self.assertEqual(len(self.started), 1)  # Not started again: it never came up.
        self.assertIn("exited with code 2 before it came up; not starting it again", self.lines[-1])

    def test_a_copy_this_user_cannot_reach_keeps_its_record_and_the_watcher_still_logs_the_failed_start(self):
        lifecycle.write_state(self.runtime, state="running", port=8850)  # An elevated copy's record.

        def denied(opener, access, name):
            raise PermissionError("a copy is running that this user cannot reach")

        class Fails:  # Its own HUD cannot take the mutex either, and exits.
            def wait(self, timeout=None):
                return 1
        start = lambda command: self.started.append(command) or Fails()  # noqa: E731
        with mock.patch.object(lifecycle, "_open", denied):
            supervisor.watch(self.runtime, port=0, windows=False, start=start, values=lambda runtime: (0, 0, 300),
                             log=self.lines.append)
        self.assertEqual(len(self.started), 1)  # The watcher did not die before its first start.
        self.assertTrue(self.lines)  # And said why it stopped.


if __name__ == "__main__":
    unittest.main()
