#!/usr/bin/env python3
"""The checks the pre-push hook runs besides the failure log, each only when the pushed commits change files under
the path it checks:

  app/                 npx tsc -b, in app/ (vitest does not type-check)
  PRD/                 the planning check, scripts/validate_planning.py
  capsuleer-schemas/   node --test frame-examples.test.mjs, in capsuleer-schemas/ (no vitest project runs it)

Usage: python -B scripts/push_checks.py [--root DIR] [--range BASE..TIP] [REMOTE ...]
With --range it checks that range. Without it, it reads Git's pushed refs on stdin (what .githooks/pre-push gives
it) and checks each branch from where it left the default branch. Checks run in the order above and stop at the first
failure. Every child process starts hidden. A check reads the working tree, so a pushed commit that is not the
checked-out one is not checked (the hook says so), and a check whose path has uncommitted changes refuses the push.
"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys

from failure_log import ZERO, default_branch, git
from validate_planning import RecordError

HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
# What each check watches, what it runs and from where; node and npx are looked up when the check runs.
CHECKS = (
    # --no-install: npx never fetches a package; without app/node_modules it would run the unrelated `tsc` package.
    ('app/', 'type check (npx tsc -b in app/)', ('npx', '--no-install', 'tsc', '-b'), 'app'),
    ('PRD/', 'planning check (scripts/validate_planning.py)',
     (sys.executable, '-B', 'scripts/validate_planning.py'), '.'),
    ('capsuleer-schemas/', 'schema examples (node --test frame-examples.test.mjs in capsuleer-schemas/)',
     ('node', '--test', 'frame-examples.test.mjs'), 'capsuleer-schemas'),
)


def program(root, name):
    """The command's full path: PATH first, then the Node that README Setup puts in temp/node."""
    found = shutil.which(name)
    if found:
        return found
    for folder in sorted(Path(root, 'temp', 'node').glob('*')):
        for candidate in (folder / name, folder / f'{name}.cmd', folder / 'bin' / name):
            if candidate.is_file():
                return str(candidate)
    raise RecordError(f'{name} was not found on PATH or in temp/node (README Setup); the check cannot run')


def run(root, label, command, where):
    """Run one check hidden; it passes or raises RecordError with the command's own output."""
    command = list(command)
    if command[0] == 'npx':
        # npx --no-install still runs a cached copy of an unrelated package of the same name when the project's own
        # is missing, so the project's own binary must be there.
        tool, bin_folder = command[2], Path(root, where, 'node_modules', '.bin')
        missing = (f'{where}/node_modules is missing' if not bin_folder.is_dir() else
                   f'{where}/node_modules/.bin/{tool} is missing' if not any(
                       (bin_folder / name).is_file() for name in (tool, f'{tool}.cmd')) else None)
        if missing:
            raise RecordError(f'{label} cannot run: {missing}. Run npm ci --offline --cache vendor/npm in {where}/ '
                              f'(README Setup), then push again.')
    if command[0] in ('npx', 'node'):
        command[0] = program(root, command[0])
    result = subprocess.run(command, cwd=Path(root, where), capture_output=True, text=True, encoding='utf-8',
                            errors='replace', creationflags=HIDDEN, stdin=subprocess.DEVNULL)
    if result.returncode:
        output = (result.stdout + result.stderr).strip()
        raise RecordError(f'{label} failed (exit {result.returncode}):\n{output}')


def pushed_changes(root, lines):
    """The paths the pushed branches change from where they left the default branch, and the refs not checked."""
    changed, skipped, main = set(), [], None
    head = git(root, 'rev-parse', 'HEAD').strip()
    for line in lines:
        parts = line.split()
        if len(parts) != 4 or ZERO.match(parts[1]):
            continue
        tip, remote_ref = parts[1], parts[2]
        main = main or default_branch(root)
        base = git(root, 'merge-base', main, tip).strip()
        paths = set(git(root, 'diff', '--name-only', '--no-renames', base, tip).splitlines())
        if tip != head and any(path.startswith(prefix) for path in paths for prefix, *_ in CHECKS):
            skipped.append(remote_ref)
        else:
            changed |= paths
    return changed, skipped


def uncommitted(root, prefix):
    """Uncommitted changes under prefix, untracked files included: a check reads the working tree, so with any of
    these it would check them rather than the pushed commit."""
    return git(root, 'status', '--porcelain', '--untracked-files=all', '--', prefix).splitlines()


def check_changes(root, changed):
    """Run the checks whose path the changes touch, stopping at the first failure; returns the labels that ran."""
    ran = []
    for prefix, label, command, where in CHECKS:
        if any(path.startswith(prefix) for path in changed):
            edits = uncommitted(root, prefix)
            if edits:
                shown = '\n'.join(edits[:10]) + ('\n...' if len(edits) > 10 else '')
                raise RecordError(f'{label} cannot run: {prefix} has uncommitted changes, and the check reads the '
                                  f'working tree, so it would check them instead of the pushed commit. Commit or '
                                  f'stash them, then push again.\n{shown}')
            run(root, label, command, where)
            ran.append(label)
    return ran


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--range', metavar='BASE..TIP')
    parser.add_argument('remote', nargs='*')
    args = parser.parse_args()
    try:
        if args.range:
            base, _, tip = args.range.partition('..')
            changed = set(git(args.root, 'diff', '--name-only', '--no-renames', base, tip or 'HEAD').splitlines())
            skipped = []
        else:
            changed, skipped = pushed_changes(args.root, sys.stdin.read().splitlines())
        for ref in skipped:
            print(f'Pre-push checks skipped for {ref}: it is not the checked-out commit, and a check reads the '
                  f'working tree. Check out the branch and push again to have them run.', file=sys.stderr)
        ran = check_changes(args.root, changed)
    except (OSError, ValueError) as exc:
        print(f'Pre-push check refused: {exc}', file=sys.stderr)
        return 1
    print(f'Pre-push checks passed ({", ".join(ran) if ran else "none apply to these changes"}).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
