"""Sync this folder with its Evo_Auth/ folder in the weyaisoft-workspace monorepo, through git subtree.

This checkout keeps its own layout (project files at the root, local branch main). The monorepo on GitHub holds the same
history under Evo_Auth/ on its own main. A hidden clone of the monorepo in temp/workspace does the subtree work, so nothing
outside this folder changes.

  C:/Users/owner/.fleet/python/Scripts/python.exe scripts/workspace_sync.py send [BRANCH] [--title T] [--body B]   put BRANCH (default: the current branch) on the
                                                                       monorepo as sync/BRANCH and open its pull request
  C:/Users/owner/.fleet/python/Scripts/python.exe scripts/workspace_sync.py merge BRANCH                           merge sync/BRANCH's pull request with a merge
                                                                       commit, then land
  C:/Users/owner/.fleet/python/Scripts/python.exe scripts/workspace_sync.py land                                   bring the monorepo's main back into the local main
                                                                       (fast-forward only) and delete merged branches

Pull requests must merge with a merge commit: a squash or rebase merge breaks the way land finds the local main's history.
The GitHub token is GITHUB_TOKEN in .env, handed to git and gh only through the environment (gh is git's credential
helper here); it is never printed, written to disk or put on a command line. Every child process starts hidden.
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = 'weyaisoft/weyaisoft-workspace'
URL = f'https://github.com/{REPO}.git'
PREFIX = 'Evo_Auth'
MAIN = 'main'
# This checkout's own line. Not 'master': with the monorepo as origin, Fleet's session-start clean-up treats a local
# master as merged into origin/main and deletes it; the default branch (main) is always kept.
LOCAL_MAIN = 'main'
WS = ROOT / 'temp' / 'workspace'
HIDDEN = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
CRED = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential']


class SyncError(Exception):
    pass


def token_env() -> dict:
    env = dict(os.environ)
    env_file = ROOT / '.env'
    if 'GH_TOKEN' not in env and env_file.exists():
        for line in env_file.read_text(encoding='utf-8').splitlines():
            key, sep, value = line.partition('=')
            if sep and key.strip() == 'GITHUB_TOKEN':
                env['GH_TOKEN'] = value.strip().strip('"').strip("'")
                break
    if not env.get('GH_TOKEN'):
        raise SyncError('no GitHub token: set GITHUB_TOKEN in .env')
    env['GIT_TERMINAL_PROMPT'] = '0'
    return env


ENV: dict = {}


def run(*args: str, cwd: Path = ROOT, check: bool = True) -> str:
    result = subprocess.run(list(args), cwd=cwd, env=ENV, capture_output=True, text=True, encoding='utf-8',
                            errors='replace', creationflags=HIDDEN)
    if check and result.returncode != 0:
        raise SyncError(f'{" ".join(args[:3])} failed: {(result.stderr or result.stdout).strip()[-600:]}')
    return result.stdout.strip()


def git(*args: str, cwd: Path = ROOT, check: bool = True) -> str:
    return run('git', *CRED, *args, cwd=cwd, check=check)


def remote_has(ref: str) -> bool:
    return bool(git('ls-remote', '--heads', 'origin', ref, cwd=WS))


def ensure_clone() -> None:
    """The hidden monorepo clone in temp/workspace, and origin on this checkout for fetching main."""
    if not (WS / '.git').exists():
        WS.parent.mkdir(exist_ok=True)
        git('clone', '--quiet', URL, str(WS))
    urls = git('remote', check=False).split()
    if 'origin' not in urls:
        git('remote', 'add', 'origin', URL)
    elif git('remote', 'get-url', 'origin') != URL:
        raise SyncError(f'origin here is not {URL}; fix it by hand')
    git('fetch', '--quiet', '--prune', 'origin', cwd=WS)


def ensure_main() -> None:
    """An empty monorepo gets one root commit on main, so pull requests have a base."""
    if remote_has(MAIN):
        return
    git('checkout', '--quiet', '--orphan', MAIN, cwd=WS)
    (WS / 'README.md').write_text('# weyaisoft-workspace\n\nWeyaisoft\'s monorepo: one folder per project.\n',
                                  encoding='utf-8')
    git('add', 'README.md', cwd=WS)
    git('commit', '--quiet', '-m', 'Start the workspace', cwd=WS)
    git('push', '--quiet', 'origin', MAIN, cwd=WS)
    git('fetch', '--quiet', 'origin', cwd=WS)


def send(branch: str | None, title: str | None, body: str | None) -> None:
    branch = branch or git('branch', '--show-current')
    if not branch:
        raise SyncError('not on a branch; name one')
    if git('status', '--porcelain', '--untracked-files=no'):
        raise SyncError('commit or stash the changes here first')
    head = git('rev-parse', '--verify', f'refs/heads/{branch}')
    ensure_clone()
    ensure_main()
    sync = f'sync/{branch}'
    if git('status', '--porcelain', cwd=WS):
        raise SyncError(f'{WS} has uncommitted changes; look before deleting anything there')
    base = f'origin/{sync}' if remote_has(sync) else f'origin/{MAIN}'
    git('checkout', '--quiet', '-B', sync, base, cwd=WS)
    git('fetch', '--quiet', str(ROOT), head, cwd=WS)
    if (WS / PREFIX).exists():
        git('subtree', 'merge', '--quiet', f'--prefix={PREFIX}', '-m', f'Sync {branch} into {PREFIX}/', 'FETCH_HEAD',
            cwd=WS)
    else:
        git('subtree', 'add', '--quiet', f'--prefix={PREFIX}', 'FETCH_HEAD', cwd=WS)
        # subtree add records the monorepo base as git-subtree-mainline, and split then counts every later main commit
        # without PREFIX/ (other projects' work) as this project's history, so land would pull it into the local main.
        # Naming the added commit's parent instead keeps split to this project's own commits (split skips it).
        parent = git('rev-parse', '-q', '--verify', f'{head}^', cwd=WS, check=False)
        if parent:
            git('commit', '--amend', '--quiet', '-m', f"Add '{PREFIX}/' from commit '{head}'\n\n"
                f'git-subtree-dir: {PREFIX}\ngit-subtree-mainline: {parent}\ngit-subtree-split: {head}', cwd=WS)
    git('push', '--quiet', '-u', 'origin', sync, cwd=WS)
    existing = run('gh', 'pr', 'list', '--repo', REPO, '--head', sync, '--state', 'open', '--json', 'url',
                   '--jq', '.[0].url')
    if existing:
        print(f'updated {existing}')
        return
    title = title or git('log', '-1', '--format=%s', head)
    if body is None:
        commits = git('log', '--format=- %s', f'{LOCAL_MAIN}..{head}', check=False) or '- (no new commits)'
        body = f'Evo_Auth branch `{branch}`, synced into `{PREFIX}/`.\n\n{commits}\n\nMerge with a merge commit.'
    print(run('gh', 'pr', 'create', '--repo', REPO, '--base', MAIN, '--head', sync, '--title', title, '--body', body))


def merge(branch: str) -> None:
    sync = branch if branch.startswith('sync/') else f'sync/{branch}'
    run('gh', 'pr', 'merge', sync, '--repo', REPO, '--merge')
    git('push', '--quiet', URL, '--delete', sync)
    land()


def split_onto() -> list[str]:
    """The --onto argument for split: the first parent of the mainline recorded by the first send, or nothing.

    split leaves out of its walk everything reachable from the recorded mainline and split commits, and knows a result
    only for those two. When the sent head was a merge commit, the second parent's side still reaches a commit it left
    out with no result, and split then works that out by calling itself once per ancestor, down the whole history,
    until the shell runs out of stack (a segmentation fault on Windows). --onto says every commit reachable from the
    given commit is already in the project's own layout and maps to itself, which is true of the mainline's parent
    (a commit of this checkout); the mainline itself must stay out, as split refuses a commit given a result twice."""
    log = git('log', '--reverse', '--format=%H%x1f%B%x1e', f'--grep=^git-subtree-dir: {PREFIX}$', f'origin/{MAIN}',
              check=False)
    for record in log.split('\x1e'):
        add, _, body = record.strip().partition('\x1f')
        mainline = next((l.split(': ', 1)[1].strip() for l in body.splitlines()
                         if l.startswith('git-subtree-mainline: ')), '')
        if not mainline:
            continue
        # Without the amend in send (a root head) the mainline is the monorepo parent, not one of our commits.
        if mainline == git('rev-parse', '-q', '--verify', f'{add}^1', check=False):
            return []
        onto = git('rev-parse', '-q', '--verify', f'{mainline}^', check=False)
        return [f'--onto={onto}'] if onto else []
    return []


def land() -> None:
    if git('branch', '--show-current') != LOCAL_MAIN:
        raise SyncError(f'switch to {LOCAL_MAIN} first')
    if git('status', '--porcelain', '--untracked-files=no'):
        raise SyncError('commit or stash the changes here first')
    ensure_clone()
    git('fetch', '--quiet', '--prune', 'origin')
    split = git('subtree', 'split', f'--prefix={PREFIX}', *split_onto(), f'origin/{MAIN}')
    if not split:
        raise SyncError(f'origin/{MAIN} has no {PREFIX}/ yet')
    ancestor = subprocess.run(['git', 'merge-base', '--is-ancestor', LOCAL_MAIN, split], cwd=ROOT, env=ENV,
                              capture_output=True, creationflags=HIDDEN).returncode == 0
    if not ancestor:
        raise SyncError(f'{LOCAL_MAIN} has commits the monorepo does not; send them, or a squash merge broke the link')
    git('merge', '--quiet', '--ff-only', split)
    # Skip branches checked out in a worktree (agents' worktrees): git refuses to delete them.
    merged = git('branch', '--merged', LOCAL_MAIN, '--format=%(if)%(worktreepath)%(then)%(else)%(refname:short)%(end)')
    for b in merged.splitlines():
        b = b.strip()
        if b and b != LOCAL_MAIN:
            git('branch', '-d', b)
            print(f'deleted merged branch {b}')
    print(f'{LOCAL_MAIN} is at {git("rev-parse", "--short", "HEAD")}, matching {REPO} {MAIN}/{PREFIX}')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('send')
    s.add_argument('branch', nargs='?')
    s.add_argument('--title')
    s.add_argument('--body')
    m = sub.add_parser('merge')
    m.add_argument('branch')
    sub.add_parser('land')
    args = parser.parse_args()
    try:
        ENV.update(token_env())
        if args.cmd == 'send':
            send(args.branch, args.title, args.body)
        elif args.cmd == 'merge':
            merge(args.branch)
        else:
            land()
    except SyncError as error:
        print(f'workspace_sync: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
