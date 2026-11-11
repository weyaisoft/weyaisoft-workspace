#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Run the tests a change reaches, before it merges, stopping at the first failure.

Usage: python -B scripts/impacted_tests.py [--base REF] [--list]

`scripts/ci.py --event pr` runs it after the workflow's quick gates. It compares the working tree, untracked files
included, with the base, and runs in this order:
- the scripts tests the change reaches (scripts_tests);
- `cargo test` for each changed Rust package and every package that depends on it by path, from its own workspace's
  folder so cargo reads that workspace's settings. The crates' tests read capsuleer-schemas/, packages/, the app
  images and tools/worldgen/, so a change there counts as a change to capsule-compiler, which every crate depends on;
- `vitest related` for the changed app, package and schema files, the app files that still name a deleted one, and
  the app files that load the runtime module when a crate it is built from changed. The runtime module is rebuilt
  first.
Nothing runs the whole suites after merge (decision no_github_push_run). A pass on a clean tree is remembered for
HEAD's tree and the base in temp/, so landing doesn't rerun what already passed on the same code (decision delivery_audit_each_goal; owner
stopped merges on 2026-10-30 when a pull request waited on checks already run). On a clean tree each run also
remembers HEAD and the steps it left (the one that failed, narrowed to the test files that hadn't passed, and those
after it); a later run from a commit built on that HEAD runs only those and the tests the commits since then reach,
not the whole branch again (owner, 2026-11-11: a one-line fix must not rerun every test the branch reaches). Every
child starts hidden.
"""
import argparse
import functools
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
STAMP = ROOT / "temp" / "impacted-tests.json"
PROGRESS = ROOT / "temp" / "impacted-progress.json"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
WORKSPACES = ("Cargo.toml", "fork/capsule-store/Cargo.toml")
# Files every package in a workspace builds with: its manifest and lock file, the Cargo settings cargo reads from
# the folder it runs in and every parent, and the vendored crates those settings point at.
WORKSPACE_WIDE = {
    "Cargo.toml": ("Cargo.toml", "Cargo.lock", ".cargo/", "vendor/crates/"),
    "fork/capsule-store/Cargo.toml": ("fork/capsule-store/Cargo.toml", "fork/capsule-store/Cargo.lock",
                                      "fork/capsule-store/.cargo/", "fork/.cargo/", ".cargo/", "fork/vendor/"),
}
# Folders the crates' tests read through CARGO_MANIFEST_DIR or include_str!, or run (worldgen), so a change there
# reaches them.
CRATE_DATA = ("capsuleer-schemas/", "packages/", "app/cas-image.json", "app/demo-image.json", "tools/worldgen/")
DATA_OWNER = "capsule-compiler"
RUNTIME_PACKAGE = "capsule-runtime-wasm"
RUNTIME_MARK = "capsule_runtime_wasm"
# The compiler module the app checks change sets with before sending them (goal 26b, src/precheck.ts).
COMPILER_PACKAGE = "capsule-compiler-wasm"
COMPILER_MARK = "capsule_compiler_wasm"
APP_INPUTS = ("app/", "packages/", "capsuleer-schemas/")
TAIL = 40
CODE = (".ts", ".tsx", ".mjs", ".js")
FAILED = "*failed*"   # in a record: its last run failed (never a path, which has no "*")


class Refused(Exception):
    pass


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True,
                          creationflags=HIDDEN).stdout.strip()


def rel(path):
    return Path(path).resolve().relative_to(ROOT).as_posix()


def home(manifest):
    """The folder cargo runs in for a workspace, so it reads that workspace's own Cargo settings."""
    return (ROOT / manifest).parent


def packages():
    """Every Rust package in the repository's workspaces: name, folder, path dependencies and its workspace."""
    found = []
    for manifest in WORKSPACES:
        result = subprocess.run(["cargo", "metadata", "--offline", "--no-deps", "--format-version", "1",
                                 "--manifest-path", "Cargo.toml"],
                                cwd=home(manifest), capture_output=True, text=True, creationflags=HIDDEN)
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
            if path.startswith(WORKSPACE_WIDE[manifest]):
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
            commands.append({"name": f"cargo test ({', '.join(names)})", "cwd": home(manifest),
                             "run": ["cargo", "test", "--offline", "--manifest-path", "Cargo.toml",
                                     *[arg for name in names for arg in ("-p", name)]]})
    return commands, {p["name"] for p in chosen}


# The read hook: an audit hook that notes every repository file a Python process opens (imports included), every
# folder it lists and every repository path a child is started on, and writes them out when the process ends.
HOOK = r'''
import atexit, json, os, shlex, sys, threading
def _capsuleer_trace(root, out):
    root, seen, local = os.path.realpath(root), set(), threading.local()
    def by_importer():
        # Python's import system lists every folder on sys.path, and discover lists scripts/tests to find the
        # test file; those listings aren't the test's reads. Only the direct caller counts, so a listing a module
        # makes while it loads is still noted.
        name = sys._getframe(2).f_code.co_filename.replace(os.sep, "/")
        return "importlib" in name or name.endswith("unittest/loader.py")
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
        if getattr(local, "busy", False):
            return
        local.busy = True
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
            local.busy = False
    def dump():
        with open(out, "w", encoding="utf-8") as handle:
            json.dump(sorted(list(seen)), handle)   # a copy: another thread may still be adding reads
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
                 "os.environ['CAPSULEER_TRACE_DIR'], 'reads-%d-%s.json' % (os.getpid(), os.urandom(6).hex())))\n")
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


@functools.cache
def reads_dir():
    """One record per test file, shared by every worktree: the main checkout's temp/, found from Git's common
    folder."""
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir"))
    return common.resolve().parent / "temp" / "impacted-tests" / "reads"


def recorded(name):
    """A test file's recorded reads, or None when it has none (or it can't be read)."""
    try:
        return set(json.loads((reads_dir() / f"{name}.json").read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return None


def reached(reads, changed):
    """A changed path reaches a test file that read it, or listed its folder or the top level ("/"), and any change
    reaches one whose last run failed (FAILED)."""
    if reads & {"/", FAILED} and changed:
        return True
    folders = [read for read in reads if read.endswith("/")]
    return any(path in reads or path.startswith(tuple(folders)) for path in changed)


def scripts_tests(changed):
    """One step per scripts test file whose recorded reads include a changed path, or that has no record yet."""
    steps = []
    for test in sorted((ROOT / "scripts/tests").glob("test_*.py")):
        name = test.name
        reads = recorded(name)
        if reads is not None and not reached(reads, changed):
            continue
        steps.append({"name": f"scripts test {name}", "cwd": ROOT, "traced": name,
                      "run": [sys.executable, "-B", "-c", TRACED, str(ROOT), name]})
    return steps


def save_reads(name, path, passed=True):
    """Add what a traced test file read (the JSON list at `path`, if any) to its record.

    A record only grows: another worktree's branch, or a run that skipped tests on this machine, may read less,
    and a missing read would let a change through untested. A failed run may have stopped before reading
    everything, so it also adds FAILED, which any change reaches; the next pass takes it out again. Each write
    replaces the file whole, so a run in another worktree never sees half of it."""
    store = reads_dir() / f"{name}.json"
    new = set(json.loads(Path(path).read_text(encoding="utf-8"))) if path else set()
    reads = ((recorded(name) or set()) - {FAILED}) | new if passed else (recorded(name) or set()) | new | {FAILED}
    store.parent.mkdir(parents=True, exist_ok=True)
    partial = store.with_name(f"{store.name}.{os.getpid()}.part")
    partial.write_text(json.dumps(sorted(reads), indent=1), encoding="utf-8")
    replace(partial, store)


def replace(partial, store, wait=0.05, tries=200):
    """os.replace, waiting while another process has the record open: Windows refuses to replace an open file
    (WinError 5), and a reader holds it only for one read, so 10 s is far beyond any real hold."""
    for attempt in range(tries):
        try:
            os.replace(partial, store)
            return
        except PermissionError:
            if attempt == tries - 1:
                partial.unlink(missing_ok=True)
                raise
            time.sleep(wait)


def app_code_naming(marks):
    """The app's code files whose text contains any of the marks."""
    found = []
    for path in git("ls-files", "app").splitlines():
        if path.startswith("app/node_modules/") or not path.endswith(CODE):
            continue
        try:
            text = (ROOT / path).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        if any(mark in text for mark in marks):
            found.append(path)
    return found


def runtime_loaders():
    """App files that load the runtime module, found by its module name."""
    return app_code_naming([RUNTIME_MARK])


def compiler_loaders():
    """App files that load the compiler module, found by its module name."""
    return app_code_naming([COMPILER_MARK])


def importers(deleted):
    """App files that still name a deleted file in a path (`./x`, `../src/x`). vitest related can't follow imports
    of a file that is gone, so its importers stand in for it. An index file is imported by its folder's name, and a
    data file is usually loaded by a pattern over its folder (`import.meta.glob('.../frame/*.json')`), so for those
    the folder's name counts too."""
    marks = set()
    for path in map(Path, deleted):
        marks.add("/" + path.stem)
        if path.stem == "index" or path.suffix not in CODE:
            marks.add("/" + path.parent.name)
    return app_code_naming(sorted(marks)) if marks else []


def app_tests(changed, crates):
    inputs = [p for p in changed if p.startswith(APP_INPUTS) and not p.startswith("app/node_modules/")]
    files = [p for p in inputs if (ROOT / p).is_file()]
    files += [p for p in importers([p for p in inputs if not (ROOT / p).exists()]) if p not in files]
    if RUNTIME_PACKAGE in crates:
        files += [p for p in runtime_loaders() if p not in files]
    if COMPILER_PACKAGE in crates:
        files += [p for p in compiler_loaders() if p not in files]
    if not files:
        return []
    if not (APP / "node_modules/vitest/vitest.mjs").is_file():
        raise Refused("the app's tests need its dependencies; run `npm ci --offline --cache vendor/npm` in app/")
    return [{"name": "build the runtime module", "cwd": ROOT,
             "run": ["cargo", "build", "-q", "--offline", "-p", RUNTIME_PACKAGE, "-p", COMPILER_PACKAGE, "--target",
                     "wasm32-unknown-unknown", "--release"]},
            {"name": f"vitest related ({len(files)} changed files)", "cwd": APP, "report": True,
             "run": ["node", "node_modules/vitest/vitest.mjs", "related", "--run", "--configLoader", "runner",
                     "--bail", "1", "--passWithNoTests", "--reporter=default", "--reporter=json",
                     *[str(ROOT / p) for p in files]]}]


def changed_paths(base):
    """What the tests will see differ from the base: committed and uncommitted changes, and new untracked files.
    Renames count as a deletion and an addition, as in ci_paths."""
    tracked = subprocess.run(["git", "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", base, "--"],
                             cwd=ROOT, capture_output=True, check=True, creationflags=HIDDEN).stdout
    untracked = subprocess.run(["git", "ls-files", "--others", "--exclude-standard", "-z"],
                               cwd=ROOT, capture_output=True, check=True, creationflags=HIDDEN).stdout
    names = (tracked + b"\0" + untracked).split(b"\0")
    return sorted({name.decode("utf-8", errors="surrogateescape") for name in names if name})


def plan(base):
    changed = changed_paths(base)
    rust, crates = rust_tests(changed, packages())
    return scripts_tests(changed) + rust + app_tests(changed, crates)


def stamp_key(base):
    """HEAD's tree and the base commit, or None while the working tree has changes or new files the tests would
    also see."""
    if git("status", "--porcelain", "--untracked-files=all"):
        return None
    return {"tree": git("rev-parse", "HEAD^{tree}"), "base": git("rev-parse", base)}


def is_ancestor(older, newer):
    return subprocess.run(["git", "merge-base", "--is-ancestor", older, newer], cwd=ROOT, capture_output=True,
                          creationflags=HIDDEN).returncode == 0


def read_progress(head, base):
    """The commit the last clean run here was made at and the steps it left, when HEAD is built on that commit and the
    run was planned against the same base commit (a run against a narrower base proves nothing before it)."""
    try:
        progress = json.loads(PROGRESS.read_text(encoding="utf-8"))
        since, left = progress["head"], progress["left"]
        if (not isinstance(since, str) or not isinstance(left, list) or progress.get("base") != base
                or not is_ancestor(since, head)):
            return None
        return since, [{**step, "cwd": ROOT / step["cwd"]} for step in left]
    except (OSError, ValueError, KeyError, TypeError):
        return None


def save_progress(head, base, left):
    PROGRESS.parent.mkdir(exist_ok=True)
    PROGRESS.write_text(json.dumps({"head": head, "base": base, "left": [{**step, "cwd": Path(step["cwd"]).relative_to(ROOT).as_posix()}
                                                           for step in left]}), encoding="utf-8")


def merged(left, planned):
    """The steps a run left, then those newly planned, without repeats; the app's tests last, after the runtime build."""
    steps = []
    for step in left + planned:
        if not any(step["name"] == s["name"] and step["run"] == s["run"] for s in steps):
            steps.append(step)
    return [s for s in steps if not s.get("report")] + [s for s in steps if s.get("report")]


def narrowed(step, left):
    """A vitest step that failed, as a run of only the test files not proven to pass in it (file filters reach every
    project; --exclude doesn't). Unchanged when nothing is known to be left."""
    if not left:
        return step
    return {"name": f"vitest run ({len(left)} test files left)", "cwd": step["cwd"], "report": True,
            "run": ["node", "node_modules/vitest/vitest.mjs", "run", "--configLoader", "runner", "--bail", "1",
                    "--passWithNoTests", "--reporter=default", "--reporter=json", *[str(APP / p) for p in sorted(left)]]}


def unproven(report):
    """The test files a failed vitest run's JSON report doesn't prove passed, as paths from app/: a file counts as passed
    only when its own status passed (an afterAll failure fails the file with every test passed) and it has at least one
    assertion, all passed, since --bail 1 reports cancelled files (no assertions) and skipped ones as passed. Empty when the report can't be read or names no failed file, so the failure can't be
    pinned to a file and the whole step is left."""
    try:
        results = json.loads(report.read_text(encoding="utf-8"))["testResults"]
        files = {Path(r["name"]).resolve().relative_to(APP.resolve()).as_posix():
                 r.get("status") == "passed" and bool(r.get("assertionResults")) and all(a.get("status") == "passed" for a in r["assertionResults"])
                 for r in results}
        if not any(r.get("status") == "failed" for r in results):
            return set()
        return {path for path, passed in files.items() if not passed}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return set()


def shown(step):
    """The command as a person would rerun it: a traced step is shown as the plain unittest run it wraps."""
    if step.get("traced"):
        return f"python -B -m unittest discover -s scripts/tests -p {step['traced']} -f"
    return " ".join(step["run"])


def run(steps, left=None):
    """Runs the steps in order, stopping at the first failure; left, if given, gets the steps not yet passed."""
    total = 0.0
    for number, step in enumerate(steps):
        # Each step says when it starts, so a log read while a long step runs shows which one it is.
        print(f"run          {step['name']}", flush=True)
        started = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="capsuleer-impacted-") as folder:
            reads, report = Path(folder) / "reads.json", Path(folder) / "report.json"
            command = step["run"] + ([str(reads)] if step.get("traced") else [])
            if step.get("report"):
                command = command[:3] + [f"--outputFile.json={report}"] + command[3:]
            result = subprocess.run(command, cwd=step["cwd"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                    text=True, encoding="utf-8", errors="replace", creationflags=HIDDEN)
            if step.get("traced"):
                save_reads(step["traced"], reads if reads.is_file() else None, passed=result.returncode == 0)
            if result.returncode and left is not None:
                left[:] = [narrowed(step, unproven(report)) if step.get("report") else step] + steps[number + 1:]
        seconds = time.monotonic() - started
        total += seconds
        if result.returncode:
            print(f"FAILED {step['name']} after {seconds:.1f}s, exit code {result.returncode}\n"
                  f"command: {shown(step)}\nlast {TAIL} lines of its output:", file=sys.stderr)
            for line in (result.stdout or "").splitlines()[-TAIL:]:
                print(f"  {line}", file=sys.stderr)
            return 1
        print(f"ok {seconds:7.1f}s  {step['name']}", flush=True)
    print(f"impacted tests: {len(steps)} steps passed in {total:.1f}s", flush=True)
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
        head = git("rev-parse", "HEAD") if key else None
        progress = read_progress(head, key["base"]) if head else None
        if progress:
            since, carried = progress
            steps = merged(carried, plan(since))
            print(f"impacted tests: since {since[:12]}, where the last run here stopped ({len(carried)} steps left), "
                  f"rather than {args.base}", flush=True)
        else:
            steps = plan(args.base)
        if args.list:
            for number, step in enumerate(steps, 1):
                listed = shown(step) + ("  (traced: its reads are saved)" if step.get("traced") else "")
                print(f"{number:3}. {step['name']}\n       {listed}")
            return 0
        left = []
        code = run(steps, left)
        if head:
            save_progress(head, key["base"], left if code else [])
        if code == 0 and key:
            STAMP.parent.mkdir(exist_ok=True)
            STAMP.write_text(json.dumps(key), encoding="utf-8")
        return code
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"impacted tests: {error}", file=sys.stderr)
        return 1
    except Refused as error:
        print(f"impacted tests: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
