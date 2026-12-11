"""Fleet's deterministic hard-line hook for Claude Code and Codex.

Reads one hook event (JSON) on stdin. Before a tool call it blocks what crosses a hard line; at Stop it
blocks a reply that holds a timescale. The lines: secrets, visible child processes, force-push and
history rewrites, writes outside the repository, tests without fail-fast (made fail-fast by the hook itself where it
can rewrite the command safely), models outside agents.json (and effort
max on a T3 delegate call), the question popup tools, timescales, and changes to the owner's global rules made
without his approval. In a Fleet project with scripts/records.py, a PRD record written by hand (an edit, a
script, sed -i, a redirect) is handed back every time with the records command for it (the records check). Separately,
shell checks stop a command that is certain to fail (an over-long Bash command on
Windows, a cmdlet in Bash, Bash syntax in PowerShell) before it runs, and give the rest as advice that never blocks.
The wait check (poll_waits.py beside this file, when present) hands back a call that only polls what the host can
wait on. The routing check (machine_routes.py beside this file, when present; bootstrap/SERVER.md#routing) rewrites a
server start to its fleet-server start, and a kill of one of the thread's fleet-server servers to its stop, or hands
the call back with the exact command when it cannot be rewritten safely.

No model call, no network, no child process of its own. The rules are narrow on purpose: a wrong block costs more
than a missed edge. A rule that raises is skipped and logged; a hook that breaks allows the action. Every
run appends one line to the Fleet event log (bootstrap/EVENTS.md): the decision and the rule names, never
the command text. After the verdict, an allowed call also gets the pre-tool reminders (reminders.py beside this
file, when present; bootstrap/REMINDERS.md), which hand the call back once with the reminder as the reason (context
added beside a call reaches the model only after it has run), or go beside it for the few that need not come first;
a call that runs gets one output (act) with its changed input and the context added beside it;
the PostToolUse, PostCompact and UserPromptSubmit events go to them alone (the last to name skills the owner's
message calls for), and a Stop goes to them for the final reply's skill check (one block shared with the hard
lines) and, when nothing blocked, for the record of handed-back calls not made again. A sub-agent start that runs gets the
brief header (brief_header.md beside this file) added to the start of its brief and, after it, the reminders' line
naming the skills the brief covers and does not name, in the same output.
Every Stop then goes to the turn-end reflection question (reflections.py beside this file, when present;
bootstrap/REFLECTIONS.md), which may block the stop once to ask the agent why something in the turn happened.
After a pull request merge in any repo, the post-merge companion (post_merge.py beside this file, when present) starts
a detached, hidden run (the only child process here): for a Fleet PR on the kit's home PC the one that makes the change
live on both PCs, whose session it holds at Stop while that run is going and once when it failed; for any other repo
with a checkout on this PC the removal of that repo's merged worktrees and branches, whose failure the session hears
once at its next prompt, never as a block.
A project's own copy of this file stays silent for an event the PC's installed copy is registered to answer, so
a call is checked and logged once.
Usage: hard_lines.py [--host claude|codex]
"""

import fnmatch
import json
import math
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import time

_EVENTS = None
_REMINDERS = None
_REFLECTIONS = None
_POST_MERGE = None
_POLL_WAITS = None
_ROUTES = None


def events_module():
    """The event log writer (fleet_events.py beside this file, else the PC's installed copy under ~/.fleet/memory),
    or None. Never raises."""
    global _EVENTS
    try:
        if _EVENTS is None:
            _EVENTS = sys.modules.get('fleet_events') or False
            folders = (os.path.dirname(os.path.abspath(__file__)),
                       os.environ.get('FLEET_MEMORY_HOME') or os.path.join(os.path.expanduser('~'), '.fleet', 'memory'))
            for folder in folders if not _EVENTS else ():
                path = os.path.join(folder, 'fleet_events.py')
                if os.path.isfile(path):
                    import importlib.util
                    spec = importlib.util.spec_from_file_location('fleet_events', path)
                    module = importlib.util.module_from_spec(spec)
                    spec.loader.exec_module(module)
                    _EVENTS = sys.modules['fleet_events'] = module
                    break
    except Exception:
        _EVENTS = False
    return _EVENTS or None


def log_event(*args, **kwargs):
    """Append one line to the Fleet event log. Never raises: a failure to log changes nothing."""
    try:
        module = events_module()
        return module.record(*args, **kwargs) if module else None
    except Exception:
        return None


def companion(file_name, module_name):
    """A module beside this file (only there: a project's own copy of this hook has none, so the global hook alone
    runs it), or False."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), file_name)
    if not os.path.isfile(path):
        return False
    import importlib.util
    spec = importlib.util.spec_from_file_location(module_name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def reminders_module():
    """The pre-tool reminders (reminders.py beside this file), loaded once, or None."""
    global _REMINDERS
    if _REMINDERS is None:
        _REMINDERS = False
        _REMINDERS = companion('reminders.py', 'fleet_reminders')
    return _REMINDERS or None


def reminder(entry, *args):
    """Run one entry point of the pre-tool reminders (reminders.py beside this file). Never raises; returns '' when
    there is nothing to add."""
    try:
        module = reminders_module()
        return (getattr(module, entry)(sys.modules[__name__], *args) or '') if module else ''
    except Exception:
        return ''


def routes_module():
    """The routing check (machine_routes.py beside this file), loaded once, or None."""
    global _ROUTES
    if _ROUTES is None:
        _ROUTES = False
        _ROUTES = companion('machine_routes.py', 'fleet_machine_routes')
    return _ROUTES or None


def route(event, host):
    """The routing check for a shell call (bootstrap/SERVER.md#routing): a rewrite or a hand-back, else None. A failure
    is skipped and logged in event['_errors']."""
    try:
        module = routes_module()
        return module.check(sys.modules[__name__], event, host) if module else None
    except Exception as error:
        event.setdefault('_errors', []).append('route: ' + type(error).__name__)
        return None


def reflection(event, host, blocked):
    """The turn-end reflection question (reflections.py beside this file, bootstrap/REFLECTIONS.md): a Stop block
    output, or None. Never raises."""
    global _REFLECTIONS
    try:
        if _REFLECTIONS is None:
            _REFLECTIONS = False
            _REFLECTIONS = companion('reflections.py', 'fleet_reflections')
        return _REFLECTIONS.stopped(sys.modules[__name__], event, host, blocked) if _REFLECTIONS else None
    except Exception:
        return None


def poll_wait(event, host):
    """The wait check (poll_waits.py beside this file, bootstrap/SHELL.md#waits): (shape, reason) to hand back a call
    that only polls what the host can wait on, else None. A failure is skipped and logged in event['_errors']."""
    global _POLL_WAITS
    try:
        if _POLL_WAITS is None:
            _POLL_WAITS = False
            _POLL_WAITS = companion('poll_waits.py', 'fleet_poll_waits')
        return _POLL_WAITS.check(sys.modules[__name__], event, host) if _POLL_WAITS else None
    except Exception as error:
        event.setdefault('_errors', []).append('poll_wait: ' + type(error).__name__)
        return None


def post_merge(entry, event, host):
    """One entry point of the post-merge companion (post_merge.py beside this file): 'merged' after a tool call,
    'held' at Stop (the reason the turn may not end, or ''), 'noted' at the next prompt (a one-time note, or '').
    Never raises."""
    global _POST_MERGE
    try:
        if _POST_MERGE is None:
            _POST_MERGE = False
            _POST_MERGE = companion('post_merge.py', 'fleet_post_merge')
        return (getattr(_POST_MERGE, entry)(sys.modules[__name__], event, host) or '') if _POST_MERGE else ''
    except Exception:
        return ''


# Bash tool heredoc commands on Windows: under 6,000 characters 0 of 6,797 failed to parse, 6,000-8,000 16 of 96,
# over 8,000 51 of 51; without a heredoc, 1 of 5 over 5,000 failed the same way.
LONG_COMMAND = 6000
MAX_DEPTH = 3  # Nested shells (bash -c "...") are read this deep.
SHELL_TOOLS = ('shell', 'exec_command', 'shell_command', 'local_shell', 'container.exec')
WRITE_TOOLS = ('Write', 'Edit', 'MultiEdit', 'NotebookEdit')
AGENT_TOOLS = ('Agent', 'Task', 'spawn_agent')
DELEGATE_TOOL = 'mcp__t3-code__delegate_task'  # T3's sub-agent start: its model is target.model, effort in target.options.
QUESTION_TOOLS = ('AskUserQuestion', 'request_user_input')  # The question popups of Claude Code and Codex.
QUESTION = 'Questions go inline in plain text, never a popup: ask it in your reply, with your suggested default.'
PATCHED = re.compile(r'^\*\*\* (Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$', re.M)


def has(pattern, text, flags=re.I):
    return re.search(pattern, text, flags) is not None


def blank(text):
    return re.sub(r'[^\n]', ' ', text)


# --------------------------------------------------------------------------------------------------
# Shell reading: split a command line into simple commands, quotes removed, heredoc bodies kept apart.
# --------------------------------------------------------------------------------------------------

def read_token(s, i, ps):
    """One shell word starting at i: quotes removed, nothing expanded. Returns (text, next index)."""
    out, n = [], len(s)
    while i < n:
        c = s[i]
        if c in ' \t\r\n;&|<>()':
            break
        if ps and c == '@' and s[i + 1:i + 2] in ("'", '"') and s[i + 2:i + 3] in ('\r', '\n'):
            end = s.find('\n' + s[i + 1] + '@', i + 2)  # PowerShell here-string: one word, any body.
            end = n if end < 0 else end
            out.append(s[i + 3:end])
            i = min(n, end + 3)
        elif c == "'":
            j = s.find("'", i + 1)
            j = n if j < 0 else j
            out.append(s[i + 1:j])
            i = j + 1
        elif c == '"':
            i += 1
            while i < n and s[i] != '"':
                if s[i] == ('`' if ps else '\\') and i + 1 < n and (ps or s[i + 1] in '"\\$`'):
                    out.append(s[i + 1])
                    i += 2
                else:
                    out.append(s[i])
                    i += 1
            i += 1
        elif c == '$' and s[i + 1:i + 2] == '(':
            depth, j = 0, i + 1
            while j < n:
                depth += (s[j] == '(') - (s[j] == ')')
                if depth == 0:
                    break
                j += 1
            out.append(s[i:j + 1])
            i = j + 1
        elif c == '`' and ps:
            out.append(s[i + 1:i + 2])
            i += 2
        elif c == '`':
            j = s.find('`', i + 1)
            j = n - 1 if j < 0 else j
            out.append(s[i:j + 1])
            i = j + 1
        elif c == '\\' and not ps:
            nxt = s[i + 1:i + 2]
            if nxt == '\n':
                i += 2
            elif nxt and nxt in ' \t"\'$;&|<>()#\\':
                out.append(nxt)
                i += 2
            else:  # Keep the backslash: Windows paths.
                out.append(c)
                i += 1
        else:
            out.append(c)
            i += 1
    return ''.join(out), i


def parse_shell(command, ps=False):
    """Simple commands in a command line, as dicts: words, redirects (write targets), heredoc (body or None),
    piped (its output feeds the next command), background (a lone & after it, or after the pipeline it is in, starts
    it detached), spans (each word's (start, end) in the text, for a rewrite that edits one word)."""
    stages, pending = [], []
    new = lambda: {'words': [], 'redirects': [], 'heredoc': None, 'piped': False, 'background': False, 'spans': []}
    cur = new()
    s, i, n = command, 0, len(command)

    def end(piped=False):
        nonlocal cur
        if cur['words'] or cur['redirects']:
            cur['piped'] = piped
            stages.append(cur)
            cur = new()

    while i < n:
        c = s[i]
        if c in ' \t\r':
            i += 1
        elif c == '\n':
            for delimiter, owner in pending:
                lines, j = [], i + 1
                while j < n:
                    stop = s.find('\n', j)
                    stop = n if stop < 0 else stop
                    line = s[j:stop]
                    j = stop + 1
                    if line.strip() == delimiter:
                        break
                    lines.append(line)
                owner['heredoc'] = (owner['heredoc'] + '\n' if owner['heredoc'] else '') + '\n'.join(lines)
                i = j - 1
            pending = []
            end()
            i += 1
        elif c == '#':
            j = s.find('\n', i)
            i = n if j < 0 else j
        elif c == ';' or c in '()':
            end()
            i += 1
        elif c == '&' and s[i + 1:i + 2] != '>':
            if s[i + 1:i + 2] != '&' and cur['words']:
                cur['background'] = True  # Not PowerShell's call operator, which comes before its command.
                for stage in reversed(stages):  # The whole pipeline before it is detached too.
                    if not stage['piped']:
                        break
                    stage['background'] = True
            end()
            i += 2 if s[i + 1:i + 2] == '&' else 1
        elif c == '|':
            j = i + 1
            piped = s[j:j + 1] != '|'
            if s[j:j + 1] in ('|', '&'):
                j += 1
            end(piped)
            i = j
        elif c == '<':
            if s.startswith('<<<', i):
                _, i = read_token(s, i + 3, ps)
            elif s.startswith('<<', i):
                j = i + 2 + (s[i + 2:i + 3] == '-')
                while s[j:j + 1] in (' ', '\t'):
                    j += 1
                delimiter, i = read_token(s, j, ps)
                pending.append((delimiter, cur))
            else:
                j = i + 1
                while s[j:j + 1] in (' ', '\t'):
                    j += 1
                _, i = read_token(s, j, ps)
        elif c == '>' or c == '&':  # '&' here is the start of '&>'.
            if cur['words'] and cur['words'][-1].isdigit() and i > 0 and s[i - 1].isdigit():
                cur['words'].pop()  # The 2 of 2>file.
                cur['spans'].pop()
            j = i + 1
            while s[j:j + 1] in ('>', '|', '&'):
                j += 1
            if s[i:j].endswith('&') and re.match(r'(?:\d+|-)', s[j:j + 3]):
                i = j + len(re.match(r'(?:\d+|-)', s[j:j + 3]).group())  # 2>&1: a duplicated descriptor.
                continue
            while s[j:j + 1] in (' ', '\t'):
                j += 1
            target, i = read_token(s, j, ps)
            if target:
                cur['redirects'].append(target)
        else:
            start = i
            token, i = read_token(s, i, ps)
            if i > start:
                cur['words'].append(token)
                cur['spans'].append((start, i))
            else:
                i += 1
    end()
    return stages


ASSIGN = re.compile(r'[A-Za-z_][A-Za-z0-9_]*=')
SKIP_VALUE = {'sudo': ('-u', '-g', '-C', '-h', '-p'), 'doas': ('-u',), 'env': ('-u', '-C', '-S'), 'nice': ('-n',)}


def base_name(word):
    name = re.split(r'[\\/]', word)[-1].lower()
    return re.sub(r'\.(?:exe|cmd|bat|ps1)$', '', name)


def program(words):
    """(name, arguments) of the command a word list runs, past assignments and wrappers like sudo or env."""
    i, n = 0, len(words)
    while i < n:
        word, name = words[i], base_name(words[i])
        if ASSIGN.match(word):
            i += 1
        elif name in ('sudo', 'doas', 'env', 'time', 'nohup', 'command', 'builtin', 'exec', 'setsid', 'nice', 'timeout',
                      'call', 'stdbuf'):
            i += 1
            while i < n and (words[i].startswith('-') or (name == 'env' and ASSIGN.match(words[i]))):
                i += 2 if words[i] in SKIP_VALUE.get(name, ()) else 1
            if name == 'timeout' and i < n:
                i += 1  # The duration.
            if name == 'env' and i >= n:
                return 'env', []  # Bare env prints the environment.
        else:
            return name, words[i + 1:]
    return None, []


def nested(name, args):
    """(command text, is PowerShell) a shell program runs through -c / /c / -Command, else None."""
    lowered = [a.lower() for a in args]
    if name in ('bash', 'sh', 'zsh', 'dash', 'ksh'):
        for k, arg in enumerate(args[:-1]):
            if re.fullmatch(r'-[a-z]*c[a-z]*', arg):
                return args[k + 1], False
    elif name == 'cmd':
        for k, arg in enumerate(lowered):
            if arg in ('/c', '/k', '/s'):
                return ' '.join(args[k + 1:]), False
    elif name in ('powershell', 'pwsh'):
        for k, arg in enumerate(lowered):
            if arg in ('-command', '-c', '-cmd', '/c', '/command'):
                return ' '.join(args[k + 1:]), True
    return None


CD = ('cd', 'chdir', 'pushd', 'popd', 'set-location', 'sl', 'push-location', 'pop-location')


def commands(text, ps=False, depth=0, known=True, moves=()):
    """Every simple command in a command line, nested shells included: dicts with name, args, stage,
    next (the stage it pipes into), ps, known (whether the working directory is still the starting one) and moves
    (the (name, args) of each cd before it, for a rule that follows them)."""
    found = []
    stages = parse_shell(text, ps)
    for k, stage in enumerate(stages):
        name, args = program(stage['words'])
        if name is None and not stage['redirects']:
            continue
        following = stages[k + 1] if stage['piped'] and k + 1 < len(stages) else None
        found.append({'name': name, 'args': args, 'stage': stage, 'next': following, 'ps': ps, 'known': known,
                      'moves': moves})
        if name in CD:
            known = False
            moves = moves + ((name, args),)
        inner = nested(name, args) if name and depth < MAX_DEPTH else None
        if inner:
            found.extend(commands(inner[0], inner[1], depth + 1, known, moves))
    return found


# --------------------------------------------------------------------------------------------------
# Events
# --------------------------------------------------------------------------------------------------

def shell_text(event):
    """(tool kind, command text) for a shell tool call, else (None, None)."""
    name = str(event.get('tool_name') or '')
    tool_input = event.get('tool_input') or {}
    command = None
    if isinstance(tool_input, dict):
        command = tool_input.get('command') if tool_input.get('command') is not None else tool_input.get('cmd')
    if isinstance(command, list):
        command = ' '.join(str(part) for part in command)
    if not isinstance(command, str) or name == 'apply_patch':
        return None, None
    if name.endswith('PowerShell'):
        return 'PowerShell', command
    if name.endswith('Bash') or name in SHELL_TOOLS:
        # Codex names every shell call Bash, but on Windows its exec_command runs the command in PowerShell.
        return ('PowerShell' if windows() and codex_event(event) else 'Bash'), command
    return None, None


def codex_event(event):
    """Whether Codex sent the event: main() records the host it detected; Codex's own events carry a turn_id."""
    return event.get('_host', 'codex' if 'turn_id' in event else 'claude') == 'codex'


def file_writes(event, cwd):
    """[(absolute path, new text, old text or None)] for a file-writing tool call."""
    name = str(event.get('tool_name') or '').rsplit('__', 1)[-1]
    tool_input = event.get('tool_input') or {}
    writes = []

    def absolute(path):
        return path if os.path.isabs(path) or re.match(r'[A-Za-z]:[\\/]', path) else os.path.join(cwd, path)

    if name in WRITE_TOOLS and isinstance(tool_input, dict):
        path = tool_input.get('file_path') or tool_input.get('notebook_path')
        if isinstance(path, str) and path:
            if name == 'MultiEdit':
                edits = [e for e in tool_input.get('edits') or [] if isinstance(e, dict)]
                new = '\n'.join(str(e.get('new_string') or '') for e in edits)
                old = '\n'.join(str(e.get('old_string') or '') for e in edits)
                writes.append((absolute(path), new, old))
            elif name == 'Write':
                writes.append((absolute(path), str(tool_input.get('content') or ''), None))
            elif name == 'Edit':
                writes.append((absolute(path), str(tool_input.get('new_string') or ''), str(tool_input.get('old_string') or '')))
            else:
                writes.append((absolute(path), str(tool_input.get('new_source') or ''), None))
    elif name == 'apply_patch':
        body = tool_input if isinstance(tool_input, str) else (
            tool_input.get('command') or tool_input.get('input') or '') if isinstance(tool_input, dict) else ''
        if isinstance(body, list):
            body = '\n'.join(str(part) for part in body)
        sections = list(PATCHED.finditer(body))
        for k, match in enumerate(sections):
            path = (match.group(2) or match.group(3) or '').strip()
            stop = sections[k + 1].start() if k + 1 < len(sections) else len(body)
            lines = body[match.end():stop].splitlines()
            new = '\n'.join(line[1:] for line in lines if line.startswith('+'))
            old = '\n'.join(line[1:] for line in lines if line.startswith('-'))
            writes.append((absolute(path), new, old if match.group(1) == 'Update' else None))
    return writes


# --------------------------------------------------------------------------------------------------
# Paths: the repository, temp and agent homes
# --------------------------------------------------------------------------------------------------

def plain(path):
    """The path without Windows' long-path prefix: \\\\?\\D:\\x is D:\\x, \\\\?\\UNC\\host\\x is \\\\host\\x."""
    return re.sub(r'^[\\/]{2}\?[\\/](?:UNC[\\/](?=.))?', lambda m: '\\\\' if len(m.group(0)) > 4 else '', path, flags=re.I)


def norm(path):
    return os.path.normcase(os.path.normpath(plain(path)))


def inside(path, base):
    try:
        return os.path.commonpath([norm(path), norm(base)]) == norm(base)
    except ValueError:  # Different drives.
        return False


def repo_root(cwd):
    """The nearest folder at or above cwd that holds .git (a folder, or the file a worktree has)."""
    folder = Path(cwd)
    for candidate in (folder, *folder.parents):
        if (candidate / '.git').exists():
            return str(candidate)
    return None


def git_link(dotgit):
    """The folder a checkout's .git file points at (gitdir: line, relative to the file's folder), else None."""
    if not dotgit.is_file():
        return None
    match = re.match(r'gitdir:\s*(.+)', dotgit.read_text(encoding='utf-8', errors='replace').strip())
    return (dotgit.parent / match.group(1).strip()).resolve() if match else None


def worktrees(root):
    """The checkouts that share root's repository (main and linked worktrees), read from git's files.

    Every entry must link both ways, as git writes them: a hand-made gitdir or commondir file inside the repo
    cannot point the allowed folders at the rest of the disk."""
    try:
        git = Path(root) / '.git'
        if git.is_file():
            gitdir = git_link(git)
            if gitdir is None or not (gitdir / 'commondir').is_file():
                return []  # A submodule or an unknown link: only root itself.
            common = (gitdir / (gitdir / 'commondir').read_text(encoding='utf-8').strip()).resolve()
            if gitdir.parent != (common / 'worktrees').resolve():
                return []  # Not one of that repository's worktrees.
        else:
            common = git.resolve()
        found = [str(common.parent)] if common.name == '.git' else []
        for link in (common / 'worktrees').glob('*/gitdir'):
            target = link.read_text(encoding='utf-8', errors='replace').strip()
            if not target:
                continue
            dotgit = (link.parent / target).resolve()  # Relative with worktree.useRelativePaths.
            if dotgit.name == '.git' and git_link(dotgit) == link.parent.resolve():
                found.append(str(dotgit.parent))
        return found
    except (OSError, ValueError):
        return []


def temp_roots():
    """Scratch and agent-home folders outside any repository. The repo's own temp/ is part of the repo."""
    found = [tempfile.gettempdir(), '/tmp', '/var/tmp']
    found += [os.environ[key] for key in ('TEMP', 'TMP', 'TMPDIR') if os.environ.get(key)]
    home = Path.home()
    found += [str(home / name) for name in ('.claude', '.codex', '.fleet')]  # Agent memory, plans, hook logs.
    return found


def landing(path, follow=True):
    """Where a write to path lands, links resolved. follow=False is for removing or renaming: the last part is acted on
    itself, so only the links above it count. A path that cannot be resolved is judged as written, and so is a network
    path: resolving one waits on the network, and an unreachable host would stall the hook."""
    path = plain(path)
    if re.match(r'[\\/]{2}[^\\/]', path):
        return path
    try:
        head, tail = os.path.split(path)
        if not tail:
            real = os.path.realpath(path)
        elif os.name == 'nt' and ':' in tail:  # file:stream lives on the file in head; joining it would read a drive.
            real = os.path.realpath(head).rstrip('\\/') + os.sep + tail
        else:
            real = os.path.realpath(path) if follow else os.path.join(os.path.realpath(head), tail)
    except (OSError, ValueError):
        return path
    return real if os.path.isabs(real) else path


def outside_repo(path, root, follow=True):
    """Whether an absolute path lies outside the repository, its other worktrees and every exempt folder.

    Judged where the write lands: a symlink or junction inside the repo that points elsewhere is outside."""
    real = landing(path, follow)
    for base in [root, *worktrees(root), *temp_roots()]:
        for variant in {base, landing(base)}:
            if inside(real, variant):
                return False
    return True


def resolve(word, cwd, known):
    """Absolute path a shell word names, or None when it cannot be known or is not a file (/dev/null, $VAR)."""
    if not word or any(mark in word for mark in '$%`') or word.lower() in ('nul', '-', 'null'):
        return None
    if word.startswith('/dev/'):
        return None
    if word.startswith('~'):
        if word[1:2] not in ('', '/', '\\'):
            return None
        word = str(Path.home()) + word[1:]
    match = re.match(r'/([A-Za-z])(?:/|$)(.*)', word) if os.name == 'nt' else None
    if match:
        word = match.group(1).upper() + ':/' + match.group(2)  # Git Bash: /d/Projects/x is D:/Projects/x.
    elif os.name == 'nt' and word.startswith('/') and not word.startswith('/tmp'):
        return None  # A POSIX root path with no known mapping.
    if os.path.isabs(word) or re.match(r'[A-Za-z]:[\\/]', word) or word.startswith('/'):
        return word
    return os.path.join(cwd, word) if known else None


# --------------------------------------------------------------------------------------------------
# Hard line: secrets
# --------------------------------------------------------------------------------------------------

PLACEHOLDER = re.compile(r'example|placeholder|changeme|change-me|your[_-]|xxxx|dummy|fake|sample|redacted|replace|insert|'
                         r'todo|[<>]|\$\{|\{\{|%\(|\*\*\*|\.\.\.|test|env|none|null', re.I)
ALLOW = 'pragma: allowlist secret'
TOKENS = [
    ('private key', re.compile(r'-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----(?:\s|\\n)*[A-Za-z0-9+/=]{40,}'), False),
    ('GitHub token', re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})'), False),
    ('API key', re.compile(r'\bsk-(?:ant-|proj-|svcacct-|live-)?[A-Za-z0-9_-]{32,}'), True),
    ('AWS access key', re.compile(r'\b(?:AKIA|ASIA)[0-9A-Z]{16}\b'), False),
    ('Google API key', re.compile(r'\bAIza[0-9A-Za-z_-]{35}\b'), False),
    ('Slack token', re.compile(r'\bxox[abprs]-[A-Za-z0-9-]{10,}'), True),
    ('Stripe key', re.compile(r'\b[rs]k_live_[A-Za-z0-9]{20,}'), False),
    ('npm token', re.compile(r'\bnpm_[A-Za-z0-9]{36}\b'), True),
    ('Hugging Face token', re.compile(r'\bhf_[A-Za-z0-9]{34,}\b'), True),
    ('password in URL', re.compile(r'\b[a-z][a-z0-9+.-]*://[^\s/:@\'"]+:([^\s/@\'"]{8,})@'), True),
    ('bearer token', re.compile(r'\bBearer\s+([A-Za-z0-9._~+/=-]{24,})'), True),
    ('credential assignment', re.compile(
        r'''(?i)(?:api[_-]?key|secret|token|passw(?:or)?d|passwd|private[_-]?key|access[_-]?key|auth(?!or))[\w.-]{0,40}["']?\s*[:=]\s*["']([^"'\s]{20,})["']'''),
     True),
]


def entropy(text):
    counts = {char: text.count(char) for char in set(text)}
    return -sum(c / len(text) * math.log2(c / len(text)) for c in counts.values())


DUMMY = re.compile(r'(?i)x{4,}|\*{4,}|0{8,}|example|placeholder|redacted|dummy|fake|sample|your[_-]')
HASH_OR_ID = re.compile(r'(?i)(?:sha(?:1|224|256|384|512)|md5|blake2[bs]?)[-:=]\S+|\$(?:2[abxy]|argon2\w*|pbkdf2[\w-]*|[156])\$\S+|'
                        r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')


def dummy(value):
    """A documentation placeholder in a token's shape: ghp_xxxx..., AKIAEXAMPLE..., few distinct characters."""
    body = re.sub(r'^[A-Za-z]+[_-]', '', value)
    return bool(DUMMY.search(value)) or len(set(body)) < 8


def secret_like(value):
    """A mixed letters-and-digits string of real entropy that is not a hash, an id or a placeholder."""
    if value.count('-') + value.count('_') >= 3 and all(re.fullmatch(r'[a-z]{2,}|\d+', part) for part in re.split(r'[-_]', value)):
        return False  # A hyphenated phrase such as synthetic-secret-used-only-in-tests.
    if HASH_OR_ID.fullmatch(value):
        return False  # sha256-..., $2b$12$..., a UUID.
    return (bool(re.search(r'\d', value)) and bool(re.search(r'[A-Za-z]', value)) and not PLACEHOLDER.search(value)
            and not re.fullmatch(r'[0-9a-fA-F]{32,}', value) and value.count('/') < 2 and entropy(value) >= 3.3)


def find_secret(text):
    """The kind of the first secret-looking literal in text, else None. The value is never returned."""
    for line in text.splitlines():
        if ALLOW in line:
            continue
        for kind, pattern, check in TOKENS:
            for match in pattern.finditer(line):
                value = match.group(1) if pattern.groups else match.group(0)
                if dummy(value):
                    continue
                if not check or secret_like(value):
                    return kind
    if '-----BEGIN' in text:  # A key's header and body are on different lines.
        match = TOKENS[0][1].search(text)
        if match and ALLOW not in text:
            return TOKENS[0][0]
    return None


ENV_FILE = re.compile(r'(?i)(?:^|[\\/])\.env(?:\.[^\\/]+)?$|[\\/]?[^\\/]*\.env$')
ENV_SAFE = re.compile(r'(?i)\.(?:example|sample|template|dist)$')
SECRET_FILE = re.compile(r'(?i)(?:^|[\\/])(?:id_(?:rsa|dsa|ecdsa|ed25519)|[^\\/]+\.(?:pem|p12|pfx))$')
SECRET_NAME = re.compile(r'(?i)api[_-]?key|secret|token|passw(?:or)?d|credential|private[_-]?key|access[_-]?key|(?:^|_)auth$|_key$|^key$')
ENV_ADVICE = 'Never print .env or secret values: read a key by name from the environment inside the program that needs it.'
READERS = ('cat', 'type', 'more', 'less', 'head', 'tail', 'bat', 'get-content', 'gc', 'select-string', 'sls',
           'grep', 'egrep', 'rg', 'findstr', 'awk', 'sed', 'nl', 'tac')
FILTERS = ('cut', 'wc', 'awk', 'sed', 'tr')
ECHOES = ('echo', 'printf', 'write-host', 'write-output', 'write', 'print')


def is_env_file(word):
    return bool(ENV_FILE.search(word)) and not ENV_SAFE.search(word)


def secret_shell(command, cmds):
    """Messages for secrets in a command: literals, printed env files, environment dumps, staged secret files."""
    found = []
    kind = find_secret(command)
    if kind:
        found.append('Possible %s in the command (value withheld). Read it from the environment or .env at run time; '
                     'never put it in a command, commit or log.' % kind)
    for item in cmds:
        name, args = item['name'], item['args']
        words = [a for a in args if not a.startswith('-')]
        following = item['next']
        after = program(following['words'])[0] if following else None
        if name in READERS and any(is_env_file(w) for w in words):
            quiet = bool(re.search(r'(?:^|\s)-[a-zA-Z]*[clqL]\b|--(?:count|files|quiet|files-with-matches)', ' '.join(args)))
            editing = name == 'sed' and any(a.startswith('-i') or a == '--in-place' for a in args)
            if not quiet and not editing and after not in FILTERS:
                found.append('This prints an .env file. ' + ENV_ADVICE)
        if name in ('printenv', 'env') and not words:
            if after is None or after not in ('grep', 'egrep', 'rg', 'findstr', 'select-string', 'wc', 'cut', 'awk', 'sed'):
                found.append('This prints the whole environment. ' + ENV_ADVICE)
            elif after in ('grep', 'egrep', 'rg', 'findstr', 'select-string') and SECRET_NAME.search(' '.join(following['words'][1:])):
                found.append('This prints secret environment values. ' + ENV_ADVICE)
        elif name == 'printenv' and any(SECRET_NAME.search(w) for w in words) and after is None:
            found.append('This prints a secret environment value. ' + ENV_ADVICE)
        elif name in ('get-childitem', 'gci', 'ls', 'dir', 'get-item', 'gi') and any(re.match(r'(?i)(?:env|variable):', w) for w in words):
            named = [w.split(':', 1)[1] for w in words if ':' in w and w.split(':', 1)[1].strip('*')]
            if not named or any(SECRET_NAME.search(n) for n in named):
                found.append('This lists environment values. ' + ENV_ADVICE)
        elif name in ECHOES and after is None:
            text = ' '.join(args)
            for variable in re.findall(r'\$\{?env:([A-Za-z_]\w*)|\$\{?([A-Za-z_]\w*)\}?', text):
                if SECRET_NAME.search(variable[0] or variable[1]):
                    found.append('This prints a secret environment value. ' + ENV_ADVICE)
                    break
        elif name == 'git' and git_subcommand(args)[0] == 'add':
            staged = [w for w in git_subcommand(args)[1] if is_env_file(w) or SECRET_FILE.search(w)]
            if staged:
                found.append('Env and key files hold secrets and must not be staged. Commit .env.example (key names only) instead.')
    return found


# --------------------------------------------------------------------------------------------------
# Hard line: force-push and history rewrites
# --------------------------------------------------------------------------------------------------

HISTORY = ('Force-push and history rewrites are not allowed. Push normally; if the push is rejected, merge or '
           'rebase onto the remote branch and push again, or ask the user.')
GIT_VALUE_FLAGS = ('-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env')


def git_subcommand(args):
    """(subcommand, its arguments) past git's global options."""
    i = 0
    while i < len(args) and args[i].startswith('-'):
        i += 2 if args[i] in GIT_VALUE_FLAGS else 1
    return (args[i], args[i + 1:]) if i < len(args) else (None, [])


def history_rewrite(item):
    name, args = item['name'], item['args']
    if name in ('git-filter-repo', 'bfg'):
        return [HISTORY]
    if name != 'git':
        return []
    sub, rest = git_subcommand(args)
    if sub in ('filter-branch', 'filter-repo'):
        return [HISTORY]
    if sub == 'push':
        for arg in rest:
            if arg in ('--force', '--mirror', '--force-if-includes') or arg.startswith(('--force-with-lease', '--force=')):
                return [HISTORY]
            if re.fullmatch(r'-[A-Za-z]+', arg) and 'f' in arg[1:]:
                return [HISTORY]
            if arg.startswith('+') and len(arg) > 1:
                return [HISTORY]  # +branch is a forced refspec.
    return []


# --------------------------------------------------------------------------------------------------
# Hard line: hidden child processes
# --------------------------------------------------------------------------------------------------

VISIBLE = ('{what} opens a visible window, which is not allowed. Run the program directly as a background task, or '
           'use Start-Process -WindowStyle Hidden (-NoNewWindow also works).')


def hidden_shell(item):
    name, args = item['name'], item['args']
    if item.get('ps') and name in ('start', 'ii'):
        name = 'start-process' if name == 'start' else 'invoke-item'  # PowerShell aliases.
    if name == 'start' and any(a.lower() == '/b' for a in args):
        return []  # start /b runs in the same console, with no new window.
    if name in ('wt', 'start') and (args or name == 'wt'):
        return [VISIBLE.format(what=name)]
    if name == 'explorer' and args:
        return [VISIBLE.format(what='explorer')]
    if name in ('invoke-item',):
        return [VISIBLE.format(what='Invoke-Item')]
    if name in ('start-process', 'saps'):
        lowered = [a.lower() for a in args]
        for k, arg in enumerate(lowered):
            if re.fullmatch(r'-wi[a-z]*', arg) and k + 1 < len(lowered) and lowered[k + 1] == 'hidden':
                return []
            if re.fullmatch(r'-wi[a-z]*:hidden', arg) or re.fullmatch(r'-nonew[a-z]*', arg):
                return []
        return [VISIBLE.format(what='Start-Process without -WindowStyle Hidden')]
    return []


# A / starts a regex literal, not a division, after these (JavaScript).
# Not after } (a block's end, or a JSX {x}/>): there a / far more often divides or closes a tag.
REGEX_BEFORE = re.compile(r'(?:[(,=:\[!&|?{;]|(?<![\w$.])(?:return|typeof|case|void|delete|throw|yield|await|in|of|else|do))$')


def regex_start(text, i):
    """Whether the / at text[i] opens a JavaScript regex literal, judged on the code before it, not on whitespace."""
    if text[i + 1:i + 2] in ('/', '*'):
        return False
    before = text[max(0, i - 40):i].rstrip()
    return bool(REGEX_BEFORE.search(before)) if before else not text[:i].strip()


def blank_code(text, lang):
    """The text with comments and string contents blanked, so patterns see code only."""
    out, i, n = [], 0, len(text)
    while i < n:
        c = text[i]
        if lang == 'python' and text.startswith(('"""', "'''"), i):
            quote = text[i:i + 3]
            end = text.find(quote, i + 3)
            end = n if end < 0 else end + 3
            out.append(quote + blank(text[i + 3:max(i + 3, end - 3)]) + (quote if end - i >= 6 else ''))
            i = end
        elif c in '"\'' or (lang == 'node' and c == '`'):
            j = i + 1
            while j < n and text[j] != c and not (text[j] == '\n' and c != '`'):  # Only `...` spans lines.
                j += 2 if text[j] == '\\' else 1
            j = min(j, n)
            out.append(c + blank(text[i + 1:j]) + (text[j:j + 1] if j < n else ''))
            i = j + 1
        elif lang == 'node' and c == '/' and regex_start(text, i):
            j, in_class = i + 1, False  # A regex literal: its quotes and braces are not code.
            while j < n and text[j] != '\n' and (in_class or text[j] != '/'):
                in_class = (in_class or text[j] == '[') and text[j] != ']'
                j += 2 if text[j] == '\\' else 1
            if j < n and text[j] == '/':
                out.append('/' + blank(text[i + 1:j]) + '/')
                i = j + 1
            else:
                out.append(c)
                i += 1
        elif (lang == 'python' and c == '#') or (lang == 'node' and text.startswith('//', i)):
            j = text.find('\n', i)
            j = n if j < 0 else j
            out.append(blank(text[i:j]))
            i = j
        elif lang == 'node' and text.startswith('/*', i):
            j = text.find('*/', i + 2)
            j = n if j < 0 else j + 2
            out.append(blank(text[i:j]))
            i = j
        else:
            out.append(c)
            i += 1
    return ''.join(out)


def call_args(code, start):
    """The text between the parenthesis that opens at code[start] and its match (or the end)."""
    depth, j = 0, start
    while j < len(code):
        depth += (code[j] == '(') - (code[j] == ')')
        if depth == 0:
            return code[start + 1:j]
        j += 1
    return code[start + 1:]


HIDE_HINT = 'Add creationflags=subprocess.CREATE_NO_WINDOW (Python) or windowsHide: true (Node).'
PY_ALWAYS = ('os.system', 'os.popen', 'os.startfile', 'subprocess.getoutput', 'subprocess.getstatusoutput')
PY_SPAWN = ('run', 'Popen', 'call', 'check_call', 'check_output')


# Code that runs only off Windows opens no console, and CREATE_NO_WINDOW does not exist there.
# Only an unguarded top-level import: try: import fcntl / except ImportError: is cross-platform code.
POSIX_ONLY = re.compile(r'^(?:import|from)\s+(?:fcntl|termios|pwd|grp|pty|resource|posix)\b', re.M)
PY_OFF = (r"""(?:sys\.platform\s*(?:!=\s*['"]win32['"]|==\s*['"](?:linux|darwin)['"]|"""
          r"""\.startswith\(\s*['"](?:linux|darwin)['"]\s*\))|os\.name\s*(?:!=\s*['"]nt['"]|==\s*['"]posix['"])|"""
          r"""platform\.system\(\)\s*(?:!=\s*['"]Windows['"]|==\s*['"](?:Linux|Darwin)['"]))""")
PY_ON = (r"""(?:sys\.platform\s*(?:==\s*['"]win32['"]|\.startswith\(\s*['"]win\w*['"]\s*\))|"""
         r"""os\.name\s*==\s*['"]nt['"]|platform\.system\(\)\s*==\s*['"]Windows['"])""")
# Only a condition that is the platform test itself counts, read up to the colon on the same line. The body may
# also need more (and ...), never less: or, a ternary or a multi-line condition is checked as ordinary code.
PY_NOT_WINDOWS = re.compile(r'^\s*(?:if|elif)\s*\(?\s*(?:%s|not\s+(?:%s|\(\s*%s\s*\)))\s*\)?'
                            r'(?:\s+and\b(?:(?!\b(?:or|if|else|lambda)\b)[^:#\n])*)?\s*:' % (PY_OFF, PY_ON, PY_ON))
# The else of a Windows test runs off Windows only when the test is exactly that: if os.name == 'nt': ... else:
PY_WINDOWS = re.compile(r'^\s*(?:if|elif)\s*\(?\s*(?:%s|not\s+(?:%s|\(\s*%s\s*\)))\s*\)?\s*:' % (PY_ON, PY_OFF, PY_OFF))
NODE_NOT_WINDOWS = re.compile(r"""\bif\s*\(\s*process\.platform\s*(?:!==?\s*['"]win32['"]|===?\s*['"](?:linux|darwin)['"])"""
                              r"""\s*(?:&&(?:(?!\|\||\?)[^()])*)?\)""")


def python_off_windows(raw, code, position):
    """Whether position lies in a block that runs only off Windows (if sys.platform != 'win32': ..., or the
    else of if os.name == 'nt': ...). Lines are read raw, but only where code (strings and comments blanked)
    starts a statement: a guard written inside a docstring guards nothing."""
    shapes = code[:position].split('\n')
    lines = raw[:position].split('\n')
    starts = lambda line, shape: shape.strip() and len(shape) - len(shape.lstrip()) == len(line) - len(line.lstrip())
    lines = [line if starts(line, shape) else '' for line, shape in zip(lines[:-1], shapes)] + lines[-1:]
    if PY_NOT_WINDOWS.match(lines[-1]) and re.match(r'\s*(?:if|elif)\b', shapes[-1]):
        return True  # if os.name != 'nt': subprocess.run(...) on one line.
    indent = len(lines[-1]) - len(lines[-1].lstrip())
    for k in range(len(lines) - 2, -1, -1):
        line = lines[k]
        stripped = line.lstrip()
        level = len(line) - len(stripped)
        if not stripped or stripped.startswith('#') or level >= indent:
            continue
        if PY_NOT_WINDOWS.match(line) or (re.match(r'(?:else\s*:|elif\b)', stripped) and windows_branch(lines[:k], level)):
            return True
        indent = level
        if level == 0:
            break
    return False


def windows_branch(above, level):
    """Whether the if/elif chain an else or elif at this level continues has a Windows-only branch before it."""
    for line in reversed(above):
        stripped = line.lstrip()
        depth = len(line) - len(stripped)
        if not stripped or stripped.startswith('#') or depth > level:
            continue
        if depth < level or not re.match(r'(?:if|elif)\b', stripped):
            return False
        if PY_WINDOWS.match(line):
            return True
        if stripped.startswith('if'):
            return False
    return False


def node_off_windows(code, raw, position):
    """Whether position lies in an if (process.platform !== 'win32') block or statement, not after it ends."""
    for guard in NODE_NOT_WINDOWS.finditer(raw, 0, position):
        if code[guard.start():guard.start() + 2] != 'if':
            continue  # In a comment or string.
        opening = code.find('(', guard.start())
        close = opening + 1 + len(call_args(code, opening))
        rest = code[close + 1:position]
        if not rest.lstrip().startswith('{'):
            # if (...) spawn(...) with no braces: the call must start the guarded statement (no ; or new line can end it).
            if re.fullmatch(r'\s*(?:(?:return|await|void)\s+|[\w$.]+\s*=\s*)*', rest):
                return True
            continue
        depth = 0
        for char in rest[rest.index('{'):]:
            depth += (char == '{') - (char == '}')
            if depth == 0:
                break  # The guarded block closed before position: else { ... } and later code run on Windows.
        else:
            return True
    return False


def python_children(code, raw):
    if POSIX_ONLY.search(code):
        return []
    names =['subprocess.' + n for n in PY_SPAWN] + ['asyncio.create_subprocess_exec', 'asyncio.create_subprocess_shell']
    for alias in re.findall(r'\bimport\s+subprocess\s+as\s+(\w+)', code):
        names += [alias + '.' + n for n in PY_SPAWN]
    for imported in re.findall(r'\bfrom\s+subprocess\s+import\s+([^\n]+)', code):
        for part in re.split(r'[,\s()]+', imported):
            if part in PY_SPAWN:
                names.append(part)
    pattern = re.compile(r'(?<![\w.])(' + '|'.join(re.escape(n) for n in sorted(set(names))) + r')\s*\(')
    found = []
    for match in pattern.finditer(code):
        if python_off_windows(raw, code, match.start()):
            continue
        if not re.search(r'\bcreationflags\b|\bstartupinfo\b|\*\*', call_args(code, match.end() - 1)):
            found.append('%s without creationflags opens a console window on Windows. %s' % (match.group(1), HIDE_HINT))
    for match in re.finditer(r'(?<![\w.])(' + '|'.join(re.escape(n) for n in PY_ALWAYS) + r')\s*\(', code):
        if not python_off_windows(raw, code, match.start()):
            found.append('%s always opens a console window on Windows. Use subprocess.run with '
                         'creationflags=subprocess.CREATE_NO_WINDOW.' % match.group(1))
    return found


CHILD_PROCESS = r"""['"](?:node:)?child_process['"]"""


def top_level_args(args):
    """A call's arguments split at top-level commas (strings are already blanked)."""
    parts, depth, start = [], 0, 0
    for k, char in enumerate(args):
        depth += (char in '([{') - (char in ')]}')
        if char == ',' and depth == 0:
            parts.append(args[start:k])
            start = k + 1
    parts.append(args[start:])
    return [part.strip() for part in parts if part.strip()]


def node_children(code, raw):
    found = []
    imported = set()  # Names taken from child_process: const { spawn } = require(...), import { exec } from ...
    for group in re.findall(r'\{([^}]*)\}\s*=\s*require\(\s*' + CHILD_PROCESS + r'\s*\)', raw) + \
            re.findall(r'\bimport\s*(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*' + CHILD_PROCESS, raw):
        imported.update(part.strip() for part in group.split(','))
    aliases = {'child_process', 'childProcess', 'cp'}
    aliases.update(re.findall(r'\b(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*' + CHILD_PROCESS + r'\s*\)', raw))
    aliases.update(re.findall(r'\bimport\s+(?:\*\s+as\s+)?(\w+)\s*(?:,\s*\{[^}]*\})?\s*from\s*' + CHILD_PROCESS, raw))
    pattern = re.compile(r'(?<![\w$])((?:' + '|'.join(sorted(aliases)) + r')\.)?'
                         r'(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(')
    distinct = ('spawnSync', 'execSync', 'execFile', 'execFileSync')  # Names no other API uses.
    for match in pattern.finditer(code):
        qualified, name = match.group(1), match.group(2)
        method = code[match.start() - 1:match.start()] == '.' if match.start() else False
        direct = method and re.search(r'require\(\s*' + CHILD_PROCESS + r'\s*\)\s*$', raw[max(0, match.start() - 60):match.start() - 1])
        if not (qualified or direct or name in distinct or (name in imported and not method)):
            continue  # regex.exec(...), pty.spawn(...), db.exec(...) and the like.
        args = call_args(code, match.end() - 1)
        if re.search(r'\bwindowsHide\b|\.\.\.', args) or node_off_windows(code, raw, match.start()):
            continue
        parts = top_level_args(args)
        if len(parts) >= (2 if name in ('exec', 'execSync') else 3) and re.fullmatch(r'[A-Za-z_$][\w$.]*', parts[-1]):
            continue  # Options passed as a variable may set windowsHide.
        found.append('%s without windowsHide: true opens a console window on Windows. %s' % (name, HIDE_HINT))
    return found


LANGUAGES = {'.py': 'python', '.pyw': 'python', '.js': 'node', '.cjs': 'node', '.mjs': 'node', '.ts': 'node',
             '.tsx': 'node', '.jsx': 'node', '.mts': 'node', '.cts': 'node', '.ps1': 'powershell', '.psm1': 'powershell'}


def code_children(text, lang):
    """Messages for child processes started without hiding their window in source text."""
    if lang == 'python':
        return python_children(blank_code(text, 'python'), text)
    if lang == 'node':
        return node_children(blank_code(text, 'node'), text)
    if lang == 'powershell':
        return [m for item in commands(text, True) for m in hidden_shell(item)]
    return []


# --------------------------------------------------------------------------------------------------
# Hard line: tests run fail-fast
# --------------------------------------------------------------------------------------------------

RUN_WRAPPERS = ('uv', 'poetry', 'pipenv', 'pdm', 'rye', 'hatch')
LAUNCHERS = ('npx', 'bunx', 'pnpm', 'yarn', 'bun', 'npm')
VALUE_FLAGS = ('--with', '-p', '--python', '--directory', '--project', '--group', '--extra', '--env-file', '--package',
               '--package-lock', '-w', '--workspace', '--cwd', '-C')
PYTHON = re.compile(r'(?:python|py|pypy)[0-9.]*')


def test_target(name, args):
    """(runner, its arguments) when a command runs a test runner, else (None, [])."""
    if not name:
        return None, []  # A stage with only redirects (`> out.txt`) runs no program.
    args = list(args)
    if name in RUN_WRAPPERS and args and args[0] == 'run':
        args = args[1:]
        while args and args[0].startswith('-'):
            args = args[2:] if args[0] in VALUE_FLAGS else args[1:]
        if args:
            name, args = base_name(args[0]), args[1:]
    elif name in LAUNCHERS:
        if name in ('npx', 'bunx') or (args and args[0] in ('exec', 'dlx', 'x')) or (args and args[0] in ('vitest', 'jest')):
            if name not in ('npx', 'bunx') and args and args[0] in ('exec', 'dlx', 'x'):
                args = args[1:]
            while args and (args[0].startswith('-') or args[0] == '--'):
                args = args[2:] if args[0] in ('-p', '--package') else args[1:]
            if args:
                name, args = base_name(args[0]), args[1:]
        else:
            return None, []
    if PYTHON.fullmatch(name):
        for k, arg in enumerate(args[:-1]):
            if arg == '-m' and args[k + 1] in ('pytest', 'unittest'):
                return args[k + 1], args[k + 2:]
        return None, []
    if name in ('pytest', 'py.test'):
        return 'pytest', args
    return name, args


def flags(args):
    return [a for a in args if a.startswith('-')]


def fail_fast(item):
    runner, args = test_target(item['name'], item['args'])
    if runner is None:
        return []
    short = flags(args)
    if any(a in ('--help', '-h', '--version') for a in short):
        return []
    if runner == 'pytest':
        if any(a in ('--collect-only', '--co', '--fixtures', '--markers', '--setup-plan') for a in short):
            return []
        if any('::' in a for a in args) or '-k' in args:
            return []  # Named tests: fail-fast changes nothing.
        if any(re.fullmatch(r'-[A-Za-z]*x[A-Za-z]*', a) or a == '--exitfirst' or a.startswith('--maxfail') for a in short):
            return []
        return ['Tests must run fail-fast: add -x (or --maxfail=1) to pytest.']
    if runner == 'unittest':
        for arg in args:
            parts = arg.split('.')
            if not arg.startswith('-') and len(parts) >= 3 and parts[-1].startswith('test') and parts[-2][:1].isupper():
                return []  # One test method.
        if any(re.fullmatch(r'-[A-Za-z]*f[A-Za-z]*', a) or a == '--failfast' for a in short):
            return []
        return ['Tests must run fail-fast: add -f to python -m unittest.']
    if runner in ('vitest', 'jest'):
        if any(a in ('--listTests', '--list', '-t', '--testNamePattern', '--showConfig') for a in short):
            return []
        if any(a == '--bail' or a.startswith('--bail=') or (runner == 'jest' and a == '-b') for a in short):
            return []
        return ['Tests must run fail-fast: add --bail 1 (vitest) or --bail (jest).']
    if runner == 'go' and args[:1] == ['test']:
        if any(a in ('-run', '-list', '-c', '-h') for a in short):
            return []
        if any(a == '-failfast' or a.startswith('-failfast=') for a in short):
            return []
        return ['Tests must run fail-fast: add -failfast to go test.']
    if runner == 'cargo' and args[:1] in (['test'], ['nextest']) and '--no-fail-fast' in args:
        return ['Tests must run fail-fast: drop --no-fail-fast.']
    if runner == 'ctest':
        if any(a in ('-N', '--show-only', '-h') for a in short):
            return []
        if '--stop-on-failure' not in args:
            return ['Tests must run fail-fast: add --stop-on-failure to ctest.']
    return []


# The flag each runner's fail-fast line asks for (fail_fast above), added by the hook itself: after the runner's word,
# and after the subcommand it needs first (unittest discover, vitest run, go test). cargo's --no-fail-fast is dropped.
FAIL_FAST_FLAGS = {'pytest': '-x', 'unittest': '-f', 'vitest': '--bail=1', 'jest': '--bail', 'go': '-failfast',
                   'ctest': '--stop-on-failure'}
RUNNER_WORDS = {'pytest': ('pytest', 'py.test'), 'unittest': ('unittest',), 'vitest': ('vitest',), 'jest': ('jest',),
                'go': ('go',), 'ctest': ('ctest',)}
SUBCOMMANDS = {'unittest': ('discover',), 'vitest': ('run', 'watch', 'related', 'dev'), 'go': ('test',)}


def fail_fast_edit(command, stage, name, args):
    """(start, end, replacement) in the command that makes one simple command fail-fast, or None when its words
    cannot be placed."""
    runner, rest = test_target(name, args)
    words, spans = stage['words'], stage.get('spans') or []
    if len(spans) != len(words) or (runner not in FAIL_FAST_FLAGS and runner != 'cargo'):
        return None
    at = len(words) - len(rest) - 1  # The runner's own word, as test_target found it (not a --with pytest value).
    if at < 0:
        return None
    if runner == 'cargo':
        at = next((k for k in range(at, len(words)) if words[k] == '--no-fail-fast'), None)
        if at is None:
            return None
        start = spans[at][0]
        while start > 0 and command[start - 1] in ' \t':
            start -= 1
        return start, spans[at][1], ''
    if base_name(words[at]) not in RUNNER_WORDS[runner]:
        return None
    if at + 1 < len(words) and words[at + 1] in SUBCOMMANDS.get(runner, ()):
        at += 1
    return spans[at][1], spans[at][1], ' ' + FAIL_FAST_FLAGS[runner]


def fail_fast_rewrite(command, ps=False):
    """(the command with each test run that is not fail-fast made fail-fast, [the runners changed]), or None when
    nothing needs it or a run that needs it cannot be rewritten safely: inside a nested shell (bash -c, cmd /c,
    powershell -Command), or with a word the hook cannot place."""
    edits, runners = [], []
    for stage in parse_shell(command, ps):
        name, args = program(stage['words'])
        if not name:
            continue
        inner = nested(name, args)
        if inner:
            if any(fail_fast(item) for item in commands(inner[0], inner[1])):
                return None
            continue
        if not fail_fast({'name': name, 'args': args}):
            continue
        edit = fail_fast_edit(command, stage, name, args)
        if edit is None:
            return None
        edits.append(edit)
        runners.append(test_target(name, args)[0])
    if not edits:
        return None
    for start, end, text in sorted(edits, reverse=True):
        command = command[:start] + text + command[end:]
    return command, runners


def fail_fast_fix(event):
    """(the tool input with its command made fail-fast, [runners]) for a shell call the hook can make fail-fast
    itself, or None. Only a command given as text is rewritten (Codex requires a string command in a rewritten input);
    one given as a list of arguments keeps the block, and so does a rewrite that would still miss the line."""
    tool, command = shell_text(event)
    tool_input = event.get('tool_input')
    if not tool or not isinstance(tool_input, dict):
        return None
    key = 'command' if isinstance(tool_input.get('command'), str) else 'cmd' if isinstance(tool_input.get('cmd'), str) \
        else None
    if not key:
        return None
    fixed = fail_fast_rewrite(command, tool == 'PowerShell')
    if not fixed or any(fail_fast(item) for item in commands(fixed[0], tool == 'PowerShell')):
        return None
    return dict(tool_input, **{key: fixed[0]}), fixed[1]


def fail_fast_note(runners):
    """The context line that says what the hook changed in the call."""
    changes = ', '.join(dict.fromkeys('dropped --no-fail-fast from cargo' if r == 'cargo' else
                                      'added %s to %s' % (FAIL_FAST_FLAGS[r], 'go test' if r == 'go' else r)
                                      for r in runners))
    return ('Fleet hard line (fail-fast): tests run fail-fast, so the hook %s, and the call ran with that change. Add '
            'the flag yourself.' % changes)


# --------------------------------------------------------------------------------------------------
# Project line: tests by name only (FLEET_TESTS_BY_NAME=on in the project's .env)
# --------------------------------------------------------------------------------------------------

TESTS_BY_NAME_KEY = 'FLEET_TESTS_BY_NAME'
# pytest options that take a separate value, so the value is not read as a test target.
PYTEST_VALUE_FLAGS = ('-k', '-m', '-p', '-c', '-o', '-W', '--rootdir', '--confcutdir', '--basetemp', '--deselect',
                      '--ignore', '--ignore-glob', '--tb', '--durations', '--maxfail', '--log-level', '--junitxml',
                      '--cov', '--cov-report', '--import-mode', '-n', '--dist')
UNITTEST_VALUE_FLAGS = ('-k', '--durations')


def tests_by_name_on(cwd):
    """FLEET_TESTS_BY_NAME=on (or 1, true, yes) for this project: the process environment, then the project's own
    .env. Not master.env: it is one project's rule, never every project's."""
    value = os.environ.get(TESTS_BY_NAME_KEY) or ''
    module = events_module()
    if not value and module:
        root = module.git_root(cwd)
        value = (module.read_env(os.path.join(root, '.env')) if root else {}).get(TESTS_BY_NAME_KEY) or ''
    return str(value).strip().lower() in ('on', '1', 'true', 'yes')


def test_targets(args, value_flags):
    """The positional arguments of a test runner: its targets, with option values left out."""
    targets, skip = [], False
    for arg in args:
        if skip:
            skip = False
        elif arg.startswith('-'):
            skip = arg in value_flags
        else:
            targets.append(arg)
    return targets


def named_test(runner, target):
    """Whether one target names a single test: unittest's package.module.Class.test_name, or pytest's
    path::test_name / path::Class::test_name (a parametrised test_name[case] included)."""
    if runner == 'unittest':
        parts = target.split('.')
        return len(parts) >= 3 and parts[-1].startswith('test') and parts[-2][:1].isupper() and \
            '/' not in target and '\\' not in target
    nodes = target.split('::')
    return len(nodes) >= 2 and nodes[-1].split('[', 1)[0].startswith('test')


# The owner's testing mode for a project, set only by his own /testing command (testing_command, at UserPromptSubmit in a
# main thread): scoped refuses every unittest or pytest run that does not name each test, full lets wide runs through.
# Kept in the repository's shared Git folder, so one setting covers the project, its worktrees and their sub-agents.
# Unset: scoped where FLEET_TESTS_BY_NAME is on, else no project line (the owner's global testing rules apply).
MODE_FILE = 'fleet-testing-mode.json'
MODES = ('full', 'scoped')
TESTING_COMMAND = re.compile(r'^\s*(?:/testing(?=\s|$)(?P<plain>[^\n]*)|<command-message>testing</command-message>\s*'
                             r'<command-name>/testing</command-name>(?:\s*<command-args>(?P<args>.*?)</command-args>)?)',
                             re.S)


def mode_path(cwd):
    """The project's testing-mode file in its shared Git folder, or None outside Git."""
    module = events_module()
    root = module.git_root(cwd) if module else None
    if not root:
        return None
    own, shared = module.git_dirs(root) or (None, None)
    folder = shared or own
    return os.path.join(folder, MODE_FILE) if folder else None


def testing_mode(cwd):
    """(mode, where it came from): ('full' | 'scoped', 'set by /testing') from the owner's command, else ('scoped',
    FLEET_TESTS_BY_NAME) where that is on, else (None, 'not set')."""
    path = mode_path(cwd)
    try:
        with open(path, encoding='utf-8') as stream:
            stored = json.load(stream)
        if isinstance(stored, dict) and stored.get('mode') in MODES:
            return stored['mode'], 'set by /testing'
    except (OSError, ValueError, TypeError):
        pass
    if tests_by_name_on(cwd):
        return 'scoped', TESTS_BY_NAME_KEY + ' is on'
    return None, 'not set'


def mode_line(mode, origin):
    if mode == 'full':
        return 'full (%s): wide and full test runs are allowed in this project.' % origin
    if mode == 'scoped':
        return ('scoped (%s): only named tests run in this project (tests.module.Class.test_name or path::test_name); '
                'any wider unittest or pytest run is refused.' % origin)
    return 'not set: the global testing rules apply, with no project check on how tests are named.'


def testing_command(event):
    """(reason code, context) for the owner's /testing --full, --scoped or --mode, or None for any other message. Only a message
    typed in a main thread counts: a sub-agent's or a delegated child's prompt is its lead's text, never the owner's."""
    prompt = event.get('prompt')
    match = TESTING_COMMAND.match(prompt) if isinstance(prompt, str) else None
    if not match:
        return None
    if event.get('agent_id') or (os.environ.get('T3CODE_THREAD_ID') or '').startswith('thread:delegated-task:'):
        return 'not-owner', ('Fleet testing mode: /testing changes nothing here. Only the owner sets it, in a main '
                             'thread. Tell whoever sent this.')
    words = (match.group('plain') if match.group('plain') is not None else match.group('args') or '').split()
    cwd = str(event.get('cwd') or os.getcwd())
    path = mode_path(cwd)
    wanted = [w[2:] for w in words if w in ('--full', '--scoped', '--mode')]
    if len(wanted) != 1:
        return 'bad-arguments', ('Fleet testing mode: /testing takes one of --full, --scoped or --mode. Tell the '
                                 'owner that in one line and do nothing else.')
    if wanted[0] in MODES:
        if not path:
            return 'no-repository', ('Fleet testing mode: this folder is not in a Git repository, so there is no '
                                     'project mode to set. Tell the owner.')
        temporary = path + '.tmp'
        with open(temporary, 'w', encoding='utf-8') as stream:
            json.dump({'mode': wanted[0], 'set': time.strftime('%Y-%m-%dT%H:%M:%S%z')}, stream)
        os.replace(temporary, path)
        mode, origin = testing_mode(cwd)
        return 'set-' + mode, ('Fleet testing mode: the owner set this project to %s Tell him the mode in one line, '
                               'then carry on. It holds until he types /testing again.' % mode_line(mode, origin))
    mode, origin = testing_mode(cwd)
    return 'reported', 'Fleet testing mode for this project: %s Tell the owner the mode in one line.' % mode_line(
        mode, origin)


def tests_by_name(item, cwd):
    """The project line for a unittest or pytest run in a project with FLEET_TESTS_BY_NAME on: every target must name
    one test. A whole module, class, file or folder, a -k pattern, unittest discover or a run with no target is
    refused, every time, while the project's testing mode is scoped (testing_mode)."""
    runner, args = test_target(item['name'], item['args'])
    if runner not in ('unittest', 'pytest'):
        return []
    if any(a in ('--help', '-h', '--version', '--collect-only', '--co') for a in flags(args)):
        return []
    if testing_mode(working_folder(item, cwd) or cwd)[0] != 'scoped':  # The project the runner starts in, after any cd.
        return []
    if runner == 'unittest' and args[:1] == ['discover']:
        wide = ['discover']
    else:
        targets = test_targets(args, UNITTEST_VALUE_FLAGS if runner == 'unittest' else PYTEST_VALUE_FLAGS)
        wide = [t for t in targets if not named_test(runner, t)] or ([] if targets else ['no target'])
        if '-k' in args:
            wide.append('-k')
    if not wide:
        return []
    form = 'tests.module.Class.test_name' if runner == 'unittest' else 'path/test_file.py::test_name'
    return ['This project runs tests by name only (testing mode scoped): %s does not name one test. Run the named '
            'tests that assert the behaviour you changed, each as %s. A wider run needs the owner to type /testing '
            '--full himself; ask him, never set it yourself.' % (', '.join(wide[:4]), form)]


MODE_OWNER = ('Only the owner sets the testing mode, by typing /testing --full or /testing --scoped himself. Leave '
              '%s alone and never pass /testing to another session; ask him if a wider run is needed.' % MODE_FILE)
TESTING_LINE = re.compile(r'^[ \t]*(?:/testing|<command-name>/testing</command-name>)(?=\s|$)', re.M)


def mode_file(word, folder=''):
    """Whether a path word names the testing-mode file, its temporary copy or a glob that takes it, in any case. A glob
    counts only in a Git folder, or one it cannot read (a variable, or a cd it cannot follow: folder None), so
    rm -rf build/* is fine."""
    word = word.strip('"\'').replace('\\', '/')
    parent, _, name = word.rpartition('/')
    name = name.lower()
    if name.startswith(MODE_FILE[:-len('.json')]):
        return True
    if not any(c in name for c in '*?[') or not (
            fnmatch.fnmatchcase(MODE_FILE, name) or fnmatch.fnmatchcase(MODE_FILE + '.tmp', name)):
        return False
    if any(mark in parent for mark in '$%`'):
        return True
    if word.startswith('/') or re.match(r'[A-Za-z]:/', word):
        where = parent or '/'
    elif folder is None:
        return True
    else:
        where = os.path.join(folder, os.path.expanduser(parent)) if parent else folder
    last = os.path.basename(os.path.normpath(where.replace('\\', '/'))).lower()
    return last.endswith('.git') or fnmatch.fnmatchcase('.git', last)


def mode_change(item, cwd):
    """The project line for an agent's own change to the testing mode: a shell write, move or removal of the mode file
    (sed -i included), or an agent CLI handed a message with a line that starts /testing, which that session's prompt
    hook would take as the owner's. Reading or naming the file is fine."""
    targets = [word for word, _ in write_targets(item)]
    pattern = IN_PLACE.get(item['name'])
    if pattern and any(pattern.fullmatch(a) for a in item['args']):
        targets += [a for a in item['args'] if not a.startswith('-')]
    folder = working_folder(item, cwd)
    if any(mode_file(word, folder) for word in targets):
        return [MODE_OWNER]
    following = program(item['next']['words'])[0] if item['next'] else None
    if (item['name'] or '') in AGENT_CLIS or following in AGENT_CLIS:
        if any(TESTING_LINE.search(text) for text in item['args'] + [item['stage']['heredoc'] or ''] if text):
            return [MODE_OWNER]
    return []


# --------------------------------------------------------------------------------------------------
# Hard line: only models in agents.json
# --------------------------------------------------------------------------------------------------

def allowed_models(root):
    """Model ids and names agents.json lists, or None when the project has none."""
    path = os.path.join(root, 'agents.json')
    if not os.path.isfile(path):
        return None
    data = json.loads(Path(path).read_text(encoding='utf-8'))
    allowed = set()
    for platform in (data.get('platforms') or {}).values():
        for key, model in ((platform or {}).get('models') or {}).items():
            allowed.add(str(key).lower())
            if isinstance(model, dict) and model.get('id'):
                allowed.add(str(model['id']).lower())
    return allowed or None  # A file that lists no models sets no rule.


def model_allowed(value, allowed):
    name = re.sub(r'\[.*\]$', '', str(value).strip().lower()).split('/')[-1]
    if name in ('', 'default', 'inherit') or name in allowed:
        return True
    # An alias such as opus names a family: allowed when an allowed id belongs to it.
    return bool(re.fullmatch(r'[a-z]+', name)) and any(name in re.split(r'[-.]', model) for model in allowed)


def model_message(value, allowed):
    return 'Model %s is not in agents.json (allowed: %s). Use one of those or ask the user.' % (
        value, ', '.join(sorted(allowed)))


def delegate_effort(target):
    """The effort a T3 delegate call sets in target.options, which is an object or a list of {id, value}, or ''."""
    options = target.get('options')
    pairs = options.items() if isinstance(options, dict) else (
        (item.get('id'), item.get('value')) for item in options if isinstance(item, dict)) if isinstance(options, list) else ()
    return next((str(value) for key, value in pairs if 'effort' in str(key).lower()), '')


def cli_models(item):
    """Model names passed to a claude or codex command line."""
    if item['name'] not in ('claude', 'codex'):
        return []
    args, found = item['args'], []
    for k, arg in enumerate(args):
        if arg in ('--model', '-m') and k + 1 < len(args):
            found.append(args[k + 1])
        elif arg.startswith('--model='):
            found.append(arg.split('=', 1)[1])
        elif arg in ('-c', '--config') and k + 1 < len(args) and args[k + 1].startswith('model='):
            found.append(args[k + 1].split('=', 1)[1])
    return found


# --------------------------------------------------------------------------------------------------
# Hard line: no timescales or time framing
# --------------------------------------------------------------------------------------------------

# Work-sized units only. Minute figures are mostly a running job's progress or a measured run, which are allowed;
# against a month of real replies, ranges and minute estimates were nearly all measurements.
UNIT = r'(?:hours?|hrs?|days?|weeks?|months?)'
NUM = r'(?:\d+(?:\.\d+)?|a\s+(?:few|couple(?:\s+of)?)|one|two|three|four|five|six|several|half\s+an?)'
SPAN = r'(?:\s*(?:-|–|—|to)\s*(?:\d+(?:\.\d+)?|two|three|four|five|six|seven|eight|ten))?'
TIMESCALES = [
    ('estimate', re.compile(r"\b(?:will|should|would|'ll|’ll)\s+(?:\w+\s+)?take\s+(?:about\s+|around\s+|roughly\s+|"
                            r"approximately\s+|up\s+to\s+|only\s+|just\s+|~\s*)?" + NUM + SPAN + r'\s*' + UNIT + r'\b', re.I)),
    ('estimate', re.compile(r'\b(?:estimated?|estimate)\b\s*(?:of|at|is|:|=|-)?\s*(?:about\s+|around\s+|~\s*)?\d+(?:\.\d+)?'
                            + SPAN + r'\s*' + UNIT + r'\b', re.I)),
    ('estimate', re.compile(r'\bETA\b\s*[:=-]?\s*(?:about\s+|~\s*)?\d')),
    ('effort', re.compile(r'\b' + NUM + SPAN + r'\s*' + UNIT + r'\s+(?:of\s+(?:work|effort|dev\w*)|to\s+(?:build|implement|'
                          r'finish|complete|do|fix|ship|land|write))\b', re.I)),
    ('deadline', re.compile(r'\bby\s+(?:(?:next\s+|this\s+|the\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|'
                            r'sunday)|tomorrow|tonight|(?:the\s+)?end\s+of\s+(?:the\s+)?(?:day|week|month|sprint|quarter)|'
                            r'eod|eow|next\s+(?:week|month|sprint|quarter))\b', re.I)),
    ('deadline', re.compile(r'\bwithin\s+(?:the\s+next\s+)?(?:\d+|a\s+few|two|three|four|five)\s+(?:hours?|days?|weeks?)\b', re.I)),
    ('phase', re.compile(r'(?<!\bin )(?<!\bof )(?<!\bon )(?<!\bper )(?<!\blast )(?<!\bsince )(?<!\bfrom )(?<!\bduring )'
                         r'(?<!\bevery )\b(?:week|sprint)\s+[1-9]\d?\b', re.I)),
    ('framing', re.compile(r'\btomorrow\b|\bfor now\b(?!\()|\bfor the time being\b|'
                           r'\bnext\s+(?:session|sprint|week|month|quarter)\b|'
                           r'\blater\s+(?:today|this\s+(?:week|month|session))\b|'
                           r'\bat a later (?:date|session|stage)\b|\bin a (?:future|later) (?:session|sprint|iteration)\b|'
                           r'\b(?:do|handle|fix|add|revisit|tackle|address|finish|follow up(?: on)?|deal with|come back to|'
                           r'look (?:at|into))\b[^.\n]{0,40}\blater(?:\s+on|\s+today)?(?=\s*(?:[.,;:)!?]|$))', re.I)),
]
RULE_TALK = re.compile(r'timescale|time framing|temporal framing', re.I)


def prose_only(text):
    """The prose of a reply or doc: no code, quoted examples, URLs, block quotes or lines that state this rule."""
    text = re.sub(r'(`{3}|~{3}).*?(?:\1|\Z)', ' ', text, flags=re.S)
    text = re.sub(r'`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|https?://\S+', ' ', text)
    return '\n'.join(line for line in text.splitlines() if not line.lstrip().startswith('>') and not RULE_TALK.search(line))


def timescales(text):
    """The phrases in text that give a timescale or time framing (measured durations are allowed)."""
    found = []
    for sentence in re.split(r'(?<=[.!?])\s+|\n', prose_only(text)):
        for _, pattern in TIMESCALES:
            match = pattern.search(sentence)
            if match:
                found.append(match.group(0).strip())
                break
    return found


DOC_FILE = re.compile(r'(?i)\.(?:md|mdx|rst|txt|adoc)$')
SKIP_DOCS = re.compile(r'(?i)(?:^|[\\/])(?:node_modules|\.git|temp|tmp|fixtures|vendor|vendored|evals|memory)[\\/]|(?:^|[\\/])(?:CHANGELOG|LICENSE)[^\\/]*$')


def last_reply(path):
    """The text of the final assistant message in a Claude or Codex transcript, read from its tail."""
    size = os.path.getsize(path)
    with open(path, 'rb') as stream:
        stream.seek(max(0, size - 400000))
        lines = stream.read().decode('utf-8', errors='replace').splitlines()
    for line in reversed(lines):
        try:
            record = json.loads(line)
        except ValueError:
            continue
        if not isinstance(record, dict):
            continue
        payload = record.get('payload') if record.get('type') == 'response_item' else record.get('message')
        if not isinstance(payload, dict):
            continue
        role = payload.get('role', record.get('type'))
        blocks = payload.get('content')
        if isinstance(blocks, str):
            blocks = [{'type': 'text', 'text': blocks}]
        text = '\n'.join(b.get('text', '') for b in blocks or [] if isinstance(b, dict)
                         and b.get('type') in ('text', 'output_text') and isinstance(b.get('text'), str))
        if role == 'assistant' and text.strip():
            return text
        if role == 'user' and not any(isinstance(b, dict) and b.get('type') == 'tool_result' for b in blocks or []):
            return ''
    return ''


# --------------------------------------------------------------------------------------------------
# Shell checks: a stop before a command that is certain to fail, else advice that never blocks
# --------------------------------------------------------------------------------------------------

class Stop(str):
    """A shell check's text for a command certain to fail: the call is stopped before it runs, not advised."""


def windows():
    return os.name == 'nt'


def without_heredoc_bodies(command):
    """The command with each heredoc's body lines dropped and its closing line kept, wherever the heredoc stands
    (also inside "$(cat <<'EOF' ... )", where a stray quote in the body would otherwise unbalance the quoting)."""
    lines, out, end = command.split('\n'), [], None
    for line in lines:
        if end is not None:
            if line.strip() == end:
                end = None
                out.append(line)
            continue
        match = re.search(r"<<-?\s*['\"]?([A-Za-z_][A-Za-z0-9_]*)['\"]?", line)
        if match:
            end = match.group(1)
        out.append(line)
    return '\n'.join(out)


def code_only(command, ps=False):
    """The command without heredoc bodies, PowerShell here-strings or quoted strings (which may span lines): text
    there is data, not commands."""
    if ps:
        command = re.sub(r"@(['\"])[ \t]*\r?\n.*?\r?\n\1@", "''", command, flags=re.S)
    quoted = r"'[^']*'|\"(?:`.|[^\"`])*\"" if ps else r"'[^']*'|\"(?:\\.|[^\"\\])*\""
    code = re.sub(quoted, "''", without_heredoc_bodies(command), flags=re.S)
    if ps:
        code = re.sub(r'<#.*?#>', ' ', code, flags=re.S)
    return re.sub(r'(?<![^\s;&|(])#[^\n]*', '', code)  # Comments: a # that starts a word, to the end of the line.


CMD = r'(?:^|[;&|(]\s*|\n\s*)'  # Start of a command word.


def long_command(command, tool, host):
    """Stopped on Windows for Claude's Bash tool (Codex's shell tools may run PowerShell); elsewhere advice."""
    if tool != 'Bash' or len(command) <= LONG_COMMAND:
        return None
    how = 'the Write tool' if host == 'claude' else 'apply_patch'
    if host == 'claude' and windows():
        return Stop('This Bash command is %d characters. Bash commands this long fail to parse on Windows '
                    '("unexpected EOF while looking for matching"). Write the content to a file under temp/ with %s, '
                    'then run or use the file.' % (len(command), how))
    if '<<' not in command:
        return None
    return ('This command is %d characters with a heredoc. Bash commands this long often fail to parse '
            '("unexpected EOF while looking for matching"). Write the script to a file under temp/ with %s, '
            'then run the file.' % (len(command), how))


def stdin_multiprocessing(command, tool, host):
    """Stopped on Windows only when the code starts worker processes: multiprocessing.cpu_count() from stdin works."""
    if has(CMD + r'(?:\S*[/\\])?python[0-9.]*(?:\.exe)?\s+(?:-[A-Za-z]+\s+)*-(?:\s|$)', command) and \
            has(r'multiprocessing|ProcessPool|\bPool\(', command):
        text = ('Python started from stdin (python -) cannot use multiprocessing on Windows: spawned workers '
                're-import <stdin> and fail. Save the code as a script file with an '
                "if __name__ == '__main__': guard and run that.")
        return Stop(text) if windows() and has(r'ProcessPool|\b(?:Pool|Process)\s*\(', command, 0) else text
    return None


INTERPRETER = re.compile(r'(?:python|pypy)[0-9.]*|py|node')
RUNS_SOMETHING = ('-c', '-m', '-e', '-p', '--eval', '--print', '-', '-h', '-?', '--help', '-V', '-v', '--version',
                  '--check', '-i', '--interactive')


def bare_interpreter(command, tool, host):
    """Stopped on every host: python or node with no script, no code and nothing fed to it opens an interactive
    prompt. A tool call cannot type into it, and with no console Python's prompt fails and retries without end,
    writing errors until the disk is full. A value-taking flag such as -X utf8 reads as a script here: a miss."""
    items = commands(without_heredoc_bodies(command), tool == 'PowerShell')
    if '<' in code_only(command, tool == 'PowerShell'):
        return None  # Input redirected or a here-string: something is fed to it.
    fed = False
    for item in items:
        name, args, stage = item['name'], item['args'], item['stage']
        if name and INTERPRETER.fullmatch(name) and not fed and stage.get('heredoc') is None and \
                all(a.startswith('-') and a.lower() not in RUNS_SOMETHING for a in args):
            return Stop('%s with no script starts an interactive prompt, which a tool call cannot use: on Windows it '
                        'fails and retries without end, filling the disk with errors. Give it a script file, -c "code" '
                        'or -m module.' % name)
        fed = bool(stage.get('piped'))
    return None


VERBS = ('Add', 'Clear', 'Compare', 'Compress', 'ConvertFrom', 'ConvertTo', 'Copy', 'Disable', 'Enable', 'Expand',
         'Export', 'Find', 'ForEach', 'Format', 'Get', 'Group', 'Import', 'Install', 'Invoke', 'Join', 'Measure', 'Move',
         'New', 'Out', 'Pop', 'Push', 'Read', 'Register', 'Remove', 'Rename', 'Resolve', 'Restart', 'Select', 'Set',
         'Sort', 'Split', 'Start', 'Stop', 'Tee', 'Test', 'Uninstall', 'Unregister', 'Update', 'Wait', 'Where', 'Write')
# Verb-Noun as PowerShell writes it (Get-ChildItem): lower-case Linux tools such as update-alternatives never match.
CMDLET = re.compile(r'(?:%s)-[A-Z][A-Za-z]+|(?i:get-childitem|select-string|test-path|remove-item|set-location|'
                    r'get-content|write-host)' % '|'.join(VERBS))


def cmdlet_run(command):
    """The first PowerShell cmdlet a Bash command line runs as a program (not an argument, quoted text, heredoc body
    or a nested PowerShell's command), or None."""
    for item in commands(without_heredoc_bodies(command)):
        if item['ps'] or not item['name']:
            continue
        words = item['stage']['words']
        word = words[len(words) - len(item['args']) - 1]
        if CMDLET.fullmatch(word):
            return word
    return None


def powershell_in_bash(command, tool, host):
    """Stopped for Claude's Bash tool; Codex's shell tools may run PowerShell, so they keep the advice."""
    if tool != 'Bash':
        return None
    kind = Stop if host == 'claude' else str
    if has(r'\$env:[A-Za-z_]', code_only(command)):
        return kind('$env:NAME is PowerShell syntax and this is the Bash tool (Git Bash), where it reads as an empty '
                    '$env. Use $NAME / export NAME=..., or switch to the PowerShell tool.')
    cmdlet = cmdlet_run(command)
    if cmdlet:
        return kind('%s is a PowerShell cmdlet and this is the Bash tool (Git Bash), which has no such command. Use '
                    'ls or find, grep, [ -e path ], rm, cd, cat and echo, or switch to the PowerShell tool.' % cmdlet)
    return None


def backslash_path(command, tool, host):
    if tool != 'Bash':
        return None
    if has(r'(?:^|\s)[A-Za-z]:\\[^\s]', code_only(command)):
        return ('Unquoted Windows backslash paths are mangled by Bash (backslashes are escapes). '
                'Use forward slashes (D:/Projects/...) or quote the path.')
    return None


def bash_in_powershell(command, tool, host):
    if tool != 'PowerShell':
        return None
    command = code_only(command, ps=True)
    if has(r'2>\s*/dev/null', command):  # Off Windows, /dev/null is a real file and this works.
        text = 'PowerShell has no /dev/null: use 2>$null.'
        return Stop(text) if windows() else text
    if has(CMD + r'export\s+[A-Z_]+=', command, 0):
        return Stop('PowerShell sets variables with $env:NAME = "value", not export.')
    if has(r"<<-?\s*(?:''|[A-Za-z_])", command):  # Quoted delimiters are '' by now.
        return Stop("PowerShell has no heredoc (<<EOF). Use a here-string (@'...'@, with the closing '@ at the "
                    "start of its own line), or write the file with the Write tool.")
    if has(CMD + r'grep\s', command, 0):  # A grep.exe may be on PATH: advice after a failure only.
        return 'grep is not a PowerShell command: use Select-String, or the Bash tool.'
    return None


# (rule, when). A rule's Stop result stops the call before it runs, on either host. Its plain text is advice:
# 'always' rules advise on every match; 'failure' rules are mostly harmless when the command works, so Claude
# hears them only after a failure (PostToolUseFailure). Codex has no failure event, so it gets the 'always' rules.
ADVICE = [
    (long_command, 'always'),
    (stdin_multiprocessing, 'always'),
    (bare_interpreter, 'always'),
    (powershell_in_bash, 'failure'),
    (backslash_path, 'failure'),
    (bash_in_powershell, 'failure'),
]


def advise(event, host):
    """(advice rule names, advice text, stops) for one hook event; stops are [(rule, text)] and come only before a
    call. After a failure a stop's text is advice. A rule that raises is skipped (event['_errors'])."""
    tool, command = shell_text(event)
    if not tool or event.get('is_interrupt') or event.get('hook_event_name') not in (None, 'PreToolUse', 'PostToolUseFailure'):
        return [], '', []
    failure = event.get('hook_event_name') == 'PostToolUseFailure'
    wanted = ('always',) if host == 'codex' or not failure else ('failure',)
    errors = event.setdefault('_errors', [])
    names, lines, stops = [], [], []
    for rule, when in ADVICE:
        try:
            text = rule(command, tool, host)
        except Exception as error:  # As the hard lines: skipped and logged by name and error type only.
            errors.append(rule.__name__ + ': ' + type(error).__name__)
            continue
        if isinstance(text, Stop) and not failure:
            stops.append((rule.__name__, str(text)))
        elif text and when in wanted:
            names.append(rule.__name__)
            lines.append(str(text))
    return names, '\n'.join('Shell advice: ' + line for line in lines), stops


# --------------------------------------------------------------------------------------------------
# Records check: a PRD record in an adopted project changes only through its records command (bootstrap/UPGRADING.md)
# --------------------------------------------------------------------------------------------------

RECORDS_SCRIPT = ('scripts', 'records.py')
RECORD_ID = re.compile(r'\b(?:BRN|REQ|ARC|IMP|TST)-[0-9]{4,}\b')
_RECORD_NAMES = {}


def record_names(root):
    """The record names (paths without extension, from the root) the project's schemas list under x-fleet-records,
    when the project is adopted (.fleet/project.json) and has the records command; else an empty set."""
    key = norm(root)
    if key not in _RECORD_NAMES:
        names = set()
        folder = os.path.join(root, 'templates', 'schemas')
        if os.path.isfile(os.path.join(root, '.fleet', 'project.json')) and \
                os.path.isfile(os.path.join(root, *RECORDS_SCRIPT)) and os.path.isdir(folder):
            for entry in sorted(os.listdir(folder)):
                if entry.endswith('.schema.json'):
                    try:
                        with open(os.path.join(folder, entry), encoding='utf-8') as stream:
                            listed = json.load(stream).get('x-fleet-records') or []
                    except (OSError, ValueError, AttributeError):
                        continue
                    names.update(str(name) for name in listed if isinstance(name, str))
        _RECORD_NAMES[key] = names
    return _RECORD_NAMES[key]


def record_of(path):
    """(repository root, record name) when path is one of an adopted project's records, else None."""
    stem, extension = os.path.splitext(path)
    if extension.lower() not in ('.json', '.yaml', '.yml'):
        return None
    root = repo_root(os.path.dirname(os.path.abspath(path)))
    if not root or not inside(path, root):
        return None
    relative = os.path.relpath(os.path.normpath(plain(stem)), root).replace('\\', '/')
    for name in record_names(root):
        if os.path.normcase(name) == os.path.normcase(relative):
            return root, name
    return None


def records_python(root):
    """The interpreter the project's hooks use, found as scripts/fleet_hook.sh finds it."""
    configured = os.environ.get('FLEET_PYTHON')
    if configured and os.path.isfile(configured):
        return configured
    try:
        with open(os.path.join(root, '.fleet', 'python'), encoding='utf-8') as stream:
            configured = stream.readline().strip()
        if configured and os.path.isfile(configured):
            return configured
    except OSError:
        pass
    for parts in (('bin', 'python'), ('Scripts', 'python.exe')):
        candidate = os.path.join(str(Path.home()), '.fleet', 'python', *parts)
        if os.path.isfile(candidate):
            return candidate
    return 'python'


def shell_word(text):
    """One word quoted for Bash and PowerShell alike where it can be."""
    text = str(text)
    if text and re.fullmatch(r'[\w@%+=:,./-]+', text):
        return text
    if "'" not in text:
        return "'" + text + "'"
    return '"' + re.sub(r'(["\\$`])', r'\\\1', text) + '"'


def records_line(root, cwd, args):
    script = 'scripts/records.py' if norm(cwd) == norm(root) else os.path.join(root, *RECORDS_SCRIPT)
    return ' '.join(shell_word(word.replace('\\', '/')) for word in [records_python(root), script, *args])


def parse_record(text, path):
    if path.lower().endswith('.json'):
        return json.loads(text)
    import yaml  # The Fleet interpreter has it; without it the edit is named by its commands' forms only.
    return yaml.safe_load(text)


def edited_text(event, path):
    """(text before, text after) of a Write, Edit or MultiEdit on path, or None when it cannot be worked out."""
    name = str(event.get('tool_name') or '').rsplit('__', 1)[-1]
    tool_input = event.get('tool_input') if isinstance(event.get('tool_input'), dict) else {}
    try:
        with open(path, encoding='utf-8', newline='') as stream:
            before = stream.read()
    except OSError:
        before = None
    if name == 'Write':
        return before, str(tool_input.get('content') or '')
    if before is None:
        return None
    edits = [tool_input] if name == 'Edit' else [e for e in tool_input.get('edits') or [] if isinstance(e, dict)]
    after = before
    for edit in edits:
        old, new = str(edit.get('old_string') or ''), str(edit.get('new_string') or '')
        if not old or old not in after:
            return None
        after = after.replace(old, new) if edit.get('replace_all') else after.replace(old, new, 1)
    return before, after


def item_commands(old, new):
    """records.py argument lists that make planning item `old` (None for a new one) into `new`."""
    history = [entry for entry in new.get('history') or [] if isinstance(entry, dict)]
    added = history[len(old.get('history') or []):] if old else history[:1]
    why = added[-1].get('summary') if added else '<why>'
    identity = str(new.get('id'))
    if old is None:
        args = ['add', identity, '--kind', new.get('kind'), '--title', new.get('title'),
                '--description', new.get('description')]
        if new.get('status') not in (None, 'draft'):
            args += ['--status', new['status']]
        for link in new.get('links') or []:
            args += ['--link', link.get('id'), link.get('relation'), link.get('review_note') or '<note>']
        for source in new.get('sources') or []:
            args += ['--source', source.get('ref'), source.get('checked')]
        for step in new.get('steps') or []:
            args += ['--step', step]
        if new.get('mockup'):
            args.append('--mockup')
        return [args + ['--why', why]]
    found = []
    fields = []
    for field in ('title', 'description', 'status', 'kind'):
        if new.get(field) != old.get(field):
            fields += ['--' + field, new.get(field)]
    if new.get('steps') != old.get('steps'):
        for step in new.get('steps') or []:
            fields += ['--step', step]
    if fields:
        found.append(['set', identity, *fields, '--why', why])
    before = {(link.get('id'), link.get('relation')): link for link in old.get('links') or []}
    after = {(link.get('id'), link.get('relation')): link for link in new.get('links') or []}
    reviewed = {}
    for key, link in after.items():
        if key not in before:
            found.append(['link', identity, key[0], key[1], '--note', link.get('review_note') or '<note>', '--why', why])
        elif link != before[key]:
            reviewed.setdefault(link.get('review_note') or '<note>', []).append(key[0])
    for key in before:
        if key not in after:
            found.append(['unlink', identity, key[0], key[1], '--why', why])
    for note, targets in reviewed.items():
        found.append(['review', identity, *targets, '--note', note])
    for entry in (new.get('evidence') or [])[len(old.get('evidence') or []):]:
        found.append(['evidence', identity, '--path', entry.get('path'), '--check', entry.get('check'), '--why', why])
    for entry in (new.get('sources') or [])[len(old.get('sources') or []):]:
        found.append(['source', identity, '--ref', entry.get('ref'), '--checked', entry.get('checked'), '--why', why])
    if new.get('mockup') != old.get('mockup') and isinstance(new.get('mockup'), dict):
        approval = new['mockup'].get('approval') or {}
        args = ['mockup', identity, '--state', approval.get('state')]
        args += ['--date', approval['date']] if approval.get('date') else []
        args += ['--note', approval['note']] if approval.get('note') else []
        found.append(args + ['--why', why])
    return found


FILL_IN = re.compile(r'^\s*<[^<>]*>\s*$')  # A value to fill in; records.py refuses one left as printed.


def fill_missing(lines):
    """The commands with each value the edit left out (None) shown as a placeholder, never as the word None."""
    return [[('<%s>' % str(args[k - 1]).lstrip('-') if k and str(args[k - 1]).startswith('--') else '<value>')
             if word is None else word for k, word in enumerate(args)] for args in lines]


def tree_commands(name, before, after, path=()):
    """put, append and remove argument lists that make `before` into `after` (decisions, pitfalls, adoption)."""
    if before == after:
        return []
    dotted = '.'.join(map(str, path))
    if isinstance(before, dict) and isinstance(after, dict):
        found = []
        for key, value in after.items():
            if key not in before:
                found.append(['put', name, '.'.join(map(str, path + (key,))), json.dumps(value, ensure_ascii=False)])
            else:
                found += tree_commands(name, before[key], value, path + (key,))
        found += [['remove', name, '.'.join(map(str, path + (key,)))] for key in before if key not in after]
        return found
    if isinstance(before, list) and isinstance(after, list):
        if len(after) > len(before) and after[:len(before)] == before:
            found = []
            for value in after[len(before):]:
                if name in ('decisions', 'pitfalls') and path == (name,) and isinstance(value, dict) and \
                        {'date', 'text', 'files'} <= set(value) and set(value) <= {'date', 'text', 'why', 'fix', 'files'}:
                    extra = ['--why', value.get('why')] if name == 'decisions' else ['--fix', value.get('fix')]
                    found.append([name[:-1], '--text', value.get('text'), *extra,
                                  *[word for f in value.get('files') or [] for word in ('--file', f)], '--date', value.get('date')])
                else:
                    found.append(['append', name, dotted, json.dumps(value, ensure_ascii=False)])
            return found
        if len(after) == len(before):
            return [args for k, (old, new) in enumerate(zip(before, after)) for args in tree_commands(name, old, new, path + (k,))]
    return [['put', name, dotted, json.dumps(after, ensure_ascii=False)]] if path else []


def edit_commands(name, before, after):
    """records.py argument lists for a whole edit of record `name`, or None when one cannot be worked out."""
    if isinstance(before, dict) and isinstance(after, dict) and isinstance(after.get('items'), list) and \
            isinstance(before.get('items'), list):
        found = [['document', name.rsplit('/', 1)[-1], '--' + field, after.get(field)]
                 for field in ('status', 'title') if after.get(field) != before.get(field)]
        old = {item.get('id'): item for item in before['items'] if isinstance(item, dict)}
        for item in after['items']:
            if isinstance(item, dict) and item != old.get(item.get('id')):
                found += item_commands(old.get(item.get('id')), item)
        return found
    if isinstance(before, dict) and isinstance(after, dict):
        return tree_commands(name.rsplit('/', 1)[-1], before, after)
    return None


# What a script or one-line edit was doing, by the record fields it names, and the command form for it.
FIELD_FORMS = [
    (re.compile(r'''\bitems['"]?\]?\s*\.(?:append|insert|extend|push)\(|^- id: (?:BRN|REQ|ARC|IMP|TST)-''', re.M),
     ['add', '<PREFIX>', '--kind', '<kind>', '--title', '<title>', '--description', '<description>', '--link', '<ID>',
      '<relation>', '<note>', '--why', '<why>']),
    (re.compile(r'\b(?:title|description|status|kind|steps)\b'), ['set', '{id}', '{fields}', '--why', '<why>']),
    (re.compile(r'''\blinks['"]?\]?\s*\.(?:append|insert|extend|push)\('''),
     ['link', '{id}', '<TARGET>', '<relation>', '--note', '<note>', '--why', '<why>']),
    (re.compile(r'\b(?:reviewed_revision|review_note)\b'), ['review', '{id}', '--note', '<note>']),
    (re.compile(r'\bevidence\b'), ['evidence', '{id}', '--path', '<file in Git>', '--check', '<check>', '--why', '<why>']),
    (re.compile(r'\bsources\b'), ['source', '{id}', '--ref', '<ref>', '--checked', '<date>', '--why', '<why>']),
    (re.compile(r'\b(?:mockup|approval)\b'), ['mockup', '{id}', '--state', 'approved', '--why', '<why>']),
]


def form_commands(names, text):
    """records.py argument lists in the form a shell edit of the named records calls for, with its item IDs."""
    found = []
    planning = [name for name in names if name not in ('decisions', 'pitfalls', 'PRD/adoption')]
    if planning:
        ids = list(dict.fromkeys(RECORD_ID.findall(text)))[:3] or ['<ID>']
        for pattern, args in FIELD_FORMS:
            if pattern.search(text):
                fields = [word for field in ('title', 'description', 'status', 'kind') if re.search(r'\b%s\b' % field, text)
                          for word in ('--' + field, '<%s>' % field)]
                fields += ['--step', '<step>'] if re.search(r'\bsteps\b', text) else []
                for identity in ids if '{id}' in args else [None]:
                    found.append([w for word in args for w in (fields if word == '{fields}' else
                                                               [identity if word == '{id}' else word])])
        if re.search(r'\bs([/#|,]).+\1.*\1', text) and not found:
            found.append(['set', ids[0], '--replace', '<old text>', '<new text>', '--why', '<why>'])
        if not found:
            found.append(['set', ids[0], '--description', '<text>', '--why', '<why>'])
    if 'decisions' in names:
        found.append(['decision', '--text', '<decision>', '--why', '<why>', '--file', '<path>'])
    if 'pitfalls' in names:
        found.append(['pitfall', '--text', '<what goes wrong>', '--fix', '<fix>', '--file', '<path>'])
    if 'PRD/adoption' in names:
        found.append(['put', 'adoption', '<field>', '<value>'])
        found.append(['append', 'adoption', 'checks', '<JSON entry>'])
    return found


def record_file(root, name):
    """The record's file name from the root, with the extension it has on disk."""
    for extension in ('.json', '.yaml', '.yml'):
        if os.path.isfile(os.path.join(root, name + extension)):
            return name + extension
    return name


def records_message(root, cwd, opening, lines, exact):
    head = (opening + ' Change PRD records with the records command: it keeps revisions, history and origin_ids in step '
            'and validates every record before it writes (a refused change writes nothing), so no validator run is '
            'needed after it. ')
    if exact:
        head += 'This edit is:'
    else:
        head += 'The command for this kind of edit (fill in the <> parts; `--help` on each lists its options):'
    body = [records_line(root, cwd, [str(word) for word in args]) for args in lines]
    text = head + '\n' + '\n'.join('  ' + line for line in body)
    if len(text) > 7000:
        text = text[:7000].rsplit('\n', 1)[0] + '\n  ... (more commands; run the ones above first)'
    return text


CODE_WRITE = re.compile(
    r'\bopen\(\s*(?P<open>[^,()]+(?:\([^()]*\))?)\s*,\s*(?:mode\s*=\s*)?[rbt]*(?P<q>[\'"])[rbt]*[wax+]'
    r'|(?P<path>(?:pathlib\.)?Path\(\s*(?P<pq>[\'"])(?P<plit>[^\'"]*)(?P=pq)\s*\)|[A-Za-z_]\w*|\))\s*\.\s*'
    r'(?:write_text|write_bytes|open\(\s*(?P<oq>[\'"])[rbt]*[wax+])'
    r'|\b(?:writeFileSync|writeFile|appendFileSync)\(\s*(?P<node>[^,()]+)'
    r'|\b(?:os\.replace|os\.rename|shutil\.copy\w*|shutil\.move)\(\s*[^,()]+,\s*(?P<dest>[^,()]+)')
LITERAL = re.compile(r'''^\s*[rbfu]{0,2}(['"])(.*)\1\s*$''', re.S | re.I)


def code_writes(code):
    """The targets a script writes: each a literal path, the text 'record' for a PRD f-string, or None (unknown)."""
    assigned = {}
    for match in re.finditer(r'''^\s*([A-Za-z_]\w*)\s*=\s*(?:(?:pathlib\.)?Path\()?\s*[rbu]{0,2}(['"])([^'"\n]*)\2''',
                             code, re.M):
        assigned.setdefault(match.group(1), match.group(3))
    targets = []
    for match in CODE_WRITE.finditer(code):
        if match.group('plit') is not None:
            targets.append(match.group('plit'))
            continue
        expression = (match.group('open') or match.group('path') or match.group('node') or match.group('dest') or '').strip()
        literal = LITERAL.match(expression)
        if literal and not (expression.lower().startswith('f') and '{' in literal.group(2)):
            targets.append(literal.group(2))
        elif re.search(r'PRD[\\/]+\{', expression):
            targets.append('record')
        elif expression in assigned:
            targets.append(assigned[expression])
        else:
            targets.append(None)
    return targets


def record_named(text, names):
    """Records of the project that a script or command names: by file name, or PRD/{...}.json in an f-string."""
    found = []
    for name in sorted(names):
        base = re.escape(name.rsplit('/', 1)[-1])
        if re.search(r'(?<![\w.-])%s\.(?:json|ya?ml)\b' % base, text):
            found.append(name)
    if re.search(r'PRD[\\/]+\{[^}]*\}\.(?:json|ya?ml)', text):
        found += [name for name in sorted(names) if name.startswith('PRD/') and name not in found]
    return found


def code_records(code, root, cwd):
    """The records a script writes (by name), or []: a write whose target is a record, or one whose target it cannot
    tell in a script that names a record and writes nothing else by name."""
    names = record_names(root)
    if not names or not re.search(r'\.(?:json|ya?ml)\b', code):
        return []
    named = record_named(code, names)
    if not named:
        return []
    targets = code_writes(code)
    hit = []
    for target in targets:
        if target == 'record':
            hit = named
        elif target:
            found = record_of(target if os.path.isabs(target) else os.path.join(cwd, target))
            if found and found[1] not in hit:
                hit.append(found[1])
    if hit:
        return hit
    if None in targets and not any(t for t in targets if t and t != 'record'):
        return named
    return []


def shell_records(event, cwd):
    """(records written, the command text) for a shell call that writes a record by hand."""
    tool, command = shell_text(event)
    if not tool or not re.search(r'\.(?:json|ya?ml)\b', command):
        return None
    written = []
    for item in commands(command, tool == 'PowerShell'):
        if item['name'] == 'git':  # Restoring a record from Git is version control, not an edit.
            continue
        folder = working_folder(item, cwd)
        here = folder or cwd
        targets = [word for word, _ in write_targets(item)]
        pattern = IN_PLACE.get(item['name'])
        if pattern and any(pattern.fullmatch(a) for a in item['args']):
            targets += [a for a in item['args'] if not a.startswith('-')]
        for word in targets:
            path = resolve(word, here, folder is not None)
            found = record_of(path) if path else None
            if found:
                written.append(found)
        root = repo_root(here)
        for _, code in inline_code(item):
            if root:
                written += [(root, name) for name in code_records(code, root, here)]
    return (written, command) if written else None


def records_check(event):
    """[(rule, message)] when a call writes a PRD record of an adopted project by hand. Never raises."""
    try:
        if (event.get('hook_event_name') or 'PreToolUse') != 'PreToolUse':
            return []
        cwd = str(event.get('cwd') or os.getcwd())
        name = str(event.get('tool_name') or '').rsplit('__', 1)[-1]
        if name in WRITE_TOOLS or name == 'apply_patch':
            for path, new, old in file_writes(event, cwd):
                found = record_of(path)
                if found:
                    root, record = found
                    lines, exact = None, False
                    texts = edited_text(event, path) if name != 'apply_patch' else None
                    if texts and texts[0] is not None:
                        try:
                            lines = fill_missing(edit_commands(record, parse_record(texts[0], path),
                                                               parse_record(texts[1], path)) or [])
                            exact = bool(lines) and not any(FILL_IN.match(str(word)) for args in lines for word in args)
                        except Exception:
                            lines = None
                    if not lines:
                        lines = form_commands([record], (new or '') + '\n' + (old or ''))
                    return [('records', records_message(
                        root, cwd, '%s is a PRD record.' % os.path.relpath(path, root).replace('\\', '/'), lines, exact))]
                lang = LANGUAGES.get(os.path.splitext(path)[1].lower())
                root = repo_root(cwd)
                if lang and root and (inside(path, os.path.join(root, 'temp')) or not inside(path, root)):
                    texts = edited_text(event, path) if name != 'apply_patch' else None
                    after = texts[1] if texts else new
                    before = texts[0] if texts and texts[0] else ''
                    hit = [r for r in code_records(after, root, cwd) if r not in code_records(before, root, cwd)]
                    if hit:
                        return [('records', records_message(
                            root, cwd, '%s writes the PRD record %s by hand.' % (
                                os.path.basename(path), ', '.join(record_file(root, r) for r in hit)),
                            form_commands(hit, after), False))]
            return []
        found = shell_records(event, cwd)
        if found:
            written, command = found
            root = written[0][0]
            names = list(dict.fromkeys(record for _, record in written))
            return [('records', records_message(
                root, cwd, 'This command writes the PRD record %s by hand.' % ', '.join(
                    record_file(root, name) for name in names), form_commands(names, command), False))]
    except Exception as error:
        event.setdefault('_errors', []).append('records_check: ' + type(error).__name__)
    return []


# --------------------------------------------------------------------------------------------------
# Putting the lines together
# --------------------------------------------------------------------------------------------------

def tagged(line, messages):
    return [(line, message) for message in messages]


REMOVERS = ('rm', 'rmdir', 'rd', 'unlink', 'remove-item', 'ri', 'del', 'erase')
PS_VALUES = ('-itemtype', '-type', '-encoding', '-value', '-exclude', '-include', '-filter', '-name', '-target', '-stream')


def write_targets(item):
    """(word, follows links) for each path a command writes to, removes or creates. Removing, moving or renaming a
    link acts on the link itself; writing through it, or into a linked folder, lands where it points."""
    name, args = item['name'], item['args']
    targets = [(word, True) for word in item['stage']['redirects']]
    paths = [a for k, a in enumerate(args) if not a.startswith('-') and not (
        item.get('ps') and k and args[k - 1].lower() in PS_VALUES)]  # New-Item -ItemType File <path>: File is no path.
    if name in ('del', 'erase', 'rd', 'rmdir', 'move', 'copy'):  # cmd switches (/s /q /y), not drive roots.
        paths = [a for a in paths if not re.fullmatch(r'/[A-Za-z?](?::\S*)?', a)]
    lowered = [a.lower() for a in args]
    # Windows PowerShell 5.1's Remove-Item -Recurse empties the folder a junction points at.
    unlinks = name in REMOVERS and not (item.get('ps') and any(a.startswith('-r') for a in lowered))
    if name in REMOVERS:
        targets += [(p, not unlinks) for p in paths]
    elif name in ('tee', 'mkdir', 'touch', 'truncate'):
        targets += [(p, True) for p in paths]
    elif name in ('mv', 'move', 'move-item') and paths:
        targets += [(p, False) for p in paths[:-1]] + [(paths[-1], True)]
    elif name in ('cp', 'ln', 'install', 'copy-item', 'copy') and paths:
        targets.append((paths[-1], True))
    elif name in ('out-file', 'set-content', 'add-content', 'clear-content', 'new-item') and paths:
        targets.append((paths[0], True))
    elif name == 'rename-item' and paths:
        targets.append((paths[0], False))
    for k, arg in enumerate(lowered[:-1]):
        if arg in ('-destination', '-destinationpath') and name in ('copy-item', 'move-item', 'expand-archive'):
            targets.append((args[k + 1], True))
        elif arg in ('-path', '-filepath', '-literalpath') and name in (  # Not Copy-Item or Expand-Archive: a source is read.
                'out-file', 'set-content', 'add-content', 'new-item', 'move-item', 'remove-item', 'tee-object'):
            moved = (name == 'remove-item' and unlinks) or name == 'move-item'
            targets.append((args[k + 1], not moved))
    return targets


def command_outside(item, cwd, root):
    for target, follow in write_targets(item):
        path = resolve(target, cwd, item['known'])
        if path and outside_repo(path, root, follow):
            return [('outside', 'This writes outside the repository. Write under the repo, or under temp/ for scratch files.')]
    return []


# --------------------------------------------------------------------------------------------------
# Hard line: only the owner changes his global rules (bootstrap/RULES.md)
# --------------------------------------------------------------------------------------------------

RULES = ("The owner's global rules change only with his approval: propose with the add command and show him the "
         'sentence.')
MOVERS = ('mv', 'move', 'move-item', 'rename-item')
HOME_WORD = re.compile(r'^(?:\$\{?HOME\}?|\$\{?USERPROFILE\}?|\$env:(?:HOME|USERPROFILE)|%USERPROFILE%|%HOMEDRIVE%%HOMEPATH%)'
                       r'(?=$|[\\/])', re.I)


def rules_places():
    """(installed rules folder, generated global files, skill folders that hold the generated owner-* skills), with
    the homes the rules installer recorded where it can be read."""
    home = Path.home()
    fleet = home / '.fleet' / 'owner-rules'
    homes = {'claude_home': home / '.claude', 'codex_home': home / '.codex', 'agents_home': home / '.agents'}
    try:
        marker = json.loads((fleet / 'install.json').read_text(encoding='utf-8'))
        homes.update({key: Path(marker[key]) for key in homes if isinstance(marker.get(key), str) and marker[key]})
    except (OSError, ValueError, AttributeError):
        pass
    return (str(fleet), [str(homes['claude_home'] / 'CLAUDE.md'), str(homes['codex_home'] / 'AGENTS.md')],
            [str(homes['claude_home'] / 'skills'), str(homes['agents_home'] / 'skills')])


def rules_target(path, removal=False):
    """Whether a write to path changes the owner's global rules: the installed rules folder (store, inbox, module),
    a generated global file or an owner-* skill. A removal or move also counts when it takes a folder that holds one."""
    fleet, files, skills = rules_places()
    for candidate in {path, landing(path, not removal)}:
        if inside(candidate, fleet) or any(norm(candidate) == norm(f) for f in files):
            return True
        for base in skills:
            if inside(candidate, base) and norm(candidate) != norm(base):
                if os.path.relpath(norm(candidate), norm(base)).split(os.sep)[0].startswith('owner-'):
                    return True
        if removal and any(inside(place, candidate) for place in [fleet, *files, *skills]):
            return True
    return False


SHARE_READERS = ('grep', 'rg', 'cat', 'head', 'tail', 'less', 'more', 'findstr', 'select-string', 'get-content',
                 'type', 'git', 'gh')
# Functions of the rules module that write the rules folder for the share with the home PC.
SHARE_CODE = re.compile(r'share[_-]serve|\bshare\s*\(|keep_state|save_json|republish')


def runs_rules_hook(item):
    """Whether a command runs the owner rules' prompt-hook entry point, the only path that approves a rule: the module
    under any name with prompt-hook, the Codex adapter that runs it, or Python or Node code that calls it or a function
    that decides. Also the share with the home PC, whose receiving side (share-serve) takes a state to merge: any
    command but a reader that names share-serve (ssh to the home included), the module run with share, or code that
    calls the share functions."""
    name, args = item['name'] or '', item['args']
    runs_python = bool(PYTHON.fullmatch(name)) or name.endswith('.py') or name in RUN_WRAPPERS
    if runs_python and 'prompt-hook' in args:
        return True
    if name.lower() not in SHARE_READERS and any('share-serve' in a for a in args):
        return True
    if runs_python and 'share' in args and any(re.search(r'owner[_-]rules', a) for a in [name, *args]):
        return True
    if name in ('node', 'bun', 'deno') and any(base_name(a) == 'owner_rules_hook.cjs' for a in args):
        return True
    runs_code = bool(PYTHON.fullmatch(name)) or name == 'node'  # Else a heredoc written to a file.
    return any(((runs_code or 'owner_rules' in text) and re.search(r'prompt[_-]hook|(?:owner|plain)_decides', text))
               or ('owner_rules' in text and SHARE_CODE.search(text)) for _, text in inline_code(item))


AGENT_CLIS = ('claude', 'codex', 'gemini', 'opencode', 'aider', 'cursor-agent', 'qwen', 'goose', 'amp', 'crush')
# As owner_rules.DECISION, on any line: "approve rule 7", and "approve 7" with no word rule.
DECISION_LINE = re.compile(r'^[ \t]*(?:approve|reject)[ \t]+(?:rules?[ \t]+)?#?\d', re.I | re.M)
# A first line that opens with a plain approval or rejection ("yes, I approve that", "approved"): wider than
# owner_rules.PLAIN, so whatever that reads as the owner's decision is blocked here.
PLAIN_LINE = re.compile(r'^[ \t]*(?:(?:yes|yeah|yep|yup|ok|okay|sure|i|fucking|bloody)\W+)*(?:approved?|reject(?:ed)?)\b', re.I)
OWNER_WORDS = ('Only the owner approves or rejects a rule ("approve N", or a plain "yes, I approve that"): a session '
               'started with those words would take them as his. Show him the proposal and let him reply.')


def passes_decision(item):
    """Whether a command hands an agent CLI (claude -p, codex exec, ...) a message with a line that starts with the
    owner's approval words, or that opens with a plain approval: that session's prompt hook would take them as the
    owner's."""
    following = program(item['next']['words'])[0] if item['next'] else None
    if (item['name'] or '') not in AGENT_CLIS and following not in AGENT_CLIS:
        return False
    texts = [text for text in item['args'] + [item['stage']['heredoc'] or ''] if text]
    first = [next((line for line in text.splitlines() if line.strip()), '') for text in texts]
    return any(DECISION_LINE.search(text) for text in texts) or any(PLAIN_LINE.match(line) for line in first)


IN_PLACE = {'sed': re.compile(r'-[nErsuz]*i\S*|--in-place\S*'), 'perl': re.compile(r'-[pnlaswE0-9]*i\S*')}


def working_folder(item, cwd):
    """The folder a command runs in after the cd commands before it, or None when one of them cannot be followed."""
    folder = cwd
    for name, args in item.get('moves', ()):
        words = [a for a in args if not a.startswith('-')]
        if name in ('cd', 'chdir') and len(words) > 1 and words[0].lower() == '/d':
            words = words[1:]  # cmd's cd /d <folder>: the switch is not the folder.
        if name in ('popd', 'pop-location') or '-' in args or not words:
            return None
        folder = resolve(home_word(words[0]), folder, True)
        if folder is None:
            return None
    return folder


def home_word(word):
    return HOME_WORD.sub(lambda _: str(Path.home()).replace('\\', '/'), word)


def command_rules(item, cwd):
    targets = write_targets(item)
    pattern = IN_PLACE.get(item['name'])
    if pattern and any(pattern.fullmatch(a) for a in item['args']):  # sed -i, perl -pi: the files are rewritten.
        targets += [(a, True) for a in item['args'] if not a.startswith('-')]
    folder = working_folder(item, cwd)
    for target, follow in targets:
        path = resolve(home_word(target), folder or cwd, folder is not None)
        removal = item['name'] in REMOVERS or (item['name'] in MOVERS and not follow)  # Takes the path itself away.
        if path and rules_target(path, removal):
            return [('rules', RULES)]
    if passes_decision(item):
        return [('rules', OWNER_WORDS)]
    return [('rules', RULES)] if runs_rules_hook(item) else []


def write_rules(path, new, old, root):
    return [('rules', RULES)] if rules_target(path) else []


def command_models(item, root):
    allowed = allowed_models(root)
    if allowed is None:
        return []
    return [('model', model_message(v, allowed)) for v in cli_models(item) if not model_allowed(v, allowed)]


def check_shell(cwd, root, tool, command, attempt):
    """[(line, message)] for a shell tool call. Each rule runs on its own, so one that breaks is skipped."""
    cmds = commands(command, tool == 'PowerShell')
    found = []
    for item in cmds:
        found += tagged('history', attempt(history_rewrite, item))
        found += tagged('hidden', attempt(hidden_shell, item))
        found += tagged('fail-fast', attempt(fail_fast, item))
        found += tagged('tests-by-name', attempt(tests_by_name, item, cwd))
        found += tagged('tests-by-name', attempt(mode_change, item, cwd))
        found += attempt(command_rules, item, cwd)  # In a repository or not: the rules live in the home folder.
        if root:
            found += attempt(command_models, item, root)
            found += attempt(command_outside, item, cwd, root)
        for lang, text in attempt(inline_code, item):
            found += tagged('hidden', attempt(code_children, text, lang))
    return found + tagged('secrets', attempt(secret_shell, command, cmds))


def inline_code(item):
    """[(language, source)] a command runs or writes inline: heredoc bodies and python -c / node -e code."""
    stage, name, args = item['stage'], item['name'] or '', item['args']
    if PYTHON.fullmatch(name):
        lang = 'python'
    elif name == 'node':
        lang = 'node'
    else:  # cat > file.py <<'EOF': the target's extension names the language.
        names = stage['redirects'] or ([a for a in args if not a.startswith('-')] if name == 'tee' else [])
        lang = LANGUAGES.get(os.path.splitext(names[-1])[1].lower()) if names else None
    if not lang:
        return []
    code = [stage['heredoc']] if stage['heredoc'] else []
    code += [args[k + 1] for k, arg in enumerate(args[:-1]) if arg in ('-c', '-e', '--eval', '-p')]
    return [(lang, text) for text in code if text]


def write_secret(path, new, old, root):
    if is_env_file(path):
        return []  # .env files hold secrets by design and are never committed.
    kind = find_secret(new)
    if kind and (old is None or find_secret(old) != kind):
        return [('secrets', 'Possible %s in %s (value withheld). Read it from the environment or .env at run time; '
                 'never write it into code.' % (kind, os.path.basename(path)))]
    return []


# Vendored code, fixtures and code for Linux or macOS only are not this seat's child processes.
SKIP_CODE = re.compile(r'(?i)[\\/](?:node_modules|\.git|vendor|vendored|third_party|fixtures|__fixtures__|testdata|linux|macos|'
                       r'darwin|posix|unix|docker)[\\/]')


def write_children(path, new, old, root):
    lang = LANGUAGES.get(os.path.splitext(path)[1].lower())
    relative = os.path.relpath(path, root) if root and inside(path, root) else path
    if not lang or SKIP_CODE.search(os.sep + relative):
        return []
    before = code_children(old, lang) if old else []
    return [('hidden', '%s (in %s)' % (m, os.path.basename(path))) for m in code_children(new, lang) if m not in before]


def write_timescale(path, new, old, root):
    # Judge the path inside the repository: a checkout under some temp/ folder is still a repository.
    relative = os.path.relpath(path, root) if root and inside(path, root) else path
    if not DOC_FILE.search(path) or SKIP_DOCS.search(relative):
        return []
    before = set(timescales(old)) if old else set()
    fresh = [p for p in timescales(new) if p not in before]
    if not fresh:
        return []
    return [('timescale', '%s gives a timescale ("%s"). Describe the work by state instead: done, in progress, next, '
             'blocked on X. Measured durations are fine.' % (os.path.basename(path), fresh[0][:60]))]


def check_writes(event, cwd, root, attempt):
    """[(line, message)] for a file-writing tool call."""
    found = []
    for path, new, old in file_writes(event, cwd):
        if root and attempt(outside_repo, path, root):  # A path it cannot judge must not skip the rules below.
            found.append(('outside', 'Writing %s is outside the repository. Write under the repo, or under temp/ for scratch '
                          'files.' % os.path.basename(path)))
        for rule in (write_rules, write_secret, write_children, write_timescale):
            found += attempt(rule, path, new, old, root)
        if attempt(mode_file, path):  # An edit tool's write to the testing-mode file.
            found.append(('tests-by-name', MODE_OWNER))
    return found


def check_tool(event, host):
    """[(line, message)] to block a tool call for. Rule failures go to event['_errors']."""
    cwd = str(event.get('cwd') or os.getcwd())
    # The project folder counts only when it is itself in a repository: a session started in a plain folder
    # has no repository, so the outside-writes line does not apply (treating the folder as one blocked every
    # write elsewhere, including the worktrees the session was working in).
    project = os.environ.get('CLAUDE_PROJECT_DIR')
    root = repo_root(cwd) or (repo_root(project) if project else None)
    if root and not os.path.isdir(root):
        root = None
    name = str(event.get('tool_name') or '').rsplit('__', 1)[-1]
    tool_input = event.get('tool_input') if isinstance(event.get('tool_input'), dict) else {}
    errors = event.setdefault('_errors', [])

    def attempt(function, *args):
        try:
            return function(*args)
        except Exception as error:  # A broken rule never blocks: it is skipped and logged.
            # The rule and the error type only: an error's message can quote the command.
            errors.append(getattr(function, '__name__', 'rule') + ': ' + type(error).__name__)
            return []

    found = []
    tool, command = shell_text(event)
    if tool:
        found += attempt(check_shell, cwd, root, tool, command, attempt)
        if tool == 'PowerShell' and name != 'PowerShell':
            # Codex's exec_command can pick another shell (its shell argument, e.g. Git Bash) but hands the hook only
            # the command, so a Codex call on Windows is read as Bash as well: neither shell's escapes hide a breach.
            found += [item for item in attempt(check_shell, cwd, root, 'Bash', command, attempt) if item not in found]
    if name in WRITE_TOOLS or name == 'apply_patch':
        found += attempt(check_writes, event, cwd, root, attempt)
    if name == 'Read' and is_env_file(str(tool_input.get('file_path') or '')):
        found.append(('secrets', 'Reading an .env file prints its secrets into the session. ' + ENV_ADVICE))
    if name in QUESTION_TOOLS:
        found.append(('question', QUESTION))
    target = tool_input.get('target') if isinstance(tool_input.get('target'), dict) else {}
    delegate = str(event.get('tool_name') or '') == DELEGATE_TOOL
    model = tool_input.get('model') if name in AGENT_TOOLS else target.get('model') if delegate else None
    if model and root:
        allowed = attempt(allowed_models, root) or None
        if allowed is not None and not model_allowed(model, allowed):
            found.append(('model', model_message(model, allowed)))
    if delegate and delegate_effort(target).strip().lower() == 'max':
        found.append(('effort', 'Effort max is not allowed for sub-agents. Use high, or xhigh for complex work.'))
    return found


def check_stop(event):
    """[(line, message)] to block a reply for."""
    if event.get('stop_hook_active'):
        return []  # Raised once already; the reply stands.
    reply = event.get('last_assistant_message')
    if not isinstance(reply, str) or not reply.strip():
        path = event.get('transcript_path')
        reply = last_reply(path) if isinstance(path, str) and os.path.isfile(path) else ''
    phrases = timescales(reply)
    if phrases:
        return [('timescale', 'The reply gives a timescale ("%s"). Say it again by state instead: done, in progress, next, '
                 'blocked on X. Measured durations are fine.' % phrases[0][:60])]
    return []


DECISIONS = {'deny': 'blocked', 'block': 'blocked', 'advice': 'reminded', 'rewrite': 'injected', 'error': 'allowed'}
HOOK_EVENTS = ('PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop')


def log(host, event, entry, started=None):
    """One event-log line for this run: the decision, the hard lines or advice rules, and rule failures as the rule
    name and error type. Never the command or reply text: it can hold secrets."""
    try:
        kind = event.get('hook_event_name') or 'PreToolUse'
        if not entry:
            decision, code = ('nothing', 'interrupt') if event.get('is_interrupt') else (
                ('allowed', None) if kind in ('PreToolUse', 'Stop') else ('nothing', None))
            reason, detail = None, None
        else:
            decision = DECISIONS.get(entry['decision'], 'failed')
            names = entry.get('lines') or entry.get('stops') or entry.get('waits') or entry.get('routes') or \
                entry.get('rules') or []
            code = names[0] if names else {'error': 'rule-error', 'failed': 'hook-error'}.get(entry['decision'])
            stops = ', '.join(entry.get('stops') or [])
            blocked = ('Crossed a hard line: ' + ', '.join(entry['lines']) + (
                '; a shell check also stopped it: ' + stops if stops else '')) if entry.get('lines') else (
                ('A records check' if entry.get('stops') == ['records'] else 'A shell check') +
                ' stopped the call before it ran: ' + stops) if stops else (
                'Handed back a poll the host can wait on') if entry.get('waits') else (
                'Handed back to run through the kit\'s tool: ' + ', '.join(entry.get('routes') or []))
            reason = {'blocked': blocked,
                      'injected': 'Rewrote the call to run through the kit\'s tool: ' + ', '.join(entry['routes'])
                      if entry.get('routes') and not entry.get('lines') else
                      'Rewrote the call to cross no hard line: ' + ', '.join(entry.get('lines') or []) + (
                          '; shell advice: ' + ', '.join(entry['rules']) if entry.get('rules') else ''),
                      'reminded': 'Shell advice: ' + ', '.join(names),
                      'allowed': 'A rule failed and was skipped; the call was allowed',
                      'failed': 'The hook broke; the action was allowed'}.get(decision)
            detail = {key: entry[key] for key in ('lines', 'stops', 'waits', 'poll', 'routes', 'rules', 'errors')
                      if entry.get(key)}
        log_event('hard-lines', kind if kind in HOOK_EVENTS else 'PreToolUse', decision, code, reason,
                  hook_input=event, host=host, started=started, detail=detail)
    except Exception:
        pass


def detect_host(event, argv):
    if '--host=codex' in argv or argv[-2:] == ['--host', 'codex']:
        return 'codex'
    if '--host=claude' in argv or argv[-2:] == ['--host', 'claude']:
        return 'claude'
    return 'codex' if 'turn_id' in event else 'claude'


def respond(event, host):
    """(output object or None, log line or None) for one event."""
    kind = event.get('hook_event_name') or 'PreToolUse'
    if event.get('is_interrupt'):
        return None, None
    if kind == 'Stop':
        # One hand-back at most: a hard line and the skills the reply calls for (reminders.replied, once per turn)
        # share the same block, in that order, and the reflection question waits for a later stop.
        blocks = check_stop(event)
        named = reminder('replied', event, host)
        held = post_merge('held', event, host)  # A Fleet merge not yet live on both PCs (post_merge.py).
        reasons = ['Fleet hard line (' + blocks[0][0] + '): ' + blocks[0][1]] if blocks else []
        reasons += [named] if named else []
        reasons += [held] if held else []
        if reasons:
            return ({'decision': 'block', 'reason': '\n\n'.join(reasons)},
                    {'decision': 'block', 'lines': [line for line, _ in blocks]} if blocks else None)
        return None, None
    blocks = check_tool(event, host) if kind == 'PreToolUse' else []
    # A test run that is not fail-fast is made fail-fast by the hook itself rather than blocked, when it can be rewritten
    # safely; otherwise the fail-fast line blocks it as before.
    fix = fail_fast_fix(event) if any(line == 'fail-fast' for line, _ in blocks) else None
    if fix:
        blocks = [pair for pair in blocks if pair[0] != 'fail-fast']
    names, text, stops = advise(event, host)
    # A PRD record written by hand in an adopted project is handed back every time, naming its records command.
    records = records_check(event) if kind == 'PreToolUse' else []
    waits = poll_wait(event, host) if kind == 'PreToolUse' else None
    errors = event.get('_errors') or []
    if blocks or stops or records or waits:
        # A shell check's stop is not a hard line: its own prefix tells the agent which it is. All share one deny.
        reason = '\n'.join(['Fleet hard line (%s): %s' % pair for pair in blocks] +
                           ['Fleet shell check, not run (%s): %s' % pair for pair in stops] +
                           ['Fleet records check, not run (%s): %s' % pair for pair in records] +
                           (['Fleet wait check, not run (poll-wait): ' + waits[1]] if waits else []))
        stops = stops + records
        return ({'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny',
                                        'permissionDecisionReason': reason}},
                {'decision': 'deny', 'lines': sorted({line for line, _ in blocks}), 'stops': [name for name, _ in stops],
                 'waits': ['poll-wait'] if waits else [], 'poll': waits[0] if waits else None, 'errors': errors})
    # A rewrite is only ever of a call that does nothing but start or stop a server, so it never meets a fail-fast fix,
    # which needs a test run in the call: beside one, a server start is handed back.
    routed = route(event, host) if kind == 'PreToolUse' else None
    errors = event.get('_errors') or []
    if routed and routed['action'] == 'hand-back':
        return ({'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny',
                                        'permissionDecisionReason': 'Fleet routing, not run (%s): %s' % (
                                            routed['kind'], routed['reason'])}},
                {'decision': 'deny', 'routes': ['route-' + routed['kind']], 'errors': errors})
    if routed:
        # The reminders judge the call that runs: a fleet-server start or stop, which follows the machine rules.
        event['tool_input'] = routed['input']
    note = fail_fast_note(fix[1]) if fix else routed['note'] if routed else ''
    if fix:
        event['_rewritten'] = fix[1]  # The reminders judge the call as it was given, and say it was changed.
    # The pre-tool reminders run only for a call that was allowed, after the hard-line and shell-check verdicts.
    # All share one additionalContext, which the host caps at 10,000 characters: the reminders get what is left.
    used = sum(len(part) + 2 for part in (note, text) if part)
    got = reminder('before', event, host, 9000 - used) if kind == 'PreToolUse' else ''
    extra = got.get('text') or '' if isinstance(got, dict) else ''
    added = {'line': got['line'], 'skills': got.get('skills') or []} if isinstance(got, dict) and got.get('line') else None
    entry = {'decision': 'rewrite' if fix or routed else 'advice', 'lines': ['fail-fast'] if fix else [],
             'routes': ['route-' + routed['kind']] if routed else [], 'rules': names,
             'errors': errors} if fix or routed or text else ({'decision': 'error', 'errors': errors} if errors else None)
    if extra and got.get('hand_back'):
        # A hand-back: this call does not run; the reminder (and any shell advice) is the reason the model reads
        # before its next action, since context beside the call would reach it only after the call had run. Its repeat
        # of the call passes (rewritten again if it still needs the fail-fast flag).
        reason = '\n\n'.join(part for part in (extra, text) if part)
        entry = {'decision': 'advice', 'rules': names, 'errors': errors} if text else (
            {'decision': 'error', 'errors': errors} if errors else None)
        return ({'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny',
                                        'permissionDecisionReason': reason}}, entry)
    # Every other call runs, as one act: the input the hook changed (a test run made fail-fast, a sub-agent brief with
    # its header and skills line) and the context it adds, in one output.
    updated = with_brief_header(event, host, added) if kind == 'PreToolUse' else None
    return act(kind, host, updated or (fix[0] if fix else routed['input'] if routed else None), (note, text, extra)), entry


def act(kind, host, updated, parts):
    """The one output for a call that runs: its changed input (updatedInput) and the context added beside it
    (additionalContext), or None when there is neither."""
    output = {'hookEventName': kind}
    if updated:
        output['updatedInput'] = updated
        if host == 'codex':  # Codex takes a rewritten input only with allow; Claude keeps its own permission flow.
            output['permissionDecision'] = 'allow'
    context = '\n\n'.join(part for part in parts if part)
    if context:
        output['additionalContext'] = context
    return {'hookSpecificOutput': output} if len(output) > 1 else None


BRIEF_HEADER_FILE = 'brief_header.md'
BRIEF_HEADER_KEY = 'FLEET_BRIEF_HEADER'
BRIEF_KEYS = {'Agent': 'prompt', 'Task': 'prompt', 'spawn_agent': 'message', 'mcp__t3-code__delegate_task': 'task'}


def brief_header_off(cwd):
    """FLEET_BRIEF_HEADER=off (or 0, false, no), read like FLEET_REMINDERS: environment, project .env, master.env."""
    value = os.environ.get(BRIEF_HEADER_KEY) or ''
    module = events_module()
    if not value and module:
        root = module.git_root(cwd)
        value = ((module.read_env(os.path.join(root, '.env')) if root else {}).get(BRIEF_HEADER_KEY)
                 or module.master_env().get(BRIEF_HEADER_KEY) or '')
    return str(value).strip().lower() in ('off', '0', 'false', 'no')


def read_brief_header(event, host, key, started):
    """The brief header's text, or '' when it is switched off, missing (a project's own copy of this hook leaves briefs
    alone) or unreadable (logged)."""
    if brief_header_off(str(event.get('cwd') or os.getcwd())):
        return ''
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), BRIEF_HEADER_FILE)
    if not os.path.isfile(path):
        return ''
    try:
        with open(path, encoding='utf-8-sig') as stream:
            header = stream.read().replace('\r\n', '\n').strip()
    except (OSError, ValueError):
        header = ''
    if not header:
        log_event('brief-header', 'PreToolUse', 'failed', 'header-unreadable',
                  'The brief header file could not be read; the brief was left as it is', hook_input=event,
                  host=host, started=started, detail={'field': key})
    return header


# A role sentence that opens a brief ("Act as the implementation sub-agent for this task."): the skills line goes
# after it. T3 puts its own before the brief it is given, so there the line follows the header.
ROLE_SENTENCE = re.compile(r'Act as (?:the|an?) [^\n.]{1,80}\.(?=\s|$)')


def with_brief_header(event, host, added=None):
    """The tool input with the brief header (brief_header.md beside this file) at the start of a sub-agent brief and,
    when the reminders give one, the line naming the skills the brief leaves out after the header and any role
    sentence that opens the brief; or None to leave the call as it is: not a launch tool, no brief, nothing to add.
    The header is not added when switched off, unreadable or already at the start. Logs whether it added the header
    or found it there, and the skills it added, never the brief. added: {'line', 'skills'} from the reminders, or
    None. Never raises."""
    started = time.perf_counter()
    line = (added or {}).get('line') or ''
    try:
        tool_name = str(event.get('tool_name') or '')
        key = BRIEF_KEYS.get(tool_name if tool_name.startswith('mcp__') else tool_name.rsplit('__', 1)[-1])
        tool_input = event.get('tool_input')
        if not key or not isinstance(tool_input, dict) or not isinstance(tool_input.get(key), str):
            return None
        brief = tool_input[key]
        header = read_brief_header(event, host, key, started)
        head = ''
        if header and brief.replace('\r\n', '\n').lstrip().startswith(header):
            log_event('brief-header', 'PreToolUse', 'nothing', 'already-present',
                      'The brief already starts with the header', hook_input=event, host=host, started=started,
                      detail={'field': key})
            if line:
                head, brief = header, brief.replace('\r\n', '\n').lstrip()[len(header):].lstrip()
        elif header:
            log_event('brief-header', 'PreToolUse', 'injected', 'added', 'Added the header to the start of the brief',
                      hook_input=event, host=host, started=started, detail={'field': key})
            head = header
        if not head and not line:
            return None
        if line:
            role = ROLE_SENTENCE.match(brief.lstrip())
            if role:
                head = (head + '\n\n' if head else '') + role.group().strip()
                brief = brief.lstrip()[role.end():].lstrip()
            head = (head + '\n\n' if head else '') + line
            log_event('reminders', 'PreToolUse', 'injected', 'brief',
                      'Added a line naming the skills the sub-agent brief leaves out', hook_input=event, host=host,
                      started=started, detail={'category': 'brief', 'field': key, 'skills': added.get('skills') or []})
        return dict(tool_input, **{key: head + '\n\n' + brief})
    except Exception:
        return None


HOOK_TOKEN = re.compile(r"'[^']*'|\"[^\"]*\"|[^\s'\"]+")
HOOK_FILE = re.compile(r'[\\/]hard_lines(?:\.py|_hook\.cjs)$', re.IGNORECASE)
ADAPTER_RUN = re.compile(r'spawnSync\(("(?:[^"\\]|\\.)*"), \[("(?:[^"\\]|\\.)*")')


def can_run(program):
    """Whether a hook command's program exists: an absolute path names a file, a bare name is found on PATH."""
    return os.path.isfile(program) if os.path.isabs(program) else bool(shutil.which(program))


def registered_copies(text):
    """(runtime, whether the command can start it) for each copy of this hook a host command runs: a runtime path
    after its interpreter, or the Codex Node adapter, which names its interpreter and runtime inside."""
    tokens = [token[1:-1] if token[0] in '\'"' else token for token in HOOK_TOKEN.findall(text)]
    for index in range(1, len(tokens)):
        program, runtime = tokens[index - 1], tokens[index]
        if not (HOOK_FILE.search(runtime) and os.path.isabs(runtime) and os.path.isfile(runtime)):
            continue
        if runtime.lower().endswith('.cjs'):
            with open(runtime, encoding='utf-8') as stream:
                found = ADAPTER_RUN.search(stream.read())
            if not found:
                continue
            interpreter, runtime = json.loads(found.group(1)), json.loads(found.group(2))
            if not (os.path.isabs(runtime) and os.path.isfile(runtime)):
                continue
            yield runtime, can_run(program) and can_run(interpreter)
        else:
            yield runtime, can_run(program)


def answered_elsewhere(event, host):
    """Whether the PC's own copy of this hook is registered for this event, covers this tool, can start, and this
    file is another copy (a project's): the PC's copy checks and logs the call, so this one says nothing rather than
    do both a second time. A copy that is itself registered there always answers, so two registered copies never
    both stand down. No such registration, one that does not cover this tool, a missing interpreter or a host
    settings file that cannot be read leaves this copy to answer. Never raises."""
    try:
        home = os.path.expanduser('~')
        path = (os.path.join(os.environ.get('CODEX_HOME') or os.path.join(home, '.codex'), 'hooks.json')
                if host == 'codex' else
                os.path.join(os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(home, '.claude'), 'settings.json'))
        with open(path, encoding='utf-8-sig') as stream:
            entries = json.load(stream)['hooks'][event.get('hook_event_name') or 'PreToolUse']
        mine = os.path.abspath(__file__)
        tool = str(event.get('tool_name') or '')
        elsewhere = False
        for entry in entries:
            matcher = entry.get('matcher')
            if matcher and matcher != '*' and tool and not re.fullmatch(matcher, tool):
                continue
            for hook in entry.get('hooks') or []:
                found = [copy for key in ('command', 'commandWindows')
                         for copy in registered_copies(str(hook.get(key) or ''))]
                args = hook.get('args')
                if isinstance(args, list):  # Exec form: the program is the command, the runtime one of its args.
                    program = str(hook.get('command') or '')
                    found += [(str(arg), can_run(program)) for arg in args if HOOK_FILE.search(str(arg)) and
                              os.path.isabs(str(arg)) and os.path.isfile(str(arg))]
                for runtime, runs in found:
                    if os.path.samefile(runtime, mine):  # Any spelling of this very file: the PC's own copy.
                        return False
                    elsewhere = elsewhere or runs
        return elsewhere
    except Exception:
        return False


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    started = time.perf_counter()
    event, host = {}, 'claude'
    try:
        if hasattr(sys.stdin, 'reconfigure'):
            sys.stdin.reconfigure(encoding='utf-8-sig', errors='replace')  # Hosts send UTF-8, some with a BOM.
        event = json.loads(sys.stdin.read().lstrip('﻿') or '{}')
        if not isinstance(event, dict):
            raise ValueError('The event is not a JSON object')
        host = detect_host(event, argv)
        event['_host'] = host  # Read by shell_text: the shell behind Codex's Bash tool depends on the host.
        if answered_elsewhere(event, host):
            return 0  # No output and no log line: the PC's own copy gives both.
        kind = event.get('hook_event_name')
        if kind in ('PostToolUse', 'PostCompact'):  # The reminders and the post-merge start; no hard line here.
            if kind == 'PostToolUse':
                post_merge('merged', event, host)
            reminder('after' if kind == 'PostToolUse' else 'compacted', event, host)
            return 0
        if kind == 'UserPromptSubmit':  # The owner's message: the reminders may name skills; never a block.
            output = reminder('prompted', event, host)
            note = post_merge('noted', event, host)  # A merged cleanup that failed, told once (post_merge.py).
            try:
                mode = testing_command(event)  # The owner's /testing --full, --scoped or --mode.
            except Exception as error:
                mode = 'failed', 'Fleet testing mode: the command failed (%s); the mode is unchanged. Tell the owner.' % (
                    type(error).__name__)
            if mode:
                log_event('testing-mode', 'UserPromptSubmit', 'failed' if mode[0] == 'failed' else 'recorded', mode[0],
                          None, hook_input=event, host=host, started=started)
                note = '\n\n'.join(filter(None, (mode[1], note)))
            if note:
                told = ((output or {}).get('hookSpecificOutput') or {}).get('additionalContext')
                output = dict(output or {}, hookSpecificOutput={'hookEventName': 'UserPromptSubmit',
                                                                'additionalContext': '\n\n'.join(filter(None, (told, note)))})
            if output:
                sys.stdout.write(json.dumps(output) + '\n')
                sys.stdout.flush()
            return 0
        output, entry = respond(event, host)
        if output:
            sys.stdout.write(json.dumps(output) + '\n')
            sys.stdout.flush()
        if kind != 'PostToolUseFailure' or shell_text(event)[0]:
            log(host, event, entry, started)
        if kind == 'PostToolUseFailure':
            reminder('after', event, host)
        if kind == 'Stop' and not output:  # The turn ends: a handed-back call not made again gets its record.
            reminder('stopped', event, host)
        if kind == 'Stop':  # Last, so it reads this stop's own lines; a block here is asked about at a later stop.
            asked = reflection(event, host, bool(output))
            if asked and not output:
                sys.stdout.write(json.dumps(asked) + '\n')
                sys.stdout.flush()
    except Exception as error:  # Fail open: no output means the host carries on as if there were no hook.
        try:
            log(host, event if isinstance(event, dict) else {}, {'decision': 'failed', 'errors': [type(error).__name__]},
                started)
        except Exception:
            pass
    return 0


if __name__ == '__main__':
    sys.exit(main())
