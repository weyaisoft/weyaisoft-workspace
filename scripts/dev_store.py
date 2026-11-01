#!/usr/bin/env python3
# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010
"""Start a local Fork capsule store loaded with CAS, and print the app address that uses it (ticket 1678).

Usage (from the repository root, with the validation venv's Python):

    python -B scripts/dev_store.py [--port 3299] [--db capsuleer-dev] [--profile owner] [--reset]
    python -B scripts/dev_store.py --stop

In order, it:
1. starts the Fork standalone on 127.0.0.1:<port> with its data in <data-dir>/fork and its token-signing key pair
   in <data-dir>/keys (the standalone creates the pair the first time), hidden, unless something already answers on
   that port (a standalone it starts is recorded by PID and creation time in <data-dir>/dev-store.json);
2. builds fork/capsule-store for wasm32 (release, offline) and publishes it with the Fork CLI, using a CLI config
   it creates in <data-dir> for that server (it logs in with a token the standalone issues), never the operator's;
3. loads the store's embedded baseline (the files fork/capsule-store/build.rs embeds, in its order) and every JSON
   file in packages/cas/frame/, sorted, through load_world_batch, planned by run-fork.py's ordered_load_requests;
4. waits for the scheduled image emit, checks app_image returns an image, and prints the app address.

A database it published and loaded is left alone on the next run, saved state included: the run just prints the
address. `--reset` publishes over its own database with its data cleared and loads it again; a new `--db` name
starts a new one. It refuses to publish over, or reset, a database it didn't create (one it has no record of, or
whose identity differs from the one it recorded). `--stop` checks the recorded PID and creation time, independent
of the port. A missing or mismatched process is forgotten without a signal. On Windows the identity check and
termination use the same process handle, so a reused PID cannot select a different process for termination.
A matching process that can't be stopped keeps its record, and --stop exits with an error.

Every child process starts hidden. The standalone's, cargo's and the CLI's output goes to logs in <data-dir>
(temp/dev-store/ by default), and the CLI config holding the login token and the standalone's key pair stay there;
nothing prints a token or a key. CLI calls have no stdin; a failure also reports that call's diagnostic output.
The live run needs the Fork host and is the lead's; scripts/tests/test_dev_store.py checks it against a fake host.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "fork" / "capsule-store"
DATA_DIR = ROOT / "temp" / "dev-store"
FORK_BIN = Path("E:/Fork/releases/v2.7.0-stopfast-build97-r1-production/bin")
STANDALONE = FORK_BIN / "spacetimedb-standalone.exe"
CLI = FORK_BIN / "spacetimedb-cli.exe"
WASM = STORE / "target" / "wasm32-unknown-unknown" / "release" / "capsule_store.wasm"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows
APP = "http://127.0.0.1:5173/"
DATABASE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
PROFILE = re.compile(r"[a-z][a-z0-9_-]{0,63}")  # a Token, as change-set state[].profile requires
# How long to wait for a standalone to answer, and for the scheduled emit after the load.
START_SECONDS, IMAGE_SECONDS = 60, 600

_spec = importlib.util.spec_from_file_location("s4_fork", STORE / "run-fork.py")
run_fork = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(run_fork)
# The one HTTP call: run-fork.py's (status, body, headers); it raises URLError when nothing answers.
request = run_fork.request


def world_documents(root=ROOT):
    """The [name, text] pairs to load, named by their path from root: the store's embedded baseline in the order
    build.rs embeds it, then every JSON file in packages/cas/frame/, sorted by name."""
    root = Path(root)
    build = (root / "fork/capsule-store/build.rs").read_text(encoding="utf-8")
    catalogue = re.findall(r'"(catalogue/[^"]+\.json)"', build)
    folders = re.findall(r'paths\.extend\(files\(&schemas\.join\("([^"]+)"\)\)\)', build)
    if not catalogue or not folders:
        raise RuntimeError("fork/capsule-store/build.rs no longer lists its baseline as this script reads it")
    schemas = root / "capsuleer-schemas"

    def json_files(folder):
        return sorted((p for p in folder.iterdir() if p.is_file() and p.suffix == ".json"), key=lambda p: p.name)

    paths = [schemas / name for name in catalogue]
    for folder in folders:
        paths += json_files(schemas / folder)
    paths += json_files(root / "packages/cas/frame")
    return [[p.relative_to(root).as_posix(), p.read_text(encoding="utf-8")] for p in paths]


def load_plan(documents, max_bytes=run_fork.DEFAULT_LOAD_BYTES):
    """The load_world_batch [batch, finish] arguments: one dependency batch, chunked by run-fork.py."""
    return run_fork.ordered_load_requests([[list(d) for d in documents]], max_bytes)


def app_address(port, db, profile, *, app=APP):
    if not DATABASE.fullmatch(db or ""):
        raise ValueError(f"database name {db!r} must be lowercase letters, digits and hyphens")
    if not PROFILE.fullmatch(profile or ""):
        raise ValueError(f"profile {profile!r} must be a Token: a lowercase letter, then letters, digits, _ or -")
    return f"{app}?store=http://127.0.0.1:{port}&db={db}&profile={profile}"


def _pattern(pattern, what):
    def check(text):
        if not pattern.fullmatch(text):
            raise argparse.ArgumentTypeError(f"{text!r} is not a valid {what}")
        return text
    return check


def _port(text):
    try:
        value = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not a port number") from None
    if not 1 <= value <= 65535:
        raise argparse.ArgumentTypeError(f"port {value} is outside 1..65535")
    return value


def argument_parser(*, description=None, data_dir=DATA_DIR, reset=True):
    """The shared store options, also used by the CAS launcher without its own copy of their validation."""
    parser = argparse.ArgumentParser(description=description or __doc__.split("\n\n")[0])
    parser.add_argument("--port", type=_port, default=3299, help="the standalone's port on 127.0.0.1 (default 3299)")
    parser.add_argument("--db", type=_pattern(DATABASE, "database name"), default="capsuleer-dev")
    parser.add_argument("--profile", type=_pattern(PROFILE, "profile (a Token)"), default="owner")
    parser.add_argument("--data-dir", type=Path, default=data_dir, help=f"data, logs and CLI config (default {data_dir})")
    parser.add_argument("--standalone", type=Path, default=STANDALONE)
    parser.add_argument("--cli", type=Path, default=CLI)
    if reset:
        parser.add_argument("--reset", action="store_true", help="clear and reload this script's own database")
    parser.add_argument("--stop", action="store_true", help="stop the standalone this script started")
    return parser


def parse_args(argv):
    return argument_parser().parse_args(argv)


class Refused(Exception):
    pass


def answers(server):
    try:
        request(server, "/v1/ping")
        return True
    except (URLError, OSError):
        return False


def read_state(data):
    path = data / "dev-store.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {"standalone": None, "databases": {}}


def write_state(data, state):
    path = data / "dev-store.json"
    pending = path.with_suffix(".next.json")
    pending.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    pending.replace(path)


def hidden_run(argv, log, *, cwd=None, report_output=False):
    """Run a child hidden with no stdin, logging output; optionally report only this call's output on failure."""
    diagnostic = ""
    with open(log, "ab+") as out:
        start = out.tell()
        result = subprocess.run([str(a) for a in argv], stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                creationflags=HIDDEN, cwd=cwd)
        if result.returncode and report_output:
            out.seek(start)
            diagnostic = out.read().decode("utf-8", errors="replace").strip()
    if result.returncode:
        raise Refused(f"{Path(argv[0]).name} {argv[1] if len(argv) > 1 else ''} failed (exit {result.returncode}); see {log}"
                      + (f"\n{diagnostic}" if diagnostic else ""))
    return result


class StopFailed(OSError):
    """The process matched the recorded identity, but stopping it failed: it may still be running."""


def process_creation_time(pid, *, terminate_if=None):
    """Read the OS creation-time integer; optionally terminate only an exact match.

    Windows keeps the queried handle open through TerminateProcess. Linux reads starttime (field 22)
    from /proc as bytes, after the command's closing parenthesis, so spaces, parentheses or bytes that
    aren't UTF-8 in its name are harmless. An unavailable or unreadable identity raises OSError; no
    identity means no permission to signal a recorded PID. A matching process that couldn't be stopped
    raises StopFailed.
    """
    if type(pid) is not int or not 0 < pid <= 0xFFFFFFFF:
        raise OSError("invalid process id")
    if sys.platform != "win32":
        stat = Path(f"/proc/{pid}/stat").read_bytes()
        try:
            created = int(stat.rsplit(b")", 1)[1].split()[19])
        except (IndexError, ValueError) as error:
            raise OSError(f"/proc/{pid}/stat has no start time") from error
        if terminate_if is not None and created == terminate_if:
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError as error:
                raise StopFailed(f"stopping PID {pid} failed: {error}") from error
        return created

    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    kernel.GetProcessTimes.restype = wintypes.BOOL
    kernel.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    kernel.TerminateProcess.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.restype = wintypes.BOOL
    access = 0x1000 | (0x0001 if terminate_if is not None else 0)  # QUERY_LIMITED_INFORMATION | TERMINATE
    handle = kernel.OpenProcess(access, False, pid)
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        creation, exited, system, user = (wintypes.FILETIME() for _ in range(4))
        if not kernel.GetProcessTimes(handle, ctypes.byref(creation), ctypes.byref(exited),
                                      ctypes.byref(system), ctypes.byref(user)):
            raise ctypes.WinError(ctypes.get_last_error())
        created = (creation.dwHighDateTime << 32) | creation.dwLowDateTime
        if terminate_if is not None and created == terminate_if:
            if not kernel.TerminateProcess(handle, 1):
                raise StopFailed(f"stopping PID {pid} failed: {ctypes.WinError(ctypes.get_last_error())}")
        return created
    finally:
        kernel.CloseHandle(handle)


def stop(args, data):
    state = read_state(data) if data.is_dir() else {"standalone": None, "databases": {}}
    record = state.get("standalone")
    if not record:
        print(f"No standalone started by this script is recorded in {data}; nothing to stop.")
        return 0
    pid, created = record.get("pid"), record.get("creation_time")
    if type(created) is not int or created < 0:
        print("The standalone record has no creation time; forgot it without stopping a process.")
    else:
        try:
            current = process_creation_time(pid, terminate_if=created)
            if current == created:
                print(f"Stopped the standalone this script started (PID {pid}, creation time {created}).")
            else:
                print(f"PID {pid} no longer matches the recorded standalone; forgot it without stopping a process.")
        except StopFailed as error:
            # It is still the standalone this script started, perhaps still running: keep the record for another try.
            print(f"Could not stop the standalone this script started: {error}; its record is kept.", file=sys.stderr)
            return 1
        except OSError as error:
            print(f"Could not verify PID {pid}: {error}; forgot it without stopping a process.", file=sys.stderr)
    state["standalone"] = None
    write_state(data, state)
    return 0


def ensure_standalone(args, data, server, state):
    if answers(server):
        print(f"Using the standalone already answering on {server}.")
        return
    record = state.get("standalone")
    if record and record.get("port") != args.port:
        raise Refused(f"a standalone is already recorded for port {record['port']}; stop it before changing ports")
    log = data / "standalone.log"
    # The standalone signs its tokens with this key pair and creates it when the files don't exist yet. The keys are
    # secrets: they stay in the data folder and are never printed.
    keys = data / "keys"
    keys.mkdir(parents=True, exist_ok=True)
    print(f"Starting the Fork standalone on {server} (data {data / 'fork'}, log {log}).")
    with open(log, "ab") as out:
        child = subprocess.Popen([str(args.standalone), "start", "--listen-addr", f"127.0.0.1:{args.port}",
                                  "--data-dir", str(data / "fork"), "--jwt-pub-key-path", str(keys / "pub.pem"),
                                  "--jwt-priv-key-path", str(keys / "priv8.pem")], stdin=subprocess.DEVNULL, stdout=out,
                                 stderr=subprocess.STDOUT, creationflags=HIDDEN)
    try:
        try:
            created = process_creation_time(child.pid)
        except OSError as error:
            raise Refused(f"could not read the standalone's creation time: {error}; see {log}") from error
        deadline = time.monotonic() + START_SECONDS
        while not answers(server):
            if child.poll() is not None:
                raise Refused(f"the standalone exited (code {child.returncode}) before answering; see {log}")
            if time.monotonic() > deadline:
                raise Refused(f"the standalone didn't answer on {server} within {START_SECONDS} s; see {log}")
            time.sleep(0.5)
        state["standalone"] = {"pid": child.pid, "creation_time": created, "port": args.port}
        write_state(data, state)
    except BaseException:
        # Popen owns this newly started child (its original handle on Windows), not a recorded/re-resolved PID.
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        raise


def identity(server, db):
    """The database's identity, or None when the server has no such database; anything else is refused."""
    status, body, _ = request(server, f"/v1/database/{quote(db, safe='')}/identity")
    if status == 404:
        return None
    if status != 200:
        raise Refused(f"checking whether {db} exists on {server} returned HTTP {status}; nothing was changed")
    return body.strip()


def wait_for_image(server, db):
    route = f"/v1/database/{quote(db, safe='')}/call/app_image"
    deadline = time.monotonic() + IMAGE_SECONDS
    while True:
        status, body, _ = request(server, route, [])
        if status == 200:
            try:
                reply = json.loads(body)
            except (ValueError, TypeError):
                raise Refused(f"{db}'s app_image returned invalid JSON") from None
            # Fork HTTP calls return positional SATS-JSON: [0, [singleton, revision, image]] or [1, []].
            option = isinstance(reply, list) and len(reply) == 2 and type(reply[0]) is int
            row = reply[1] if option and reply[0] == 0 else None
            if (isinstance(row, list) and len(row) == 3 and type(row[0]) is int and row[0] == 0
                    and type(row[1]) is int and 0 <= row[1] < 2 ** 64 and isinstance(row[2], str)):
                return
            if not (option and reply[0] == 1 and reply[1] == []):
                raise Refused(f"{db}'s app_image returned malformed positional SATS-JSON")
        elif status != 404:
            raise Refused(f"{db}'s app_image failed: HTTP {status}: {body}")
        if time.monotonic() > deadline:
            raise Refused(f"{db} emitted no app image within {IMAGE_SECONDS} s; see {server}'s logs")
        time.sleep(1)


def publish_and_load(args, data, server, state, clear):
    print(f"Building fork/capsule-store for wasm32 (log {data / 'build.log'}).")
    # Cargo discovers the Fork's vendored sources and build environment from cwd, not --manifest-path.
    hidden_run(["cargo", "build", "--release", "--offline", "--target", "wasm32-unknown-unknown",
                "--manifest-path", STORE / "Cargo.toml"], data / "build.log", cwd=STORE)
    if not Path(WASM).is_file():
        raise Refused(f"the build left no module at {WASM}")
    config = data / f"cli-{args.port}.toml"
    log = data / "cli.log"

    def cli(*arguments):
        return hidden_run([args.cli, "--config-path", config, *arguments], log, report_output=True)

    if not config.is_file():
        cli("login", "--server-issued-login", server)
    print(f"Publishing the store to {args.db}{' with its data cleared' if clear else ''} (log {log}).")
    cli("publish", "--no-config", "--server", server, "--bin-path", WASM, "--yes=all" if clear else "--yes=skip-login",
        *(["-c"] if clear else []), args.db)
    state["databases"][args.db] = {"identity": identity(server, args.db), "loaded": False}
    write_state(data, state)
    documents = world_documents(ROOT)
    plan = list(load_plan(documents))
    print(f"Loading {len(documents)} documents in {len(plan)} requests.")
    route = f"/v1/database/{quote(args.db, safe='')}/call/load_world_batch"
    for batch in plan:
        status, body, _ = request(server, route, batch)
        if status != 200:
            raise Refused(f"loading {args.db} failed (HTTP {status}): {body}")
    state["databases"][args.db]["loaded"] = True
    write_state(data, state)


def run(args):
    data = Path(args.data_dir).resolve()
    if args.stop:
        return stop(args, data)
    data.mkdir(parents=True, exist_ok=True)
    server = f"http://127.0.0.1:{args.port}"
    state = read_state(data)
    ensure_standalone(args, data, server, state)
    found, mine = identity(server, args.db), state["databases"].get(args.db)
    if found is not None and (not mine or mine.get("identity") != found):
        raise Refused(f"{args.db} on {server} wasn't created by this script (no matching record in {data}); "
                      "refusing to publish over it. Choose another --db.")
    if found is not None and mine.get("loaded") and not args.reset:
        print(f"{args.db} is already loaded; leaving it and its saved state alone.")
    else:
        publish_and_load(args, data, server, state, clear=found is not None)
    print("Waiting for the store's app image.")
    wait_for_image(server, args.db)
    print("Open CAS against the store (run `npm run dev` in app/ first):")
    print(app_address(args.port, args.db, args.profile))
    return 0


def main(argv=None):
    args = parse_args(argv)
    try:
        return run(args)
    except Refused as error:
        print(f"dev_store: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
