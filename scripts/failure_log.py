#!/usr/bin/env python3
"""Check the platform failure log (packages/cas/failures.yaml, BRN-0126), and refuse a platform fix without an entry.

Usage: python -B scripts/failure_log.py [--range BASE..TIP [--branch NAME]] [--pre-push REMOTE]
With no option it checks the log in the working tree. --range checks the log at TIP and the commits after BASE.
--pre-push is what .githooks/pre-push runs: it reads Git's pushed refs on stdin and checks each branch from where
it left the default branch.

The log must match templates/schemas/failure-log.schema.json, with unique ids in order and every named test and
example file present; a test's name must appear in its file.

A set of commits fixes the platform when it changes the schemas, catalogue, compiler or the code that draws or runs
capsules (PLATFORM: the renderer in app/src, the runtime, store and Convex code, the agent tool; not their tests) and
either its branch is fix/... or one of its commits says so (a subject starting with Fix, or "fixes #N"; on a
feat/ branch only "fixes #N", since its own Fix commits are review work on the feature). It must then change
the log too, unless a commit message has a line "Failure-log: none, <why>" for a fix that isn't a platform failure.
Read-only; requires scripts/requirements.txt.
"""
import argparse
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

from validate_planning import RecordError, load_yaml, schema_check

LOG = 'packages/cas/failures.yaml'
PLATFORM = ('capsuleer-schemas/schemas/', 'capsuleer-schemas/catalogue/', 'crates/capsule-compiler/src/',
            'app/src/', 'app/convex/', 'crates/capsule-runtime/src/', 'crates/capsule-runtime-wasm/src/',
            'crates/capsule-store/src/', 'scripts/dev_store.py', 'scripts/agent-tool/')
# A test or a fixture beside platform code is not the platform changing.
NOT_PLATFORM = re.compile(r'(?:^|/)(?:tests?|fixtures)/|\.test\.[cm]?[jt]sx?$')
FIX_BRANCH = re.compile(r'^(?:refs/heads/)?fix/')
FIX_SUBJECT = re.compile(r'\Afix(?:es|ed)?\b', re.I)
FIX_ISSUE = re.compile(r'\bfix(?:es|ed)? #\d+', re.I)
OWN_WORK = re.compile(r'^(?:refs/heads/)?feat/')
NOT_A_FAILURE = re.compile(r'^failure-log: none[\s,:;(-]+\S', re.I | re.M)
ZERO = re.compile(r'^0+$')
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def git(root, *args):
    result = subprocess.run(['git', *args], cwd=root, capture_output=True, text=True, encoding='utf-8',
                            errors='replace', creationflags=HIDDEN)
    if result.returncode:
        raise RecordError(f'git {" ".join(args)}: {result.stderr.strip()}')
    return result.stdout


def working_tree(root):
    root = Path(root)

    def read(path):
        file = root / path
        return file.read_text(encoding='utf-8') if file.is_file() else None
    return read


def at_commit(root, rev):
    def read(path):
        try:
            return git(root, 'show', f'{rev}:{path}')
        except RecordError:
            return None
    return read


def check_log(root, read):
    """Check the log read through read(path) -> text or None. Returns the entries."""
    text = read(LOG)
    if text is None:
        raise RecordError(f'{LOG} is missing')
    data = load_yaml(text, LOG)
    schema_check(Path(root), 'failure-log.schema.json', data, LOG)
    previous = 0
    for entry in data['failures']:
        number = int(entry['id'][5:])
        if number <= previous:
            raise RecordError(f'{LOG}: {entry["id"]} is out of order or repeated')
        previous = number
        files = list(entry.get('examples', []))
        files += [entry['concerns'][key] for key in ('schema', 'code') if key in entry['concerns']]
        test = entry.get('test')
        for path in files + ([test['file']] if test else []):
            if '..' in PurePosixPath(path).parts or read(path) is None:
                raise RecordError(f'{LOG}: {entry["id"]} names {path}, which is not in the repository')
        # A title may sit in a quoted string, so its quotes may be escaped there.
        names = {test['name'], test['name'].replace("'", "\\'"), test['name'].replace('"', '\\"')} if test else ()
        if test and not any(name in read(test['file']) for name in names):
            raise RecordError(f'{LOG}: {entry["id"]} names test "{test["name"]}", which {test["file"]} does not declare')
    return data['failures']


def unlogged_fix(root, base, tip, branch=''):
    """The reason the commits after base up to tip need a log entry they lack, or None."""
    changed = git(root, 'diff', '--name-only', '--no-renames', base, tip).splitlines()
    platform = sorted(path for path in changed if path.startswith(PLATFORM) and not NOT_PLATFORM.search(path))
    if not platform or LOG in changed:
        return None
    messages = git(root, 'log', '--format=%H%n%B%x00', f'{base}..{tip}').split('\0')
    if any(NOT_A_FAILURE.search(message) for message in messages):
        return None
    fixes = [message.split('\n', 1) for message in (m.strip() for m in messages) if message]
    # A feat/ branch's own "Fix ..." commits are review work on the feature; "fixes #N" is a failure found elsewhere.
    fixes = [(sha[:8], body) for sha, body in fixes
             if FIX_ISSUE.search(body) or (FIX_SUBJECT.match(body) and not OWN_WORK.match(branch))]
    if not (FIX_BRANCH.match(branch) or fixes):
        return None
    why = f'branch {branch}' if FIX_BRANCH.match(branch) else f'commit {fixes[0][0]} "{fixes[0][1].splitlines()[0]}"'
    return (f'{why} fixes the platform ({", ".join(platform[:3])}{", ..." if len(platform) > 3 else ""}) '
            f'but adds no entry to {LOG}.\nAdd one (the workflow skill, Failure log, says how), or, if this fix is '
            f'not a platform failure, add the line "Failure-log: none, <why>" to a commit message.')


def default_branch(root):
    for ref in ('refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/heads/main'):
        try:
            return git(root, 'rev-parse', '--verify', '--quiet', ref).strip()
        except RecordError:
            continue
    raise RecordError('found no default branch (origin/HEAD, origin/main or main)')


def check_range(root, base, tip, branch=''):
    check_log(root, at_commit(root, tip))
    problem = unlogged_fix(root, base, tip, branch)
    if problem:
        raise RecordError(problem)


def pre_push(root, lines):
    main = None
    for line in lines:
        parts = line.split()
        if len(parts) != 4 or ZERO.match(parts[1]):
            continue
        tip, remote_ref = parts[1], parts[2]
        main = main or default_branch(root)
        base = git(root, 'merge-base', main, tip).strip()
        # The branch as pushed: git push origin HEAD names the local ref HEAD, never the branch.
        branch = remote_ref.removeprefix('refs/heads/')
        if base != tip:
            check_range(root, base, tip, branch)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--range', metavar='BASE..TIP')
    parser.add_argument('--branch', default='')
    parser.add_argument('--pre-push', metavar='REMOTE', nargs='*')
    args = parser.parse_args()
    try:
        if args.pre_push is not None:
            pre_push(args.root, sys.stdin.read().splitlines())
            return 0
        if args.range:
            base, _, tip = args.range.partition('..')
            check_range(args.root, base, tip or 'HEAD', args.branch)
        else:
            check_log(args.root, working_tree(args.root))
    except (OSError, ValueError) as exc:
        print(f'Failure log check refused: {exc}', file=sys.stderr)
        return 1
    print('Failure log check passed.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
