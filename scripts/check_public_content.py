#!/usr/bin/env python3
"""Refuse commits that carry personal identifiers into the public monorepo.

Patterns live in `.public-content-patterns`: per-clone, gitignored, one regular
expression per line, `#` starts a comment. Linked worktrees inherit the primary
checkout's patterns and may add their own. The files themselves name the
identifiers that must never be published, so they stay out of git.

Modes:
  (default)      scan the added lines of the staged diff — what the commit would publish.
  --check-msg F  scan every line of the file F (a commit message).

Hits are reported by file and line number only; the matched text is never echoed, so the check cannot itself
leak what it catches. Exit 1 on any hit. Missing or empty pattern files warn and exit 0: a fresh clone is not blocked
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
    common = Path(subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                 cwd=root, capture_output=True, text=True, check=True).stdout.strip())
    paths = [root / PATTERNS_FILE]
    # In a conventional clone the common .git directory belongs to the primary checkout.
    if common.name == ".git":
        paths.insert(0, common.parent / PATTERNS_FILE)
    compiled: list[re.Pattern[str]] = []
    for path in dict.fromkeys(p.resolve() for p in paths):
        if not path.exists():
            continue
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
    if not compiled:
        print(f"public-content check: no active patterns in {PATTERNS_FILE}; skipping "
              f"(configure it in the primary checkout or this worktree).", file=sys.stderr)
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
    diff = subprocess.run(["git", "diff", "--cached", "--unified=0", "--no-color", "--no-ext-diff", "--no-textconv"],
                          capture_output=True, text=True, encoding="utf-8", errors="replace", check=True).stdout
    lines: list[tuple[str, int, str]] = []
    path, new_lineno, in_hunk = None, 0, False
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            path, in_hunk = None, False
        elif line.startswith("@@ "):
            m = re.match(r"@@ -\d+(?:,\d+)? \+(\d+)", line)
            in_hunk = m is not None
            new_lineno = int(m.group(1)) - 1 if m else 0
        elif not in_hunk and line.startswith("+++ "):
            target = line[4:]
            path = None if target == "/dev/null" else target[2:] if target.startswith("b/") else target
        elif in_hunk and path is not None:
            if line.startswith("+"):
                new_lineno += 1
                lines.append((path, new_lineno, line[1:]))
            elif line.startswith(" "):
                new_lineno += 1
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
