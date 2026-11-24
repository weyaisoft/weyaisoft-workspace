#!/usr/bin/env python3
# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0026 ARC-0014 IMP-0010
"""Start CAS's local store and Vite server hidden, or stop the processes recorded in temp/cas.

Run with the validation venv's Python: python -B scripts/cas.py [--blank | --world NAME] [--stop | --export FOLDER].
With --blank it opens a blank world (packages/blank/: one capsule) in a store of its own, data in temp/cas-blank;
--world demo opens Fernhouse (packages/demo/), the demo app an agent built, data in temp/cas-demo. --export writes what
was built in the running world into a folder as a seed (dev_store.world_package) and starts nothing.
The store is a self-hosted Convex backend that scripts/dev_store.py fetches, starts, deploys and loads with CAS on its
first run. The store and saved values survive a stop. Logs, keys and process identities live in --data-dir.
No browser is opened. The app's dependencies must be installed (npm ci) before starting.
With --serve-tailnet (REQ-0016) the world is also served to the other machines on this machine's Tailscale network, and
to no other: app/tailnet-gate.mjs listens on the machine's Tailscale address only (--tailnet-port, default the app's port
plus one), names each person from Tailscale's own identity for the machine they come from (and --people FILE,
scripts/tailnet-people.schema.json), and keeps the store's access key on this machine; the app it serves is built
without the key. The store and Vite stay on loopback.
"""
import contextlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time

import dev_store

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
RUNTIME = ROOT / "target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
GATE = APP / "tailnet-gate.mjs"


def parse_args(argv):
    # Let dev_store validate its own options and keep its defaults and naming rules in one place.
    parser = dev_store.argument_parser(description=__doc__.split("\n\n")[0], data_dir=ROOT / "temp/cas", reset=False)
    parser.add_argument("--app-port", type=dev_store._port, help="the app's port (default 5173, or 5373 for the demo world)")
    parser.add_argument("--serve-tailnet", action="store_true",
                        help="also serve the world to the other machines on this machine's Tailscale network (REQ-0016)")
    parser.add_argument("--tailnet-port", type=dev_store._port,
                        help="the port on the Tailscale address, with --serve-tailnet (default the app's port plus one)")
    parser.add_argument("--people", type=Path,
                        help="with --serve-tailnet, who each machine or Tailscale login is (scripts/tailnet-people.schema.json); "
                             "without it the machine's own Tailscale user is --profile and anyone else is refused")
    args = dev_store.settle(parser.parse_args(argv), ROOT / "temp/cas")
    if args.app_port is None:
        args.app_port = dev_store.WORLD_PORTS[args.world][1]
    args.data_dir = args.data_dir.resolve()
    if args.app_port in (args.port, args.port + 1):
        parser.error("the app port must differ from the store's port and the next one (its HTTP actions)")
    if (args.tailnet_port is not None or args.people) and not args.serve_tailnet:
        parser.error("--tailnet-port and --people go with --serve-tailnet")
    if args.tailnet_port is None:
        args.tailnet_port = args.app_port + 1
    if args.serve_tailnet and args.tailnet_port in (args.port, args.port + 1, args.app_port):
        parser.error("the tailnet port must differ from the store's port, the next one and the app's port")
    if args.people:
        args.people = args.people.resolve()
    return args


def read_app(data, name="cas.json"):
    path = data / name
    if not path.exists():
        return None
    record = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(record, dict) or any(type(record.get(k)) is not int for k in ("pid", "creation_time", "port")):
        raise dev_store.Refused(f"invalid app process record in {path}; no process was signalled")
    if not 0 < record["pid"] <= 0xFFFFFFFF or record["creation_time"] < 0 or not 1 <= record["port"] <= 65535:
        raise dev_store.Refused(f"invalid app process identity in {path}")
    return record


def write_app(data, record, name="cas.json"):
    path = data / name
    pending = path.with_suffix(".next.json")
    pending.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    pending.replace(path)


def matches(record):
    """Whether the recorded process is still ours. An identity that can't be read is not ours: Windows reports an
    exited PID as WinError 87 and a protected reused one as access denied, Linux as a missing /proc entry."""
    if not record:
        return False
    try:
        return dev_store.process_creation_time(record["pid"]) == record["creation_time"]
    except OSError:
        return False


def free_port(port, host="127.0.0.1"):
    """Also catch listeners that don't speak HTTP; don't mistake them for a free port. Elsewhere than Windows,
    SO_REUSEADDR lets the probe past connections still closing on the port (a restart right after --stop), as Node and
    the backend bind, while a listener still refuses it; on Windows it would let the probe share a listener's port."""
    try:
        with socket.socket() as probe:
            if sys.platform != "win32":
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            probe.bind((host, port))
    except OSError as error:
        raise dev_store.Refused(f"port {port} is taken or unavailable; nothing was started") from error


def preflight(args, record):
    if not (APP / "node_modules/vite/bin/vite.js").is_file():
        raise dev_store.Refused("app dependencies are missing; run `npm ci --offline --cache vendor/npm` in app/")
    if not shutil.which("node"):
        raise dev_store.Refused("Node.js is missing; install the app's Node.js toolchain before starting CAS")
    app_owned = matches(record)
    if app_owned and record["port"] != args.app_port:
        raise dev_store.Refused(f"our app is recorded on port {record['port']}; use --stop before changing ports")
    app_up = dev_store.answers(f"http://127.0.0.1:{args.app_port}")
    if app_up and not app_owned:
        raise dev_store.Refused(f"app port {args.app_port} is taken by a process we did not start; nothing was started")
    if app_owned and not app_up:
        raise dev_store.Refused(f"our app PID {record['pid']} is not answering; use --stop before restarting")
    if not app_up:
        free_port(args.app_port)
    store = dev_store.read_state(args.data_dir).get("backend") if args.data_dir.exists() else None
    store_owned = matches(store)
    if store_owned and store.get("port") != args.port:
        raise dev_store.Refused(f"our store is recorded on port {store.get('port')}; use --stop before changing ports")
    store_up = dev_store.answers(f"http://127.0.0.1:{args.port}")
    if store_up and not store_owned:
        raise dev_store.Refused(f"store port {args.port} is taken by a process we did not start; nothing was started")
    if store_owned and not store_up:
        raise dev_store.Refused("our store is not answering; use --stop before restarting")
    if not store_up:
        free_port(args.port)
        # The backend's HTTP actions listen on the next port.
        free_port(args.port + 1)
    return app_owned, store_up


def tailnet_address():
    """This machine's Tailscale IPv4 address, from Tailscale itself; refused when Tailscale isn't running here."""
    try:
        found = subprocess.run(["tailscale", "ip", "-4"], stdin=subprocess.DEVNULL, capture_output=True, text=True,
                               timeout=30, creationflags=HIDDEN)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise dev_store.Refused(f"Tailscale isn't answering here ({error}); --serve-tailnet serves only on it, so nothing "
                                "was started") from error
    lines = (found.stdout or "").split() if found.returncode == 0 else []
    parts = lines[0].split(".") if lines else []
    if len(parts) != 4 or not all(p.isdigit() for p in parts) or parts[0] != "100" or not 64 <= int(parts[1]) <= 127:
        raise dev_store.Refused("Tailscale gave this machine no tailnet address; --serve-tailnet serves only on it, so "
                                "nothing was started")
    return lines[0]


def preflight_gate(args, record, address):
    """Whether our gate already serves this world on the tailnet; refused when its port is someone else's."""
    owned = matches(record)
    if owned and (record["port"] != args.tailnet_port or record.get("address") != address):
        raise dev_store.Refused(f"our tailnet gate is recorded on {record.get('address')}:{record['port']}; use --stop "
                                "before changing it")
    up = dev_store.answers(f"http://{address}:{args.tailnet_port}")
    if up and not owned:
        raise dev_store.Refused(f"tailnet port {args.tailnet_port} is taken by a process we did not start; nothing was "
                                "started")
    if owned and not up:
        raise dev_store.Refused(f"our tailnet gate PID {record['pid']} is not answering; use --stop before restarting")
    if not up:
        free_port(args.tailnet_port, address)
    if args.people and not args.people.is_file():
        raise dev_store.Refused(f"the people file {args.people} doesn't exist; nothing was started")
    return owned


def build_runtime(data):
    """Build the runtime the app loads from this checkout's sources (cargo does nothing when it is current). The runtime
    refuses an image built against another core or setting catalogue version (R_CATALOGUE), so one left by an older
    checkout would stop every capsule once the store steps its catalogues (tickets 2697 and 2737). The compiler module
    the app checks change sets with before sending them (goal 26b) is built beside it; without it the app sends them
    unchecked."""
    dev_store.hidden_run(["cargo", "build", "--release", "--offline", "--target", "wasm32-unknown-unknown",
                          "-p", "capsule-runtime-wasm", "-p", "capsule-compiler-wasm"], data / "runtime-build.log", cwd=ROOT)
    if not RUNTIME.is_file():
        raise dev_store.Refused("runtime module is missing; run `cargo build -p capsule-runtime-wasm "
                                "--target wasm32-unknown-unknown --release --offline` from the repository root")


def store_args(args):
    return ["--port", str(args.port), "--db", args.db, "--profile", args.profile,
            "--data-dir", str(args.data_dir), "--backend", str(args.backend), "--world", args.world]


def stop(args, record):
    failed = False
    gate = read_app(args.data_dir, "tailnet.json")
    if gate:
        pid, created = gate["pid"], gate["creation_time"]
        try:
            actual = dev_store.process_creation_time(pid, terminate_if=created)
            print(f"Stopped the tailnet gate this script started (PID {pid})." if actual == created
                  else f"PID {pid} no longer matches our tailnet gate; nothing signalled.")
            (args.data_dir / "tailnet.json").unlink(missing_ok=True)
        except dev_store.StopFailed as error:
            print(f"Could not stop tailnet gate PID {pid}: {error}; its record is kept.", file=sys.stderr)
            failed = True
        except OSError as error:
            print(f"Tailnet gate PID {pid} is no longer ours ({error}); forgot it without stopping a process.")
            (args.data_dir / "tailnet.json").unlink(missing_ok=True)
    if record:
        pid, created = record["pid"], record["creation_time"]
        try:
            actual = dev_store.process_creation_time(pid, terminate_if=created)
            if actual == created:
                print(f"Stopped the app this script started (PID {pid}).")
            else:
                print(f"PID {pid} no longer matches our app; nothing signalled.")
            (args.data_dir / "cas.json").unlink(missing_ok=True)
        except dev_store.StopFailed as error:
            # Still our app, perhaps still running: keep the record for another try, as dev_store.stop does.
            print(f"Could not stop app PID {pid}: {error}; its record is kept.", file=sys.stderr)
            failed = True
        except OSError as error:
            # Gone or no longer ours (Windows: WinError 87 or access denied): forget it without signalling anything.
            print(f"App PID {pid} is no longer our running app ({error}); forgot it without stopping a process.")
            (args.data_dir / "cas.json").unlink(missing_ok=True)
    else:
        print("No app started by this script is recorded; nothing to stop.")
    store_code = dev_store.main(store_args(args) + ["--stop"])
    return 1 if failed or store_code else 0


def start_app(args):
    log = args.data_dir / "app.log"
    # The app sends the store's access key with its calls (dev_store.access_key): Vite gives it to the app's code from
    # its environment, and serves it to pages from the app's own origin only. It is never printed.
    admin = (args.data_dir / args.db / "admin_key").read_text(encoding="utf-8").strip()
    # REQ-0013: the local handler for outside calls and secrets (app/outside-server.ts) runs in the same process: it calls
    # the store at its address, keeps each secret's value in the operating system's key store through scripts/os_vault.py
    # (run by this Python), and its ciphertext or its revision record in the world's own folder.
    env = {**os.environ, "VITE_CAS_STORE_KEY": dev_store.access_key(admin), "CAS_STORE_URL": f"http://127.0.0.1:{args.port}",
           "CAS_SECRETS_DIR": str(args.data_dir / "secrets"), "CAS_PYTHON": sys.executable}
    # Run Node directly: npm.cmd would require a Windows shell and leave its child untracked.
    with log.open("ab") as out:
        child = subprocess.Popen([shutil.which("node"), str(APP / "node_modules/vite/bin/vite.js"),
                                  "--configLoader", "runner", "--host", "127.0.0.1",
                                  "--port", str(args.app_port), "--strictPort"],
                                 cwd=APP, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                 creationflags=HIDDEN, start_new_session=sys.platform != "win32")
    try:
        created = dev_store.process_creation_time(child.pid)
        deadline = time.monotonic() + dev_store.START_SECONDS
        while True:
            if child.poll() is not None:
                raise dev_store.Refused(f"Vite exited before answering; see {log}")
            if dev_store.answers(f"http://127.0.0.1:{args.app_port}"):
                break
            if time.monotonic() > deadline:
                raise dev_store.Refused(f"Vite did not answer on port {args.app_port}; see {log}")
            time.sleep(0.5)
        write_app(args.data_dir, {"pid": child.pid, "creation_time": created, "port": args.app_port})
    except BaseException:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        raise


def start_gate(args, address):
    """Build the app without the store's key for the tailnet's pages, then start the gate on the Tailscale address
    (app/tailnet-gate.mjs), hidden, with the key in its environment only. It is recorded in tailnet.json for --stop."""
    built = args.data_dir / "tailnet-app"
    # Vite gives the app's code only VITE_ variables, and the key is the one there is: left out, no page it serves holds it.
    env = {k: v for k, v in os.environ.items() if k != "VITE_CAS_STORE_KEY"}
    dev_store.hidden_run([shutil.which("node"), str(APP / "node_modules/vite/bin/vite.js"), "build", "--configLoader",
                          "runner", "--outDir", str(built), "--emptyOutDir", "--logLevel", "warn"],
                         args.data_dir / "tailnet-build.log", cwd=APP, env=env)
    if not (built / "index.html").is_file():
        raise dev_store.Refused(f"the app for the tailnet wasn't built; see {args.data_dir / 'tailnet-build.log'}")
    admin = (args.data_dir / args.db / "admin_key").read_text(encoding="utf-8").strip()
    argv = [shutil.which("node"), str(GATE), "--listen", f"{address}:{args.tailnet_port}",
            "--store", f"http://127.0.0.1:{args.port}", "--app", f"http://127.0.0.1:{args.app_port}", "--root", str(built),
            "--db", args.db, "--owner", args.profile] + (["--people", str(args.people)] if args.people else [])
    log = args.data_dir / "tailnet.log"
    with log.open("ab") as out:
        child = subprocess.Popen(argv, cwd=APP, env={**env, "CAS_GATE_KEY": dev_store.access_key(admin)},
                                 stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                 creationflags=HIDDEN, start_new_session=sys.platform != "win32")
    try:
        created = dev_store.process_creation_time(child.pid)
        deadline = time.monotonic() + dev_store.START_SECONDS
        while True:
            if child.poll() is not None:
                raise dev_store.Refused(f"the tailnet gate exited before answering; see {log}")
            if dev_store.answers(f"http://{address}:{args.tailnet_port}"):
                break
            if time.monotonic() > deadline:
                raise dev_store.Refused(f"the tailnet gate did not answer on {address}:{args.tailnet_port}; see {log}")
            time.sleep(0.5)
        write_app(args.data_dir, {"pid": child.pid, "creation_time": created, "port": args.tailnet_port,
                                  "address": address}, "tailnet.json")
    except BaseException:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        raise


def run(args):
    record = read_app(args.data_dir)
    if args.stop:
        return stop(args, record)
    if args.export:
        return dev_store.main(store_args(args) + ["--export", str(args.export)])
    app_owned, store_up = preflight(args, record)
    address = gate_owned = None
    if args.serve_tailnet:
        address = tailnet_address()
        gate_owned = preflight_gate(args, read_app(args.data_dir, "tailnet.json"), address)
    args.data_dir.mkdir(parents=True, exist_ok=True)
    build_runtime(args.data_dir)
    # dev_store prints its own app URL. Keep that progress in a log so we print only the actual app address.
    with (args.data_dir / "store-start.log").open("a+", encoding="utf-8") as log:
        start = log.tell()
        with contextlib.redirect_stdout(log):
            code = dev_store.main(store_args(args))
        log.seek(start)
        for line in log:
            if line.startswith("CAS refresh"):
                print(line, end="")
    if code:
        if not store_up:
            dev_store.main(store_args(args) + ["--stop"])
        return code
    try:
        if not app_owned:
            start_app(args)
    except BaseException:
        if not store_up:
            dev_store.main(store_args(args) + ["--stop"])
        raise
    print("Open CAS:")
    print(dev_store.app_address(args.port, args.db, args.profile, app=f"http://127.0.0.1:{args.app_port}/"))
    if args.serve_tailnet:
        if not gate_owned:
            # The store and app stay up if the gate fails: the local world is as it would be without --serve-tailnet.
            start_gate(args, address)
        print("Open it from another machine on your Tailscale network:")
        print(f"http://{address}:{args.tailnet_port}/")
    return 0


def main(argv=None):
    args = parse_args(argv)
    try:
        return run(args)
    except (dev_store.Refused, OSError, ValueError, KeyError, TypeError) as error:
        print(f"cas: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
