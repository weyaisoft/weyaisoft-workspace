#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Select Cargo/Node CI checks from a PR-base diff; print a GitHub step output.

Usage: python -B scripts/ci_paths.py --base BASE [--head HEAD]
Run from the repository root. Git failures fail the step rather than skip checks.
"""
import argparse
from pathlib import Path
import subprocess
import sys

PREFIXES = ("crates/", "vendor/", ".cargo/", "capsuleer-schemas/", "tools/")
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def needs_compiled_checks(paths):
    return any(path.startswith(PREFIXES) or ("/" not in path and path.startswith("Cargo.")) for path in paths)


def changed_paths(base, head="HEAD", root=None):
    # Disable rename detection so moving code into a records path still checks the
    # removed source. NUL delimiters preserve spaces, tabs and newlines in names.
    result = subprocess.run(["git", "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", base, head, "--"],
                            cwd=root, capture_output=True, check=True, creationflags=HIDDEN)
    return [name.decode("utf-8", errors="surrogateescape") for name in result.stdout.split(b"\0") if name]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", default="HEAD")
    args = parser.parse_args(argv)
    try:
        paths = changed_paths(args.base, args.head, Path.cwd())
    except (OSError, subprocess.CalledProcessError) as exc:
        print(f"ci_paths: Git comparison failed: {exc}", file=sys.stderr)
        return 1
    print(f"compiled={'true' if needs_compiled_checks(paths) else 'false'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
