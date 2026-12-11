# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010 TST-0008
"""scripts/dev_store.py starts a local Convex store, deploys and loads CAS into it, and prints the app address (#1678,
#563).

The live run is checked by hand (the handover of #563 records it). These tests drive the script against a fake host:
`subprocess.Popen` (the backend), `subprocess.run` (cargo, the backend's keygen and the Convex CLI), `os.kill` and
`dev_store.request` are replaced. `request(server, route, body=None, *, key=None)` is the script's one HTTP call: it
returns the status and body, and raises URLError when nothing answers, so the check that a backend already answers on
the port goes through it too. The fake answers Convex's HTTP API as the real backend does: `/version`, and POST
`/api/query` or `/api/mutation` with `{"path": "store:<name>", "args": [{...}], "format": "json"}`, replying
`{"status": "success", "value"}` with every number spelled as a float, or HTTP 560 `{"status": "error", "errorMessage",
"errorData"}` when the function threw.

The interface the tests fix:
- `main(argv) -> int`, options `--blank`, `--port`, `--db` (default capsuleer-dev, or capsuleer-blank with --blank),
  `--profile` (default owner), `--data-dir` (default `DATA_DIR`, temp/dev-store/ at the root, or temp/dev-store-blank/
  with --blank), `--backend`, `--reset` and `--stop`;
- `world_documents(root, world="cas")`, the [name, text] pairs a world loads, named by their path from the root;
- `load_plan(documents, max_bytes=LOAD_BYTES)`, the {batch, finish} load_world_batch arguments;
- `app_address(port, db, profile)`;
- `HIDDEN`, `BACKEND`, `KNOBS`, `CONVEX_CLI`, `APP_DIR` and `WASM`.
"""
import ast
import contextlib
import ctypes
from ctypes import wintypes
import hashlib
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
from types import SimpleNamespace
import unittest
from unittest import mock
from urllib.error import URLError
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import dev_store  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/dev_store.py"
STORE = ROOT / "crates/capsule-store"
PORT = 3299
SERVER = f"http://127.0.0.1:{PORT}"
# Test placeholder for the admin key the backend's keygen derives; never put a real key here.
ADMIN_KEY = "capsuleer-dev|not-a-real-admin-key"  # pragma: allowlist secret
NAMES = ("capsuleer-dev", "capsuleer-dev-2", "someone-else")
APP = "http://127.0.0.1:5173/"
IMAGE = {"singleton": 0, "revision": 0, "image": '{"built_against":{}}'}


def inside(path, folder):
    return Path(path).resolve().is_relative_to(Path(folder).resolve())


def option(argv, flag):
    for i, arg in enumerate(argv):
        if arg == flag and i + 1 < len(argv):
            return argv[i + 1]
        if arg.startswith(flag + "="):
            return arg.split("=", 1)[1]
    return None


def floats(value):
    """A value as Convex's JSON spells it: every number a float."""
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, list):
        return [floats(v) for v in value]
    return {k: floats(v) for k, v in value.items()}


def embedded_baseline(root):
    """The store's embedded baseline (what every world holds), in the order crates/capsule-store/build.rs embeds it."""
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


def json_in(folder):
    return sorted(folder.glob("*.json"), key=lambda p: p.name)


def expected_documents(root=ROOT):
    """CAS's world: the baseline, then the schema examples, then the CAS frame, each folder sorted by name."""
    paths = embedded_baseline(root) + json_in(root / "capsuleer-schemas/examples/valid") + json_in(root / "packages/cas/frame")
    return [(p.relative_to(root).as_posix(), p.read_text(encoding="utf-8")) for p in paths]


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
    """The Convex backend on 127.0.0.1:3299 serving one store (each its own data), the cargo build, the backend's keygen
    and the Convex CLI's deploy."""

    def __init__(self, root, up=False, databases=()):
        self.root, self.up = root, up
        # The store each name's data holds, kept across backend restarts as its data folder is.
        self.databases = {name: {"loaded": True, "batches": [], "calls": []} for name in databases}
        self.serving = databases[0] if up and databases else None  # the store the answering backend serves
        self.children, self.requests, self.events, self.kills, self.deploys = [], [], [], [], []
        self.started, self.next_pid = [], 4242
        self.creation_times = {}
        self.processes = []
        self.image_after, self.image_calls = 1, 0  # app_image answers with the image from this call on; None: never
        self.image_value = IMAGE
        self.refuse_load_at = None
        self.deploy_failure = None  # what a failing deploy prints
        self.env = {}  # the deployment's environment variables, kept with its data

    # Convex's HTTP API.
    def request(self, server, route, body=None, *, key=None):
        self.requests.append((server, route, body))
        if not self.up or server.rstrip("/") != SERVER:
            raise URLError(ConnectionRefusedError(111, "Connection refused"))
        if route == "/version":
            return 200, "unknown"
        if route == "/api/update_environment_variables":
            if key != ADMIN_KEY:
                return 401, "BadAdminKey"
            for change in body["changes"]:
                self.env[change["name"]] = change["value"]
            return 200, ""
        matched = re.fullmatch(r"/api/(query|mutation)", route)
        if not matched or not isinstance(body, dict) or body.get("format") != "json":
            raise AssertionError(f"Unexpected request {route} {body!r}")
        name, (args,) = body["path"].removeprefix("store:"), body["args"]
        outcome = self.call(matched[1], name, args, key)
        if isinstance(outcome, tuple):
            return outcome
        if isinstance(outcome, Exception):
            data = str(outcome)
            return 560, json.dumps({"status": "error", "errorMessage": f"Uncaught ConvexError: {data}", "errorData": data})
        return 200, json.dumps({"status": "success", "value": floats(outcome), "logLines": []})

    def call(self, kind, name, args, key):
        """A store function's value, an Exception for one that threw, or a raw (status, body) reply."""
        database = self.databases.get(self.serving)
        if database is None:
            raise AssertionError("no store is served")
        if name in ("kick_jobs", "owner_tables"):
            # Internal functions answer only the admin key: without it Convex finds no such public function.
            if key != ADMIN_KEY:
                return Exception(f"Could not find public function for 'store:{name}'.")
            database["calls"].append(name)
            if name == "kick_jobs":
                return False
        else:
            # Every other function takes the access key set on the deployment (store.ts unlock).
            args = dict(args)
            if not self.env.get("CAS_STORE_KEY") or args.pop("key", None) != self.env["CAS_STORE_KEY"]:
                return Exception("This store answers CAS's own app only, and the call's access key is missing or wrong")
        if name == "load_world_batch":
            database["batches"].append(dict(args))
            self.events.append("load")
            if self.refuse_load_at == len(database["batches"]) - 1:
                return Exception("load batch refused: R_TEST packages/cas/frame/app.json")
            database["loaded"] = database["loaded"] or bool(args["finish"])
            return None
        if name == "apply_change_set":
            # An accepted change set moves the world on a revision, and the image the store emits after it.
            database["revision"] = database.get("revision", 0) + 1
        if name == "app_image":
            self.image_calls += 1
            if database["loaded"] and self.image_after is not None and self.image_calls >= self.image_after:
                self.events.append("image")
                value = self.image_value
                if isinstance(value, dict) and type(value.get("revision")) is int:
                    value = dict(value, revision=max(value["revision"], database.get("revision", 0)))
                return value
            return None
        if name not in ("kick_jobs", "owner_tables"):
            database["calls"].append(name)
        return None

    def popen(self, args, **kwargs):
        argv = [str(a) for a in args] if not isinstance(args, str) else [args]
        self.children.append(("popen", argv, kwargs))
        self.events.append("start")
        pid, self.next_pid = self.next_pid, self.next_pid + 101
        self.started.append(pid)
        self.creation_times[pid] = pid * 1000
        self.up = True
        # The backend keeps its rows in the SQLite file it is given, and serves the store whose instance it runs.
        self.serving = option(argv, "--instance-name")
        Path(argv[1]).touch()
        self.databases.setdefault(self.serving, {"loaded": False, "batches": [], "calls": []})
        child = FakeProcess(pid)
        self.processes.append(child)
        return child

    def run(self, args, **kwargs):
        argv = [str(a) for a in args] if not isinstance(args, str) else [args]
        self.children.append(("run", argv, kwargs))
        program = Path(argv[0]).name.lower()
        textual = kwargs.get("text") or kwargs.get("encoding") or kwargs.get("universal_newlines")
        output = "" if textual else b""
        if program.startswith("cargo"):
            self.events.append("build")
        elif len(argv) > 1 and argv[1] == "keygen":
            self.events.append("keygen")
            return subprocess.CompletedProcess(args, 0, stdout=ADMIN_KEY + "\n", stderr="")
        elif "deploy" in argv:
            self.events.append("deploy")
            self.deploys.append((argv, kwargs))
            if self.deploy_failure is not None:
                sink = kwargs.get("stdout")
                sink.write(self.deploy_failure.encode("utf-8"))
                sink.flush()
                return subprocess.CompletedProcess(args, 1, stdout=output, stderr=output)
            self.deployed()
        return subprocess.CompletedProcess(args, 0, stdout=output, stderr=output)

    def deployed(self):
        """The store now runs this checkout's functions."""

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
        self.backend = self.tmp / "bin/convex-local-backend.exe"
        self.convex_cli = self.tmp / "bin/convex-main.js"
        self.wasm = self.tmp / "bin/capsule_store.wasm"
        for path in (self.backend, self.convex_cli, self.wasm):
            path.write_bytes(b"")
        self.host = FakeHost(self.tmp)
        self.outputs = []

    def main(self, *argv, base=True, clock=False):
        """Run the script against the fake host; returns its exit code and what it printed (stdout, stderr)."""
        host = self.host
        args = ["--port", str(PORT), "--data-dir", str(self.data), "--backend", str(self.backend)] if base else []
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
            stack.enter_context(mock.patch.object(dev_store, "CONVEX_CLI", self.convex_cli))
            stack.enter_context(mock.patch.object(shutil, "which", lambda name: f"/usr/bin/{name}"))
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
        """Forget the previous run's records but keep the host's stores and whether it's running."""
        host = self.host
        host.children, host.requests, host.events, host.kills, host.deploys = [], [], [], [], []
        for database in host.databases.values():
            database["batches"], database["calls"] = [], []

    def address(self, db="capsuleer-dev", profile="owner"):
        return f"{APP}?store={SERVER}&db={db}&profile={profile}"

    def assert_printed(self, out, db="capsuleer-dev", profile="owner"):
        self.assertIn(self.address(db, profile), out.splitlines())

    def expected_plan(self):
        return list(dev_store.load_plan(expected_documents()))

    def state(self):
        return json.loads((self.data / "dev-store.json").read_text(encoding="utf-8"))

    def starts(self):
        return [argv for kind, argv, _ in self.host.children if kind == "popen"]

    def store_file(self, db="capsuleer-dev"):
        return self.data / db / "db.sqlite3"

    # Done when 1: the CAS document set and its load planning.

    def test_documents_are_the_embedded_baseline_then_every_cas_frame_file_in_sorted_order(self):
        documents = dev_store.world_documents(ROOT)
        expected = expected_documents()
        self.assertEqual([name for name, _ in documents], [name for name, _ in expected])
        self.assertTrue(any(name.startswith("packages/cas/frame/") for name, _ in documents))
        for (name, text), (_, wanted) in zip(documents, expected):
            self.assertEqual(json.loads(text), json.loads(wanted), name)

    def test_blank_world_loads_the_baseline_then_puts_its_seed_in_one_logged_change_set(self):
        """Issue 687: the seed comes in as a change set, so the log holds what an undo of its first change puts back."""
        names = [name for name, _ in dev_store.world_documents(ROOT, "blank")]
        baseline = [p.relative_to(ROOT).as_posix() for p in embedded_baseline(ROOT)]
        self.assertEqual(names, baseline)
        self.assertIn("capsuleer-schemas/catalogue/core.json", names)
        change = dev_store.seed_change(dev_store.WORLDS["blank"][2])
        docs = [json.loads(p.read_text(encoding="utf-8")) for p in json_in(ROOT / "packages/blank")]
        self.assertEqual(change["put"], [{"capsule": d, "replaces_revision": None} for d in docs if d["schema"] == "capsuleer/capsule@1"])
        self.assertEqual([e["capsule"]["id"] for e in change["put"]], ["blank.app", "blank.first"])
        text = json.loads((ROOT / "packages/blank/text.en-GB.json").read_text(encoding="utf-8"))["entries"]
        self.assertEqual(change["text"], {"en-GB": text})
        self.assertEqual((change["base_world_revision"], change["delete"], change["made_by"]), (0, [], {"kind": "system", "id": "dev-store"}))

    def test_an_app_is_a_world_of_its_own_once_its_folder_holds_an_export(self):
        """REQ-0009: an app in packages/apps/<name>/ starts with --world <name> as a seed world from the blank world's
        app root, in a store of its own on its own ports, which no other world or app shares."""
        ports = [port for pair in dev_store.APPS.values() for port in pair]
        self.assertEqual(len(ports), len(set(ports)))
        self.assertFalse(set(ports) & {port for world in ("cas", "demo") for pair in [dev_store.WORLD_PORTS[world]] for port in
                                       (pair[0], pair[0] + 1, pair[1])})
        self.assertTrue(all(store + 1 not in ports for store, _ in dev_store.APPS.values()))
        for name, pair in dev_store.APPS.items():
            built = (ROOT / dev_store.APPS_DIR / name).is_dir()
            self.assertEqual(name in dev_store.WORLDS, built, name)
            if built:
                self.assertEqual((dev_store.WORLDS[name], dev_store.APP_ROOTS[name], dev_store.WORLD_PORTS[name]),
                                 (((), None, f"packages/apps/{name}/"), "blank.app", pair))

    def test_every_world_takes_the_agent_package_in_as_a_seed_set_of_its_own_with_the_agent_in_its_app_root(self):
        """REQ-0007: packages/agent comes into each world after its own contents, the Agent group in the contents host of
        that world's app root and every other capsule where the package homes it, with the package's text."""
        self.assertEqual(sorted(dev_store.APP_ROOTS), sorted(dev_store.WORLDS))
        docs = [json.loads(p.read_text(encoding="utf-8")) for p in json_in(ROOT / dev_store.AGENT)]
        capsules = [d for d in docs if d["schema"] == "capsuleer/capsule@1"]
        self.assertEqual([d["id"] for d in capsules if "home" not in d], [dev_store.AGENT_ROOT])
        (text,) = [d for d in docs if d["schema"] == "capsuleer/text@1"]
        for world, app, base in (("cas", "cas.app", 0), ("blank", "blank.app", 1), ("demo", "blank.app", 1)):
            change = dev_store.agent_seed(world, base)
            homes = {c["id"]: {"capsule": app, "host": "contents"} for c in capsules if "home" not in c}
            self.assertEqual(change["put"], [{"capsule": dict(c, **({"home": homes[c["id"]]} if c["id"] in homes else {})),
                                              "replaces_revision": None} for c in capsules], world)
            self.assertEqual((change["base_world_revision"], change["text"], change["made_by"]),
                             (base, {"en-GB": text["entries"]}, {"kind": "system", "id": "dev-store"}), world)
        # The package's own files are left as they are: only the set gives the Agent its home.
        self.assertNotIn("home", json.loads((ROOT / dev_store.AGENT / "agent.claude.json").read_text(encoding="utf-8")))

    def test_every_world_takes_the_platform_package_in_as_a_seed_set_of_its_own_at_its_top_level(self):
        """REQ-0010 step 4 (ARC-0007 point 1): packages/platform's one capsule, platform.settings, comes in with no home
        (beside the apps), kept off every page, with its text, made by dev-store; it is due only while the world lacks it."""
        docs = [json.loads(p.read_text(encoding="utf-8")) for p in json_in(ROOT / dev_store.PLATFORM_PACKAGE)]
        (capsule,) = [d for d in docs if d["schema"] == "capsuleer/capsule@1"]
        (text,) = [d for d in docs if d["schema"] == "capsuleer/text@1"]
        self.assertEqual((capsule["id"], capsule["type"], capsule["owner"], capsule["values"], "home" in capsule),
                         ("platform.settings", {"id": "group", "version": 1}, {"kind": "system", "id": "capsuleer"},
                          {"placement.shown": False}, False))
        change = dev_store.platform_seed(3)
        self.assertEqual((change["put"], change["text"], change["base_world_revision"], change["made_by"]),
                         ([{"capsule": capsule, "replaces_revision": None}], {"en-GB": text["entries"]}, 3,
                          {"kind": "system", "id": "dev-store"}))
        self.assertTrue(dev_store.platform_due({"capsule": [{"id": "blank.app"}]}))
        self.assertFalse(dev_store.platform_due({"capsule": [{"id": "blank.app"}, {"id": "platform.settings"}]}))

    def test_an_exported_list_op_pins_the_revision_its_exported_program_is_written_at(self):
        """FAIL-0119: a list op pins the revision of the program it runs per item. The export writes every capsule at
        revision 1, so a pin to an exported program is put back to 1, or a seeded store refuses it as a future revision
        (R_COMPONENT_REVISION); a pin to a program the export leaves out (the Agent's) is kept."""
        def capsule(id, revision, home="blank.app", op=None):
            body = {"schema": "capsuleer/capsule@1", "id": id, "type": {"id": "program", "version": 1}, "revision": revision,
                    "home": {"capsule": home, "host": "logic"}}
            return dict(body, logic={"op": op}) if op else body
        filter_op = lambda component, revision: {"name": "filter", "component": component, "revision": revision}
        bodies = [capsule("blank.app", 3), capsule("blank.last-week", 9), capsule("blank.stats", 4),
                  capsule("blank.stats.week", 2, home="blank.stats", op=filter_op("blank.last-week", 9)),
                  capsule("blank.stats.mine", 2, home="blank.stats", op=filter_op("agent.claude.keep", 5)),
                  capsule("agent.claude", 1), capsule("agent.claude.keep", 5, home="agent.claude")]
        rows = {"document": [{"ordinal": 1, "name": "agent.create@2.put[0].capsule", "template": "{}", "active": True},
                             {"ordinal": 2, "name": "packages/agent/seed@1.put[0].capsule", "template": "{}", "active": True}],
                "capsule": [{"id": b["id"], "document": 2 if b["id"] == "agent.claude" else 1, "body": json.dumps(b)} for b in bodies],
                "text_entry": [], "world": [{"revision": 9}], "setting_value": []}
        files = dev_store.world_package(rows, [])
        self.assertEqual(files["blank.stats.week.json"]["logic"]["op"], filter_op("blank.last-week", 1))
        self.assertEqual(files["blank.stats.mine.json"]["logic"]["op"], filter_op("agent.claude.keep", 5))
        self.assertNotIn("agent.claude.keep.json", files)

    def test_a_world_exports_what_was_built_in_it_as_a_seed_that_puts_it_back(self):
        """What an agent built in a running world (its capsules, text and themes, not what the world loads) is written as
        a seed folder, and seeding a new world from that folder puts the same capsules, text and themes in again. Text
        no exported capsule or theme names (a deleted capsule's) stays out, and so does a theme CAS ships, which a refresh
        brings in and a seed can't put once CAS ships a newer version of it."""
        capsule = lambda id, revision, **more: {"schema": "capsuleer/capsule@1", "id": id, "type": {"id": "text", "version": 1},
                                                "revision": revision, **more}
        theme = lambda version, accent: {"schema": "capsuleer/theme@1", "id": "fern", "version": version, "label_key": "theme.fern",
                                         "tokens": {"accent": {"kind": "colour", "value": accent}}}
        shipped = json.loads((ROOT / "capsuleer-schemas/themes/light.json").read_text(encoding="utf-8"))
        rows = {
            "document": [
                {"ordinal": 1, "name": "capsuleer-schemas/catalogue/core.json", "template": "{}", "active": True},
                {"ordinal": 2, "name": "capsuleer-schemas/themes/light.json", "template": json.dumps(shipped), "active": True},
                {"ordinal": 3, "name": "packages/blank/seed@1.put[0].capsule", "template": "{}", "active": True},
                {"ordinal": 4, "name": "agent.create@2.put[0].capsule", "template": "{}", "active": True},
                {"ordinal": 5, "name": "agent.add_theme@3.themes[0].theme", "template": json.dumps(theme(1, "#111111")), "active": True},
                {"ordinal": 6, "name": "agent.add_theme@4.themes[0].theme", "template": json.dumps(theme(2, "#2c6a4c")), "active": True},
                {"ordinal": 7, "name": "agent.add_theme@4.text.en-GB", "template": "{}", "active": True},
                # A shipped theme a catalogue refresh brought in after the world was made: it ships with CAS, so it stays out.
                {"ordinal": 8, "name": "capsuleer-schemas/catalogue/refresh@5.themes[0].theme", "template": json.dumps(shipped), "active": True}],
            "capsule": [
                {"id": "base.thing", "document": 1, "body": json.dumps(capsule("base.thing", 1))},
                {"id": "blank.first", "document": 3, "body": json.dumps(capsule("blank.first", 4, text={"title_key": "blank.first.title"}))},
                {"id": "blank.app", "document": 4, "body": json.dumps(capsule("blank.app", 2))},
                # REQ-0007: the Agent and what is in it come into every world from packages/agent, so they stay out, a
                # skill the agent changed and a tool it added included.
                {"id": "agent.claude", "document": 9, "body": json.dumps(capsule("agent.claude", 1, home={"capsule": "blank.app", "host": "contents"}))},
                {"id": "agent.claude.skills", "document": 9, "body": json.dumps(capsule("agent.claude.skills", 1, home={"capsule": "agent.claude", "host": "members"}))},
                {"id": "agent.claude.skills.build", "document": 4, "body": json.dumps(capsule("agent.claude.skills.build", 2,
                 text={"title_key": "agent.claude.skills.build.title"}, home={"capsule": "agent.claude.skills", "host": "members"}))},
                {"id": "agent.mine", "document": 4, "body": json.dumps(capsule("agent.mine", 1, home={"capsule": "agent.claude.skills", "host": "members"}))}],
            "text_entry": [
                {"locale": "en-GB", "key": "cas.word", "value": "Word", "document": 1},
                {"locale": "en-GB", "key": "blank.first.title", "value": "Good morning", "document": 3},
                {"locale": "en-GB", "key": "theme.fern", "value": "Fern", "document": 7},
                {"locale": "en-GB", "key": "blank.gone.title", "value": "A deleted capsule's title", "document": 4},
                {"locale": "en-GB", "key": "agent.claude.skills.build.title", "value": "Building", "document": 4}],
            "world": [{"revision": 4}], "setting_value": []}
        rows["document"].append({"ordinal": 9, "name": "packages/agent/seed@2.put[0].capsule", "template": "{}", "active": True})
        files = dev_store.world_package(rows, ["capsuleer-schemas/catalogue/core.json", "capsuleer-schemas/themes/light.json"])
        self.assertEqual(sorted(files), ["blank.app.json", "blank.first.json", "text.en-GB.json", "theme.fern.json"])
        self.assertEqual(files["blank.first.json"], capsule("blank.first", 1, text={"title_key": "blank.first.title"}))
        self.assertEqual(files["text.en-GB.json"]["entries"], {"blank.first.title": "Good morning", "theme.fern": "Fern"})
        self.assertEqual(files["theme.fern.json"], theme(2, "#2c6a4c"))
        seed = self.tmp / "packages/fern"
        seed.mkdir(parents=True)
        for name, doc in files.items():
            (seed / name).write_text(json.dumps(doc), encoding="utf-8")
        change = dev_store.seed_change("packages/fern/", root=self.tmp)
        self.assertEqual([entry["capsule"] for entry in change["put"]], [files["blank.app.json"], files["blank.first.json"]])
        self.assertEqual((change["text"], change["themes"]), ({"en-GB": files["text.en-GB.json"]["entries"]}, [theme(2, "#2c6a4c")]))

    def test_a_world_other_than_cas_gets_a_store_and_data_folder_of_its_own_and_the_demo_its_own_ports(self):
        for argv, world, db, folder, port in ((["--world", "demo"], "demo", "capsuleer-demo", "dev-store-demo", 3499),
                                              (["--blank"], "blank", "capsuleer-blank", "dev-store-blank", 3299),
                                              ([], "cas", "capsuleer-dev", "dev-store", 3299)):
            args = dev_store.parse_args(argv)
            self.assertEqual((args.world, args.db, args.data_dir.name, args.blank, args.port), (world, db, folder, world == "blank", port), argv)
        self.assertEqual(dev_store.parse_args(["--world", "demo", "--port", "4000"]).port, 4000)
        self.assertEqual(dev_store.world_app_address(dev_store.parse_args(["--world", "demo"])),
                         "http://127.0.0.1:5373/?store=http://127.0.0.1:3499&db=capsuleer-demo&profile=owner")
        with self.assertRaises(SystemExit):
            dev_store.parse_args(["--blank", "--world", "demo"])

    def test_documents_take_only_json_from_the_frame_folder_sorted_by_name(self):
        root = self.tmp / "checkout"
        for path in embedded_baseline(ROOT) + json_in(ROOT / "capsuleer-schemas/examples/valid"):
            copy = root / path.relative_to(ROOT)
            copy.parent.mkdir(parents=True, exist_ok=True)
            copy.write_bytes(path.read_bytes())
        (root / "crates/capsule-store").mkdir(parents=True)
        (root / "crates/capsule-store/build.rs").write_bytes((STORE / "build.rs").read_bytes())
        frame = root / "packages/cas/frame"
        frame.mkdir(parents=True)
        for name in ("b.json", "a.json", "notes.txt"):
            (frame / name).write_text(json.dumps({"name": name}), encoding="utf-8")
        names = [name for name, _ in dev_store.world_documents(root)]
        baseline = [p.relative_to(ROOT).as_posix() for p in embedded_baseline(ROOT)]
        examples = [p.relative_to(ROOT).as_posix() for p in json_in(ROOT / "capsuleer-schemas/examples/valid")]
        self.assertEqual(names, baseline + examples + ["packages/cas/frame/a.json", "packages/cas/frame/b.json"])

    def check_plan(self, plan, limit, documents):
        text, offset = "", 0
        for i, request in enumerate(plan):
            last = i == len(plan) - 1
            self.assertEqual(set(request), {"batch", "finish"})
            self.assertLessEqual(len(json.dumps(request).encode("utf-8")), limit)
            chunk = json.loads(request["batch"])
            self.assertEqual((chunk["sequence"], chunk["total"]), (0, 1))
            self.assertEqual(request["finish"], last)
            if "documents" in chunk:
                self.assertEqual(len(plan), 1)
                text = json.dumps(chunk["documents"])
                break
            self.assertEqual((chunk["offset"], chunk["last"]), (offset, last))
            offset += len(chunk["text"].encode("utf-8"))
            text += chunk["text"]
        self.assertEqual(json.loads(text), [list(d) for d in documents])

    def test_cas_loads_in_one_request_and_a_smaller_limit_chunks_it_keeping_names_and_order(self):
        documents = dev_store.world_documents(ROOT)
        default = list(dev_store.load_plan(documents))
        self.assertEqual(len(default), 1)
        self.check_plan(default, dev_store.LOAD_BYTES, documents)
        small = list(dev_store.load_plan(documents, max_bytes=64 * 1024))
        self.assertGreater(len(small), 1)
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
        for argv in (["--db", "Capsuleer_Dev"], ["--db", "capsuleer dev"], ["--db", "../escape"],
                     ["--profile", "owner&db=x"], ["--profile", "1abc"]):
            with self.subTest(argv=argv):
                code, _, _ = self.main(*argv)
                self.assertNotEqual(code, 0)
        for port in ("0", "65535", "65536", "port"):
            with self.subTest(port=port):
                code, _, _ = self.main("--port", port, "--data-dir", str(self.data), "--backend", str(self.backend),
                                       base=False)
                self.assertNotEqual(code, 0)
        self.assertEqual((self.host.children, self.host.requests), ([], []))

    def test_defaults(self):
        self.assertEqual(dev_store.DATA_DIR, ROOT / "temp" / "dev-store")
        self.assertEqual(dev_store.BACKEND, ROOT / "temp/convex-backend" / dev_store.BACKEND_TAG / dev_store.BACKEND_EXE)
        self.assertEqual(dev_store.WASM, ROOT / "target/wasm32-unknown-unknown/release/capsule_store.wasm")
        self.assertEqual(dev_store.CONVEX_CLI, ROOT / "app/node_modules/convex/bin/main.js")
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assert_printed(out, "capsuleer-dev", "owner")
        self.assertEqual(self.host.serving, "capsuleer-dev")

    # Done when 1: the first run, in order.

    def test_first_run_starts_builds_deploys_loads_waits_and_prints_in_that_order(self):
        code, out, _ = self.main("--db", "capsuleer-dev", "--profile", "lead")
        self.assertEqual(code, 0)
        self.assert_printed(out, "capsuleer-dev", "lead")
        events = self.host.events
        self.assertEqual(sorted(set(events), key=events.index), ["keygen", "start", "build", "deploy", "load", "image", "print"])

        # The backend listens on loopback only, its HTTP actions on the next port, its data in the store's folder.
        ((start, kwargs),) = [(argv, kw) for kind, argv, kw in self.host.children if kind == "popen"]
        folder = self.data / "capsuleer-dev"
        self.assertEqual(start[:2], [str(self.backend), str(folder / "db.sqlite3")])
        self.assertEqual(option(start, "--interface"), "127.0.0.1")
        self.assertEqual((option(start, "--port"), option(start, "--site-proxy-port")), (str(PORT), str(PORT + 1)))
        self.assertEqual(option(start, "--instance-name"), "capsuleer-dev")
        self.assertRegex(option(start, "--instance-secret"), r"^[0-9a-f]{64}$")
        self.assertEqual(Path(option(start, "--local-storage")), folder / "storage")
        self.assertIn("--disable-beacon", start)
        # The limits the CAS world needs (dev_store.KNOBS) reach the backend.
        self.assertTrue(dev_store.KNOBS)
        for name, value in dev_store.KNOBS.items():
            self.assertEqual(kwargs["env"][name], value, name)

        (build, kwargs) = [(argv, kw) for kind, argv, kw in self.host.children if Path(argv[0]).name.startswith("cargo")][0]
        self.assertEqual(build[1], "build")
        for flag in ("--release", "--offline"):
            self.assertIn(flag, build)
        self.assertEqual((option(build, "--target"), option(build, "-p")), ("wasm32-unknown-unknown", "capsule-store"))
        self.assertEqual(kwargs.get("cwd"), ROOT)

        ((deploy, kwargs),) = self.host.deploys
        self.assertEqual(deploy[1:], [str(self.convex_cli), "deploy", "--yes"])
        self.assertEqual(kwargs.get("cwd"), dev_store.APP_DIR)
        self.assertEqual((kwargs["env"]["CONVEX_SELF_HOSTED_URL"], kwargs["env"]["CONVEX_SELF_HOSTED_ADMIN_KEY"]), (SERVER, ADMIN_KEY))

        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assertEqual({server.rstrip("/") for server, _, _ in self.host.requests}, {SERVER})
        # REQ-0007: after the load the world takes packages/agent in as one change set of its own, then (REQ-0010 step 4)
        # packages/platform as another; then the job queue is started again with the admin key, and no other store
        # function is called.
        self.assertEqual(self.host.databases["capsuleer-dev"]["calls"], ["apply_change_set", "apply_change_set", "kick_jobs"])
        self.assertIn(f"Seeded capsuleer-dev with {dev_store.AGENT} at revision 1.", out.splitlines())
        self.assertIn(f"Seeded capsuleer-dev with {dev_store.PLATFORM_PACKAGE} at revision 2.", out.splitlines())

    def test_deploy_runs_without_the_operators_convex_deployment(self):
        with mock.patch.dict(os.environ, {"CONVEX_DEPLOYMENT": "dev:someone-elses", "CONVEX_DEPLOY_KEY": "placeholder"}):
            self.assertEqual(self.main()[0], 0)
        ((_, kwargs),) = self.host.deploys
        self.assertFalse({"CONVEX_DEPLOYMENT", "CONVEX_DEPLOY_KEY"} & set(kwargs["env"]))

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

    def test_malformed_image_on_a_loaded_store_does_not_print_an_address_or_clear_it(self):
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        self.host.image_value = {"some": {"image": "private-body-placeholder"}}
        code, out, err = self.main(clock=True)
        self.assertEqual(code, 1)
        self.assertIn("app_image", err)
        self.assertNotIn(APP, out + err)
        self.assertNotIn("private-body-placeholder", out + err)
        self.assertEqual(self.host.loads("capsuleer-dev"), [])
        self.assertTrue(self.store_file().is_file())
        self.assertTrue(self.state()["databases"]["capsuleer-dev"]["loaded"])

    def test_stops_at_a_refused_load_batch_and_reports_it(self):
        self.host.refuse_load_at = 0
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertEqual(len(self.host.loads("capsuleer-dev")), 1)
        self.assertIn("R_TEST packages/cas/frame/app.json", out + err)
        self.assertNotIn(APP, out + err)

    # Done when 2: a second run, --reset, a new name, and a port it doesn't own.

    def test_second_run_deploys_and_leaves_a_loaded_store_and_its_saved_state_alone(self):
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assert_printed(out)
        self.assertEqual(self.starts(), [])
        self.assertEqual(len(self.host.deploys), 1, "each run deploys this checkout's functions, keeping every row")
        self.assertEqual(self.host.loads("capsuleer-dev"), [])
        self.assertTrue(self.host.databases["capsuleer-dev"]["loaded"])
        self.assertTrue(self.store_file().is_file())

    def test_second_run_after_the_backend_stopped_restarts_it_and_leaves_the_store_alone(self):
        self.assertEqual(self.main()[0], 0)
        (first,) = self.starts()
        self.host.up = False  # the PC restarted; the store's data is kept
        self.fresh()
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assert_printed(out)
        (second,) = self.starts()
        self.assertEqual(second, first, "the same store, secret and limits")
        self.assertEqual(self.host.loads("capsuleer-dev"), [])
        self.assertEqual([e for e in self.host.events if e == "keygen"], [], "the admin key is kept")

    def test_reset_clears_its_own_store_and_loads_it_again_and_deletes_nothing_else(self):
        self.assertEqual(self.main()[0], 0)
        kept = self.data / "someone-else" / "db.sqlite3"
        kept.parent.mkdir(parents=True)
        kept.write_text("another store's data", encoding="utf-8")
        storage = self.data / "capsuleer-dev" / "storage" / "file"
        storage.parent.mkdir(parents=True)
        storage.write_text("stored file", encoding="utf-8")
        secret = (self.data / "capsuleer-dev" / "instance.json").read_text(encoding="utf-8")
        self.host.databases["capsuleer-dev"] = {"loaded": True, "batches": [], "calls": [], "saved": "old settings"}
        (pid,) = self.host.started
        self.fresh()
        # The fake keeps a store's rows with its SQLite file: one removed takes them with it.
        original = self.host.popen

        def popen(args, **kwargs):
            if not Path(str(args[1])).exists():
                self.host.databases.pop(option([str(a) for a in args], "--instance-name"), None)
            return original(args, **kwargs)

        self.host.popen = popen
        code, out, _ = self.main("--reset")
        self.assertEqual(code, 0)
        self.assert_printed(out)
        self.assertIn(pid, self.host.killed(), "the backend stops before its data is cleared")
        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assertNotIn("saved", self.host.databases["capsuleer-dev"])
        self.assertFalse(storage.exists())
        self.assertTrue(kept.is_file())
        self.assertEqual((self.data / "capsuleer-dev" / "instance.json").read_text(encoding="utf-8"), secret)

    def test_its_own_store_left_half_loaded_is_cleared_and_loaded_again(self):
        self.host.refuse_load_at = 0
        self.assertNotEqual(self.main()[0], 0)
        self.assertFalse(self.state()["databases"].get("capsuleer-dev", {}).get("loaded"))
        self.assertTrue(self.store_file().is_file())
        self.host.refuse_load_at = None
        self.fresh()
        code, out, _ = self.main()
        self.assertEqual(code, 0)
        self.assertEqual(len(self.starts()), 1, "the backend restarts over an empty store")
        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assertTrue(self.state()["databases"]["capsuleer-dev"]["loaded"])
        self.assert_printed(out)

    def test_a_store_marked_loaded_without_its_data_is_loaded_again(self):
        # The Fork's record (scripts/dev_store.py before #563) marks the name loaded, but no Convex store holds it.
        self.data.mkdir(parents=True)
        (self.data / "dev-store.json").write_text(json.dumps({
            "standalone": {"pid": 62016, "creation_time": 1, "port": PORT},
            "databases": {"capsuleer-dev": {"identity": "ab" * 32, "loaded": True, "module": "cd" * 32}}}), encoding="utf-8")
        code, out, _ = self.main(clock=True)
        self.assertEqual(code, 0)
        self.assertEqual(self.host.loads("capsuleer-dev"), self.expected_plan())
        self.assert_printed(out)

    def test_every_cli_and_keygen_call_gets_devnull(self):
        self.assertEqual(self.main()[0], 0)
        self.assertEqual(self.main("--reset")[0], 0)
        calls = [(argv, kwargs) for _, argv, kwargs in self.host.children if "deploy" in argv or "keygen" in argv]
        self.assertEqual(sum("deploy" in argv for argv, _ in calls), 2)
        self.assertEqual(sum("keygen" in argv for argv, _ in calls), 1)
        for argv, kwargs in calls:
            self.assertEqual(kwargs.get("stdin"), subprocess.DEVNULL, argv)

    def test_a_failed_deploy_reports_the_cli_output_and_loads_nothing(self):
        self.host.deploy_failure = "✖ Schema validation failed: café\nError: deploy refused\n"
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertEqual(self.host.loads("capsuleer-dev"), [])
        self.assertNotIn(APP, out + err)
        self.assertIn("Schema validation failed: café", out + err)

    def test_a_failed_deploy_on_a_loaded_store_keeps_its_rows_and_still_starts_cas(self):
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        self.host.deploy_failure = "Error: deploy refused\n"
        code, out, err = self.main()
        self.assertEqual(code, 0)
        self.assertIn("CAS refresh unavailable", err)
        self.assertIn("deploy refused", err)
        self.assertEqual(self.host.loads("capsuleer-dev"), [])
        self.assert_printed(out)

    def test_cli_failure_does_not_replay_previous_log_contents(self):
        self.assertEqual(self.main()[0], 0)
        log = self.data / "deploy.log"
        with log.open("ab") as out:
            out.write(b"earlier CLI output\n")
        self.fresh()
        self.host.deploy_failure = "Error: deploy refused\n"
        code, out, err = self.main("--reset")
        self.assertNotEqual(code, 0)
        self.assertIn("Error: deploy refused", out + err)
        self.assertNotIn("earlier CLI output", out + err)

    def test_cli_failure_preserves_utf8_diagnostics_and_replaces_invalid_bytes(self):
        self.host.deploy_failure = "deploy: café — refused\n"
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
        self.assertIn("deploy: café — refused", out + err)
        self.assertIn("�", out + err)
        self.assertNotIn("Traceback", out + err)

    def test_a_new_store_name_stops_the_first_backend_starts_its_own_and_leaves_the_first_alone(self):
        self.assertEqual(self.main()[0], 0)
        (first,) = self.host.started
        self.fresh()
        code, out, _ = self.main("--db", "capsuleer-dev-2")
        self.assertEqual(code, 0)
        self.assert_printed(out, "capsuleer-dev-2")
        self.assertEqual(self.host.killed(), [first])
        (start,) = self.starts()
        self.assertEqual(option(start, "--instance-name"), "capsuleer-dev-2")
        self.assertNotEqual(option(start, "--instance-secret"),
                            json.loads((self.data / "capsuleer-dev/instance.json").read_text(encoding="utf-8"))["secret"])
        self.assertEqual(self.host.loads("capsuleer-dev-2"), self.expected_plan())
        self.assertTrue(self.store_file("capsuleer-dev").is_file())
        self.assertTrue(self.state()["databases"]["capsuleer-dev"]["loaded"])

    def test_refuses_a_port_something_else_answers_on(self):
        self.host = FakeHost(self.tmp, up=True, databases=["someone-else"])
        for argv in ([], ["--reset"]):
            with self.subTest(argv=argv):
                self.fresh()
                code, out, err = self.main(*argv)
                self.assertNotEqual(code, 0)
                self.assertIn(SERVER, out + err)
                self.assertNotIn(APP, out + err)
                self.assertEqual((self.host.deploys, self.host.loads("someone-else")), ([], []))
                self.assertEqual(self.host.databases["someone-else"]["calls"], [])
                self.assertNotIn("start", self.host.events)

    # Done when 3: --stop.

    def test_stop_stops_only_the_backend_it_started(self):
        self.assertEqual(self.main()[0], 0)
        (pid,) = self.host.started
        self.assertEqual(self.state()["backend"]["creation_time"], self.host.creation_times[pid])
        self.fresh()
        code, _, _ = self.main("--stop")
        self.assertEqual(code, 0)
        self.assertEqual(set(self.host.killed()), {pid})
        self.assertEqual({p for p, _ in self.host.kills}, {pid})
        self.assertFalse(self.host.up)
        self.assertEqual((self.host.deploys, self.host.loads("capsuleer-dev")), ([], []))
        self.assertNotIn("start", self.host.events)
        for _, argv, _ in self.host.children:
            self.assertFalse("/IM" in argv or Path(argv[0]).name in ("pkill", "killall"), argv)
        self.assertTrue(self.store_file().is_file(), "a stop keeps the store")
        self.fresh()
        self.main("--stop")  # the record went with it: nothing is left to stop
        self.assertEqual(self.host.killed(), [])

    def test_stop_leaves_a_backend_it_did_not_start_running(self):
        self.host = FakeHost(self.tmp, up=True, databases=["someone-else"])
        self.main()
        self.fresh()
        self.main("--stop")
        self.assertEqual(self.host.killed(), [])
        self.assertTrue(self.host.up)
        self.assertEqual(self.host.children, [])

    # Done when 4: hidden children, logs in the data folder, keys kept there.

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
        self.assertTrue(log and inside(log, self.data), f"the backend's output goes to {start.get('stdout')!r}")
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

    def test_the_secret_and_admin_key_stay_in_the_stores_folder_and_are_never_printed(self):
        self.assertEqual(self.main()[0], 0)
        self.assertEqual(self.main("--db", "capsuleer-dev-2")[0], 0)
        self.assertEqual(self.main("--stop")[0], 0)
        folder = self.data / "capsuleer-dev"
        secret = json.loads((folder / "instance.json").read_text(encoding="utf-8"))["secret"]
        self.assertEqual((folder / "admin_key").read_text(encoding="utf-8").strip(), ADMIN_KEY)
        self.assertEqual(list(self.home.rglob("*")), [])
        # The store's functions are set the access key the app sends, which is not the admin key.
        access = self.host.env["CAS_STORE_KEY"]
        self.assertEqual(access, dev_store.access_key(ADMIN_KEY))
        self.assertNotIn(ADMIN_KEY, access)
        for printed in self.outputs:
            self.assertNotIn(ADMIN_KEY, printed)
            self.assertNotIn(secret, printed)
            self.assertNotIn(access, printed)
        for kind, argv, kwargs in self.host.children:
            # The key reaches the CLI in its environment only; the secret is the backend's own argument.
            self.assertNotIn(ADMIN_KEY, " ".join(argv))
            if kind == "popen":
                self.assertNotIn(ADMIN_KEY, json.dumps(kwargs.get("env", {})))
        for path in self.tmp.rglob("*"):
            if path.is_file() and not path.name.startswith(("instance", "admin_key")):
                self.assertNotIn(ADMIN_KEY.encode(), path.read_bytes(), path)
                self.assertNotIn(secret.encode(), path.read_bytes(), path)
                self.assertNotIn(access.encode(), path.read_bytes(), path)

    def test_the_secret_and_admin_key_are_made_once_per_store(self):
        self.assertEqual(self.main()[0], 0)
        folder = self.data / "capsuleer-dev"
        secret, key = (folder / "instance.json").read_text(encoding="utf-8"), (folder / "admin_key").read_text(encoding="utf-8")
        self.host.up = False
        self.fresh()
        self.assertEqual(self.main()[0], 0)
        self.assertEqual(((folder / "instance.json").read_text(encoding="utf-8"), (folder / "admin_key").read_text(encoding="utf-8")),
                         (secret, key))
        self.assertNotIn("keygen", self.host.events)

    def test_a_failed_keygen_reports_its_exit_alone_and_starts_nothing(self):
        original = self.host.run

        def run(args, **kwargs):
            if "keygen" in [str(a) for a in args]:
                return subprocess.CompletedProcess(args, 2, stdout="partial-key-output", stderr="")
            return original(args, **kwargs)

        self.host.run = run
        code, out, err = self.main()
        self.assertNotEqual(code, 0)
        self.assertIn("keygen failed (exit 2)", err)
        self.assertNotIn("partial-key-output", out + err)
        self.assertEqual(self.starts(), [])
        self.assertFalse((self.data / "capsuleer-dev" / "admin_key").exists())

    # Done when 6: the READMEs say how to run it.

    def test_readmes_say_how_to_run_cas_against_the_local_store(self):
        for readme in (ROOT / "app/README.md", STORE / "README.md"):
            with self.subTest(readme=readme.relative_to(ROOT).as_posix()):
                text = readme.read_text(encoding="utf-8")
                self.assertIn("scripts/dev_store.py", text)
                self.assertIn("--stop", text)
        self.assertIn("--reset", (STORE / "README.md").read_text(encoding="utf-8"))

    # Edges of the ownership record and --stop.

    def test_stop_kills_nothing_when_its_backend_has_exited(self):
        self.assertEqual(self.main()[0], 0)
        self.host.up = False
        self.host.creation_times.clear()  # the process exited; port availability alone is not its identity
        self.fresh()
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.kills, [])
        self.assertIsNone(self.state()["backend"])

    def test_stop_does_not_kill_a_reused_pid_and_a_start_refuses_the_server_answering_there(self):
        self.assertEqual(self.main()[0], 0)
        (pid,) = self.host.started
        self.host.started.remove(pid)  # the original process exited; another server now answers
        self.fresh()
        self.assertNotEqual(self.main()[0], 0)
        self.assertEqual(self.host.deploys, [])
        self.fresh()
        self.main("--stop")
        self.assertEqual(self.host.kills, [])
        self.assertIsNone(self.state()["backend"])
        self.assertEqual(self.host.requests, [])

    def test_stop_kills_a_matching_identity_even_when_the_port_does_not_answer(self):
        self.assertEqual(self.main()[0], 0)
        (pid,) = self.host.started
        self.host.up = False  # the recorded process is still alive but its listener is unresponsive
        self.fresh()
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.killed(), [pid])
        self.assertIsNone(self.state()["backend"])
        self.assertEqual(self.host.requests, [])

    def test_stop_drops_a_record_without_a_creation_time_without_killing(self):
        self.assertEqual(self.main()[0], 0)
        state = self.state()
        del state["backend"]["creation_time"]
        dev_store.write_state(self.data, state)
        self.fresh()
        self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.kills, [])
        self.assertIsNone(self.state()["backend"])

    def test_stop_drops_an_unreadable_identity_without_killing(self):
        self.assertEqual(self.main()[0], 0)
        self.fresh()
        with mock.patch.object(self.host, "process_creation_time", side_effect=PermissionError("denied")):
            self.assertEqual(self.main("--stop")[0], 0)
        self.assertEqual(self.host.kills, [])
        self.assertIsNone(self.state()["backend"])

    def test_stop_keeps_the_record_when_the_matching_backend_cannot_be_stopped(self):
        self.assertEqual(self.main()[0], 0)
        record = self.state()["backend"]
        self.fresh()
        with mock.patch.object(self.host, "process_creation_time", side_effect=dev_store.StopFailed("access denied")):
            code, _, err = self.main("--stop")
        self.assertNotEqual(code, 0)
        self.assertIn("access denied", err)
        self.assertEqual(self.state()["backend"], record)
        self.main("--stop")  # a later try still reaches it
        self.assertEqual(self.host.killed(), [record["pid"]])
        self.assertIsNone(self.state()["backend"])

    def test_second_port_does_not_replace_live_backend_record(self):
        self.assertEqual(self.main()[0], 0)
        record = self.state()["backend"]
        self.fresh()
        code, _, _ = self.main("--port", "3300", clock=True)
        self.assertNotEqual(code, 0)
        self.assertEqual(self.state()["backend"], record)
        self.assertEqual(self.starts(), [])

    def test_failed_start_is_terminated_and_does_not_write_a_process_record(self):
        code, _, _ = self.main("--port", "3300", clock=True)
        self.assertNotEqual(code, 0)
        self.assertEqual(self.host.processes[0].returncode, -signal.SIGTERM)
        self.assertFalse((self.data / "dev-store.json").exists())

    def test_unreadable_creation_time_cleans_up_the_new_child_without_deploying(self):
        with mock.patch.object(self.host, "process_creation_time", side_effect=PermissionError("denied")):
            self.assertNotEqual(self.main()[0], 0)
        self.assertEqual(self.host.processes[0].returncode, -signal.SIGTERM)
        self.assertFalse((self.data / "dev-store.json").exists())
        self.assertEqual(self.host.deploys, [])

    def test_failed_process_record_write_cleans_up_the_new_child_without_deploying(self):
        with mock.patch.object(dev_store, "write_state", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                self.main()
        self.assertEqual(self.host.processes[0].returncode, -signal.SIGTERM)
        self.assertFalse((self.data / "dev-store.json").exists())
        self.assertEqual(self.host.deploys, [])


class BackendDownloadTests(unittest.TestCase):
    """The pinned backend is fetched once into temp/convex-backend/<tag>/, checked against its sha256 before use."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="dev-store-backend-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.exe = self.tmp / "convex-backend" / "tag" / dev_store.BACKEND_EXE
        self.exe.parent.mkdir(parents=True)

    def zipped(self, members):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            for name, data in members.items():
                archive.writestr(name, data)
        return buffer.getvalue()

    def fetch(self, body, digest=None):
        response = mock.MagicMock()
        response.__enter__.return_value = io.BytesIO(body)
        with mock.patch.object(dev_store, "BACKEND", self.exe), \
                mock.patch.object(dev_store, "BACKEND_SHA256", digest or hashlib.sha256(body).hexdigest()), \
                mock.patch.object(dev_store, "urlopen", return_value=response) as urlopen, \
                mock.patch.object(sys, "platform", "win32"), mock.patch.object(dev_store.platform, "machine", return_value="AMD64"), \
                contextlib.redirect_stdout(io.StringIO()):
            try:
                return dev_store.backend_binary(SimpleNamespace(backend=self.exe)), urlopen
            except dev_store.Refused as refused:
                return refused, urlopen

    def test_a_checked_download_is_unpacked_once_and_kept_beside_its_executable(self):
        body = self.zipped({dev_store.BACKEND_EXE: b"backend"})
        exe, urlopen = self.fetch(body)
        self.assertEqual((exe, exe.read_bytes()), (self.exe, b"backend"))
        urlopen.assert_called_once_with(dev_store.BACKEND_URL, timeout=600)
        self.assertEqual((self.exe.parent / "download" / dev_store.BACKEND_ZIP).read_bytes(), body)
        _, again = self.fetch(body)
        again.assert_not_called()

    def test_a_download_with_another_digest_is_deleted_and_nothing_is_unpacked(self):
        refused, _ = self.fetch(self.zipped({dev_store.BACKEND_EXE: b"tampered"}), digest="0" * 64)
        self.assertIsInstance(refused, dev_store.Refused)
        self.assertIn("sha256", str(refused))
        self.assertFalse(self.exe.exists())
        self.assertFalse((self.exe.parent / "download" / dev_store.BACKEND_ZIP).exists())

    def test_the_pinned_build_is_chosen_by_os_and_machine_and_another_platform_is_refused(self):
        for os_name, machine, exe in (("win32", "AMD64", "convex-local-backend.exe"),
                                      ("linux", "x86_64", "convex-local-backend")):
            with self.subTest(os=os_name), mock.patch.object(sys, "platform", os_name),                     mock.patch.object(dev_store.platform, "machine", return_value=machine):
                zip_name, digest, name = dev_store.BACKENDS[dev_store.host_platform()]
                self.assertEqual(name, exe)
                self.assertRegex(digest, r"^[0-9a-f]{64}$")
        with mock.patch.object(sys, "platform", "darwin"), mock.patch.object(dev_store.platform, "machine", return_value="arm64"),                 mock.patch.object(dev_store, "BACKEND", self.exe), mock.patch.object(dev_store, "urlopen") as urlopen:
            with self.assertRaisesRegex(dev_store.Refused, "--backend"):
                dev_store.backend_binary(SimpleNamespace(backend=self.exe))
        urlopen.assert_not_called()

    @unittest.skipIf(sys.platform == "win32", "Windows has no executable bit")
    def test_the_unpacked_backend_is_executable(self):
        exe, _ = self.fetch(self.zipped({dev_store.BACKEND_EXE: b"backend"}))
        self.assertTrue(os.access(exe, os.X_OK))

    def test_an_archive_holding_anything_but_the_executable_is_refused(self):
        refused, _ = self.fetch(self.zipped({dev_store.BACKEND_EXE: b"backend", "../escape.exe": b"x"}))
        self.assertIsInstance(refused, dev_store.Refused)
        self.assertFalse(self.exe.exists())
        self.assertFalse((self.tmp / "convex-backend" / "escape.exe").exists())


class ProcessCreationTimeTests(unittest.TestCase):
    def windows_kernel(self):
        kernel = mock.Mock()
        handle = 0x123456789
        created = (123 << 32) | 456
        kernel.OpenProcess.return_value = handle
        kernel.TerminateProcess.return_value = 1
        kernel.CloseHandle.return_value = 1
        kernel.WaitForSingleObject.return_value = 0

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
        kernel.OpenProcess.assert_called_once_with(0x101001, False, 4242)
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

    @unittest.skipUnless(sys.platform == "win32", "Windows creation-time API")
    def test_windows_stop_returns_once_the_process_has_let_go_of_its_files(self):
        # --reset deletes the store's database right after stopping its backend (clear).
        with tempfile.TemporaryDirectory() as folder:
            held = Path(folder) / "db.sqlite3"
            held.write_bytes(b"store")
            # The base interpreter: a venv's python.exe is a launcher whose own child would hold the file.
            child = subprocess.Popen([getattr(sys, "_base_executable", sys.executable), "-c", "import sys, time; f = open(sys.argv[1], 'r+b'); print('open', flush=True); "
                                      "time.sleep(600)", str(held)], stdout=subprocess.PIPE, creationflags=dev_store.HIDDEN)
            with child:
                child.stdout.readline()
                created = dev_store.process_creation_time(child.pid)
                dev_store.process_creation_time(child.pid, terminate_if=created)
                held.unlink()


class AppImageReplyTests(unittest.TestCase):
    """wait_for_image reads app_image through Convex's HTTP API: the row, or null until the first emit."""

    @staticmethod
    def reply(value, status=200):
        return status, json.dumps({"status": "success", "value": value, "logLines": []}, ensure_ascii=False)

    def test_accepts_the_row_as_convex_sends_it_with_its_numbers_as_floats(self):
        with mock.patch.object(dev_store, "request", return_value=self.reply(floats(IMAGE))) as request, \
                mock.patch.object(time, "monotonic", side_effect=[0, dev_store.IMAGE_SECONDS + 1]), \
                mock.patch.object(time, "sleep"):
            dev_store.wait_for_image(SERVER, "capsuleer-dev", ADMIN_KEY)
        request.assert_called_once_with(SERVER, "/api/query", {"path": "store:app_image", "args": [{"key": dev_store.access_key(ADMIN_KEY)}],
                                        "format": "json"}, key=ADMIN_KEY)

    def test_null_waits_until_an_image_arrives_and_an_older_one_until_the_revision_asked_for(self):
        replies = [self.reply(None), self.reply(floats(dict(IMAGE, revision=1))), self.reply(floats(dict(IMAGE, revision=2)))]
        with mock.patch.object(dev_store, "request", side_effect=replies) as request, \
                mock.patch.object(time, "monotonic", return_value=0), \
                mock.patch.object(time, "sleep") as sleep:
            dev_store.wait_for_image(SERVER, "capsuleer-dev", ADMIN_KEY, min_revision=2)
        self.assertEqual(request.call_count, 3)
        self.assertEqual(sleep.call_args_list, [mock.call(1), mock.call(1)])

    def test_accepts_a_large_revision_and_unicode_image_text(self):
        body = self.reply({"singleton": 0.0, "revision": float(2 ** 53), "image": '{"title":"CAS — café"}'})
        with mock.patch.object(dev_store, "request", return_value=body), \
                mock.patch.object(time, "sleep", side_effect=AssertionError("image was not recognised")):
            dev_store.wait_for_image(SERVER, "capsuleer-dev", ADMIN_KEY)

    def test_malformed_replies_are_refused_without_retrying_or_echoing_the_body(self):
        invalid = [
            {}, [], "image", {"some": {"singleton": 0, "revision": 0, "image": "private-body-placeholder"}},
            {"singleton": 0, "revision": -1.0, "image": "image"}, {"singleton": 0, "revision": 1.5, "image": "image"},
            {"singleton": 0, "revision": True, "image": "image"}, {"singleton": 0, "revision": float(2 ** 64), "image": "image"},
            {"singleton": 0, "revision": "0", "image": "image"}, {"singleton": 0, "revision": 0.0, "image": None},
            {"singleton": 0, "revision": 0.0, "image": {}}, {"singleton": 0, "revision": 0.0},
        ]
        bodies = [self.reply(value) for value in invalid] + [
            (200, "not JSON: private-body-placeholder"), (200, json.dumps({"value": "private-body-placeholder"})),
            (560, json.dumps({"status": "error", "errorMessage": "Server Error", "errorData": None})),
            (500, json.dumps({"code": "InternalServerError", "message": "private-body-placeholder"}))]
        for body in bodies:
            with self.subTest(body=body), \
                    mock.patch.object(dev_store, "request", return_value=body) as request, \
                    mock.patch.object(time, "monotonic", return_value=0), \
                    mock.patch.object(time, "sleep", side_effect=AssertionError("malformed reply was retried")):
                with self.assertRaises(dev_store.Refused) as refused:
                    dev_store.wait_for_image(SERVER, "capsuleer-dev", ADMIN_KEY)
                self.assertIn("app_image", str(refused.exception))
                self.assertNotIn("private-body-placeholder", str(refused.exception))
                request.assert_called_once()


if __name__ == "__main__":
    unittest.main()
