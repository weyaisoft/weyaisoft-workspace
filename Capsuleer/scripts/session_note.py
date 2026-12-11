#!/usr/bin/env python3
"""Write .fleet/last-session.md at session end: the branch, the commits made in the session and the uncommitted files.

Usage: <validation-python> scripts/session_note.py [--root PATH]   (reads the SessionEnd event JSON on stdin)
Everything comes from Git; nothing is typed by an agent. The SessionStart brief (session_brief.py) records where
each session started in .fleet/sessions/<session id>.json and shows the note to the next session. Both files are
git-ignored. Prints nothing on success; a failure prints one line to stderr and exits 1. Each run appends one line
to the PC's Fleet event log (counts only, never commit subjects or file names) when Fleet's PC setup installed it.
"""
import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time

NOTE = '.fleet/last-session.md'
SESSIONS = '.fleet/sessions'
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)  # Never open a console window on Windows.
STDIN_TIMEOUT = 2  # Seconds to wait for the host's event; hosts write it at once, and an open stdin must not hold us.


_EVENTS = None


def log_event(*args, **kwargs):
    """Append one line to the Fleet event log (fleet_events.py beside this file, else the PC's installed copy under
    ~/.fleet/memory, which Fleet's PC setup installs). Never raises: a failure to log changes nothing."""
    global _EVENTS
    try:
        if _EVENTS is None:
            _EVENTS = sys.modules.get('fleet_events') or False
            folders = (os.path.dirname(os.path.abspath(__file__)),
                       os.environ.get('FLEET_MEMORY_HOME') or os.path.join(os.path.expanduser('~'), '.fleet', 'memory'))
            for folder in folders if not _EVENTS else ():
                candidate = os.path.join(folder, 'fleet_events.py')
                if os.path.isfile(candidate):
                    import importlib.util
                    spec = importlib.util.spec_from_file_location('fleet_events', candidate)
                    module = importlib.util.module_from_spec(spec)
                    spec.loader.exec_module(module)
                    _EVENTS = sys.modules['fleet_events'] = module
                    break
        return _EVENTS.record(*args, **kwargs) if _EVENTS else None
    except Exception:
        return None


def git(root, *args):
    """Stdout of a git command, or None when it fails."""
    environment = {key: value for key, value in os.environ.items() if key not in ('GIT_DIR', 'GIT_WORK_TREE')}
    try:
        result = subprocess.run(['git', *args], cwd=root, env=environment, capture_output=True, text=True,
                                encoding='utf-8', errors='replace', stdin=subprocess.DEVNULL, shell=False,
                                creationflags=HIDDEN)
    except OSError:
        return None
    return result.stdout if result.returncode == 0 else None


def parse_event(data):
    """The event in these bytes, or None while they are not yet one whole JSON value. PowerShell pipes can prefix
    a byte-order mark."""
    try:
        return json.loads(data.decode('utf-8-sig') or '{}')
    except ValueError:
        return None


def read_event(stats=None):
    """The hook event from stdin, or {} when there is none (a manual run). Reading stops at the end of input or at
    the end of the first whole JSON value, whichever comes first; a stdin that stays open with nothing more on it
    (a parent that never closes it) is given up after STDIN_TIMEOUT seconds, and stats, when given, records that."""
    if sys.stdin is None or sys.stdin.isatty():
        return {}
    chunks, done = [], threading.Event()

    def drain():  # os.read on the raw descriptor: an abandoned read holds no Python lock at exit.
        try:
            descriptor = sys.stdin.fileno()
            while True:
                chunk = os.read(descriptor, 65536)
                if not chunk:
                    break
                chunks.append(chunk)
                if parse_event(b''.join(chunks)) is not None:
                    break
        except (OSError, ValueError):
            pass
        done.set()

    threading.Thread(target=drain, daemon=True).start()
    if not done.wait(STDIN_TIMEOUT):
        if stats is not None:
            stats['stdin'] = 'timeout'
        return {}
    event = parse_event(b''.join(chunks))
    return event if isinstance(event, dict) else {}


def session_key(event):
    """A file-safe form of the host's session id, or None without one."""
    value = event.get('session_id')
    key = re.sub(r'[^A-Za-z0-9._-]', '_', value)[:128] if isinstance(value, str) else ''
    return key.strip('.') or None


def now():
    return datetime.now().astimezone().isoformat(timespec='minutes')


def branch(root):
    name = (git(root, 'symbolic-ref', '--short', '-q', 'HEAD') or '').strip()
    if name:
        return name
    head = (git(root, 'rev-parse', '--short', 'HEAD') or '').strip()
    return 'detached at ' + head if head else 'none'


def head(root):
    return (git(root, 'rev-parse', '-q', '--verify', 'HEAD') or '').strip() or None


def record_start(root, event):
    """Remember where this session started. A resumed or compacted session keeps its first record."""
    key = session_key(event)
    if key is None or git(root, 'rev-parse', '--show-toplevel') is None:
        return
    path = Path(root) / SESSIONS / (key + '.json')
    if path.exists():
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {'session_id': event['session_id'], 'started': now(), 'branch': branch(root), 'head': head(root)}
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    temporary.replace(path)


def start_record(path):
    """The session's start record, or None when it is missing or malformed (the note then says commits are unknown)."""
    try:
        start = json.loads(path.read_text(encoding='utf-8')) if path and path.is_file() else None
    except (OSError, ValueError):
        return None
    if not isinstance(start, dict) or not all(isinstance(start.get(key), str) for key in ('started', 'branch')):
        return None
    commit = start.get('head')
    # A commit ID only: anything else would reach git as an argument, and one starting with '-' as an option.
    if commit is not None and not (isinstance(commit, str) and re.fullmatch(r'[0-9a-f]{40}|[0-9a-f]{64}', commit)):
        return None
    return start


def commits(root, start):
    """`hash subject` lines for commits on HEAD since the session started, oldest first; None when unknown."""
    if start is None:
        return None
    if start.get('head') is None:  # The repository had no commits when the session started.
        output = git(root, 'log', '--reverse', '--format=%h %s', 'HEAD') if head(root) else ''
    else:
        output = git(root, 'log', '--reverse', '--format=%h %s', start['head'] + '..HEAD')
    return None if output is None else output.splitlines()


def uncommitted(root):
    """`XY path` lines from git status, untracked folders collapsed as Git shows them."""
    output = git(root, 'status', '--porcelain=v1', '-z')
    if output is None:
        return None
    lines, fields = [], output.split('\0')
    index = 0
    while index < len(fields):
        entry = fields[index]
        index += 1
        if len(entry) < 4:
            continue
        status, path = entry[:2], entry[3:]
        if status[0] in 'RC':  # Renames and copies carry the old path as the next field.
            path = fields[index] + ' -> ' + path
            index += 1
        lines.append(status.replace(' ', '.') + ' ' + path)
    return lines


def note(root, event, stats=None):
    """The note text. stats, when given, receives the commit and uncommitted-file counts (None when unknown)."""
    key = session_key(event)
    path = Path(root) / SESSIONS / (key + '.json') if key else None
    start = start_record(path)
    lines = ['# Last session', '']
    started = f"started {start['started']} on {start['branch']}, " if start else ''
    lines.append(f"Session {event.get('session_id', 'unknown')}: {started}ended {now()}.")
    lines.append('Branch at end: ' + branch(root))
    made = commits(root, start)
    if made is None:
        lines.append('Commits: unknown (no record of where the session started).')
    else:
        lines.append(f'Commits this session ({len(made)}):' if made else 'Commits this session: none.')
        lines.extend('- ' + line for line in made)
    changed = uncommitted(root)
    if changed is None:
        lines.append('Uncommitted files: unknown (git status failed).')
    else:
        lines.append(f'Uncommitted files ({len(changed)}):' if changed else 'Uncommitted files: none.')
        lines.extend('- ' + line for line in changed)
    if stats is not None:
        stats.update(commits=None if made is None else len(made), uncommitted=None if changed is None else len(changed))
    return '\n'.join(lines) + '\n', path


def write(root, event, stats=None):
    """Write the note and drop the session's start record. Outside a Git repository there is nothing to note."""
    root = Path(root)
    if git(root, 'rev-parse', '--show-toplevel') is None:
        return None
    text, start = note(root, event, stats)
    target = root / NOTE
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(target.name + '.tmp')
    temporary.write_text(text, encoding='utf-8')
    temporary.replace(target)
    if start is not None:
        start.unlink(missing_ok=True)
    return target


def read(root):
    """The last note, or None."""
    path = Path(root) / NOTE
    try:
        return path.read_text(encoding='utf-8').strip() or None
    except OSError:
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    started, event, stats = time.perf_counter(), read_event(), {}
    try:
        target = write(args.root, event, stats)
    except OSError as exc:
        log_event('session-note', 'SessionEnd', 'failed', 'write-error', 'The session note could not be written',
                  hook_input=event, cwd=str(args.root), started=started, detail={'errors': [type(exc).__name__]})
        print(f'Session note not written: {exc}', file=sys.stderr)
        return 1
    if target is None:
        log_event('session-note', 'SessionEnd', 'nothing', 'not-git', 'Not a Git repository, so no note',
                  hook_input=event, cwd=str(args.root), started=started)
    else:
        log_event('session-note', 'SessionEnd', 'recorded', 'note', None, hook_input=event, cwd=str(args.root),
                  started=started, detail=stats)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
