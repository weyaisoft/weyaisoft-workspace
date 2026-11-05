# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Probe a ticket's brief on main before it opens: run every gate on the lead's spike commit and record what it touched
and what broke, so ticket_check.py can refuse a Scope that leaves any of it out.

The lead makes the ticket's riskiest done line in miniature on a branch from origin/main (bump the version, add the
renderer and one capsule using it, delete the file), commits it, and runs this from that checkout:

    python -B scripts/probe_brief.py NAME [--gates cargo,node,tsc,app,screen,py,generated] [--live "COMMAND"]

It writes temp/probes/NAME.json with the commit, its base on origin/main, the files the spike touched, each gate's
result and every failing test file. Unlike the test runs elsewhere, the gates don't stop at the first failure: the
probe's whole job is the complete list. --live runs one more command (for example scripts/cas.py against a copy of
owner's store) and records its exit code and last lines. Every child process starts hidden.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
ANSI = re.compile(r"\x1b\[[0-9;]*m")
FRAME = "packages/cas/frame"
GATES = {
    "cargo": (["cargo", "test", "--offline", "--no-fail-fast"], "."),
    "node": (["node", "--test", "--test-reporter=tap"], "capsuleer-schemas"),
    "tsc": (["npx", "tsc", "-b"], "app"),
    "app": (["npm", "--ignore-scripts", "test"], "app"),
    "screen": (["node", "screen-check.mjs", "--faults", "cas-image.json", "demo-image.json"], "app"),
    "py": ([sys.executable, "-B", "-m", "unittest", "discover", "-s", "scripts/tests"], "."),
}
RUNTIME = ["cargo", "build", "-q", "-p", "capsule-runtime-wasm", "--target", "wasm32-unknown-unknown", "--release", "--offline"]


def run(command, cwd, shell=False):
    result = subprocess.run(command, cwd=ROOT / cwd, capture_output=True, text=True, encoding="utf-8",
                            errors="replace", creationflags=HIDDEN, shell=shell or sys.platform == "win32")
    return result.returncode, ANSI.sub("", result.stdout + result.stderr)


def git(*args):
    code, out = run(["git", *args], ".")
    if code:
        raise SystemExit(f"git {' '.join(args)} failed: {out.strip()}")
    return out.strip()


def crate_dirs():
    """Cargo package name to its directory, from every Cargo.toml in the workspace (vendored crates excluded)."""
    found = {}
    for toml in ROOT.glob("**/Cargo.toml"):
        rel = toml.parent.relative_to(ROOT).as_posix()
        if rel.startswith(("vendor", "fork/vendor", "target")) or "/target/" in rel:
            continue
        if match := re.search(r'(?m)^name\s*=\s*"([^"]+)"', toml.read_text(encoding="utf-8", errors="replace")):
            found.setdefault(match.group(1), rel)
    return found


def failing_files(gate, output, crates=None):
    """The test files a gate's output names as failing, as repository paths."""
    files = set()
    if gate == "cargo":
        crates = crates if crates is not None else crate_dirs()
        for package, kind, target in re.findall(r"-p ([\w-]+) --(test|lib|bin)\b ?([\w-]*)", output):
            base = crates.get(package, f"crates/{package}")
            files.add(f"{base}/tests/{target}.rs" if kind == "test" and target else f"{base}/src/")
    elif gate == "node":
        # TAP names the test, not its file; each failure's YAML block carries location: '<path>:<line>:<col>'.
        failing = False
        for line in output.splitlines():
            if re.match(r"\s*not ok \d+ - ", line):
                failing = True
            elif failing and (match := re.search(r"location: '.*?([\w.-]+\.m?js):\d+:\d+'", line)):
                files.add(f"capsuleer-schemas/{match.group(1)}")
                failing = False
    elif gate == "app":
        files.update(f"app/{name}" for name in re.findall(r"FAIL\s+(?:\S+\s+)?([\w./-]+\.test\.[mc]?[jt]sx?)", output))
    elif gate == "py":
        # unittest prints "FAIL: test_x (test_module.Class.test_x)"; a module that fails to import shows as
        # "ERROR: test_module (unittest.loader._FailedTest.test_module)".
        for test, where in re.findall(r"^(?:FAIL|ERROR): (\w+) \(([\w.]+)\)", output, re.M):
            module = test if where.startswith("unittest.loader.") else where.split(".")[0]
            files.add(f"scripts/tests/{module}.py")
    elif gate == "screen" and "screen-check:" in output:
        files.add("app/screen-check.mjs")
    return sorted(files)


def generated():
    """Each generated file whose check fails on the spike: it belongs in Scope, rebuilt from sources."""
    frame = sorted(p.relative_to(ROOT).as_posix() for p in (ROOT / FRAME).glob("*.json"))
    manual = [p for p in frame if not p.endswith("text.en-GB.json")]
    capc = ["cargo", "run", "--offline", "-q", "-p", "capsule-compiler", "--bin", "capc", "--"]
    checks = {
        "crates/capsule-types/src/generated.rs": (["node", "crates/capsule-types/generate.mjs", "--check"], "."),
        "capsuleer-schemas/matrix/report.json": ([*capc, "matrix", "--check"], "."),
        "packages/cas/manual.md": ([*capc, "manual", "--check", "--output", "packages/cas/manual.md", *manual], "."),
    }
    stale = [path for path, (command, cwd) in checks.items() if run(command, cwd)[0]]
    scratch = ROOT / "temp/probes/emit"
    scratch.mkdir(parents=True, exist_ok=True)
    for name, sources in (("app/cas-image.json", frame), ("app/demo-image.json", [])):
        out = scratch / Path(name).name
        code, _ = run([*capc, "emit", "--output", str(out), *sources], ".")
        if code or not out.exists() or out.read_bytes() != (ROOT / name).read_bytes():
            stale.append(name)
    return sorted(stale)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("name", help="the probe's name, usually the draft's file name")
    parser.add_argument("--gates", default="cargo,node,tsc,app,screen,py,generated")
    parser.add_argument("--live", help="one more command, such as the ticket's live check")
    args = parser.parse_args()
    if not re.fullmatch(r"[\w.-]+", args.name):
        raise SystemExit("name: letters, digits, dot, dash and underscore only")
    if git("status", "--porcelain", "--untracked-files=no"):
        raise SystemExit("commit the spike first: the probe records a commit, not a working tree")
    commit = git("rev-parse", "HEAD")
    base = git("merge-base", "HEAD", "origin/main")
    record = {"name": args.name, "commit": commit, "base": base,
              "touched": git("diff", "--name-only", base, commit).splitlines(), "gates": {}, "failing": []}
    crates = crate_dirs()
    runtime_built = False
    for gate in args.gates.split(","):
        if gate == "generated":
            stale = generated()
            record["gates"]["generated"] = {"stale": stale}
            record["failing"].extend(stale)
            continue
        if gate not in GATES:
            raise SystemExit(f"unknown gate {gate}; known: {', '.join([*GATES, 'generated'])}")
        command, cwd = GATES[gate]
        if gate in ("app", "screen") and not runtime_built:
            # The app's tests load the runtime from target/; built from this spike, or they run an older tree's.
            code, output = run(RUNTIME, ".")
            if code:
                raise SystemExit(f"the runtime didn't build for the {gate} gate: {output.strip()[-2000:]}")
            runtime_built = True
        code, output = run(command, cwd)
        files = failing_files(gate, output, crates)
        record["gates"][gate] = {"exit": code, "failing": files, "tail": output.strip().splitlines()[-15:]}
        record["failing"].extend(files)
    if args.live:
        code, output = run(args.live, ".", shell=True)
        record["live"] = {"command": args.live, "exit": code, "tail": output.strip().splitlines()[-25:]}
    record["failing"] = sorted(set(record["failing"]))
    path = ROOT / "temp/probes" / f"{args.name}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(f"Probe: {commit[:12]} {path.relative_to(ROOT).as_posix()}")
    print(f"touched {len(record['touched'])} files; failing: {', '.join(record['failing']) or 'none'}")
    if "live" in record:
        print(f"live check exit {record['live']['exit']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
