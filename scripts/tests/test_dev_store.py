# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
"""scripts/dev_store.py starts a local Fork store, publishes and loads CAS into it, and prints the app address (#1678).

The live run needs the Fork host and is the lead's. These tests drive the script against a fake host instead:
`subprocess.Popen` (the standalone), `subprocess.run` (cargo and the Fork CLI), `os.kill` and `dev_store.request`
are replaced. `request(server, route, args=None)` is the script's one HTTP call, with run-fork.py's contract (it
returns status, body and headers, and raises URLError when nothing answers), so the check that a standalone already
answers on the port goes through it too.

The interface the tests fix:
- `main(argv) -> int`, options `--port`, `--db` (default capsuleer-dev), `--profile` (default owner), `--data-dir`
  (default `DATA_DIR`, temp/dev-store/ at the root), `--standalone`, `--cli`, `--reset` and `--stop`;
- `world_documents(root)`, the [name, text] pairs it loads, named by their path from the root;
- `load_plan(documents, max_bytes=run_fork.DEFAULT_LOAD_BYTES)`, the [batch, finish] load_world_batch arguments;
- `app_address(port, db, profile)`;
- `run_fork` (fork/capsule-store/run-fork.py loaded as a module), `HIDDEN`, `STANDALONE`, and `WASM` (the store's
  release module, read when the script publishes).
"""
import ast
import contextlib
import ctypes
from ctypes import wintypes
import io
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock
from urllib.error import URLError
from urllib.parse import unquote

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import dev_store  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/dev_store.py"
STORE = ROOT / "fork/capsule-store"
PORT = 3299
SERVER = f"http://127.0.0.1:{PORT}"
# Test placeholder for the token a standalone issues; never put a real token here.
TOKEN = "not-a-real-token"  # pragma: allowlist secret
IDENTITY = "c200" + "0" * 60
NAMES = ("capsuleer-dev", "capsuleer-dev-2", "someone-else")
APP = "http://127.0.0.1:5173/"
# The live Fork call uses positional SATS-JSON: some(AppImage { singleton, revision, image }).
IMAGE = '[0, [0, 0, "{\\"built_against\\":{}}"]]'


def inside(path, folder):
    return Path(path).resolve().is_relative_to(Path(folder).resolve())


def option(argv, flag):
    for i, arg in enumerate(argv):
        if arg == flag and i + 1 < len(argv):
            return argv[i + 1]
        if arg.startswith(flag + "="):
            return arg.split("=", 1)[1]
    return None


def embedded_baseline(root):
    """The store's embedded baseline, in the order fork/capsule-store/build.rs embeds it."""
    build = (STORE / "build.rs").read_text(encoding="utf-8")
    catalogue = re.findall(r'"(catalogue/[^"]+\.json)"', build)
    folders = re.findall(r'paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)', build)
    assert catalogue and folders, "build.rs no longer lists its baseline the way this test reads it"
    assert 'paths.extend(migrations(&schemas.join("catalogue")));' in build, "build.rs embeds every shipped migration"
    schemas = root / "capsuleer-schemas"
    paths = [schemas / name for name in catalogue] + dev_store.setting_migrations(schemas / "catalogue")
    for folder in folders:
        paths += sorted((p for p in (schemas / folder).iterdir() if p.suffix == ".json"), key=lambda p: p.name)
    return paths


def expected_documents(root=ROOT):
    frame = sorted((root / "packages/cas/frame").glob("*.json"), key=lambda p: p.name)
    return [(p.relative_to(root).as_posix(), p.read_text(encoding="utf-8")) for p in embedded_baseline(root) + frame]


class FakeProcess:
    def __init__(self, pid):
        self.pid, self.returncode = pid, None

    def poll(self):
        return self.returncode

    def terminate(self):
        self.returncode = -signal.SIGTERM

    def wait(self, timeout=None):
        return self.returncode


class FakeHost:
    """A Fork standalone on 127.0.0.1:3299 with its databases, the cargo build and the Fork CLI."""

    def __init__(self, root, cli, up=False, databases=()):
        self.root, self.cli, self.up = root, str(cli), up
        self.databases = {name: {"loaded": True, "batches": [], "calls": []} for name in databases}
        self.children, self.requests, self.events, self.kills, self.published, self.configs = [], [], [], [], [], []
        self.started, self.next_pid = [], 4242
        self.creation_times = {}
        self.processes = []
        self.image_after, self.image_calls = 1, 0  # app_image answers with the image from this call on; None: never
        self.image_reply = IMAGE
        self.refuse_load_at = None
        self.require_clear_confirmation = False
        self.prompt_at = None
        self.prompt_message = "A new CLI confirmation is required. [y/N]\nError: Aborted.\n"

    def request(self, server, route, args=None, *, token=None):
        self.requests.append((server, route, args))
        if not self.up or server.rstrip("/") != SERVER:
            raise URLError(ConnectionRefusedError(111, "Connection refused"))
        if route == "/v1/identity":
            return 200, json.dumps({"identity": IDENTITY, "token": TOKEN}), {}
        matched = re.fullmatch(r"/v1/database/([^/]+)(?:/identity|/call/([A-Za-z_]+))?", route)
        if not matched:
            return 200, "", {}  # /v1/ping and the other server routes answer while it runs
        database = self.databases.get(unquote(matched[1]))
        if database is None:
            return 404, "database not found", {}
        call = matched[2]
        if call is None:
            return 200, json.dumps(IDENTITY), {}
        if call == "load_world_batch":
            database["batches"].append(list(args))
            self.events.append("load")
            if self.refuse_load_at == len(database["batches"]) - 1:
                return 530, "load batch refused: R_TEST packages/cas/frame/app.json", {}
            database["loaded"] = database["loaded"] or bool(args[1])
            return 200, "", {}
        if call == "app_image":
            self.image_calls += 1
            if database["loaded"] and self.image_after is not None and self.image_calls >= self.image_after:
                self.events.append("image")
                return 200, self.image_reply, {}
            return 200, "[1, []]", {}
        database["calls"].append(call)
        return 200, "[]", {}

    def popen(self, args, **kwargs):
        argv = [str(a) for a in args] if not isinstance(args, str) else [args]
        self.children.append(("popen", argv, kwargs))
        self.events.append("start")
        pid, self.next_pid = self.next_pid, self.next_pid + 101
        self.started.append(pid)
        self.creation_times[pid] = pid * 1000
        self.up = True
        child = FakeProcess(pid)
        self.processes.append(child)
        return child

    def run(self, args, **kwargs):
        argv = [str(a) for a in args] if not isinstance(args, str) else [args]
        self.children.append(("run", argv, kwargs))
        program = Path(argv[0]).name.lower()
        if program.startswith("cargo"):
            self.events.append("build")
        elif argv[0] == self.cli:
            command = "publish" if "publish" in argv else "login"
            clear = any(a == "-c" or a.startswith(("--delete-data", "--clear-database")) for a in argv)
            # --yes=skip-login consents only to login, not destruction of existing data.
            confirmed = any(a in ("--yes", "--yes=all", "-y", "-y=all") for a in argv)
            needs_confirmation = self.require_clear_confirmation and command == "publish" and clear and not confirmed
            if self.prompt_at == command or needs_confirmation:
                message = ("This will DESTROY the current capsuleer-dev module, and ALL corresponding data. "
                           "Are you sure you want to proceed? [y/N]\nError: Aborted.\n"
                           if needs_confirmation else self.prompt_message)
                # Model EOF, not an actual input read: a broken caller cannot hang the test runner.
                sink = kwargs.get("stdout") if kwargs.get("stderr") == subprocess.STDOUT else kwargs.get("stderr")
                if hasattr(sink, "write"):
                    sink.write(message.encode("utf-8") if "b" in getattr(sink, "mode", "") else message)
                    sink.flush()
                textual = kwargs.get("text") or kwargs.get("encoding") or kwargs.get("universal_newlines")
                return subprocess.CompletedProcess(args, 1, stdout="" if textual else b"",
                                                   stderr=message if textual else message.encode("utf-8"))
            self.fork_cli(argv)
        elif program.startswith("taskkill") and option(argv, "/PID"):
            self.kill(int(option(argv, "/PID")))
        textual = kwargs.get("text") or kwargs.get("encoding") or kwargs.get("universal_newlines")
        output = "" if textual else b""
        return subprocess.CompletedProcess(args, 0, stdout=output, stderr=output)

    def fork_cli(self, argv):
        config = option(argv, "--config-path")
        self.configs.append(config)
        if config and inside(config, self.root):
            # The CLI saves the login the standalone issues it in the config it's given, as the real one does.
            path = Path(config)
            path.parent.mkdir(parents=True, exist_ok=True)
            text = path.read_text(encoding="utf-8") if path.exists() else ""
            if TOKEN not in text:
                path.write_text(text + f'\nspacetimedb_token = "{TOKEN}"\n', encoding="utf-8")
        if "publish" in argv:
            self.events.append("publish")
            names = [a for a in argv if a in NAMES]
            name = names[-1] if names else None
            clear = any(a == "-c" or a.startswith(("--delete-data", "--clear-database")) for a in argv)
            self.published.append((name, clear, argv))
            if name and (clear or name not in self.databases):
                self.databases[name] = {"loaded": False, "batches": [], "calls": []}

    def kill(self, pid, sig=signal.SIGTERM):
        self.kills.append((pid, sig))
        if pid not in self.started:
            raise ProcessLookupError(pid)
        if sig != 0:
            self.up = False

    def process_creation_time(self, pid, *, terminate_if=None):
        if pid not in self.creation_times:
            raise ProcessLookupError(pid)
        created = self.creation_times[pid]
        if pid not in self.started:
            created += 1  # that PID now belongs to a different process
        if terminate_if is not None and created == terminate_if:
            self.kill(pid)
        return created

    def killed(self):
        return [pid for pid, sig in self.kills if sig != 0]

    def loads(self, name):
        return self.databases.get(name, {}).get("batches", [])

    def publish_names(self):
        return [name for name, _, _ in self.published]


class Console(io.StringIO):
    """stdout that notes in the host's events when the app address is first printed."""

    def __init__(self, host):
        super().__init__()
        self.host = host

    def write(self, text):
        written = super().write(text)
        if APP in self.getvalue() and "print" not in self.host.events:
            self.host.events.append("print")
        return written


class DevStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="dev-store-test-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.data = self.tmp / "dev-store"
        self.home = self.tmp / "home"
        self.home.mkdir()
        (self.tmp / "bin").mkdir()
        self.standalone = self.tmp / "bin/spacetimedb-standalone.exe"
        self.cli = self.tmp / "bin/spacetimedb-cli.exe"
        self.wasm = self.tmp / "bin/capsule_store.wasm"
        for path in (self.standalone, self.cli, self.wasm):
            path.write_bytes(b"")
        self.host = FakeHost(self.tmp, self.cli)
        self.outputs = []

    def main(self, *argv, base=True, clock=False):
        """Run the script against the fake host; returns its exit code and what it printed (stdout, stderr)."""
        host = self.host
        args = ["--port", str(PORT), "--data-dir", str(self.data), "--standalone", str(self.standalone),
                "--cli", str(self.cli)] if base else []
        out, err = Console(host), io.StringIO()
        now = [1000.0]

        def tick(*_):
            now[0] += 1.0
            return now[0]

        def sleep(seconds=0):
            now[0] += max(float(seconds), 0.001)

        homes = {key: str(self.home) for key in ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME")}
        with contextlib.ExitStack() as stack:
            stack.enter_context(mock.patch.object(dev_store, "request", host.request))
            stack.enter_context(mock.patch.object(dev_store, "WASM", self.wasm))
            stack.enter_context(mock.patch.object(subprocess, "Popen", host.popen))
            stack.enter_context(mock.patch.object(subprocess, "run", host.run))
            stack.enter_context(mock.patch.object(os, "kill", host.kill))
            stack.enter_context(mock.patch.object(dev_store, "process_creation_time", host.process_creation_time))
            stack.enter_context(mock.patch.object(time, "sleep", sleep))
            stack.enter_context(mock.patch.dict(os.environ, homes))
            if clock:  # every reading of the clock moves it on, so any wait reaches its deadline
                for name in ("monotonic", "time", "perf_counter"):
                    stack.enter_context(mock.patch.object(time, name, tick))
            stack.enter_context(contextlib.redirect_stdout(out))
            stack.enter_context(contextlib.redirect_stderr(err))
            try:
                code = dev_store.main(args + list(argv))
            except SystemExit as exit:
                code = exit.code if isinstance(exit.code, int) else (0 if exit.code is None else 1)
        self.outputs.append(out.getvalue() + err.getvalue())
        return code, out.getvalue(), err.getvalue()

    def fresh(self):
        """Forget the previous run's records but keep the host's databases and whether it's running."""
        host = self.host
        host.children, host.requests, host.events, host.kills, host.published, host.configs = [], [], [], [], [], []
        for database in host.databases.values():
            database["batches"], database["calls"] = [], []

    def address(self, db="capsuleer-dev", profile="owner"):
        return f"{APP}?store={SERVER}&db={db}&profile={profile}"

    def assert_printed(self, out, db="capsuleer-dev", profile="owner"):
        self.assertIn(self.address(db, profile), out.splitlines())

    def expected_plan(self):
        return [list(r) for r in dev_store.run_fork.ordered_load_requests([expected_documents()],
                                                                          dev_store.run_fork.DEFAULT_LOAD_BYTES)]

    # Done when 1: the CAS document set and its load planning.

    def test_documents_are_the_embedded_baseline_then_every_cas_frame_file_in_sorted_order(self):
        documents = dev_store.world_documents(ROOT)
        expected = expected_documents()
        self.assertEqual([name for name, _ in documents], [name for name, _ in expected])
        self.assertTrue(any(name.startswith("packages/cas/frame/") for name, _ in documents))
        for (name, text), (_, wanted) in zip(documents, expected):
            self.assertEqual(json.loads(text), json.loads(wanted), name)

    def test_documents_take_only_json_from_the_frame_folder_sorted_by_name(self):
        root = self.tmp / "checkout"
        for path in embedded_baseline(ROOT):
            copy = root / path.relative_to(ROOT)
            copy.parent.mkdir(parents=True, exist_ok=True)
            copy.write_bytes(path.read_bytes())
        (root / "fork/capsule-store").mkdir(parents=True)
        (root / "fork/capsule-store/build.rs").write_bytes((STORE / "build.rs").read_bytes())
        frame = root / "packages/cas/frame"
        frame.mkdir(parents=True)
        for name in ("b.json", "a.json", "notes.txt"):
            (frame / name).write_text(json.dumps({"name": name}), encoding="utf-8")
        names = [name for name, _ in dev_store.world_documents(root)]
        baseline = [p.relative_to(ROOT).as_posix() for p in embedded_baseline(ROOT)]
        self.assertEqual(names, baseline + ["packages/cas/frame/a.json", "packages/cas/frame/b.json"])

    def test_load_plan_reuses_run_fork_request_planning(self):
        self.assertEqual(Path(dev_store.run_fork.__file__).resolve(), STORE / "run-fork.py")
        documents = expected_documents()
        planner = dev_store.run_fork.ordered_load_requests
        with mock.patch.object(dev_store.run_fork, "ordered_load_requests", wraps=planner) as planning:
            plan = [list(r) for r in dev_store.load_plan(documents)]
        planning.assert_called()
        self.assertEqual(plan, self.expected_plan())

    def check_plan(self, plan, limit, documents):
        text, offset = "", 0
        for i, (batch, finish) in enumerate(plan):
            last = i == len(plan) - 1
            self.assertLessEqual(len(dev_store.run_fork.request_body([batch, finish])), limit)
            chunk = json.loads(batch)
            self.assertEqual((chunk["sequence"], chunk["total"]), (0, 1))
            self.assertEqual(finish, last)
            if "documents" in chunk:
                self.assertEqual(len(plan), 1)
                text = json.dumps(chunk["documents"])
                break
            self.assertEqual((chunk["offset"], chunk["last"]), (offset, last))
            offset += len(chunk["text"].encode("utf-8"))
            text += chunk["text"]
        self.assertEqual(json.loads(text), [list(d) for d in documents])

    def test_cas_load_plan_chunks_under_the_request_limit_keeping_names_and_order(self):
        documents = dev_store.world_documents(ROOT)
        default = [list(r) for r in dev_store.load_plan(documents)]
        # CAS and the baseline are larger than one 512 KiB request, so the default plan is chunked.
        self.assertGreater(len(default), 1)
        self.check_plan(default, dev_store.run_fork.DEFAULT_LOAD_BYTES, documents)
        small = [list(r) for r in dev_store.load_plan(documents, max_bytes=64 * 1024)]
        self.assertGreater(len(small), len(default))
        self.check_plan(small, 64 * 1024, documents)

    # Done when 1 and 5: the address it prints.

    def test_app_address(self):
        self.assertEqual(dev_store.app_address(PORT, "capsuleer-dev", "owner"),
                         "http://127.0.0.1:5173/?store=http://127.0.0.1:3299&db=capsuleer-dev&profile=owner")
        self.assertEqual(dev_store.app_address(3000, "cas-check", "lead"),
                         "http://127.0.0.1:5173/?store=http://127.0.0.1:3000&db=cas-check&profile=lead")
        for db, profile in (("Capsuleer_Dev", "owner"), ("-dev", "owner"), ("", "owner"),
                            ("capsuleer-dev", "the owner"), ("capsuleer-dev", "owner&db=x"), ("capsuleer-dev", "")):
            with self.subTest(db=db, profile=profile), self.assertRaises(ValueError):
                dev_store.app_address(PORT, db, profile)

    def test_refuses_a_bad_name_profile_or_port_before_doing_anything(self):
        for argv in (["--db", "Capsuleer_Dev"], ["--db", "capsuleer dev"], ["--profile", "owner&db=x"],
                     ["--profile", "1abc"]):
            with self.subTest(argv=argv):
                code, _, _ = self.main(*argv)
                self.assertNotEqual(code, 0)
        for port in ("0", "65536", "port"):
            with self.subTest(port=port):
                code, _, _ = self.main("--port", port, "--data-dir", str(self.data), "--standalone",
                                       str(self.standalone), "--cli", str(self.cli), base=False)
                self.assertNotEqual(code, 0)
        self.assertEqual((self.host.children, self.host.requests), ([], []))

    def test_defaults(self):
        self.assertEqual(dev_store.DATA_DIR, ROOT / "temp" / "dev-store")
        self.assertEqual(dev_store.STANDALONE, Path(
            "E:/Fork/releases/v2.7.0-stopfast-build97-r1-production/bin/spacetimedb-standalone.exe"))
        self.assertEqual(dev_store.WASM, STORE / "target/wasm32-unknown-unknown/release/capsule_store.wasm")
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assert_printed(out, "capsuleer-dev", "owner")
        self.assertEqual(self.host.publish_names(), ["capsuleer-dev"])

    # Done when 1: the first run, in order.

    def test_first_run_starts_builds_publishes_loads_waits_and_prints_in_that_order(self):
        code, out, _ = self.main("--db", "capsuleer-dev", "--profile", "lead")
        self.assertEqual(code, 0)
        self.assert_printed(out, "capsuleer-dev", "lead")
        events = self.host.events
        self.assertEqual(sorted(set(events), key=events.index), ["start", "build", "publish", "load", "image", "print"])

        (start,) = [argv for kind, argv, _ in self.host.children if kind == "popen"]
        self.assertEqual(start[:5], [str(self.standalone), "start", "--listen-addr", f"127.0.0.1:{PORT}", "--data-dir"])
        # Round 4 (lead's sign-off): the standalone also needs its key-pair paths; nothing else is added.
        self.assertEqual(start[6::2], ["--jwt-pub-key-path", "--jwt-priv-key-path"])
        self.assertEqual(len(start), 10)
        self.assertTrue(inside(start[5], self.data), start)

        (build,) = [(argv, kwargs) for kind, argv, kwargs in self.host.children if Path(argv[0]).name.startswith("cargo")]
        argv, kwargs = build
        self.assertEqual(argv[1], "build")
        self.assertIn("--release", argv)
        self.assertIn("--offline", argv)
        self.assertEqual(option(argv, "--target"), "wasm32-unknown-unknown")
        manifest = option(argv, "--manifest-path")
        self.assertTrue(Path(manifest).resolve() == STORE / "Cargo.toml" if manifest
                        else Path(kwargs.get("cwd", ".")).resolve() == STORE, argv)

        ((name, clear, publish),) = self.host.published
        self.assertEqual(name, "capsuleer-dev")
        self.assertTrue(any(str(self.wasm) in arg for arg in publish), publish)
        config = Path(option(publish, "--config-path"))
        self.assertTrue(SERVER in publish or f"127.0.0.1:{PORT}" in config.read_text(encoding="utf-8"), publish)

        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assertEqual({server.rstrip("/") for server, _, _ in self.host.requests}, {SERVER})
        self.assertEqual(self.host.databases["capsuleer-dev"]["calls"], [])

    def test_uses_a_standalone_that_already_answers_on_the_port(self):
        self.host.up = True
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assert_printed(out)
        self.assertNotIn("start", self.host.events)
        self.assertEqual(self.host.publish_names(), ["capsuleer-dev"])

    def test_waits_for_the_scheduled_image_emit(self):
        self.host.image_after = 3
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assertGreaterEqual(self.host.image_calls, 3)
        self.assert_printed(out)

    def test_fails_without_an_address_when_no_image_is_ever_emitted(self):
        self.host.image_after = None
        code, out, err = self.main(clock=True)
        self.assertNotEqual(code, 0)
        self.assertNotIn(APP, out + err)
        self.assertGreater(self.host.image_calls, 0)

    def test_malformed_image_on_a_loaded_database_does_not_print_an_address_or_reset_it(self):
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        self.host.image_reply = json.dumps({"some": {"image": "private-body-placeholder"}})
        code, out, err = self.main(clock=True)
        self.assertEqual(code, 1)
        self.assertIn("app_image", err)
        self.assertNotIn(APP, out + err)
        self.assertNotIn("private-body-placeholder", out + err)
        self.assertEqual((self.host.published, self.host.loads("capsuleer-dev")), ([], []))
        self.assertTrue(self.state()["databases"]["capsuleer-dev"]["loaded"])

    def test_stops_at_a_refused_load_batch_and_reports_it(self):
        self.host.refuse_load_at = 0
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertEqual(len(self.host.loads("capsuleer-dev")), 1)
        self.assertIn("R_TEST packages/cas/frame/app.json", out + err)
        self.assertNotIn(APP, out + err)

    # Done when 2: a second run, --reset, a new name, and data it didn't create.

    def test_second_run_leaves_a_loaded_database_and_its_saved_state_alone(self):
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assert_printed(out)
        self.assertEqual(self.host.published, [])
        self.assertEqual(self.host.loads("capsuleer-dev"), [])
        self.assertEqual(self.host.databases["capsuleer-dev"]["calls"], [])
        self.assertTrue(self.host.databases["capsuleer-dev"]["loaded"])

    def test_second_run_after_the_standalone_stopped_restarts_it_and_leaves_the_database_alone(self):
        self.assertEqual(self.main()[0], 0)
        (first,) = [argv for kind, argv, _ in self.host.children if kind == "popen"]
        self.host.up = False  # the PC restarted; the standalone's data is kept
        self.fresh()
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assert_printed(out)
        (second,) = [argv for kind, argv, _ in self.host.children if kind == "popen"]
        self.assertEqual(second, first)
        self.assertEqual(self.host.published, [])
        self.assertEqual(self.host.loads("capsuleer-dev"), [])

    def test_reset_starts_its_own_database_fresh_and_deletes_nothing_else(self):
        self.host.databases["someone-else"] = {"loaded": True, "batches": [], "calls": []}
        self.assertEqual(self.main()[0], 0)
        (start,) = [argv for kind, argv, _ in self.host.children if kind == "popen"]
        kept = Path(start[5]) / "kept-by-another-database.txt"
        kept.parent.mkdir(parents=True, exist_ok=True)
        kept.write_text("another database's data", encoding="utf-8")
        self.fresh()
        code, out, _ = self.main("--reset")
        self.assertEqual(code, 0)
        self.assert_printed(out)
        self.assertEqual([(name, clear) for name, clear, _ in self.host.published], [("capsuleer-dev", True)])
        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assertIn("someone-else", self.host.databases)
        self.assertTrue(kept.is_file())

    # #1959: reset must consent to the CLI's destructive publish prompt, not just skip login.

    def test_reset_confirms_the_clear_and_reloads_an_existing_owned_database(self):
        self.assertEqual(self.main()[0], 0)
        self.host.databases["capsuleer-dev"]["saved"] = "old personal settings"
        foreign = {"loaded": True, "batches": [], "calls": [], "saved": "keep these settings"}
        self.host.databases["someone-else"] = foreign.copy()
        self.fresh()
        self.host.require_clear_confirmation = True
        code, out, err = self.main("--reset")
        self.assertEqual(code, 0, out + err)
        self.assertEqual([(name, clear) for name, clear, _ in self.host.published], [("capsuleer-dev", True)])
        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assertNotIn("saved", self.host.databases["capsuleer-dev"])
        self.assertTrue(self.state()["databases"]["capsuleer-dev"]["loaded"])
        self.assertEqual(self.host.databases["someone-else"], foreign)
        self.assert_printed(out)

    def test_retry_of_an_incomplete_owned_database_also_confirms_the_clear(self):
        self.host.refuse_load_at = 0
        self.assertNotEqual(self.main()[0], 0)
        self.assertFalse(self.state()["databases"]["capsuleer-dev"]["loaded"])
        self.host.refuse_load_at = None
        self.fresh()
        self.host.require_clear_confirmation = True
        code, out, err = self.main()
        self.assertEqual(code, 0, out + err)
        self.assertEqual([(name, clear) for name, clear, _ in self.host.published], [("capsuleer-dev", True)])
        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assertTrue(self.state()["databases"]["capsuleer-dev"]["loaded"])
        self.assert_printed(out)

    def test_every_cli_call_gets_devnull_on_first_publish_and_reset(self):
        self.assertEqual(self.main()[0], 0)
        self.assertEqual(self.main("--reset")[0], 0)
        calls = [(argv, kwargs) for _, argv, kwargs in self.host.children if argv[0] == str(self.cli)]
        self.assertEqual(sum("login" in argv for argv, _ in calls), 1)
        self.assertEqual(sum("publish" in argv for argv, _ in calls), 2)
        for argv, kwargs in calls:
            self.assertEqual(kwargs.get("stdin"), subprocess.DEVNULL, argv)

    def assert_cli_prompt_is_reported(self, command, *, reset=False):
        if reset:
            self.assertEqual(self.main()[0], 0)
            self.fresh()
        self.host.prompt_at = command
        self.host.prompt_message = f"{command}: confirm the new CLI policy? [y/N]\nError: Aborted.\n"
        code, out, err = self.main(*(["--reset"] if reset else []))
        self.assertNotEqual(code, 0)
        self.assertEqual(self.host.published, [])
        self.assertEqual(self.host.loads("capsuleer-dev"), [])
        self.assertNotIn(APP, out + err)
        self.assertIn(f"{command}: confirm the new CLI policy? [y/N]", out + err)
        self.assertIn("Error: Aborted.", out + err)

    def test_a_login_prompt_failure_reports_the_cli_message(self):
        self.assert_cli_prompt_is_reported("login")

    def test_a_first_publish_prompt_failure_reports_the_cli_message(self):
        self.assert_cli_prompt_is_reported("publish")

    def test_a_reset_publish_prompt_failure_reports_the_cli_message(self):
        self.assert_cli_prompt_is_reported("publish", reset=True)

    def test_cli_failure_does_not_replay_previous_log_contents(self):
        self.assertEqual(self.main()[0], 0)
        log = self.data / "cli.log"
        with log.open("ab") as out:
            out.write(f"earlier CLI output: {TOKEN}\n".encode("utf-8"))
        self.fresh()
        self.host.prompt_at = "publish"
        code, out, err = self.main("--reset")
        self.assertNotEqual(code, 0)
        self.assertIn(self.host.prompt_message.strip(), out + err)
        self.assertNotIn("earlier CLI output", out + err)
        self.assertNotIn(TOKEN, out + err)
        self.assertIn(TOKEN, log.read_text(encoding="utf-8"))

    def test_cli_failure_preserves_utf8_diagnostics_and_replaces_invalid_bytes(self):
        self.host.prompt_at = "login"
        self.host.prompt_message = "login: café — confirm? [y/N]\nError: Aborted.\n"
        original = self.host.run

        def run(args, **kwargs):
            result = original(args, **kwargs)
            if result.returncode:
                kwargs["stdout"].write(b"\xff\n")
                kwargs["stdout"].flush()
            return result

        self.host.run = run
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn(self.host.prompt_message.strip(), out + err)
        self.assertIn("\ufffd", out + err)
        self.assertNotIn("Traceback", out + err)

    def test_a_new_database_name_starts_fresh_and_leaves_the_first_alone(self):
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        code, out, _ = self.main("--db", "capsuleer-dev-2")
        self.assertEqual(code, 0)
        self.assert_printed(out, "capsuleer-dev-2")
        self.assertEqual(self.host.publish_names(), ["capsuleer-dev-2"])
        self.assertEqual(self.host.loads("capsuleer-dev-2"), self.expected_plan())
        self.assertEqual(self.host.loads("capsuleer-dev"), [])
        self.assertTrue(self.host.databases["capsuleer-dev"]["loaded"])

    def test_refuses_to_publish_over_a_database_it_did_not_create(self):
        self.host = FakeHost(self.tmp, self.cli, up=True, databases=["capsuleer-dev"])
        for argv in ([], ["--reset"]):
            with self.subTest(argv=argv):
                self.fresh()
                code, out, err = self.main(*argv)
                self.assertNotEqual(code, 0)
                self.assertIn("capsuleer-dev", out + err)
                self.assertNotIn(APP, out + err)
                self.assertEqual(self.host.published, [])
                self.assertEqual(self.host.loads("capsuleer-dev"), [])
                self.assertEqual(self.host.databases["capsuleer-dev"]["calls"], [])
                self.assertNotIn("start", self.host.events)

    # Done when 3: --stop.

    def test_stop_stops_only_the_standalone_it_started(self):
        self.assertEqual(self.main()[0], 0)
        (pid,) = self.host.started
        self.assertEqual(self.state()["standalone"]["creation_time"], self.host.creation_times[pid])
        self.fresh()
        code, _, _ = self.main("--stop")
        self.assertEqual(code, 0)
        self.assertEqual(set(self.host.killed()), {pid})
        self.assertEqual({p for p, _ in self.host.kills}, {pid})
        self.assertFalse(self.host.up)
        self.assertEqual((self.host.published, self.host.loads("capsuleer-dev")), ([], []))
        self.assertNotIn("start", self.host.events)
        for _, argv, _ in self.host.children:
            self.assertFalse("/IM" in argv or Path(argv[0]).name in ("pkill", "killall"), argv)
        self.fresh()
        self.main("--stop")  # the record went with it: nothing is left to stop
        self.assertEqual(self.host.killed(), [])

    def test_stop_leaves_a_standalone_it_did_not_start_running(self):
        self.host.up = True
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        self.main("--stop")
        self.assertEqual(self.host.killed(), [])
        self.assertTrue(self.host.up)
        self.assertEqual(self.host.children, [])

    # Done when 4: hidden children, logs in the data folder, credentials kept there.

    def test_every_child_process_starts_hidden_with_its_log_in_the_data_folder(self):
        self.assertEqual(dev_store.HIDDEN, getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.assertEqual(self.main()[0], 0)
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertTrue(self.host.children)
        for kind, argv, kwargs in self.host.children:
            with self.subTest(child=argv):
                self.assertIn("creationflags", kwargs)
                self.assertEqual(kwargs["creationflags"], dev_store.HIDDEN)
                self.assertFalse(kwargs.get("shell"))
        ((_, _, start),) = [child for child in self.host.children if child[0] == "popen"]
        self.assertEqual(start.get("stdin"), subprocess.DEVNULL)
        log = getattr(start.get("stdout"), "name", None)
        self.assertTrue(log and inside(log, self.data), f"the standalone's output goes to {start.get('stdout')!r}")
        errors = start.get("stderr")
        self.assertTrue(errors == subprocess.STDOUT or inside(getattr(errors, "name", "/"), self.data), errors)

    def test_every_child_process_call_in_the_script_passes_the_hidden_flag(self):
        tree = ast.parse(SCRIPT.read_text(encoding="utf-8"))
        calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
                 and isinstance(n.func.value, ast.Name)]
        spawns = [n for n in calls if n.func.value.id == "subprocess"
                  and n.func.attr in ("run", "Popen", "call", "check_call", "check_output")]
        self.assertTrue(spawns)
        for call in spawns:
            keywords = {k.arg for k in call.keywords}
            self.assertTrue("creationflags" in keywords or None in keywords, f"line {call.lineno}")
            self.assertNotIn("shell", keywords, f"line {call.lineno}")
        unhidden = [n.lineno for n in calls if n.func.value.id == "os"
                    and re.fullmatch(r"system|popen|startfile|spawn\w*|exec\w*", n.func.attr)]
        self.assertEqual(unhidden, [])

    def test_cli_uses_a_disposable_config_and_no_credential_leaves_the_data_folder(self):
        self.assertEqual(self.main()[0], 0)
        self.assertEqual(self.main("--db", "capsuleer-dev-2")[0], 0)
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertTrue(self.host.configs)
        for config in self.host.configs:
            self.assertIsNotNone(config, "a Fork CLI call without --config-path uses the operator's config")
            self.assertTrue(inside(config, self.data), config)
        self.assertIn(TOKEN, Path(self.host.configs[-1]).read_text(encoding="utf-8"))
        self.assertEqual(list(self.home.rglob("*")), [])
        for printed in self.outputs:
            self.assertNotIn(TOKEN, printed)
        for _, argv, _ in self.host.children:
            self.assertNotIn(TOKEN, " ".join(argv))
        for path in self.tmp.rglob("*"):
            if path.is_file() and not inside(path, self.data):
                self.assertNotIn(TOKEN.encode(), path.read_bytes(), path)

    # Done when 6: the READMEs say how to run it.

    def test_readmes_say_how_to_run_cas_against_the_local_store(self):
        for readme in (ROOT / "app/README.md", STORE / "README.md"):
            with self.subTest(readme=readme.relative_to(ROOT).as_posix()):
                text = readme.read_text(encoding="utf-8")
                self.assertIn("scripts/dev_store.py", text)
                self.assertIn("--stop", text)
        self.assertIn("--reset", (STORE / "README.md").read_text(encoding="utf-8"))

    # Added at the implement stage: edges of the ownership record and --stop.

    def test_build_uses_the_fork_config_directory_on_first_publish_and_reset(self):
        # Cargo discovers .cargo/config.toml from cwd, even with an absolute --manifest-path.
        with contextlib.chdir(self.home):
            for arguments in ((), ("--reset",)):
                with self.subTest(arguments=arguments):
                    self.fresh()
                    self.assertEqual(self.main(*arguments)[0], 0)
                    (build,) = [kwargs for _, argv, kwargs in self.host.children
                                if Path(argv[0]).name.startswith("cargo")]
                    self.assertEqual(build.get("cwd"), STORE)

    def state(self):
        return json.loads((self.data / "dev-store.json").read_text(encoding="utf-8"))

    def test_a_database_whose_identity_differs_from_the_record_is_not_its_own(self):
        self.assertEqual(self.main()[0], 0)
        state = self.state()
        state["databases"]["capsuleer-dev"]["identity"] = json.dumps("c2" + "f" * 62)
        (self.data / "dev-store.json").write_text(json.dumps(state), encoding="utf-8")
        for argv in ([], ["--reset"]):
            with self.subTest(argv=argv):
                self.fresh()
                code, out, err = self.main(*argv)
                self.assertNotEqual(code, 0)
                self.assertNotIn(APP, out + err)
                self.assertEqual((self.host.published, self.host.loads("capsuleer-dev")), ([], []))

    def test_its_own_database_left_half_loaded_is_cleared_and_loaded_again(self):
        self.host.refuse_load_at = 1
        self.assertNotEqual(self.main()[0], 0)
        self.assertFalse(self.state()["databases"]["capsuleer-dev"]["loaded"])
        self.host.refuse_load_at = None
        self.fresh()
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assertEqual([(name, clear) for name, clear, _ in self.host.published], [("capsuleer-dev", True)])
        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assert_printed(out)

    def test_an_existence_check_that_is_neither_found_nor_missing_changes_nothing(self):
        self.host.up = True
        answer = self.host.request

        def failing(server, route, args=None):
            return (500, "internal error", {}) if route.endswith("/identity") else answer(server, route, args)

        self.host.request = failing
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn("HTTP 500", err)
        self.assertNotIn(APP, out + err)
        self.assertEqual(self.host.published, [])

    def test_stop_kills_nothing_when_its_standalone_has_exited(self):
        self.assertEqual(self.main()[0], 0)
        self.host.up = False
        self.host.creation_times.clear()  # the process exited; port availability alone is not its identity
        self.fresh()
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.kills, [])
        self.assertIsNone(self.state()["standalone"])

    def test_stop_does_not_kill_reused_pid_when_another_server_answers(self):
        self.assertEqual(self.main()[0], 0)
        (pid,) = self.host.started
        self.host.started.remove(pid)  # the original process exited; another server now answers
        self.fresh()
        self.main()  # reuse the answering server
        self.fresh()
        self.main("--stop")
        self.assertEqual(self.host.kills, [])
        self.assertIsNone(self.state()["standalone"])
        self.assertEqual(self.host.requests, [])

    def test_stop_kills_a_matching_identity_even_when_the_port_does_not_answer(self):
        self.assertEqual(self.main()[0], 0)
        (pid,) = self.host.started
        self.host.up = False  # the recorded process is still alive but its listener is unresponsive
        self.fresh()
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.killed(), [pid])
        self.assertIsNone(self.state()["standalone"])
        self.assertEqual(self.host.requests, [])

    def test_stop_drops_a_legacy_record_without_a_creation_time_without_killing(self):
        self.assertEqual(self.main()[0], 0)
        state = self.state()
        del state["standalone"]["creation_time"]
        dev_store.write_state(self.data, state)
        self.fresh()
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.kills, [])
        self.assertIsNone(self.state()["standalone"])

    def test_stop_drops_an_unreadable_identity_without_killing(self):
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        with mock.patch.object(self.host, "process_creation_time", side_effect=PermissionError("denied")):
            self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.kills, [])
        self.assertIsNone(self.state()["standalone"])

    # Round 4: the lead's sign-off (key pair) and QA's carried note on a failed stop.

    def test_start_command_keeps_the_standalone_key_pair_inside_the_data_folder(self):
        self.assertEqual(self.main()[0], 0)
        (start,) = [argv for kind, argv, _ in self.host.children if kind == "popen"]
        public, private = option(start, "--jwt-pub-key-path"), option(start, "--jwt-priv-key-path")
        self.assertTrue(public and private and public != private, start)
        for path in (public, private):
            self.assertTrue(inside(path, self.data / "keys"), path)
        # The standalone creates the pair; the script creates only the folder, and prints no key path's contents.
        self.assertTrue((self.data / "keys").is_dir())
        self.assertNotIn("BEGIN", "".join(self.outputs))

    def test_stop_keeps_the_record_when_the_matching_standalone_cannot_be_stopped(self):
        self.assertEqual(self.main()[0], 0)
        record = self.state()["standalone"]
        self.fresh()
        with mock.patch.object(self.host, "process_creation_time", side_effect=dev_store.StopFailed("access denied")):
            code, _, err = self.main("--stop")
        self.assertNotEqual(code, 0)
        self.assertIn("access denied", err)
        self.assertEqual(self.state()["standalone"], record)
        self.main("--stop")  # a later try still reaches it
        self.assertEqual(self.host.killed(), [record["pid"]])
        self.assertIsNone(self.state()["standalone"])

    def test_second_port_does_not_replace_live_standalone_record(self):
        self.assertEqual(self.main()[0], 0)
        record = self.state()["standalone"]
        self.fresh()
        code, _, _ = self.main("--port", "3300", clock=True)
        self.assertNotEqual(code, 0)
        self.assertEqual(self.state()["standalone"], record)
        self.assertEqual([kind for kind, _, _ in self.host.children if kind == "popen"], [])

    def test_failed_start_is_terminated_and_does_not_write_a_process_record(self):
        code, _, _ = self.main("--port", "3300", clock=True)
        self.assertNotEqual(code, 0)
        self.assertEqual(self.host.processes[0].returncode, -signal.SIGTERM)
        self.assertFalse((self.data / "dev-store.json").exists())

    def test_unreadable_creation_time_cleans_up_the_new_child_without_publishing(self):
        with mock.patch.object(self.host, "process_creation_time", side_effect=PermissionError("denied")):
            self.assertNotEqual(self.main()[0], 0)
        self.assertEqual(self.host.processes[0].returncode, -signal.SIGTERM)
        self.assertFalse((self.data / "dev-store.json").exists())
        self.assertEqual(self.host.published, [])

    def test_failed_process_record_write_cleans_up_the_new_child_without_publishing(self):
        with mock.patch.object(dev_store, "write_state", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                self.main()
        self.assertEqual(self.host.processes[0].returncode, -signal.SIGTERM)
        self.assertFalse((self.data / "dev-store.json").exists())
        self.assertEqual(self.host.published, [])


class ProcessCreationTimeTests(unittest.TestCase):
    def windows_kernel(self):
        kernel = mock.Mock()
        handle = 0x123456789
        created = (123 << 32) | 456
        kernel.OpenProcess.return_value = handle
        kernel.TerminateProcess.return_value = 1
        kernel.CloseHandle.return_value = 1

        def times(opened, creation, *_):
            self.assertEqual(opened, handle)
            value = ctypes.cast(creation, ctypes.POINTER(wintypes.FILETIME)).contents
            value.dwHighDateTime, value.dwLowDateTime = 123, 456
            return 1

        kernel.GetProcessTimes.side_effect = times
        return kernel, handle, created

    def test_windows_terminates_the_same_open_handle_that_supplied_the_matching_identity(self):
        kernel, handle, created = self.windows_kernel()
        with mock.patch.object(sys, "platform", "win32"), \
                mock.patch.object(ctypes, "WinDLL", return_value=kernel, create=True), \
                mock.patch.object(os, "kill") as kill:
            self.assertEqual(dev_store.process_creation_time(4242, terminate_if=created), created)
        kernel.OpenProcess.assert_called_once_with(0x1001, False, 4242)
        self.assertIs(kernel.OpenProcess.restype, wintypes.HANDLE)
        kernel.TerminateProcess.assert_called_once_with(handle, 1)
        kernel.CloseHandle.assert_called_once_with(handle)
        calls = [call[0] for call in kernel.mock_calls]
        self.assertLess(calls.index("GetProcessTimes"), calls.index("TerminateProcess"))
        self.assertLess(calls.index("TerminateProcess"), calls.index("CloseHandle"))
        kill.assert_not_called()

    def test_windows_pid_reuse_closes_the_handle_without_terminating(self):
        kernel, handle, created = self.windows_kernel()
        with mock.patch.object(sys, "platform", "win32"), \
                mock.patch.object(ctypes, "WinDLL", return_value=kernel, create=True):
            self.assertEqual(dev_store.process_creation_time(4242, terminate_if=created - 1), created)
        kernel.TerminateProcess.assert_not_called()
        kernel.CloseHandle.assert_called_once_with(handle)

    def test_windows_read_requests_only_query_access_and_never_terminates(self):
        kernel, handle, created = self.windows_kernel()
        with mock.patch.object(sys, "platform", "win32"), \
                mock.patch.object(ctypes, "WinDLL", return_value=kernel, create=True):
            self.assertEqual(dev_store.process_creation_time(4242), created)
        kernel.OpenProcess.assert_called_once_with(0x1000, False, 4242)
        kernel.TerminateProcess.assert_not_called()
        kernel.CloseHandle.assert_called_once_with(handle)

    def test_windows_unreadable_creation_time_closes_the_handle_without_terminating(self):
        kernel, handle, _ = self.windows_kernel()
        kernel.GetProcessTimes.side_effect = None
        kernel.GetProcessTimes.return_value = 0
        with mock.patch.object(sys, "platform", "win32"), \
                mock.patch.object(ctypes, "WinDLL", return_value=kernel, create=True), \
                mock.patch.object(ctypes, "get_last_error", return_value=5, create=True), \
                mock.patch.object(ctypes, "WinError", return_value=PermissionError("denied"), create=True):
            with self.assertRaises(PermissionError):
                dev_store.process_creation_time(4242, terminate_if=123)
        kernel.TerminateProcess.assert_not_called()
        kernel.CloseHandle.assert_called_once_with(handle)

    def test_proc_starttime_is_field_22_after_a_command_containing_spaces_and_parentheses(self):
        tail = ["S"] + [str(field) for field in range(4, 23)]
        tail[19] = "12345678"
        stat = ("4242 (command (with spaces)) " + " ".join(tail)).encode()
        with mock.patch.object(sys, "platform", "linux"), \
                mock.patch.object(Path, "read_bytes", return_value=stat) as read, \
                mock.patch.object(os, "kill") as kill:
            self.assertEqual(dev_store.process_creation_time(4242), 12345678)
            self.assertEqual(dev_store.process_creation_time(4242, terminate_if=1), 12345678)
            kill.assert_not_called()
            self.assertEqual(dev_store.process_creation_time(4242, terminate_if=12345678), 12345678)
            kill.assert_called_once_with(4242, signal.SIGTERM)
        self.assertEqual(read.call_count, 3)

    # Round 4: QA's carried notes (task 1750 findings 1 and 2).

    def proc_stat(self, name=b"command"):
        tail = [b"S"] + [str(field).encode() for field in range(4, 23)]
        tail[19] = b"12345678"
        return b"4242 (" + name + b") " + b" ".join(tail)

    def test_proc_stat_with_a_name_that_is_not_utf8_is_read_not_crashed_on(self):
        with mock.patch.object(sys, "platform", "linux"), \
                mock.patch.object(Path, "read_bytes", return_value=self.proc_stat(b"na\xff\xfeme")):
            self.assertEqual(dev_store.process_creation_time(4242), 12345678)

    def test_proc_stat_without_a_start_time_is_an_unreadable_identity(self):
        for stat in (b"4242 (cut", b"4242 (command) S 1 2", b"4242 (command) " + b"x " * 30):
            with self.subTest(stat=stat), mock.patch.object(sys, "platform", "linux"), \
                    mock.patch.object(Path, "read_bytes", return_value=stat), mock.patch.object(os, "kill") as kill:
                with self.assertRaises(OSError) as raised:
                    dev_store.process_creation_time(4242, terminate_if=12345678)
                self.assertNotIsInstance(raised.exception, dev_store.StopFailed)
                kill.assert_not_called()

    def test_linux_matching_process_that_cannot_be_signalled_is_a_failed_stop(self):
        with mock.patch.object(sys, "platform", "linux"), \
                mock.patch.object(Path, "read_bytes", return_value=self.proc_stat()), \
                mock.patch.object(os, "kill", side_effect=PermissionError("denied")):
            with self.assertRaises(dev_store.StopFailed):
                dev_store.process_creation_time(4242, terminate_if=12345678)

    def test_windows_matching_process_that_cannot_be_terminated_is_a_failed_stop(self):
        kernel, handle, created = self.windows_kernel()
        kernel.TerminateProcess.return_value = 0
        with mock.patch.object(sys, "platform", "win32"), \
                mock.patch.object(ctypes, "WinDLL", return_value=kernel, create=True), \
                mock.patch.object(ctypes, "get_last_error", return_value=5, create=True), \
                mock.patch.object(ctypes, "WinError", return_value=PermissionError("denied"), create=True):
            with self.assertRaises(dev_store.StopFailed):
                dev_store.process_creation_time(4242, terminate_if=created)
        kernel.CloseHandle.assert_called_once_with(handle)

    @unittest.skipUnless(sys.platform == "win32", "Windows creation-time API")
    def test_windows_can_read_its_own_creation_time_without_signalling(self):
        first = dev_store.process_creation_time(os.getpid())
        self.assertIs(type(first), int)
        self.assertGreater(first, 0)
        self.assertEqual(dev_store.process_creation_time(os.getpid()), first)


class AppImageReplyTests(unittest.TestCase):
    def test_accepts_the_recorded_positional_app_image_envelope(self):
        # The lead's recorded envelope was [0, [0, 0, "{\"built_against\":…"]].
        # IMAGE keeps that envelope, with a complete minimal image string in place of the omitted contents.
        with mock.patch.object(dev_store, "request", return_value=(200, IMAGE, {})) as request, \
                mock.patch.object(time, "monotonic", side_effect=[0, dev_store.IMAGE_SECONDS + 1]), \
                mock.patch.object(time, "sleep"):
            dev_store.wait_for_image(SERVER, "capsuleer-dev")
        request.assert_called_once_with(SERVER, "/v1/database/capsuleer-dev/call/app_image", [])

    def test_positional_none_waits_until_a_positional_image_arrives(self):
        with mock.patch.object(dev_store, "request", side_effect=[(200, "[1, []]", {}), (200, IMAGE, {})]) as request, \
                mock.patch.object(time, "monotonic", return_value=0), \
                mock.patch.object(time, "sleep") as sleep:
            dev_store.wait_for_image(SERVER, "capsuleer-dev")
        self.assertEqual(request.call_count, 2)
        sleep.assert_called_once_with(1)

    def test_accepts_the_u64_revision_boundary_and_unicode_image_text(self):
        body = json.dumps([0, [0, 2 ** 64 - 1, '{"title":"CAS — café"}']], ensure_ascii=False)
        with mock.patch.object(dev_store, "request", return_value=(200, body, {})), \
                mock.patch.object(time, "sleep", side_effect=AssertionError("image was not recognised")):
            dev_store.wait_for_image(SERVER, "capsuleer-dev")

    def test_malformed_replies_are_refused_without_retrying_or_echoing_the_body(self):
        invalid = [
            None, {}, {"some": {"singleton": 0, "revision": 0, "image": "private-body-placeholder"}}, {"none": []},
            [], [0], [0, [0, 0, "image"], "extra"], [2, []], [False, [0, 0, "image"]], [0.0, [0, 0, "image"]],
            [True, []], [1.0, []], [1, None], [1, [0]],
            [0, {"singleton": 0, "revision": 0, "image": "image"}], [0, None], [0, []], [0, [0, "image"]],
            [0, [0, 0, "image", "extra"]], [0, [False, 0, "image"]], [0, [0.0, 0, "image"]], [0, [1, 0, "image"]],
            [0, [0, -1, "image"]], [0, [0, 1.5, "image"]], [0, [0, True, "image"]], [0, [0, 2 ** 64, "image"]],
            [0, [0, "0", "image"]], [0, [0, 0, None]], [0, [0, 0, {}]], [0, [0, 0, ["image"]]],
        ]
        for body in [json.dumps(value) for value in invalid] + ["not JSON: private-body-placeholder"]:
            with self.subTest(body=body), \
                    mock.patch.object(dev_store, "request", return_value=(200, body, {})) as request, \
                    mock.patch.object(time, "monotonic", return_value=0), \
                    mock.patch.object(time, "sleep", side_effect=AssertionError("malformed reply was retried")):
                with self.assertRaises(dev_store.Refused) as refused:
                    dev_store.wait_for_image(SERVER, "capsuleer-dev")
                self.assertIn("app_image", str(refused.exception))
                self.assertNotIn("private-body-placeholder", str(refused.exception))
                request.assert_called_once()


if __name__ == "__main__":
    unittest.main()
