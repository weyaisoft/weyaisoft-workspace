#!/usr/bin/env python3
# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0024 REQ-0027 ARC-0009 IMP-0013
"""Check every CAS capsule with capc, stopping at the first refusal.

Usage: python -B scripts/cas_pipeline.py

CAS is one world, so every JSON document under packages/cas/ (subfolders included, in path order) goes to one
`capc check`. capc adds them to the installed schemas, catalogue, themes and shared valid-example world it loads
itself, so the examples are not passed again. capc stops after the first phase that refuses anything; this script
prints its diagnostics and exits with its code. With no documents there it checks nothing and says so.
Standard library only; capc runs offline through Cargo and starts hidden.
"""
from pathlib import Path
import subprocess
import sys

PACKAGES = "packages/cas"
CAPC = ["cargo", "run", "--offline", "--quiet", "-p", "capsule-compiler", "--bin", "capc", "--", "check"]
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows


def documents(root):
    folder = root / PACKAGES
    if not folder.is_dir():
        return []
    return sorted(path.relative_to(root).as_posix() for path in folder.rglob("*.json") if path.is_file())


def check(root, capc=CAPC):
    files = documents(root)
    if not files:
        print(f"cas_pipeline: no CAS documents under {PACKAGES}/, so nothing was checked")
        return 0
    try:
        result = subprocess.run([*capc, *files], cwd=root, capture_output=True, text=True, encoding="utf-8",
                                errors="replace", stdin=subprocess.DEVNULL, creationflags=HIDDEN)
    except OSError as exc:
        print(f"cas_pipeline: couldn't start capc ({' '.join(capc[:2])}), so CAS is unchecked: {exc}")
        return 1
    if result.returncode:
        print(f"cas_pipeline: capc refused CAS ({len(files)} documents, exit {result.returncode}):")
        print((result.stdout + result.stderr).strip())
        return result.returncode
    print(f"cas_pipeline: capc accepted {len(files)} CAS documents")
    return 0


def main(argv=None):
    if sys.argv[1:] if argv is None else argv:
        print(__doc__)
        return 2
    return check(Path(__file__).resolve().parents[1])


if __name__ == "__main__":
    sys.exit(main())
