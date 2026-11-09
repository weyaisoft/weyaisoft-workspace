#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Run the tests a change reaches, before it merges, stopping at the first failure.

Usage: python -B scripts/impacted_tests.py [--base REF] [--list]

`scripts/ci.py --event pr` runs it after the workflow's quick gates. It compares HEAD with the base the way
ci_paths does and runs, in this order:
- the scripts tests the change reaches (scripts_tests);
- `cargo test` for each changed Rust package and every package that depends on it by path, in that package's own
  workspace. The crates' tests read capsuleer-schemas/, packages/ and the app images, so a change there counts as a
  change to capsule-compiler, which every crate depends on;
- `vitest related` for the changed app, package and schema files, plus the app files that load the runtime module
  when a crate it is built from changed. The runtime module is rebuilt first.
The whole suites still run after merge. A pass is remembered for HEAD's tree and the base in temp/, so landing
doesn't rerun what already passed on the same code (decision delivery_audit_each_goal; owner stopped merges on
2026-10-30 when a pull request waited on checks already run). Every child starts hidden.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time

import ci_paths

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
STAMP = ROOT / "temp" / "impacted-tests.json"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
WORKSPACES = ("Cargo.toml", "fork/capsule-store/Cargo.toml")
# Folders the crates' tests read through CARGO_MANIFEST_DIR or include_str!, so a change there reaches them.
CRATE_DATA = ("capsuleer-schemas/", "packages/", "app/cas-image.json", "app/demo-image.json")
DATA_OWNER = "capsule-compiler"
RUNTIME_PACKAGE = "capsule-runtime-wasm"
RUNTIME_MARK = "capsule_runtime_wasm"
APP_INPUTS = ("app/", "packages/", "capsuleer-schemas/")
TAIL = 40


class Refused(Exception):
    pass


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True,
                          creationflags=HIDDEN).stdout.strip()


def rel(path):
    return Path(path).resolve().relative_to(ROOT).as_posix()


def packages():
    """Every Rust package in the repository's workspaces: name, folder, path dependencies and its workspace."""
    found = []
    for manifest in WORKSPACES:
        result = subprocess.run(["cargo", "metadata", "--offline", "--no-deps", "--format-version", "1",
                                 "--manifest-path", str(ROOT / manifest)],
                                cwd=ROOT, capture_output=True, text=True, creationflags=HIDDEN)
        if result.returncode:
            raise Refused(f"cargo metadata failed for {manifest}: {result.stderr.strip()[-400:]}")
        for package in json.loads(result.stdout)["packages"]:
            found.append({"name": package["name"], "dir": rel(Path(package["manifest_path"]).parent) + "/",
                          "deps": {rel(d["path"]) + "/" for d in package["dependencies"] if d.get("path")},
                          "workspace": manifest})
    return found


def rust_tests(changed, listed):
    """cargo test commands, one per workspace, for the packages the change reaches."""
    seeds = set()
    for path in changed:
        if path.startswith(CRATE_DATA):
            seeds |= {p["dir"] for p in listed if p["name"] == DATA_OWNER}
            continue
        for manifest in WORKSPACES:
            home = Path(manifest).parent.as_posix()
            top = "" if home == "." else home + "/"
            rest = path[len(top):] if path.startswith(top) else None
            # The workspace's manifest, lock file, Cargo settings or vendored crates reach all its packages.
            if rest is not None and (rest in ("Cargo.toml", "Cargo.lock") or rest.startswith((".cargo/", "vendor/"))):
                seeds |= {p["dir"] for p in listed if p["workspace"] == manifest}
        seeds |= {p["dir"] for p in listed if path.startswith(p["dir"])}
    reached = set(seeds)
    while True:
        more = {p["dir"] for p in listed if p["deps"] & reached} - reached
        if not more:
            break
        reached |= more
    chosen = [p for p in listed if p["dir"] in reached]
    commands = []
    for manifest in WORKSPACES:
        names = sorted(p["name"] for p in chosen if p["workspace"] == manifest)
        if names:
            commands.append({"name": f"cargo test ({', '.join(names)})", "cwd": ROOT,
                             "run": ["cargo", "test", "--offline", "--manifest-path", manifest,
                                     *[arg for name in names for arg in ("-p", name)]]})
    return commands, {p["name"] for p in chosen}


# The read hook: an audit hook that notes every repository file a Python process opens (imports included), every
# folder it lists and every repository path a child is started on, and writes them out when the process ends.
HOOK = r'''
import atexit, json, os, shlex, sys
def _capsuleer_trace(root, out):
    root, seen, busy = os.path.realpath(root), set(), [False]
    def by_importer():
        # Python's import system lists every folder on sys.path, and discover lists scripts/tests to find the
        # test file; those listings aren't the test's reads.
        frame = sys._getframe(2)
        while frame is not None:
            name = frame.f_code.co_filename.replace(os.sep, "/")
            if "importlib" in name or name.endswith("unittest/loader.py"):
                return True
            frame = frame.f_back
        return False
    def note(value, folder=False):
        path = os.path.realpath(os.fsdecode(value))
        if path.startswith(root + os.sep):
            name = os.path.relpath(path, root).replace(os.sep, "/")
            # temp/ is scratch, and a cached .pyc follows its .py, which is noted on its own.
            if not name.startswith("temp/") and "__pycache__/" not in name:
                seen.add(name + "/" if folder else name)
        elif path == root and folder:
            seen.add("/")   # listing the repository's top level: every change reaches it
    def hook(event, args):
        if busy[0]:
            return
        busy[0] = True
        try:
            if event == "open" and args and not isinstance(args[0], int):
                note(args[0])
            elif event in ("os.listdir", "os.scandir") and args and not by_importer():
                note("." if args[0] is None else args[0], folder=True)
            elif event == "subprocess.Popen" and len(args) > 1:
                # A child started on a repository file or folder (a script, `discover -s scripts/tests`) reads it.
                where = os.fsdecode(args[2]) if len(args) > 2 and args[2] else os.getcwd()
                # On Windows the arguments arrive already joined into one command line.
                parts = args[1] if not isinstance(args[1], (str, bytes)) else \
                    [part.strip('"') for part in shlex.split(os.fsdecode(args[1]), posix=False)]
                for part in list(parts or []):
                    if not isinstance(part, (str, bytes, os.PathLike)):
                        continue
                    path = os.path.join(where, os.fsdecode(part))
                    if os.path.isfile(path):
                        note(path)
                    elif os.path.isdir(path) and os.path.realpath(path) != root:
                        note(path, folder=True)
        except Exception:
            pass   # a device name such as nul, a descriptor, a path on another drive: not a repository file
        finally:
            busy[0] = False
    def dump():
        with open(out, "w", encoding="utf-8") as handle:
            json.dump(sorted(seen), handle)
    sys.addaudithook(hook)
    atexit.register(dump)
    return seen
'''

# Runs one scripts test file under the read hook and saves what it read, so a later change to any of it selects the
# file again. Python children inherit the hook through a sitecustomize module on PYTHONPATH and add their reads; a
# child that drops PYTHONPATH (-I, -E or a replaced environment) or isn't Python is seen only by the paths it is
# started with.
TRACED = HOOK + "\nHOOK = " + repr(HOOK) + r'''
import glob, unittest
root, module, out = os.path.realpath(sys.argv[1]), sys.argv[2], sys.argv[3]
children = os.path.join(os.path.dirname(os.path.abspath(out)), "children")
os.makedirs(children, exist_ok=True)
with open(os.path.join(children, "sitecustomize.py"), "w", encoding="utf-8") as handle:
    handle.write(HOOK + "\n_capsuleer_trace(os.environ['CAPSULEER_TRACE_ROOT'], os.path.join("
                 "os.environ['CAPSULEER_TRACE_DIR'], 'reads-%d.json' % os.getpid()))\n")
os.environ.update(CAPSULEER_TRACE_ROOT=root, CAPSULEER_TRACE_DIR=children,
                  PYTHONPATH=os.pathsep.join(filter(None, [children, os.environ.get("PYTHONPATH")])))
seen = _capsuleer_trace(root, os.path.join(children, "reads-runner.json"))
result = unittest.main(module=None, exit=False, verbosity=0,
                       argv=["unittest", "discover", "-s", "scripts/tests", "-p", module, "-f"]).result
reads = set(seen)
for name in glob.glob(os.path.join(children, "reads-*.json")):
    try:
        with open(name, encoding="utf-8") as handle:
            reads.update(json.load(handle))
    except (OSError, ValueError):
        pass   # a child still writing, or killed before it could
with open(out, "w", encoding="utf-8") as handle:
    json.dump(sorted(reads), handle)
sys.exit(0 if result.wasSuccessful() else 1)
'''


def reads_map_path():
    """Shared by every worktree: the main checkout's temp/, found from Git's common folder."""
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir"))
    return common.resolve().parent / "temp" / "impacted-tests" / "scripts-reads.json"


def reached(reads, changed):
    """A changed path reaches a test file that read it, or listed its folder or the top level ("/")."""
    if "/" in reads and changed:
        return True
    folders = [read for read in reads if read.endswith("/")]
    return any(path in reads or path.startswith(tuple(folders)) for path in changed)


def scripts_tests(changed):
    """One step per scripts test file whose recorded reads include a changed path, or that has no record yet."""
    try:
        known = json.loads(reads_map_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        known = {}
    steps = []
    for test in sorted((ROOT / "scripts/tests").glob("test_*.py")):
        name = test.name
        if name in known and not reached(set(known[name]), changed):
            continue
        steps.append({"name": f"scripts test {name}", "cwd": ROOT, "traced": name,
                      "run": [sys.executable, "-B", "-c", TRACED, str(ROOT), name]})
    return steps


def save_reads(name, path):
    """Record what a traced test file read, beside the other files' records; with no path, forget its record."""
    store = reads_map_path()
    try:
        known = json.loads(store.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        known = {}
    if path is None:
        known.pop(name, None)
    else:
        known[name] = json.loads(Path(path).read_text(encoding="utf-8"))
    store.parent.mkdir(parents=True, exist_ok=True)
    store.write_text(json.dumps(known, indent=1, sort_keys=True), encoding="utf-8")


def runtime_loaders():
    """App files that load the runtime module, found by its module name."""
    found = []
    for path in git("ls-files", "app").splitlines():
        if path.startswith("app/node_modules/") or not path.endswith((".ts", ".tsx", ".mjs", ".js")):
            continue
        try:
            if RUNTIME_MARK in (ROOT / path).read_text(encoding="utf-8"):
                found.append(path)
        except (OSError, UnicodeDecodeError):
            continue
    return found


def app_tests(changed, crates):
    files = [p for p in changed if p.startswith(APP_INPUTS) and not p.startswith("app/node_modules/")
             and (ROOT / p).is_file()]
    if RUNTIME_PACKAGE in crates:
        files += [p for p in runtime_loaders() if p not in files]
    if not files:
        return []
    if not (APP / "node_modules/vitest/vitest.mjs").is_file():
        raise Refused("the app's tests need its dependencies; run `npm ci --offline --cache vendor/npm` in app/")
    return [{"name": "build the runtime module", "cwd": ROOT,
             "run": ["cargo", "build", "-q", "--offline", "-p", RUNTIME_PACKAGE, "--target",
                     "wasm32-unknown-unknown", "--release"]},
            {"name": f"vitest related ({len(files)} changed files)", "cwd": APP,
             "run": ["node", "node_modules/vitest/vitest.mjs", "related", "--run", "--configLoader", "runner",
                     "--bail", "1", "--passWithNoTests", *[str(ROOT / p) for p in files]]}]


def plan(base):
    changed = ci_paths.changed_paths(base, "HEAD", ROOT)
    rust, crates = rust_tests(changed, packages())
    return scripts_tests(changed) + rust + app_tests(changed, crates)


def stamp_key(base):
    """HEAD's tree and the base commit, or None while the working tree has changes the tests would also see."""
    if git("status", "--porcelain", "--untracked-files=no"):
        return None
    return {"tree": git("rev-parse", "HEAD^{tree}"), "base": git("rev-parse", base)}


def shown(step):
    """The command as a person would rerun it: a traced step is shown as the plain unittest run it wraps."""
    if step.get("traced"):
        return f"python -B -m unittest discover -s scripts/tests -p {step['traced']} -f"
    return " ".join(step["run"])


def run(steps):
    total = 0.0
    for step in steps:
        started = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="capsuleer-impacted-") as folder:
            reads = Path(folder) / "reads.json"
            command = step["run"] + ([str(reads)] if step.get("traced") else [])
            result = subprocess.run(command, cwd=step["cwd"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                    text=True, encoding="utf-8", errors="replace", creationflags=HIDDEN)
            if step.get("traced"):
                # A failed run may stop before it reads everything, so its record goes and the file runs next time.
                save_reads(step["traced"], reads if result.returncode == 0 and reads.is_file() else None)
        seconds = time.monotonic() - started
        total += seconds
        if result.returncode:
            print(f"FAILED {step['name']} after {seconds:.1f}s, exit code {result.returncode}\n"
                  f"command: {shown(step)}\nlast {TAIL} lines of its output:", file=sys.stderr)
            for line in (result.stdout or "").splitlines()[-TAIL:]:
                print(f"  {line}", file=sys.stderr)
            return 1
        print(f"ok {seconds:7.1f}s  {step['name']}", flush=True)
    print(f"impacted tests: {len(steps)} steps passed in {total:.1f}s")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", default="origin/main", help="the ref the change is compared with")
    parser.add_argument("--list", action="store_true", help="print what it would run, and run nothing")
    args = parser.parse_args(argv)
    try:
        key = stamp_key(args.base)
        if not args.list and key and STAMP.is_file():
            try:
                if json.loads(STAMP.read_text(encoding="utf-8")) == key:
                    print("impacted tests: already passed on this tree against this base")
                    return 0
            except ValueError:
                pass
        steps = plan(args.base)
        if args.list:
            for number, step in enumerate(steps, 1):
                listed = shown(step) + ("  (traced: its reads are saved)" if step.get("traced") else "")
                print(f"{number:3}. {step['name']}\n       {listed}")
            return 0
        code = run(steps)
        if code == 0 and key:
            STAMP.parent.mkdir(exist_ok=True)
            STAMP.write_text(json.dumps(key), encoding="utf-8")
        return code
    except (OSError, subprocess.CalledProcessError) as error:
        print(f"impacted tests: {error}", file=sys.stderr)
        return 1
    except Refused as error:
        print(f"impacted tests: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
