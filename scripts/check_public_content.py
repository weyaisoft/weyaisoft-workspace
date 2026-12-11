#!/usr/bin/env python3
"""Refuse commits that carry personal identifiers into the public monorepo.

The patterns live in `.public-content-patterns` at the repository root: per-clone, gitignored, one regular
expression per line, `#` starts a comment. The file itself names the identifiers that must never be published,
so it stays out of git, like `core.hooksPath`.

Modes:
  (default)      scan the added lines of the staged diff — what the commit would publish.
  --check-msg F  scan every line of the file F (a commit message).

Hits are reported by file and line number only; the matched text is never echoed, so the check cannot itself
leak what it catches. Exit 1 on any hit. A missing pattern file warns and exits 0: a fresh clone is not blocked
until the file is set up once, as with the hooks path.
"""
from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

PATTERNS_FILE = ".public-content-patterns"


def load_patterns(root: Path) -> list[re.Pattern[str]]:
    path = root / PATTERNS_FILE
    if not path.exists():
        print(f"public-content check: no {PATTERNS_FILE} at the repository root; skipping "
              f"(set the file up once per clone).")
        return []
    compiled: list[re.Pattern[str]] = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        try:
            compiled.append(re.compile(line))
        except re.error as exc:
            print(f"public-content check: {PATTERNS_FILE} line {n} is not a valid regular expression: {exc}",
                  file=sys.stderr)
            sys.exit(1)
    return compiled


def scan(lines, patterns, report) -> int:
    """lines: iterable of (label, lineno, text). Returns the hit count."""
    hits = 0
    for label, lineno, text in lines:
        for i, pattern in enumerate(patterns, 1):
            if pattern.search(text):
                print(f"public-content check: {label}:{lineno} matches pattern #{i} — remove the personal "
                      f"identifier or use the neutral form.", file=sys.stderr)
                hits += 1
                break  # one report per line is enough
    return hits


def staged_added_lines() -> list[tuple[str, int, str]]:
    diff = subprocess.run(["git", "diff", "--cached", "--unified=0", "--no-color"],
                          capture_output=True, text=True, encoding="utf-8", errors="replace", check=True).stdout
    lines: list[tuple[str, int, str]] = []
    path, new_lineno = None, 0
    for line in diff.splitlines():
        if line.startswith("+++ "):
            target = line[4:]
            path = None if target == "/dev/null" else target[2:] if target.startswith("b/") else target
        elif line.startswith("deleted file mode"):
            path = None
        elif line.startswith("@@ "):
            m = re.match(r"@@ -\d+(?:,\d+)? \+(\d+)", line)
            new_lineno = int(m.group(1)) - 1 if m else 0
        elif path is not None and line.startswith("+") and not line.startswith("+++"):
            new_lineno += 1
            lines.append((path, new_lineno, line[1:]))
    return lines


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-msg", metavar="FILE", help="scan a commit message file instead of the staged diff")
    args = parser.parse_args(argv)

    root = Path(subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True,
                               check=True).stdout.strip())
    patterns = load_patterns(root)
    if not patterns:
        return 0

    if args.check_msg:
        lines = [(str(args.check_msg), n, text)
                 for n, text in enumerate(Path(args.check_msg).read_text(encoding="utf-8",
                 errors="replace").splitlines(), 1)]
    else:
        lines = staged_added_lines()

    hits = scan(lines, patterns, print)
    if hits:
        print(f"public-content check: {hits} line(s) carry a personal identifier; the commit is refused.",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
