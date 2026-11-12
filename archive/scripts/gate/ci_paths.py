#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Select Cargo/Node CI checks from the event and PR diff; print a GitHub step output.

Usage: python -B scripts/ci_paths.py --base BASE [--head HEAD] [--event pull_request|push]
Pushes always select every check. For PRs, Git failures fail rather than skip checks.
"""
import argparse
from pathlib import Path
import subprocess
import sys

PREFIXES = ("crates/", "vendor/", ".cargo/", "capsuleer-schemas/", "tools/", ".github/")
# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0024 REQ-0027 ARC-0009 IMP-0013
# CAS capsules and the capc pipeline select the compiled steps too; the failure log is a record, checked always.
FULL_RUN_FILES = {"scripts/ci_paths.py", "scripts/tests/test_ci_paths.py",
                  "scripts/cas_pipeline.py", "scripts/tests/test_cas_pipeline.py",
                  "app/cas-image.json", "app/demo-image.json"}
CAS_PREFIX = "packages/cas/"
CAS_RECORDS = {"packages/cas/failures.yaml"}
APP_FULL_RUN_FILES = {".github/workflows/traceability.yml", "scripts/ci_paths.py", "scripts/tests/test_ci_paths.py"}
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def needs_compiled_checks(paths):
    return any(path in FULL_RUN_FILES or path.startswith(PREFIXES)
               or (path.startswith(CAS_PREFIX) and path not in CAS_RECORDS)
               or ("/" not in path and path.startswith("Cargo.")) for path in paths)


# trace: BRN-0007 REQ-0023 REQ-0027 REQ-0036 ARC-0012 IMP-0013 TST-0011
def needs_app_checks(paths):
    return any(path.startswith("app/") or path in APP_FULL_RUN_FILES for path in paths)


def changed_paths(base, head="HEAD", root=None):
    # Disable rename detection so moving code into a records path still checks the
    # removed source. NUL delimiters preserve spaces, tabs and newlines in names.
    result = subprocess.run(["git", "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", base, head, "--"],
                            cwd=root, capture_output=True, check=True, creationflags=HIDDEN)
    return [name.decode("utf-8", errors="surrogateescape") for name in result.stdout.split(b"\0") if name]


# scripts/ci.py imports this too, so the workflow and the local run select the same checks.
def selection(event, base, head="HEAD", root=None):
    """The step outputs for an event: {"compiled": bool, "app": bool}. Git failures raise."""
    # Main pushes must check the combined tree even if their diff is records-only.
    if event == "push":
        return {"compiled": True, "app": True}
    paths = changed_paths(base, head, root)
    return {"compiled": needs_compiled_checks(paths), "app": needs_app_checks(paths)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", default="HEAD")
    parser.add_argument("--event", choices=("pull_request", "push"), default="pull_request")
    args = parser.parse_args(argv)
    try:
        selected = selection(args.event, args.base, args.head, Path.cwd())
    except (OSError, subprocess.CalledProcessError) as exc:
        print(f"ci_paths: Git comparison failed: {exc}", file=sys.stderr)
        return 1
    for name, value in selected.items():
        print(f"{name}={'true' if value else 'false'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
