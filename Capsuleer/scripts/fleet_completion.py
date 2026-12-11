"""Check the outcome of an agent turn before it ends: no unmentioned uncommitted changes, no test
claims without a test run this turn, no promised work left undone, no own next step offered for the
owner's go-ahead, and no issue filed in this repository with no work started on it.

It never asks for a review format. It blocks a given problem once; a repeated Stop, or any failure
of this check itself, lets the turn end and is logged. Every check appends one line to the Fleet event
log (bootstrap/EVENTS.md): the outcome and reason codes, never the reply text.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import tempfile
import time


MARKER = 'Fleet completion check:'
PROMISE = re.compile(r"(?:^|(?<=[.!?])\s+|\n)\s*(?:[-*]\s+)?(?:Next[, :]\s*)?I(?:['’]ll| will| am going to|['’]m going to)"
                     r"(?!\s+(?:not|never)\b)\s+[^\n.!?]+[.!?]?", re.I)
TEST_CLAIM = re.compile(r'\b(?:tests?|suite|specs?)\b[^.\n]{0,40}\b(?:pass(?:es|ed|ing)?|green|succeed(?:s|ed)?)\b|'
                        r'\b\d+\s+(?:tests?\s+)?passed\b|\ball\s+(?:\d+\s+)?tests?\b[^.\n]{0,20}\bpass', re.I)
NOT_RUN = re.compile(r"\b(?:not|never|didn['’]t|did not|couldn['’]t|could not|unable to|without)\s+(?:yet\s+)?(?:be(?:en)?\s+)?"
                     r"(?:run|ran|running|tested|execute|executed)\b|\bun(?:tested|run)\b", re.I)
TEST_RUN = re.compile(r'\b(?:pytest|unittest|vitest|jest|mocha|go test|cargo test|dotnet test|ctest|phpunit|rspec|tox|nox|'
                      r'(?:npm|pnpm|yarn|bun)(?: run)? test|(?:vp|make|just|deno|swift|mix|mvn|bazel|gradlew?|node) -?-?test|'
                      r'verify\.py|playwright test|Invoke-Pester|gh pr checks|gh run (?:view|watch)|'
                      r'(?:python[0-9.]*(?:\.exe)?|py)\s+(?:-\S+\s+)*\S*test_\w+\.py)\b', re.I)
# An offer of the agent's own next step that waits for the owner's go-ahead, checked one sentence at a time.
OFFER = re.compile(r"\bsay (?:go|yes|ok(?:ay)?|the word)\b|\bif you\b[^.?!\n]{0,80}\bsay so\b|"
                   r"\b(?:give me|send) the (?:go|go-ahead|word)\b|"
                   r"\b(?:on|with|once I have|after) your (?:go|go-ahead|ok(?:ay)?|nod)\b|"
                   r"\bif you(?:['’]d)? (?:want|like|prefer|wish)\b[^.?!\n]{0,80}\bI(?:['’]ll| will| can| could)\b|"
                   r"\bI (?:can|could)\b[^.?!\n]{0,80}\bif you(?:['’]d)? (?:want|like|prefer|wish)\b|"
                   r"\b(?:want me to|would you like me to|(?:shall|should) I)\b[^.!\n]*\?|"
                   r"\blet me know\b[^.?!\n]{0,80}\bI(?:['’]ll| will| can)\b|\bhappy to\b[^.?!\n]{0,80}\bif\b", re.I)
# The reply says why the choice is the owner's: a genuine question for him, not a hand-back.
OWNERS_CALL = re.compile(r"\byour (?:call|yes|go-ahead|approval|decision|choice|hardware|accounts?|PCs?|machine|phone)\b|"
                         r"\bup to you\b|\banother (?:repo|repository|project)\b|\bhard to undo\b|"
                         r"\bcan(?:not|['’]t) be undone\b|\birreversib|\bwhat you meant\b|\bmy questions\b", re.I)
# An offered step his rules leave to him: deleting, stopping or restarting, installing, buying or signing up.
OWNERS_STEP = re.compile(r"\b(?:delete|remove|stop|restart|reboot|install|uninstall|buy|purchase|sign up|subscribe)\b", re.I)
SENTENCE = re.compile(r'[^.!?\n]+(?:[.!?]+|$)', re.M)
QUOTED = re.compile(r'"[^"\n]*"|“[^”\n]*”|`[^`\n]*`')
ISSUE_TOOLS = ('issue_write', 'create_issue')
SEPARATORS = ';&|()\n'
ORIGIN = re.compile(r'github\.com[:/]([^/\s]+)/([^/\s]+?)(?:\.git)?/?$')
# Work toward an issue: a branch, commit, push or pull request, an edit, or a sub-agent launch.
GIT_WORK = re.compile(r'\bgit\b[^\n]*?\b(?:commit|push|worktree\s+add|checkout\s+-[bB]|switch\s+-c|branch\s+(?!-)\S)|'
                      r'\bgh\s+pr\s+create\b')
WORK_TOOLS = ('Agent', 'Task', 'delegate_task', 'spawn_agent', 't3_thread_launch', 'create_threads', 'create_branch',
              'create_or_update_file', 'push_files', 'create_pull_request', 'apply_patch')
SHELL_TOOLS = ('Bash', 'PowerShell', 'shell', 'shell_command', 'exec_command', 'local_shell', 'local_shell_call')
WRITE_TOOLS = ('Edit', 'Write', 'MultiEdit', 'NotebookEdit')
PATCHED = re.compile(r'^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$', re.M)
UNCOMMITTED_WORDS = re.compile(r'\buncommitted\b|\bnot (?:yet )?committed\b|\bunstaged\b|\bworking tree\b|\bnot staged\b', re.I)
INJECTED = ('# AGENTS.md', '<environment_context>', '<external_codex_apps_open_page>', '<hook_prompt',
            '<subagent_notification>', '<system-reminder>', '<command-', '<local-command', '<task-notification>', MARKER)
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def text(value):
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return '\n'.join(filter(None, (text(item) for item in value)))
    if isinstance(value, dict):
        for key in ('text', 'content', 'output', 'message'):
            if key in value:
                return text(value[key])
    return ''


def genuine(message):
    stripped = message.strip()
    return bool(stripped) and not stripped.startswith(INJECTED)


def written_paths(name, value):
    """Paths a file-writing tool call names: Claude's edit tools, or a Codex apply_patch body."""
    if name in WRITE_TOOLS and isinstance(value, dict):
        return [value[key] for key in ('file_path', 'notebook_path') if isinstance(value.get(key), str)]
    if name == 'apply_patch':
        body = value if isinstance(value, str) else json.dumps(value)
        return [a or b for a, b in PATCHED.findall(body)]
    return []


def last_turn(path):
    """Shell commands and the last assistant message since the latest genuine user message, the turn
    number, every path the session's edit tools wrote, and the turn's tool calls in order as (name, input).
    Lines that do not parse (a torn tail, damaged bytes) are skipped."""
    calls, final, turn, written, tools = [], '', 0, set(), []
    with Path(path).open(encoding='utf-8', errors='replace') as stream:
        for line in stream:
            try:
                record = json.loads(line)
            except ValueError:
                continue
            if not isinstance(record, dict) or record.get('isCompactSummary') or record.get('isVisibleInTranscriptOnly'):
                continue  # A compaction summary continues the turn; it is not a new request.
            if record.get('type') == 'response_item':
                payload = record.get('payload') or {}
            elif record.get('type') in ('user', 'assistant'):
                payload = record.get('message') or {}
            else:
                continue
            if not isinstance(payload, dict):
                continue
            kind = payload.get('type')
            if kind in ('function_call', 'custom_tool_call', 'local_shell_call'):
                name = payload.get('name') or kind
                value = payload.get('arguments') or payload.get('input') or payload.get('action')
                if isinstance(value, str) and name != 'apply_patch':
                    try:
                        value = json.loads(value)
                    except ValueError:
                        pass
                written.update(written_paths(name, value))
                tools.append((str(name).rsplit('__', 1)[-1], value))
                if name in SHELL_TOOLS:
                    calls.append(json.dumps(value, ensure_ascii=False))
                continue
            role = payload.get('role', record.get('type'))
            blocks = payload.get('content', [])
            if isinstance(blocks, str):
                blocks = [{'type': 'text', 'text': blocks}]
            if not isinstance(blocks, list):
                continue
            prose = []
            for block in blocks:
                if not isinstance(block, dict):
                    continue
                if block.get('type') == 'tool_use':
                    name = str(block.get('name') or '').rsplit('__', 1)[-1]
                    written.update(written_paths(name, block.get('input')))
                    tools.append((name, block.get('input')))
                    if name in SHELL_TOOLS:
                        calls.append(json.dumps(block.get('input'), ensure_ascii=False))
                elif block.get('type') in ('text', 'input_text', 'output_text'):
                    prose.append(text(block))
            message = '\n'.join(prose)
            if role == 'user' and genuine(message) and not record.get('isMeta'):
                calls, final, turn, tools = [], '', turn + 1, []
            elif role == 'assistant' and message.strip():
                final = message
    return calls, final, turn, written, tools


def git(root, *args):
    result = subprocess.run(['git', *args], cwd=root, capture_output=True, shell=False, creationflags=HIDDEN, timeout=8)
    if result.returncode != 0:
        raise OSError('git ' + args[0] + ' failed')
    return result.stdout


def dirty(root):
    """{path: content hash} for every changed, added, deleted or untracked file Git can see."""
    entries = git(root, 'status', '--porcelain=v1', '-z', '--untracked-files=all').decode('utf-8', 'replace').split('\0')
    found, skip = {}, False
    for entry in entries:
        if skip:
            skip = False
            continue
        if len(entry) < 4:
            continue
        status, name = entry[:2], entry[3:]
        if 'R' in status or 'C' in status:
            skip = True  # The next field is the old name.
        path = Path(root) / name
        try:
            found[name] = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else 'deleted'
        except OSError:
            found[name] = 'unreadable'
    return found


def session_changes(root, baseline, written):
    """Uncommitted files changed since the baseline that this session's edit tools wrote. Other agents'
    or the user's edits in the same checkout are not this session's to commit."""
    def key(path):
        return os.path.normcase(os.path.abspath(path))
    ours = {key(Path(root) / path) for path in written}
    return sorted(name for name, value in dirty(root).items()
                  if baseline.get(name) != value and key(Path(root) / name) in ours)


def mentioned(name, final):
    lowered = final.lower().replace('\\', '/')
    return name.lower() in lowered or Path(name).name.lower() in lowered


def offer(prose):
    """The first sentence that offers the agent's own next step for the owner's go-ahead, unless the reply says why
    the choice is his. Quoted text is not the reply's own offer."""
    prose = QUOTED.sub('""', prose)
    if OWNERS_CALL.search(prose):
        return None
    return next((sentence.strip() for sentence in SENTENCE.findall(prose)
                 if OFFER.search(sentence) and not OWNERS_STEP.search(sentence)), None)


def shell_text(value):
    if isinstance(value, dict):
        value = value.get('command') or value.get('cmd') or ''
    if isinstance(value, list):
        value = ' '.join(str(part) for part in value)
    return value if isinstance(value, str) else ''


def commands(shell, whole=True):
    """The simple commands in a shell line, in order, each as its tokens. Quoted text stays in one token; when the
    whole line does not split (an apostrophe in a heredoc body), each line that does is used."""
    lexer = shlex.shlex(shell, posix=True, punctuation_chars=SEPARATORS)
    lexer.whitespace, lexer.whitespace_split, lexer.commenters = ' \t\r', True, ''
    try:
        tokens = list(lexer)
    except ValueError:
        return [command for line in shell.splitlines() for command in commands(line, False)] if whole else []
    found, current = [], []
    for token in tokens + [';']:
        if token.strip(SEPARATORS):
            current.append(token)
        elif current:
            found, current = found + [current], []
    return found


def gh_option(tokens, *flags):
    """Every value given to one of gh's flags, as --flag value, --flag=value or -Fvalue."""
    values = []
    for index, token in enumerate(tokens):
        for flag in flags:
            if token == flag:
                values += tokens[index + 1:index + 2]
            elif token.startswith(flag + '=') or (not flag.startswith('--') and token.startswith(flag)):
                values.append(token[len(flag):].removeprefix('='))
    return values


def own_repo(root):
    """(owner, repo) of the checkout's GitHub origin, lower case; () when there is none."""
    try:
        match = ORIGIN.search(git(root, 'remote', 'get-url', 'origin').decode('utf-8', 'replace').strip())
    except (OSError, subprocess.SubprocessError):
        return ()
    return (match.group(1).lower(), match.group(2).lower()) if match else ()


def unstarted_issue(root, tools):
    """The title of the last issue the turn filed in this repository with no work after it: no branch, commit, push,
    pull request, edit or sub-agent launch. An issue labelled triage is filed for later and never counts."""
    filed, origin = None, None
    for name, value in tools:
        titles = []
        if name in ISSUE_TOOLS and isinstance(value, dict) and value.get('method', 'create') == 'create':
            origin = own_repo(root) if origin is None else origin
            labels = value.get('labels') if isinstance(value.get('labels'), list) else []
            if (str(value.get('owner')).lower(), str(value.get('repo')).lower()) == origin and 'triage' not in labels:
                titles.append(str(value.get('title') or 'untitled'))
        elif name in SHELL_TOOLS:
            for command in commands(shell_text(value)):
                if command[:3] != ['gh', 'issue', 'create']:
                    filed = None if GIT_WORK.search(' '.join(command)) else filed
                    continue
                repo = gh_option(command, '--repo', '-R')
                origin = own_repo(root) if origin is None and repo else origin
                if repo and tuple(repo[-1].lower().split('/')) != origin:
                    continue  # Without --repo, gh files in the checkout it runs in.
                if any('triage' in label.split(',') for label in gh_option(command, '--label', '-l')):
                    continue
                filed = (gh_option(command, '--title', '-t') or ['untitled'])[-1]
        elif filed and (name in WORK_TOOLS or name in WRITE_TOOLS):
            filed = None
        filed = titles[-1] if titles else filed
    return filed


def problems(root, calls, final, baseline, written=(), known=True, tools=()):
    found = []
    prose = '\n'.join(line for line in re.sub(r'`{3}.*?`{3}', '', final, flags=re.S).splitlines()
                      if not line.lstrip().startswith('>') and not line.startswith(('    ', '\t')))
    promise = PROMISE.search(prose)
    if promise:
        found.append(('promise', 'the reply promises future work ("' + promise.group().strip()[:120] +
                      '"); do it now, or say what blocks it'))
    offered = None if promise else offer(prose)
    if offered:
        found.append(('offer', 'the reply hands your own next step back for a go-ahead ("' + offered[:120] + '"); start '
                      'it now, or say what blocks it. If the choice is truly the owner\'s (taste, direction, his accounts or '
                      'hardware, hard to undo), ask once and say why it is his'))
    issue = unstarted_issue(root, tools)
    if issue:
        found.append(('issue_unstarted', 'this turn filed an issue in this repository ("' + issue[:80] + '") and started '
                      'no work on it; start it now, or say what blocks it. An edge case filed for later is labelled triage'))
    claim = TEST_CLAIM.search(prose)
    if known and claim and not NOT_RUN.search(prose) and not any(TEST_RUN.search(call) for call in calls):
        found.append(('tests_unproven', 'the reply says tests pass ("' + claim.group().strip()[:80] +
                      '") but no test ran this turn; run them, or drop the claim'))
    if baseline is not None and written and not UNCOMMITTED_WORDS.search(prose):
        unmentioned = [name for name in session_changes(root, baseline, written) if not mentioned(name, prose)]
        if unmentioned:
            found.append(('uncommitted_unmentioned', 'files changed this session are uncommitted and the reply does '
                          'not mention them: ' + ', '.join(unmentioned[:8]) + ('' if len(unmentioned) <= 8 else
                          ' and ' + str(len(unmentioned) - 8) + ' more') + '; commit them or say they are left uncommitted'))
    return found


def state_path(root, session, directory=None):
    if not isinstance(session, str) or not session:
        raise ValueError('A nonempty session_id is required')
    key = hashlib.sha256((os.path.normcase(str(Path(root).resolve())) + '\0' + session).encode()).hexdigest()
    parent = Path(directory or os.environ.get('FLEET_COMPLETION_STATE_DIR') or Path.home() / '.fleet' / 'completion')
    return parent / (key + '.json')


def save(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix='.completion-', dir=path.parent)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
            json.dump(state, stream, ensure_ascii=False)
            stream.write('\n')
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


_EVENTS = None


def log_event(*args, **kwargs):
    """Append one line to the Fleet event log (fleet_events.py beside this file, else the PC's installed copy under
    ~/.fleet/memory). Never raises: a failure to log changes nothing."""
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


OUTCOMES = {'pass': ('allowed', None), 'block': ('blocked', 'Blocked the turn end once'),
            'repeat': ('skipped', 'Already blocked for this turn; the answer stands'),
            'error': ('failed', 'The check broke; the turn ended')}


def log_check(event, root, outcome, reason=None, started=None):
    """One event-log line for this Stop check: the outcome and its reason codes, never the reply text."""
    decision, text = OUTCOMES[outcome]
    codes = reason.split(',') if reason else []
    log_event('completion-check', 'Stop', decision, codes[0] if codes else None, text, hook_input=event,
              cwd=str(root), started=started, detail={'codes': codes} if len(codes) > 1 else None)


def handle(root, event, directory=None):
    started = time.perf_counter()
    kind = event.get('hook_event_name')
    path = state_path(root, event.get('session_id'), directory)
    try:
        state = json.loads(path.read_text(encoding='utf-8')) if path.is_file() else {}
    except ValueError:
        state = {}
    if not isinstance(state, dict):
        state = {}
    if kind == 'SessionStart':
        if 'baseline' not in state:
            try:
                state['baseline'] = dirty(root)
            except (OSError, subprocess.SubprocessError):
                state['baseline'] = None  # Not a Git checkout: the uncommitted check is skipped.
            state['root'] = str(root)
            save(path, state)
            log_event('completion-check', 'SessionStart', 'recorded', 'baseline',
                      'Recorded the uncommitted files at session start', hook_input=event, cwd=str(root), started=started,
                      detail={'files': len(state['baseline'] or {}), 'git': state['baseline'] is not None})
        else:
            log_event('completion-check', 'SessionStart', 'nothing', 'baseline-kept', hook_input=event, cwd=str(root),
                      started=started)
        return {}
    if kind != 'Stop':
        raise ValueError('Unsupported completion event: ' + str(kind))
    try:
        transcript = event.get('transcript_path')
        known = bool(transcript) and Path(transcript).is_file()
        calls, final, turn, written, tools = last_turn(transcript) if known else ([], '', 0, set(), [])
        final = event.get('last_assistant_message') or final
        # Without a transcript the turn's commands are unknown, so only the promise and offer checks run.
        found = problems(root, calls, final, state.get('baseline'), written, known, tools)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        log_check(event, root, 'error', type(error).__name__, started)
        return {}  # A broken check never holds the agent.
    if not found:
        state.pop('blocked', None)
        save(path, state)
        log_check(event, root, 'pass', started=started)
        return {}
    codes = sorted(code for code, _ in found)
    blocked = state.get('blocked') if isinstance(state.get('blocked'), dict) else {}
    earlier = blocked.get('codes', []) if blocked.get('turn') == turn else []
    fresh = [(code, reason) for code, reason in found if code not in earlier]
    if event.get('stop_hook_active') or not fresh:
        log_check(event, root, 'repeat', ','.join(codes), started)
        return {}  # Raised once already; the agent's answer stands.
    state['blocked'] = {'turn': turn, 'codes': sorted(set(earlier) | set(codes))}
    save(path, state)
    log_check(event, root, 'block', ','.join(code for code, _ in fresh), started)
    return {'decision': 'block', 'reason': MARKER + ' ' + '; '.join(reason for _, reason in fresh) + '.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', default=os.getcwd())
    parser.add_argument('--state-dir')
    arguments = parser.parse_args()
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        event = json.load(sys.stdin)
        root = Path(event.get('cwd') or arguments.root).resolve()
        result = handle(root, event, arguments.state_dir)
    except Exception as error:  # Fail open: a broken check never holds the agent.
        result = {}
        log_event('completion-check', 'Stop', 'failed', 'hook-error', 'The check broke; the turn ended',
                  detail={'errors': [type(error).__name__]})
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
