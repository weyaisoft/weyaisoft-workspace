# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
"""scripts/cas.py starts the local store and the app's Vite dev server with one command (#1884).

The live run is checked by hand (the handover of #563 records it). These tests drive the script against fakes: `dev_store.main`
(the store), `dev_store.request` (the script's one HTTP call, answering only where something listens),
`dev_store.process_creation_time` (the app server's identity) and `subprocess.Popen`/`subprocess.run`
(every child). `cas.free_port` also uses the fake host; only the real-bind test touches an ephemeral
host port, and the isolation regression holds the default app port while running the fake suite.

The interface the tests fix:
- `main(argv) -> int`, options `--port` (the store, default 3299), `--db` (default capsuleer-dev),
  `--profile` (default owner), `--app-port` (default 5173), `--data-dir` (default temp/cas) and `--stop`;
- `dev_store`, the imported scripts/dev_store.py module. The store is started by calling
  `dev_store.main([...])` with the same port, db, profile and data dir, never by spawning dev_store.py;
- `dev_store.answers(url)`, the existing "is something listening" check, decides whether either port is up;
- `dev_store.process_creation_time(pid, terminate_if=created)` verifies and stops the app process;
- `HIDDEN`, the creation flags every child gets (CREATE_NO_WINDOW on Windows, 0 elsewhere);
- `APP` (the app directory, whose node_modules must exist) and `RUNTIME`
  (target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm), so the build checks can be pointed
  at a temporary tree.
"""
import contextlib
import errno
import io
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import URLError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cas  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
STORE_PORT, APP_PORT = 3299, 5173
STORE_SERVER = f"http://127.0.0.1:{STORE_PORT}"
DEFAULT_ADDRESS = f"http://127.0.0.1:{APP_PORT}/?store={STORE_SERVER}&db=capsuleer-dev&profile=owner"
CREATE_NO_WINDOW = 0x08000000
ADMIN_KEY = "capsuleer-dev|0123456789abcdef"
TAILNET = "100.64.0.10"


class FakeProcess:
    def __init__(self, pid):
        self.pid, self.returncode = pid, None

    def poll(self):
        return self.returncode

    def terminate(self):
        self.returncode = -signal.SIGTERM

    def kill(self):
        self.returncode = -signal.SIGKILL

    def wait(self, timeout=None):
        return self.returncode


class FakeHost:
    """The store behind dev_store.main and everything listening on the store's and the app's ports."""

    def __init__(self):
        self.store_up, self.app_up = False, False
        self.store_code = 0
        self.store_calls, self.children, self.events = [], [], []
        self.creation_times, self.alive, self.stopped = {}, set(), []
        self.processes, self.next_pid = [], 4242
        self.app_port = APP_PORT
        self.blocked_ports = set()

    def free_port(self, port, host="127.0.0.1"):
        if port in self.blocked_ports or (port == STORE_PORT and self.store_up) or (port == self.app_port and self.app_up):
            raise cas.dev_store.Refused(f"port {port} is taken or unavailable; nothing was started")

    def request(self, server, route, args=None):
        server = str(server).rstrip("/")
        if server == STORE_SERVER and self.store_up:
            return 200, "", {}
        if server == f"http://127.0.0.1:{self.app_port}" and self.app_up:
            return 200, "<!doctype html>", {}
        raise URLError(ConnectionRefusedError(111, "Connection refused"))

    def store_main(self, argv=None):
        self.store_calls.append([str(a) for a in (argv or [])])
        self.events.append("store")
        if self.store_code:
            return self.store_code
        if "--stop" in (argv or []):
            self.store_up = False
            self.alive.discard(4000)
            data = Path(argv[argv.index("--data-dir") + 1])
            if (data / "dev-store.json").exists():
                state = cas.dev_store.read_state(data)
                state["backend"] = None
                cas.dev_store.write_state(data, state)
        else:
            self.store_up = True
            # Match dev_store.main's persistent ownership record, so CAS can distinguish this
            # backend from a foreign listener when it preflights a second start.
            data = Path(argv[argv.index("--data-dir") + 1])
            (data / "capsuleer-dev").mkdir(parents=True, exist_ok=True)
            # The store's admin key, which dev_store.main keeps in its folder.
            (data / "capsuleer-dev" / "admin_key").write_text(ADMIN_KEY + "\n", encoding="utf-8")
            self.creation_times[4000] = 4000000
            self.alive.add(4000)
            cas.dev_store.write_state(data, {"backend": {"pid": 4000, "creation_time": 4000000,
                                                      "port": STORE_PORT, "db": "capsuleer-dev"}, "databases": {}})
        return 0

    def popen(self, args, **kwargs):
        argv = [str(a) for a in (args if not isinstance(args, str) else [args])]
        self.children.append(("popen", argv, kwargs))
        self.events.append("start")
        pid = self.next_pid
        self.next_pid += 1
        self.creation_times[pid] = pid * 1000
        self.alive.add(pid)
        self.app_up = True
        child = FakeProcess(pid)
        self.processes.append(child)
        return child

    def run(self, args, **kwargs):
        argv = [str(a) for a in (args if not isinstance(args, str) else [args])]
        self.children.append(("run", argv, kwargs))
        return subprocess.CompletedProcess(args, 0, stdout=b"", stderr=b"")

    def process_creation_time(self, pid, *, terminate_if=None):
        if pid not in self.creation_times:
            raise ProcessLookupError(pid)
        created = self.creation_times[pid]
        if pid not in self.alive:
            created += 1  # that PID now belongs to a different process
        if terminate_if is not None and created == terminate_if:
            self.stopped.append(pid)
            self.alive.discard(pid)
            self.app_up = False
            self.events.append("stop-app")
        return created

    def launches(self):
        return [(argv, kwargs) for kind, argv, kwargs in self.children if kind == "popen"]


class CasTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="cas-test-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.data = self.tmp / "cas"
        self.app = self.tmp / "app"
        (self.app / "node_modules").mkdir(parents=True)
        # A complete installation has Vite's entry point, not just an empty node_modules folder.
        vite = self.app / "node_modules/vite/bin/vite.js"
        vite.parent.mkdir(parents=True)
        vite.write_bytes(b"// fake Vite entry point\n")
        self.runtime = self.tmp / "target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm"
        self.runtime.parent.mkdir(parents=True)
        self.runtime.write_bytes(b"")
        self.host = FakeHost()

    def main(self, *argv, hidden=None, real_ports=False):
        """Run the script against the fakes; returns its exit code, stdout and stderr."""
        host = self.host
        args = ["--port", str(STORE_PORT), "--db", "capsuleer-dev", "--profile", "owner",
                "--app-port", str(host.app_port), "--data-dir", str(self.data)]
        out, err = io.StringIO(), io.StringIO()
        with contextlib.ExitStack() as stack:
            if not real_ports:
                stack.enter_context(mock.patch.object(cas, "free_port", host.free_port))
            stack.enter_context(mock.patch.object(cas.dev_store, "main", host.store_main))
            stack.enter_context(mock.patch.object(cas.dev_store, "request", host.request))
            stack.enter_context(mock.patch.object(cas.dev_store, "process_creation_time", host.process_creation_time))
            stack.enter_context(mock.patch.object(subprocess, "Popen", host.popen))
            stack.enter_context(mock.patch.object(subprocess, "run", host.run))
            stack.enter_context(mock.patch.object(cas, "APP", self.app))
            stack.enter_context(mock.patch.object(cas, "RUNTIME", self.runtime))
            stack.enter_context(mock.patch.object(cas.shutil, "which", return_value="node"))
            if hidden is not None:
                # The runtime build runs through dev_store.hidden_run, which reads dev_store's flag (0 off Windows).
                stack.enter_context(mock.patch.object(cas, "HIDDEN", hidden))
                stack.enter_context(mock.patch.object(cas.dev_store, "HIDDEN", hidden))
            stack.enter_context(contextlib.redirect_stdout(out))
            stack.enter_context(contextlib.redirect_stderr(err))
            try:
                code = cas.main(args + list(argv))
            except SystemExit as exit:
                code = exit.code if isinstance(exit.code, int) else (0 if exit.code is None else 1)
        return code, out.getvalue(), err.getvalue()

    def option(self, argv, flag):
        for index, arg in enumerate(argv):
            if arg == flag and index + 1 < len(argv):
                return argv[index + 1]
            if arg.startswith(flag + "="):
                return arg.split("=", 1)[1]
        return None

    # Done when 1: one command starts the store, then the app, hidden, and prints the address.

    def test_start_runs_the_store_through_dev_store_then_starts_the_app_and_prints_the_address(self):
        code, out, err = self.main()
        self.assertEqual(code, 0, err)
        self.assertEqual(len(self.host.store_calls), 1)
        store = self.host.store_calls[0]
        self.assertEqual(self.option(store, "--port"), str(STORE_PORT))
        self.assertEqual(self.option(store, "--db"), "capsuleer-dev")
        self.assertEqual(self.option(store, "--profile"), "owner")
        self.assertEqual(Path(self.option(store, "--data-dir")).resolve(), self.data.resolve())
        self.assertEqual(len(self.host.launches()), 1)
        self.assertLess(self.host.events.index("store"), self.host.events.index("start"))
        self.assertIn(DEFAULT_ADDRESS, out.splitlines())
        for _, argv, _ in self.host.children:
            self.assertFalse(any("dev_store.py" in arg for arg in argv), f"shelled out to dev_store.py: {argv}")

    def test_start_serves_the_app_on_loopback_at_the_requested_port(self):
        code, out, err = self.main()
        self.assertEqual(code, 0, err)
        argv, _ = self.host.launches()[0]
        joined = " ".join(argv)
        self.assertTrue("vite" in joined or ("run" in argv and "dev" in argv), argv)
        self.assertEqual(self.option(argv, "--host"), "127.0.0.1")
        self.assertEqual(self.option(argv, "--port"), str(APP_PORT))
        self.assertIn("--strictPort", argv)
        self.assertEqual(self.option(argv, "--configLoader"), "runner", "keep app/package.json's Vite config loader")

    def test_the_app_gets_the_stores_access_key_in_its_environment_and_it_is_never_printed(self):
        code, out, err = self.main()
        self.assertEqual(code, 0, err)
        _, kwargs = self.host.launches()[0]
        access = cas.dev_store.access_key(ADMIN_KEY)
        self.assertEqual(kwargs["env"]["VITE_CAS_STORE_KEY"], access)
        self.assertNotIn(access, out + err)

    def test_the_app_server_keeps_running_after_the_command_returns(self):
        code, out, err = self.main()
        self.assertEqual(code, 0, err)
        self.assertTrue(self.host.processes)
        self.assertIsNone(self.host.processes[0].returncode, "the command stopped the app server it started")

    def test_a_custom_app_port_is_the_one_started_and_printed(self):
        self.host.app_port = 5180
        code, out, err = self.main()
        self.assertEqual(code, 0, err)
        argv, _ = self.host.launches()[0]
        self.assertEqual(self.option(argv, "--port"), "5180")
        self.assertIn(f"http://127.0.0.1:5180/?store={STORE_SERVER}&db=capsuleer-dev&profile=owner", out.splitlines())

    def test_every_child_is_started_hidden(self):
        self.assertEqual(cas.HIDDEN, getattr(subprocess, "CREATE_NO_WINDOW", 0))
        code, out, err = self.main(hidden=CREATE_NO_WINDOW)
        self.assertEqual(code, 0, err)
        self.assertTrue(self.host.children)
        for kind, argv, kwargs in self.host.children:
            self.assertEqual(kwargs.get("creationflags"), CREATE_NO_WINDOW, f"{kind} {argv}")
            self.assertNotEqual(kwargs.get("shell"), True, f"{kind} {argv}")

    # Done when 2: a second run reuses both; --stop stops only what this script started.

    def test_a_second_run_reuses_the_running_store_and_app_and_prints_the_same_address(self):
        self.assertEqual(self.main()[0], 0)
        self.host.children, self.host.events = [], []
        code, out, err = self.main()
        self.assertEqual(code, 0, err)
        self.assertEqual(self.host.launches(), [], "a second run started another app server")
        self.assertIn(DEFAULT_ADDRESS, out.splitlines())
        self.assertIn("--port", self.host.store_calls[-1], "the second run did not go through dev_store")

    def test_stop_stops_the_app_this_script_started_and_the_store(self):
        self.assertEqual(self.main()[0], 0)
        pid = self.host.processes[0].pid
        code, out, err = self.main("--stop")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.host.stopped, [pid])
        self.assertIn(str(pid), out + err)
        self.assertIn("--stop", self.host.store_calls[-1])

    def test_stop_does_not_signal_a_process_it_did_not_start(self):
        self.assertEqual(self.main()[0], 0)
        pid = self.host.processes[0].pid
        self.host.alive.discard(pid)  # that PID now belongs to something else
        code, out, err = self.main("--stop")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.host.stopped, [])
        self.assertIn(str(pid), out + err)

    def test_stop_with_nothing_started_says_so_and_starts_nothing(self):
        code, out, err = self.main("--stop")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.host.stopped, [])
        self.assertEqual(self.host.launches(), [])
        self.assertIn("nothing", (out + err).lower())

    def test_start_stop_start_launches_a_new_app_and_store(self):
        self.assertEqual(self.main()[0], 0)
        first_pid = self.host.processes[0].pid
        self.assertEqual(self.main("--stop")[0], 0)
        code, out, err = self.main()
        self.assertEqual(code, 0, err)
        self.assertEqual(len(self.host.processes), 2)
        self.assertNotEqual(first_pid, self.host.processes[-1].pid)
        self.assertIn(DEFAULT_ADDRESS, out.splitlines())

    # Done when 4: the app README leads its local-store section with the one command; the repository README
    # mentions it.

    def store_section(self):
        heading = "### Start against a local store"
        text = (ROOT / "app/README.md").read_text(encoding="utf-8")
        start = text.index(heading) + len(heading)
        rest = text[start:].splitlines()
        for index, line in enumerate(rest):
            if line.startswith("#"):
                return "\n".join(rest[:index])
        return "\n".join(rest)

    def test_app_readme_leads_the_local_store_section_with_the_one_command(self):
        body = self.store_section()
        self.assertIn("scripts/cas.py", body, "app/README.md's local-store section does not name the one command")
        before = body.split("scripts/cas.py", 1)[0]
        for old in ("npm run dev", "scripts/dev_store.py"):
            self.assertNotIn(old, before, f"the local-store section still leads with {old!r}")

    def test_repository_readme_mentions_the_one_command(self):
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn("scripts/cas.py", readme, "the repository README does not mention the one command")

    # Done when 3: a missing build or a taken port starts nothing and says what to do.

    def test_missing_app_dependencies_names_npm_ci_and_starts_nothing(self):
        shutil.rmtree(self.app / "node_modules")
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn("npm ci --offline --cache vendor/npm", out + err)
        self.assertEqual(self.host.store_calls, [])
        self.assertEqual(self.host.children, [])

    def test_missing_runtime_module_names_the_cargo_build_and_starts_nothing(self):
        # The build ran, but left no module: nothing else starts.
        self.runtime.unlink()
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn("cargo build -p capsule-runtime-wasm --target wasm32-unknown-unknown --release --offline", out + err)
        self.assertEqual(self.host.store_calls, [])
        self.assertEqual([argv[:2] for kind, argv, _ in self.host.children], [["cargo", "build"]])

    # Ticket 2737: the runtime the app loads is built from this checkout on every start, so one left by an older checkout
    # can't refuse the store's image (R_CATALOGUE) once the store steps its core or setting catalogue.

    def runtime_builds(self):
        return [(argv, kwargs) for kind, argv, kwargs in self.host.children
                if kind == "run" and argv[:2] == ["cargo", "build"] and "capsule-runtime-wasm" in argv]

    def test_every_start_builds_the_runtime_hidden_from_the_repository_root_before_the_store(self):
        code, out, err = self.main(hidden=CREATE_NO_WINDOW)
        self.assertEqual(code, 0, out + err)
        ((argv, kwargs),) = self.runtime_builds()
        self.assertEqual(argv, ["cargo", "build", "--release", "--offline", "--target", "wasm32-unknown-unknown",
                                "-p", "capsule-runtime-wasm", "-p", "capsule-compiler-wasm"])
        self.assertEqual(kwargs["cwd"], cas.ROOT)
        self.assertEqual(kwargs["creationflags"], CREATE_NO_WINDOW)
        self.assertEqual(kwargs["stdin"], subprocess.DEVNULL)
        self.assertTrue(self.host.store_calls, "the store starts after the build")
        # A second start builds again: cargo does nothing when the runtime is current.
        self.host.children.clear()
        self.main()
        self.assertEqual(len(self.runtime_builds()), 1)

    def test_a_failed_runtime_build_starts_nothing(self):
        def fail(args, **kwargs):
            self.host.children.append(("run", [str(a) for a in args], kwargs))
            return subprocess.CompletedProcess(args, 101)
        self.host.run = fail
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn("runtime-build.log", out + err)
        self.assertEqual(self.host.store_calls, [])
        self.assertEqual(self.host.launches(), [])

    def test_a_taken_app_port_starts_nothing(self):
        self.host.app_up = True  # something else answers, and this script has no record of starting it
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn(str(APP_PORT), out + err)
        self.assertEqual(self.host.store_calls, [], "the store was started before the taken port was noticed")
        self.assertEqual(self.host.children, [])

    def test_the_app_port_cannot_be_the_stores_or_the_next_one(self):
        for port in (STORE_PORT, STORE_PORT + 1):
            with self.subTest(port=port), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                cas.parse_args(["--port", str(STORE_PORT), "--app-port", str(port)])

    def test_a_failed_store_start_starts_no_app(self):
        self.host.store_code = 1
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertEqual(self.host.launches(), [])

    def test_an_incomplete_dependency_install_starts_nothing(self):
        (self.app / "node_modules/vite/bin/vite.js").unlink()
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn("npm ci --offline --cache vendor/npm", out + err)
        self.assertEqual(self.host.store_calls, [])
        self.assertEqual(self.host.children, [])

    def test_a_foreign_store_port_is_refused_before_calling_the_store(self):
        self.host.store_up = True
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn(str(STORE_PORT), out + err)
        self.assertEqual(self.host.store_calls, [])
        self.assertEqual(self.host.children, [])

    def test_a_non_http_listener_is_refused_before_starting_anything(self):
        # The store's backend also takes the next port, for its HTTP actions.
        for port in (APP_PORT, STORE_PORT, STORE_PORT + 1):
            with self.subTest(port=port):
                self.host.blocked_ports = {port}
                code, out, err = self.main()
                self.assertNotEqual(code, 0)
                self.assertIn(str(port), out + err)
                self.assertEqual(self.host.store_calls, [])
                self.assertEqual(self.host.children, [])

    def test_real_bind_refuses_an_occupied_ephemeral_port_before_starting_anything(self):
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            self.host.app_port = listener.getsockname()[1]
            code, out, err = self.main(real_ports=True)
        self.assertNotEqual(code, 0)
        self.assertIn(str(self.host.app_port), out + err)
        self.assertIn("taken or unavailable", out + err)
        self.assertEqual(self.host.store_calls, [])
        self.assertEqual(self.host.children, [])

    def test_a_recycled_app_pid_does_not_authorize_reusing_a_taken_port(self):
        self.assertEqual(self.main()[0], 0)
        self.host.alive.discard(self.host.processes[0].pid)
        calls = len(self.host.store_calls)
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn(str(APP_PORT), out + err)
        self.assertEqual(len(self.host.store_calls), calls)
        self.assertEqual(self.host.stopped, [])

    def test_a_recycled_store_pid_does_not_authorize_reusing_a_taken_port(self):
        self.assertEqual(self.main()[0], 0)
        self.host.alive.discard(4000)
        calls = len(self.host.store_calls)
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn(str(STORE_PORT), out + err)
        self.assertEqual(len(self.host.store_calls), calls)

    def test_app_start_failure_cleans_up_the_new_app_and_new_store(self):
        original = self.host.process_creation_time

        def creation(pid, **kwargs):
            if pid == 4242:
                raise PermissionError("cannot read app identity")
            return original(pid, **kwargs)

        with mock.patch.object(self.host, "process_creation_time", side_effect=creation):
            code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIsNotNone(self.host.processes[0].returncode)
        self.assertIn("--stop", self.host.store_calls[-1])
        self.assertFalse((self.data / "cas.json").exists())

    def test_failed_record_write_cleans_up_the_new_app(self):
        with mock.patch.object(cas, "write_app", side_effect=OSError("disk full")):
            code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn("disk full", out + err)
        self.assertIsNotNone(self.host.processes[0].returncode)
        self.assertIn("--stop", self.host.store_calls[-1])

    # Round 2 (review task-1937): Windows reports a PID that has exited as WinError 87, a plain OSError, and one now
    # owned by a protected process as access denied, not as ProcessLookupError. After a reboot neither may block a
    # start, and --stop forgets them; only StopFailed (ours, but not stopped) keeps a record.
    WINDOWS_GONE = [("exited PID (WinError 87)", lambda pid: OSError(22, "The parameter is incorrect", None, 87)),
                    ("protected reused PID", lambda pid: PermissionError(13, "Access is denied", None, 5))]

    def reboot(self, error):
        original = self.host.process_creation_time

        def creation(pid, **kwargs):
            if pid not in self.host.alive:
                raise error(pid)
            return original(pid, **kwargs)

        self.host.process_creation_time = creation
        self.host.app_up = self.host.store_up = False
        self.host.alive.clear()

    def test_a_start_after_a_reboot_starts_both_again(self):
        for name, error in self.WINDOWS_GONE:
            with self.subTest(name):
                self.setUp()
                self.assertEqual(self.main()[0], 0)
                self.reboot(error)
                code, out, err = self.main()
                self.assertEqual(code, 0, err)
                self.assertEqual(len(self.host.processes), 2)
                self.assertIn(DEFAULT_ADDRESS, out.splitlines())
                self.assertEqual(self.host.stopped, [])

    def test_stop_after_a_reboot_forgets_both_records_without_signalling(self):
        for name, error in self.WINDOWS_GONE:
            with self.subTest(name):
                self.setUp()
                self.assertEqual(self.main()[0], 0)
                self.reboot(error)
                code, out, err = self.main("--stop")
                self.assertEqual(code, 0, err)
                self.assertFalse((self.data / "cas.json").exists())
                self.assertIsNone(cas.dev_store.read_state(self.data)["backend"])
                self.assertEqual(self.host.stopped, [])
                self.assertEqual(self.main()[0], 0)

    def test_failed_stop_keeps_the_app_record_for_retry(self):
        self.assertEqual(self.main()[0], 0)
        record = (self.data / "cas.json").read_bytes()
        with mock.patch.object(self.host, "process_creation_time", side_effect=cas.dev_store.StopFailed("denied")):
            code, out, err = self.main("--stop")
        self.assertNotEqual(code, 0)
        self.assertEqual((self.data / "cas.json").read_bytes(), record)
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.stopped, [self.host.processes[0].pid])

    def test_stop_does_not_require_app_builds(self):
        self.assertEqual(self.main()[0], 0)
        shutil.rmtree(self.app / "node_modules")
        self.runtime.unlink()
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.stopped, [self.host.processes[0].pid])

    def test_corrupt_record_is_refused_without_signalling_or_starting(self):
        self.data.mkdir()
        (self.data / "cas.json").write_text('{"pid": true}', encoding="utf-8")
        code, out, err = self.main("--stop")
        self.assertNotEqual(code, 0)
        self.assertEqual(self.host.stopped, [])
        self.assertEqual(self.host.children, [])
        self.assertEqual(self.host.store_calls, [])

    # REQ-0016: --serve-tailnet serves the world on the Tailscale address only, through app/tailnet-gate.mjs.

    def serve(self, *argv, address=TAILNET):
        """main() with --serve-tailnet, Tailscale giving `address` (or refusing, when it is a Refused), the gate answering
        once it is started and the tailnet build writing its page."""
        host = self.host
        real_popen, real_run, real_request = host.popen, host.run, host.request

        def popen(args, **kwargs):
            child = real_popen(args, **kwargs)
            if any(str(a).endswith("tailnet-gate.mjs") for a in args):
                host.gate_pid = child.pid
            return child

        def run(args, **kwargs):
            if "--outDir" in [str(a) for a in args]:
                built = Path(str(args[args.index("--outDir") + 1]))
                built.mkdir(parents=True, exist_ok=True)
                (built / "index.html").write_text("<!doctype html>", encoding="utf-8")
            return real_run(args, **kwargs)

        def request(server, route, args=None):
            if str(server).rstrip("/") == f"http://{TAILNET}:{APP_PORT + 1}" and host.gate_pid in host.alive:
                return 403, "", {}
            return real_request(server, route, args)

        def tailnet():
            if isinstance(address, Exception):
                raise address
            return address

        with mock.patch.object(host, "popen", popen), mock.patch.object(host, "run", run), \
                mock.patch.object(host, "request", request), mock.patch.object(cas, "tailnet_address", tailnet):
            return self.main("--serve-tailnet", *argv)

    def test_serve_tailnet_builds_the_app_without_the_key_and_starts_the_gate_on_the_tailscale_address_only(self):
        self.host.gate_pid = None
        code, out, err = self.serve()
        self.assertEqual(code, 0, err)
        access = cas.dev_store.access_key(ADMIN_KEY)
        builds = [(argv, kwargs) for kind, argv, kwargs in self.host.children if kind == "run" and "--outDir" in argv]
        self.assertEqual(len(builds), 1)
        self.assertNotIn("VITE_CAS_STORE_KEY", builds[0][1]["env"])
        gate = [(argv, kwargs) for argv, kwargs in self.host.launches() if argv[1].endswith("tailnet-gate.mjs")]
        self.assertEqual(len(gate), 1)
        argv, kwargs = gate[0]
        self.assertEqual(self.option(argv, "--listen"), f"{TAILNET}:{APP_PORT + 1}")
        self.assertEqual(self.option(argv, "--store"), STORE_SERVER)
        self.assertEqual(self.option(argv, "--owner"), "owner")
        self.assertEqual(kwargs["env"]["CAS_GATE_KEY"], access)
        self.assertNotIn("VITE_CAS_STORE_KEY", kwargs["env"])
        self.assertEqual(kwargs["creationflags"], cas.HIDDEN)
        self.assertFalse(any(access in arg for arg in argv))
        self.assertNotIn(access, out + err)
        self.assertIn(f"http://{TAILNET}:{APP_PORT + 1}/", out.splitlines())
        self.assertIn(DEFAULT_ADDRESS, out.splitlines())
        # The store and Vite stay on loopback.
        vite = [argv for argv, _ in self.host.launches() if "vite.js" in " ".join(argv)]
        self.assertEqual(self.option(vite[0], "--host"), "127.0.0.1")
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertIn(self.host.gate_pid, self.host.stopped)
        self.assertFalse((self.data / "tailnet.json").exists())

    def test_serve_tailnet_without_a_tailnet_address_starts_nothing(self):
        code, out, err = self.serve(address=cas.dev_store.Refused("Tailscale gave this machine no tailnet address"))
        self.assertNotEqual(code, 0)
        self.assertIn("no tailnet address", err)
        self.assertEqual(self.host.store_calls, [])
        self.assertEqual(self.host.children, [])

    def test_tailnet_options_go_with_serve_tailnet_and_its_port_is_not_the_apps(self):
        self.assertEqual(self.main("--people", str(self.tmp / "people.json"))[0], 2)
        self.assertEqual(self.main("--tailnet-port", "5999")[0], 2)
        self.host.gate_pid = None
        self.assertEqual(self.serve("--tailnet-port", str(APP_PORT))[0], 2)
        self.assertEqual(self.host.children, [])

    def test_tailscale_ip_is_read_hidden_and_only_a_tailnet_address_is_taken(self):
        for stdout, code, ok in [(f"{TAILNET}\n", 0, True), ("192.0.2.213\n", 0, False), ("", 1, False), ("100.128.0.1\n", 0, False)]:
            with mock.patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], code, stdout=stdout, stderr="")) as ran:
                if ok:
                    self.assertEqual(cas.tailnet_address(), TAILNET)
                else:
                    with self.assertRaises(cas.dev_store.Refused):
                        cas.tailnet_address()
            self.assertEqual(ran.call_args.args[0], ["tailscale", "ip", "-4"])
            self.assertEqual(ran.call_args.kwargs["creationflags"], cas.HIDDEN)


class FreePortTests(unittest.TestCase):
    @unittest.skipIf(sys.platform == "win32", "Windows doesn't hold a closed connection's port against a new bind")
    def test_a_port_held_only_by_a_just_closed_connection_is_free(self):
        # Restarting right after --stop: the browser's connections to the stopped app linger (TIME_WAIT) on its port.
        with socket.socket() as listener:
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)  # as Node and the backend listen
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            port = listener.getsockname()[1]
            client = socket.create_connection(("127.0.0.1", port))
            served, _ = listener.accept()
        served.close()  # the server's end closes first, so the closing connection keeps the port
        client.close()
        cas.free_port(port)


class HostPortIsolationTests(unittest.TestCase):
    def test_fake_suite_passes_while_default_app_port_is_occupied(self):
        with socket.socket() as listener:
            try:
                listener.bind(("127.0.0.1", APP_PORT))
                listener.listen()
            except OSError as error:
                # An existing listener already supplies the regression's precondition; leave it alone.
                if error.errno != errno.EADDRINUSE:
                    raise
            suite = unittest.TestLoader().loadTestsFromTestCase(CasTests)
            expected = suite.countTestCases()
            self.assertGreater(expected, 0)
            output = io.StringIO()
            result = unittest.TextTestRunner(stream=output, failfast=True).run(suite)
            self.assertTrue(result.wasSuccessful(), output.getvalue())
            self.assertEqual(result.testsRun, expected)


if __name__ == "__main__":
    unittest.main()
