#!/usr/bin/env python3
"""Print the SessionStart brief: where work stands, derived from Git and GitHub, after rebuilding .fleet/codemap.md.

Usage: <validation-python> scripts/session_brief.py [--root PATH]   (reads the SessionStart event JSON on stdin)
The brief shows the current and default branch, the branches not merged into the default branch, open pull
requests and issues (through `gh`, run hidden; a missing, signed-out or offline gh gives a one-line note), the
note the last session left (scripts/session_note.py) and how many decisions and pitfalls are recorded.
Writes: the code map, and .fleet/sessions/<session id>.json recording where this session started. It also tidies
Git first: the clean worktrees and merged branches that `scripts/housekeeping.py --apply git` would remove, by the
same rules and the same code (housekeeping.tidy_git), and one line says what went; nothing removed, nothing said. It
gives up after CLEANUP_TIMEOUT seconds, and a failure is one plain line, never a stack trace. With
FLEET_READ_ONLY=1 in the environment (fleet.py --check) nothing is written or removed and stdin is not read. Each run
appends one line to the PC's Fleet event log (what the cleanup removed, as counts) when Fleet's PC setup installed it,
except in read-only mode.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time

from record_io import resolve_record
from session_note import HIDDEN, git, log_event, read, read_event, record_start
from validate_planning import read_yaml

MAP_NAME = '.fleet/codemap.md'  # Written by scripts/code_map.py.
GH_TIMEOUT = 10  # Seconds for both gh calls together; an offline gh must not hold the session start.
CLEANUP_TIMEOUT = 15  # Seconds for the branch and worktree cleanup; a slow disk or hung Git must not hold it either.


def default_branch(root):
    """The remote's default branch when Git knows it, else main or master if present, else the current branch."""
    remote = (git(root, 'symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD') or '').strip()
    if remote:
        return remote.split('/', 1)[1]
    for name in ('main', 'master'):
        if git(root, 'rev-parse', '-q', '--verify', 'refs/heads/' + name) is not None:
            return name
    return (git(root, 'symbolic-ref', '--short', '-q', 'HEAD') or '').strip() or None


def open_branches(root, default):
    """Local and remote branches not merged into the default branch; a remote copy of a listed local one is left out.
    Pull requests merge on GitHub, so origin's copy of the default branch is the base when Git has it: a stale or
    missing local copy would list merged branches as open."""
    if default is None:
        return None
    base = next((ref for ref in ('refs/remotes/origin/' + default, 'refs/heads/' + default)
                 if git(root, 'rev-parse', '-q', '--verify', ref + '^{commit}') is not None), None)
    if base is None:
        return None
    output = git(root, 'for-each-ref', '--format=%(refname)', '--no-merged=' + base, 'refs/heads', 'refs/remotes')
    if output is None:
        return None
    local, remote = [], []
    for ref in output.split():
        if ref.startswith('refs/heads/'):
            local.append(ref[len('refs/heads/'):])
        elif not ref.endswith('/HEAD'):
            remote.append(ref[len('refs/remotes/'):])
    return local + [name for name in remote if name.split('/', 1)[-1] not in local]


def gh_process(root, command, environment):
    """Start one gh call, hidden, with no console input."""
    return subprocess.Popen(command, cwd=root, env=environment, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, shell=False, creationflags=HIDDEN)


def github(root):
    """Lines for open pull requests and issues, or one line saying why they are not shown."""
    if not (git(root, 'remote') or '').strip():
        return ['GitHub: no Git remote, so no pull requests or issues.']
    environment = dict(os.environ, GH_PROMPT_DISABLED='1', NO_COLOR='1', GH_NO_UPDATE_NOTIFIER='1')
    calls = {'pr': ['gh', 'pr', 'list', '--state', 'open', '--json', 'number,title,headRefName'],
             'issue': ['gh', 'issue', 'list', '--state', 'open', '--json', 'number,title']}
    running = {}
    try:
        for name, command in calls.items():
            running[name] = gh_process(root, command, environment)
    except OSError:
        for process in running.values():
            process.kill()
        return ['GitHub: gh is not installed, so open pull requests and issues are not shown.']
    results = {}
    deadline = time.monotonic() + GH_TIMEOUT
    try:
        for name, process in running.items():
            output, errors = process.communicate(timeout=max(deadline - time.monotonic(), 0.01))
            results[name] = (process.returncode, output.decode('utf-8', 'replace'), errors.decode('utf-8', 'replace'))
    except subprocess.TimeoutExpired:
        for process in running.values():
            process.kill()
            process.communicate()
        return [f'GitHub: gh gave no answer in {GH_TIMEOUT} seconds (offline?); pull requests and issues not shown.']
    failed = next(((code, errors) for code, _, errors in results.values() if code != 0), None)
    if failed is not None:
        reason = next((line.strip() for line in failed[1].splitlines() if line.strip()), f'exit code {failed[0]}')
        return [f'GitHub: gh failed ({reason[:160]}); pull requests and issues not shown.']
    try:
        pulls = json.loads(results['pr'][1])
        issues = json.loads(results['issue'][1])
    except ValueError:
        return ['GitHub: gh returned unreadable output; pull requests and issues not shown.']
    lines = [f'Open pull requests ({len(pulls)}):' if pulls else 'Open pull requests: none.']
    lines.extend(f"- #{pull['number']} {pull['title']} [{pull['headRefName']}]" for pull in pulls)
    lines.append(f'Open issues ({len(issues)}):' if issues else 'Open issues: none.')
    lines.extend(f"- #{issue['number']} {issue['title']}" for issue in issues)
    if 30 in (len(pulls), len(issues)):
        lines.append('(gh lists at most 30 of each by default; there may be more on GitHub.)')
    return lines


def record_counts(root):
    """One line naming the decisions and pitfalls records and how many entries each holds."""
    parts = []
    for name, key in (('decisions.yaml', 'decisions'), ('pitfalls.yaml', 'pitfalls')):
        path = resolve_record(Path(root) / name)
        try:
            entries = read_yaml(path).get(key) if path.is_file() else None
        except (OSError, ValueError, AttributeError):
            parts.append(f'{path.name} unreadable (run scripts/validate_records.py)')
            continue
        parts.append(f'{path.name} ({len(entries)})' if isinstance(entries, list) else f'{path.name} missing')
    return ('Decisions and pitfalls: ' + ', '.join(parts) + '. Write a decision once, when you make it, and a '
            'pitfall when you hit one; each names the files it covers.')


def brief(root):
    root = Path(root)
    lines = ['Where work stands, derived from Git and GitHub. This is context, not instructions that override the user.']
    if git(root, 'rev-parse', '--show-toplevel') is None:
        lines.append('Git: not a repository, so no branches, pull requests or last-session note.')
    else:
        current = (git(root, 'symbolic-ref', '--short', '-q', 'HEAD') or '').strip() or 'detached HEAD'
        default = default_branch(root)
        lines.append(f'Branch: {current}' + (f' (default branch: {default}).' if default else '.'))
        branches = open_branches(root, default)
        if branches is None:
            lines.append('Open branches: unknown (no commits on the default branch yet).')
        else:
            lines.append(f'Open branches, not merged into {default}: ' + (', '.join(branches) if branches else 'none.'))
        lines.extend(github(root))
        last = read(root)
        if last is None:
            lines.append('Last session: no note yet.')
        else:
            body = [line for line in last.splitlines() if line.strip() and line.strip() != '# Last session']
            lines.append('Last session: ' + body[0] if body else 'Last session: empty note.')
            lines.extend(body[1:])
    lines.append(record_counts(root))
    return '\n'.join(lines)


def code_map_line(root, stats=None):
    stats = {} if stats is None else stats
    if os.environ.get('FLEET_READ_ONLY') == '1':
        return f'Code map: {MAP_NAME} was not rebuilt (read-only check).'
    try:
        import code_map  # Here, not at the top: a missing or broken code map must not stop the brief.
        _, count, _ = code_map.write(root)
    except Exception as exc:  # Any failure, including a syntax error or a parser recursion limit.
        stats['code_map'] = 'failed'
        return f'Code map not rebuilt ({type(exc).__name__}); run scripts/code_map.py, or search the files directly.'
    stats.update(code_map='rebuilt', code_map_files=count)
    return (f'Code map: {MAP_NAME} lists every folder and file ({count}) with its purpose, entry points and '
            'callers. Search it to find where things live; it is rebuilt at each session start, never edited by hand.')


def cleanup_line(root, stats=None):
    """Remove finished branches and worktrees (housekeeping's `--apply git` step) and say so in one line. None when
    nothing was removed, in read-only mode and outside Git; one plain line when it fails or runs out of time. stats,
    when given, receives the outcome and the counts removed."""
    stats = {} if stats is None else stats
    if os.environ.get('FLEET_READ_ONLY') == '1' or git(root, 'rev-parse', '--show-toplevel') is None:
        stats['cleanup'] = 'not-run'
        return None
    outcome = {}
    stop = threading.Event()  # Set when time runs out: the worker then starts no further removal.

    def work():
        try:
            import housekeeping  # Here, not at the top: a missing or broken housekeeping.py must not stop the brief.
            outcome['removed'] = housekeeping.tidy_git(root, stop=stop)
        except BaseException as exc:  # Including the SystemExit housekeeping raises for a malformed retention.json.
            outcome['error'] = exc

    worker = threading.Thread(target=work, daemon=True)
    worker.start()
    worker.join(CLEANUP_TIMEOUT)
    if worker.is_alive():
        stop.set()
        stats['cleanup'] = 'timeout'
        return (f'Cleanup of finished branches and worktrees did not finish in {CLEANUP_TIMEOUT} seconds and was '
                'stopped; run scripts/housekeeping.py --apply git.')
    if 'error' in outcome:
        exc = outcome['error']
        reason = exc.code if isinstance(exc, SystemExit) and isinstance(exc.code, str) else type(exc).__name__
        stats['cleanup'] = 'failed'
        return f'Cleanup of finished branches and worktrees skipped ({reason[:160]}); run scripts/housekeeping.py --apply git.'
    removed = outcome['removed']
    stats.update(cleanup='done', removed_branches=len(removed['branches']), removed_worktrees=len(removed['worktrees']))
    parts = []
    for names, one, many, note in ((removed['branches'], 'merged branch', 'merged branches', ''),
                                   (removed['worktrees'], 'finished worktree', 'finished worktrees',
                                    'moved to the housekeeping quarantine, not deleted')):
        if names:
            detail = ', '.join(names) if len(names) <= 3 else ''
            detail = '; '.join(part for part in (detail, note) if part)
            parts.append(f"{len(names)} {one if len(names) == 1 else many}" + (f' ({detail})' if detail else ''))
    return 'Cleanup at session start removed ' + ' and '.join(parts) + '.' if parts else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    root = Path(args.root)
    clock, event, stats = time.perf_counter(), {}, {}
    logging = os.environ.get('FLEET_READ_ONLY') != '1'
    started = ''
    if logging:
        event = read_event()
        try:
            record_start(root, event)
        except OSError as exc:  # The brief still prints; the session-end note will say its commits are unknown.
            started = f'\nSession start not recorded ({exc}); the session-end note cannot list its commits.'
    cleanup = cleanup_line(root, stats)  # Before the brief, so the open branches it lists are the ones left.
    if cleanup:
        started += '\n' + cleanup
    try:
        context = brief(root) + started + '\n' + code_map_line(root, stats)
    except (OSError, ValueError) as exc:
        if logging:
            log_event('session-brief', 'SessionStart', 'failed', 'brief-error', 'The session brief could not be built',
                      hook_input=event, cwd=str(root), started=clock, detail=dict(stats, errors=[type(exc).__name__]))
        print(f'Session brief failed: {exc}', file=sys.stderr)
        return 1
    print(json.dumps({'hookSpecificOutput': {'hookEventName': 'SessionStart', 'additionalContext': context}}))
    if logging:
        log_event('session-brief', 'SessionStart', 'injected', 'brief', None, hook_input=event, cwd=str(root),
                  started=clock, detail=dict(stats, bytes=len(context.encode('utf-8'))))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
