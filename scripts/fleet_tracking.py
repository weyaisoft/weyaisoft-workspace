"""Check session tracking freshness without calling a model or rewriting records.

Hook mode reads a SessionStart, Stop or SessionEnd event on stdin. The Stop gate covers only
files this session changed since its baseline, asks once per distinct set of changes, and
never blocks for other sessions' unfinished reviews or for files changed before the session.

Agent commands (run with the seat's Python, e.g. `sh scripts/fleet_hook.sh python ...`):
  scripts/fleet_tracking.py --reviewed --session-key KEY [--no-update-reason TEXT]
  scripts/fleet_tracking.py --changed --session-key KEY
  scripts/fleet_tracking.py --user-change PATH [PATH ...] --session-key KEY
"""

import argparse
import ast
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import tempfile
import time


RECORDS = ('memory', 'decisions', 'patterns', 'changelog', 'PRD/brainstorm',
           'PRD/prd', 'PRD/architecture', 'PRD/implementation',
           'PRD/traceability', 'PRD/adoption')
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
LISTED = 8
LINE_ENDINGS = 'lf'  # Snapshots hash CRLF as LF; baselines without this mark are rebaselined.


def safe_path(root, relative):
    parts = PurePosixPath(relative)
    if parts.is_absolute() or '..' in parts.parts or '\\' in relative or ':' in relative:
        raise ValueError('Unsafe tracking path')
    path = root / relative
    for location in (path, *path.parents):
        if location == root:
            break
        if location.is_symlink() or (hasattr(location, 'is_junction') and location.is_junction()):
            raise ValueError('Linked tracking paths are not supported')
    return path


def git(root, arguments):
    result = subprocess.run(['git', '-C', str(root), *arguments], capture_output=True,
                            check=True, timeout=3, shell=False, creationflags=HIDDEN)
    return result.stdout


def snapshot(root):
    """Content hashes of Git-visible work files and of every tracking record."""
    setup = json.loads(safe_path(root, '.fleet/project.json').read_text(encoding='utf-8'))
    extension = setup['format']
    if extension not in ('json', 'yaml'):
        raise ValueError('Unknown tracking record format')
    records = {name + '.' + extension for name in RECORDS}
    paths = {os.fsdecode(name) for name in git(root, ['ls-files', '-c', '-o', '--exclude-standard', '-z']).split(b'\0') if name}
    deadline = time.monotonic() + 6
    files = {}
    for name in sorted(paths | records):
        if time.monotonic() > deadline:
            raise TimeoutError('Tracking snapshot exceeded its time budget')
        if name.startswith('.fleet/tracking/'):
            continue
        location = root / name
        if location.is_symlink():
            content_hash = hashlib.sha256(os.fsencode(os.readlink(location))).hexdigest()
        else:
            location = safe_path(root, name)
            if not location.exists():
                content_hash = None
            elif location.is_dir():
                content_hash = 'directory'
            else:
                if not stat.S_ISREG(location.stat().st_mode):
                    raise ValueError('Cannot snapshot a special file')
                with location.open('rb') as stream:
                    content_hash = file_hash(stream, deadline)
        files[name] = content_hash
    return {'files': {name: value for name, value in files.items() if name not in records and value is not None},
            'records': {name: files[name] for name in sorted(records)}, 'line_endings': LINE_ENDINGS}


def file_hash(stream, deadline, size=1024 * 1024):
    """SHA-256 reading CRLF as LF, so Git's checkout line-ending conversion is not an edit."""
    digest = hashlib.sha256()
    held = b''
    for block in iter(lambda: stream.read(size), b''):
        if time.monotonic() > deadline:
            raise TimeoutError('Tracking snapshot exceeded its time budget')
        block = held + block
        held = b'\r' if block.endswith(b'\r') else b''  # Its LF may start the next block.
        digest.update(block[:len(block) - len(held)].replace(b'\r\n', b'\n'))
    digest.update(held)
    return digest.hexdigest()


def state_path(root, key):
    if not re.fullmatch('[0-9a-f]{64}', key):
        raise ValueError('Invalid session key')
    return safe_path(root, '.fleet/tracking/' + key + '.json')


def load(path):
    if not path.is_file():
        return None
    state = json.loads(path.read_text(encoding='utf-8'))
    baseline = state.get('baseline')
    if baseline is not None and ('files' not in baseline or baseline.get('line_endings') != LINE_ENDINGS):
        # State from an older Fleet release has no per-file baseline, or hashes raw line endings.
        state['baseline'] = None
    return state


def save(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix='.fleet-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
            json.dump(state, stream, sort_keys=True)
            stream.write('\n')
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def session_changes(baseline, current):
    """Work files and records whose content differs from this session's baseline."""
    names = set(baseline['files']) | set(current['files'])
    work = sorted(name for name in names if baseline['files'].get(name) != current['files'].get(name))
    records = sorted(name for name, value in current['records'].items() if value != baseline['records'].get(name))
    return work, records


def fingerprint(current, work, records):
    content = [[name, current['files'].get(name)] for name in work]
    content += [[name, current['records'].get(name)] for name in records]
    return hashlib.sha256(json.dumps(content).encode()).hexdigest()


def listing(names):
    shown = ', '.join(names[:LISTED])
    return shown + (' and ' + str(len(names) - LISTED) + ' more' if len(names) > LISTED else '')


def review_command(key):
    return 'sh scripts/fleet_hook.sh python scripts/fleet_tracking.py --reviewed --session-key ' + key


def reminder(key):
    return ('Use the prd-records skill: review memory, changelog, decisions, patterns and the PRD '
            'records against this session\'s actual work, update the entries the work affects, and do '
            'not invent decisions or lessons just to change a file. Then record the review with `'
            + review_command(key) + '` (add --no-update-reason "<why>" if memory or changelog needs '
            'no change). If a listed file was changed by the user rather than this session, exclude it '
            'with --user-change PATH --session-key ' + key + '. Refresh trace hashes only for files you '
            'reviewed: update_trace_hashes.py --paths PATH... This records a review of current file '
            'contents, not product sign-off.')


def handle(root, event):
    kind = event.get('hook_event_name')
    identity = event.get('session_id')
    if kind not in ('SessionStart', 'Stop', 'SessionEnd') or not isinstance(identity, str) or not identity:
        raise ValueError('Expected a supported hook event and a nonempty session_id')
    key = hashlib.sha256(identity.encode()).hexdigest()
    path = state_path(root, key)
    state = load(path)
    current = snapshot(root)
    if kind == 'SessionStart':
        if state is None or state.get('baseline') is None:
            state = dict(state or {}, baseline=current, pending=False)
        predecessors = []
        for previous in path.parent.glob('*.json'):
            if previous != path and not previous.is_symlink():
                predecessor = json.loads(previous.read_text(encoding='utf-8'))
                if predecessor.get('pending') and predecessor.get('ended'):
                    predecessors.append(previous.stem)
        state['inherited_pending'] = sorted(set(state.get('inherited_pending', [])) | set(predecessors))
        state['ended'] = False
        save(path, state)
        context = ('Fleet tracking session key: ' + key + '. Before finishing changed work, review the '
                   'tracking records with prd-records and record the review. ')
        if state['inherited_pending']:
            context += (str(len(state['inherited_pending'])) + ' earlier session(s) ended with an '
                        'unfinished tracking review; reconcile them with current work when you record '
                        'yours. They do not block this session. ')
        if state.get('pending'):
            context += 'This session already has an unfinished tracking review. '
        return {'hookSpecificOutput': {'hookEventName': 'SessionStart', 'additionalContext': context + reminder(key)}}

    if state is None or state.get('baseline') is None:
        # SessionStart did not run (or its state predates per-file baselines). Nothing before this
        # point can be attributed to the session, so start tracking now instead of blaming it.
        state = dict(state or {}, baseline=current, baseline_origin=kind, pending=False,
                     ended=kind == 'SessionEnd')
        save(path, state)
        if kind == 'SessionEnd':
            return {}
        return {'systemMessage': 'Fleet tracking had no session baseline, so it starts from now; '
                                 'earlier changes are not attributed to this session.'}

    work, records = session_changes(state['baseline'], current)
    pending = bool(work or records)
    state['pending'] = pending
    state['ended'] = kind == 'SessionEnd'
    if not pending or kind == 'SessionEnd':
        save(path, state)
        return {}
    marker = fingerprint(current, work, records)
    if event.get('stop_hook_active'):
        save(path, state)  # The host is continuing after a block; never loop.
        return {'systemMessage': 'Fleet tracking review is still pending for ' + str(len(work) + len(records))
                                 + ' changed file(s); it is saved for later in this session or the next one.'}
    if state.get('asked') == marker:
        save(path, state)  # Already asked about exactly these changes; do not repeat every turn.
        return {}
    state['asked'] = marker
    save(path, state)
    unchanged = [name for name in current['records'] if name.startswith(('memory.', 'changelog.'))
                 and name not in records]
    reason = 'Fleet tracking: this session changed '
    reason += (str(len(work)) + ' file(s) since it started (' + listing(work) + ')') if work else 'only tracking records'
    reason += ('; records changed: ' + listing(records)) if records else ''
    reason += '. Files changed before this session are not part of this review. '
    if unchanged:
        reason += 'Unchanged tracking files: ' + ', '.join(unchanged) + '. '
    return {'decision': 'block', 'reason': reason + reminder(key),
            'systemMessage': 'Fleet asked the agent to update the tracking records for '
                             + str(len(work) + len(records)) + ' changed file(s). It asks once per change.'}


def acknowledge(root, key, no_update_reason=None, expected=None, preexisting=()):
    path = state_path(root, key)
    state = load(path) or {'baseline': None, 'baseline_origin': 'review'}
    current = snapshot(root)
    if expected is not None and current != expected:
        raise ValueError('Files changed during validation; review and validate again')
    baseline = state['baseline']
    required = [name for name in current['records'] if name.startswith(('memory.', 'changelog.'))]
    unchanged = [name for name in required if baseline is None or current['records'][name] == baseline['records'].get(name)]
    if unchanged and not (no_update_reason and no_update_reason.strip()):
        raise ValueError('Update memory/changelog as appropriate, or supply --no-update-reason '
                         'after reviewing why these records need no change')
    for previous_key in state.get('inherited_pending', []):
        previous_path = state_path(root, previous_key)
        previous = load(previous_path)
        if previous and previous.get('ended') and previous.get('pending'):
            previous.update(pending=False, resolved_by=key)
            save(previous_path, previous)
    state.update(baseline=current, pending=False, no_update_reason=no_update_reason,
                 inherited_pending=[], preexisting_issues=list(preexisting))
    state.pop('asked', None)
    save(path, state)


def exclude_user_changes(root, key, names):
    """Mark files as changed by the user, not this session, by moving them into the baseline."""
    path = state_path(root, key)
    state = load(path)
    if state is None or state.get('baseline') is None:
        raise ValueError('No tracking baseline for this session; nothing to exclude')
    current = snapshot(root)
    for name in names:
        safe_path(root, name)
        if name in current['records']:
            raise ValueError('Tracking records cannot be excluded: ' + name)
        if name in current['files']:
            state['baseline']['files'][name] = current['files'][name]
        else:
            state['baseline']['files'].pop(name, None)
    state['user_changes'] = sorted(set(state.get('user_changes', [])) | set(names))
    state.pop('asked', None)
    save(path, state)


def changed_paths(root, key):
    state = load(state_path(root, key))
    if state is None or state.get('baseline') is None:
        raise ValueError('No tracking baseline for this session')
    current = snapshot(root)
    work, records = session_changes(state['baseline'], current)
    return [name for name in work + records if name in current['files'] or current['records'].get(name)]


def failure_paths(message):
    """Paths a validation failure names, or None when it names none."""
    coverage = re.search(r'unmapped: (\[.*?\]); obsolete: (\[.*?\])', message)
    if coverage:
        return set(ast.literal_eval(coverage.group(1))) | set(ast.literal_eval(coverage.group(2)))
    named = re.match(r'(?:Traceability failed: )?([^\s:]+): ', message)
    if named and ('/' in named.group(1) or '.' in named.group(1)):
        return {named.group(1)}
    return None


def preexisting(script, message, state, current):
    """True when a failure concerns only files this session left unchanged."""
    baseline = state.get('baseline') if state else None
    if baseline is None:
        return False
    work, records = session_changes(baseline, current)
    if script == 'validate_records.py':
        return not records
    names = failure_paths(message)
    return bool(names) and not (names & (set(work) | set(records)))


def reviewed(root, key, no_update_reason):
    expected = snapshot(root)
    state = load(state_path(root, key))
    issues = []
    for script, extra in (('validate_records.py', []), ('validate_traceability.py', ['--impact', 'BRN-0001'])):
        result = subprocess.run([sys.executable, '-B', str(root / 'scripts' / script), *extra],
                                cwd=root, capture_output=True, text=True, encoding='utf-8', errors='replace',
                                timeout=30, shell=False, creationflags=HIDDEN)
        if result.returncode:
            full = ' '.join((result.stderr or result.stdout).split())
            message = full if len(full) <= 600 else full[:600] + '...'
            if not preexisting(script, full, state, expected):
                raise ValueError(script + ' failed for this session\'s work: ' + message)
            issues.append(script + ': ' + message)
    acknowledge(root, key, no_update_reason, expected, issues)
    return {'status': 'tracking_review_recorded', 'preexisting_issues': issues}


def repeated_failure(root, event, message):
    """Block once per distinct operational failure, not at every turn."""
    try:
        marker = state_path(root, hashlib.sha256(str(event.get('session_id')).encode()).hexdigest())
        marker = marker.with_suffix('.failure')
        seen = marker.is_file() and marker.read_text(encoding='utf-8') == message
        if not seen:
            marker.parent.mkdir(parents=True, exist_ok=True)
            marker.write_text(message, encoding='utf-8')
        return seen
    except (OSError, ValueError):
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument('--reviewed', action='store_true', help='record a validated tracking review')
    actions.add_argument('--changed', action='store_true', help='list files this session changed')
    actions.add_argument('--user-change', nargs='+', metavar='PATH', help='exclude files the user changed')
    parser.add_argument('--session-key')
    parser.add_argument('--no-update-reason')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    event = {}
    try:
        if args.reviewed or args.changed or args.user_change:
            if not args.session_key:
                raise ValueError('This action requires --session-key')
            if args.reviewed:
                print(json.dumps(reviewed(root, args.session_key, args.no_update_reason)))
            elif args.changed:
                print('\n'.join(changed_paths(root, args.session_key)))
            else:
                exclude_user_changes(root, args.session_key, args.user_change)
                print(json.dumps({'status': 'user_changes_excluded', 'paths': args.user_change}))
        else:
            event = json.load(sys.stdin)
            if not isinstance(event, dict):
                raise ValueError('Hook input must be an object')
            print(json.dumps(handle(root, event)))
        return 0
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        message = 'Fleet tracking check failed (' + type(exc).__name__ + '). Review the tracking '
        message += 'records with prd-records; do not claim the check passed.'
        if isinstance(exc, ValueError):
            message += ' ' + str(exc)
        if isinstance(event, dict) and event.get('hook_event_name') == 'Stop':
            print(json.dumps({'systemMessage': message} if event.get('stop_hook_active') or repeated_failure(root, event, message)
                             else {'decision': 'block', 'reason': message}))
            return 0
        print(message, file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
