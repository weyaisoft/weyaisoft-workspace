#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Run the Traceability workflow's checks locally, in its order, stopping at the first failure.

Usage: python -B scripts/ci.py --event pr|push [--base REF] [--list]
pr runs the quick gates the workflow runs on a pull request, then the tests the change reaches
(scripts/impacted_tests.py, local only); push runs every step, as on main.
The steps and their commands come from .github/workflows/traceability.yml and the selection from
scripts/ci_paths.py, so neither is copied here. Every child starts hidden; its output is kept and
only a failed step's last 40 lines are shown.
"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

import yaml

import ci_paths
import impacted_tests

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github/workflows/traceability.yml"
APP = ROOT / "app"
RUNTIME = ROOT / "target/wasm32-unknown-unknown/release/capsule_runtime_wasm.wasm"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)
EVENTS = {"pr": "pull_request", "push": "push"}
TAIL = 40
# What a local run does with the workflow's own keys. `uses` steps provision the runner and the `paths` step is
# ci_paths.selection, imported; anything else this script doesn't know is refused rather than guessed at.
RUN_KEYS = {"name", "id", "if", "env", "run", "working-directory"}


class Refused(Exception):
    pass


def steps(event, base, selected):
    """The workflow's run steps that the event and selection pick, in the workflow's order."""
    try:
        document = yaml.load(WORKFLOW.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
        listed = document["jobs"]["traceability"]["steps"]
    except (OSError, yaml.YAMLError, KeyError, TypeError) as error:
        raise Refused(f"cannot read the workflow's steps from {WORKFLOW}: {error}") from error
    terms = {"github.event_name == 'push'": event == "push",
             "steps.paths.outputs.compiled == 'true'": selected["compiled"],
             "steps.paths.outputs.app == 'true'": selected["app"]}
    expressions = {"${{ github.event.pull_request.base.sha || github.event.before }}": base,
                   "${{ github.event_name }}": EVENTS[event]}
    chosen = []
    for step in listed:
        if "run" not in step or step.get("id") == "paths":
            continue
        name = step.get("name") or step["run"].strip().splitlines()[0]
        unknown = set(step) - RUN_KEYS
        if unknown:
            raise Refused(f"step {name!r} uses {', '.join(sorted(unknown))}, which ci.py doesn't run locally")
        if "${{" in step["run"]:
            raise Refused(f"step {name!r} has a GitHub expression in its command, which ci.py can't evaluate")
        env = {}
        for key, value in (step.get("env") or {}).items():
            if "${{" in value and value not in expressions:
                raise Refused(f"step {name!r} sets {key} to {value}, which ci.py can't evaluate")
            env[key] = expressions.get(value, value)
        condition = step.get("if")
        if condition:
            clauses = [[term.strip() for term in clause.split(" && ")] for clause in condition.split(" || ")]
            unknown = [term for clause in clauses for term in clause if term not in terms]
            if unknown:
                raise Refused(f"step {name!r} has a condition ci.py doesn't know: {unknown[0]}")
            if not any(all(terms[term] for term in clause) for clause in clauses):
                continue
        chosen.append({"name": name, "run": step["run"].strip(), "env": env,
                       "cwd": ROOT / step.get("working-directory", ".")})
    return chosen


def check_builds(chosen):
    """App steps need the app's dependencies (unless an earlier step installs them) and the runtime module."""
    installs = False
    for step in chosen:
        if step["cwd"].resolve() != APP.resolve():
            continue
        if step["run"].startswith("npm ci"):
            installs = True
            continue
        if not installs and not (APP / "node_modules/vite/bin/vite.js").is_file():
            raise Refused(f"{step['name']!r} needs the app's dependencies; run "
                          "`npm ci --offline --cache vendor/npm` in app/")
        if not RUNTIME.is_file():
            raise Refused(f"{step['name']!r} needs the runtime module; run `cargo build -p capsule-runtime-wasm "
                          "--target wasm32-unknown-unknown --release --offline` from the repository root")


def bash(windows=None):
    """The workflow's run strings are bash scripts. On Windows that's Git's bash, never WSL's System32 one."""
    if windows if windows is not None else os.name == "nt":
        git = shutil.which("git")
        for folder in Path(git).resolve().parents[:3] if git else ():
            if (folder / "bin/bash.exe").is_file():
                return str(folder / "bin/bash.exe")
        raise Refused("Git for Windows' bash is missing; the workflow's steps are bash scripts. Install Git for Windows")
    found = shutil.which("bash")
    if not found:
        raise Refused("bash is missing; the workflow's steps are bash scripts")
    return found


def run(chosen, base, event):
    shell = bash()
    total = 0.0
    with tempfile.TemporaryDirectory(prefix="capsuleer-ci-") as temp:
        temp = Path(temp)
        (temp / "output").touch()
        # `python` in a step is the interpreter running this script (the validation venv), as setup-python makes it.
        common = {**os.environ, "PATH": str(Path(sys.executable).parent) + os.pathsep + os.environ.get("PATH", ""),
                  "TRACE_BASE": base, "TRACE_EVENT": EVENTS[event],
                  "RUNNER_TEMP": temp.as_posix(), "GITHUB_OUTPUT": (temp / "output").as_posix()}
        for step in chosen:
            # Each step says when it starts, so a log read while a long step runs shows which one it is.
            print(f"run          {step['name']}", flush=True)
            started = time.monotonic()
            try:
                # Actions runs a step's script with `bash -e`.
                result = subprocess.run([shell, "-e", "-c", step["run"]], cwd=step["cwd"], env={**common, **step["env"]},
                                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                        encoding="utf-8", errors="replace", creationflags=HIDDEN)
            except OSError as error:
                print(f"FAILED {step['name']}: could not start it: {error}\ncommand: {step['run']}", file=sys.stderr)
                return 1
            seconds = time.monotonic() - started
            total += seconds
            if result.returncode:
                output = (result.stdout or "") + (result.stderr or "")
                print(f"FAILED {step['name']} after {seconds:.1f}s, exit code {result.returncode}\n"
                      f"command: {step['run']}\nlast {TAIL} lines of its output:", file=sys.stderr)
                for line in output.splitlines()[-TAIL:]:
                    print(f"  {line}", file=sys.stderr)
                return 1
            print(f"ok {seconds:7.1f}s  {step['name']}", flush=True)
    print(f"workflow steps: {len(chosen)} passed in {total:.1f}s", flush=True)
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--event", choices=sorted(EVENTS), required=True)
    parser.add_argument("--base", default="origin/main", help="the ref a pr is compared with (default origin/main)")
    parser.add_argument("--list", action="store_true", help="print the steps it would run, and run nothing")
    args = parser.parse_args(argv)
    try:
        try:
            selected = ci_paths.selection(EVENTS[args.event], args.base, root=ROOT)
        except (OSError, subprocess.CalledProcessError) as error:
            said = error.stderr.decode("utf-8", "replace") if isinstance(getattr(error, "stderr", None), bytes) else ""
            raise Refused(f"comparing with {args.base} failed, so no checks were picked: {error}"
                          + (f"\n{said.strip()}" if said.strip() else "")) from error
        chosen = steps(args.event, args.base, selected)
        print(f"ci: {args.event} against {args.base}: compiled={str(selected['compiled']).lower()} "
              f"app={str(selected['app']).lower()}, {len(chosen)} steps", flush=True)
        if args.list:
            for number, step in enumerate(chosen, 1):
                where = "" if step["cwd"] == ROOT else f" (in {step['cwd'].relative_to(ROOT).as_posix()}/)"
                print(f"{number:3}. {step['name']}{where}")
                for line in step["run"].splitlines():
                    print(f"       {line}")
            if args.event == "pr":
                print("then the tests the change reaches:", flush=True)
                return impacted_tests.main(["--base", args.base, "--list"])
            return 0
        check_builds(chosen)
        code = run(chosen, args.base, args.event)
        if code == 0 and args.event == "pr":
            code = impacted_tests.main(["--base", args.base])
        # The one line that says the whole gate is over; nothing before it means the gate has finished.
        print(f"ci: gate {'passed' if code == 0 else 'failed'}", flush=True)
        return code
    except Refused as error:
        print(f"ci: {error}", file=sys.stderr)
        print("ci: gate failed", flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
