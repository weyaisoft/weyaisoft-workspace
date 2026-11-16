"""Fleet worktree setup: a new Git worktree installs the project's dependencies by itself.

Installed in a project as scripts/fleet_worktree_setup.py, beside its schema scripts/fleet_worktree_setup.schema.json.
The commands come from the worktree_setup field of .fleet/project.json (that schema), which fleet --new and --adopt
fill from the lockfiles present (detect) and the owner may edit. Nothing is guessed when a worktree is made.

  start  Run by .githooks/post-checkout (with its arguments) when `git worktree add` makes a worktree (T3's thread and sub-agent
         worktrees, Claude Code's and Codex's, or by hand). Starts `run` hidden and detached, then returns, so the
         git command is not held.
  run    Runs the steps in order with `sh -c` in the worktree, output to the log, and records the result.
  gate   A PreToolUse hook on shell tools. While setup runs, the call waits for it (up to WAIT_SECONDS); if it is
         still running then, or it failed or stopped, the call is refused once with the plain state and the log path.

State lives in the worktree's own Git folder, never in the working tree: <git dir>/fleet-setup/ holds status.json
(state running, done or failed; pid, steps, step, exit code, problem), setup.log, and `pending` while there is
something the agent has not yet been told. The launcher looks for `pending` before it starts Python, so the gate
costs nothing in a worktree with nothing pending. Package caches stay shared: the steps use each tool's own cache
(pnpm's store, npm's and pip's caches, uv's cache) and Fleet sets no per-worktree cache.

Standard library only, apart from jsonschema to check the field (the hooks' Python has it).
"""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
FIELD = 'worktree_setup'
STATE = '.fleet/project.json'
FOLDER = 'fleet-setup'
WAIT_SECONDS = 45  # Inside the gate handler's 60-second timeout, with room for Git Bash and Python to start.
START_GRACE = 60  # A run with no pid recorded yet counts as starting for this long.
POLL_SECONDS = 1
# Folders detect never looks in: dependencies, environments and Fleet's own scratch.
SKIPPED = {'node_modules', 'temp', 'vendor', 'venv', 'env', 'dist', 'build', 'target', '__pycache__'}
# Requirement files that belong to Fleet's own kit (installed into the hooks' Python), not to the project.
FLEET_FILES = {'scripts/requirements.txt'}
VENV = '(python3 -m venv .venv || python -m venv .venv)'


def schema():
    return json.loads(Path(__file__).with_suffix('.schema.json').read_text(encoding='utf-8'))


def problems(setting):
    """What is wrong with a worktree_setup value against the schema: an empty list when it is valid."""
    import jsonschema
    validator = jsonschema.Draft202012Validator(schema())
    return [('/'.join(str(part) for part in error.absolute_path) or FIELD) + ': ' + error.message
            for error in validator.iter_errors(setting)]


def node_step(folder):
    """The install command for the JavaScript lockfile in a folder, with the file it came from, or None."""
    if (folder / 'pnpm-lock.yaml').is_file():
        return 'pnpm install --frozen-lockfile --prefer-offline', 'pnpm-lock.yaml'
    if (folder / 'bun.lock').is_file() or (folder / 'bun.lockb').is_file():
        return 'bun install --frozen-lockfile', 'bun.lock' if (folder / 'bun.lock').is_file() else 'bun.lockb'
    if (folder / 'yarn.lock').is_file():
        if (folder / '.yarnrc.yml').is_file():  # Yarn 2 and later.
            return 'yarn install --immutable', 'yarn.lock'
        return 'yarn install --frozen-lockfile --prefer-offline', 'yarn.lock'
    for name in ('package-lock.json', 'npm-shrinkwrap.json'):
        if (folder / name).is_file():
            return 'npm ci --prefer-offline --no-audit --no-fund', name
    return None


def python_steps(folder, relative):
    """The Python install commands for a folder, with the file each came from."""
    if (folder / 'uv.lock').is_file():
        return [('uv sync --frozen', 'uv.lock')]
    if (folder / 'poetry.lock').is_file():
        return [('poetry install', 'poetry.lock')]
    if (folder / 'Pipfile.lock').is_file():
        return [('pipenv sync --dev', 'Pipfile.lock')]
    prefix = '' if relative == '.' else relative + '/'
    files = sorted(path.name for path in folder.glob('requirements*.txt')
                   if path.is_file() and prefix + path.name not in FLEET_FILES)
    if not files:
        return []
    install = 'python -m pip install ' + ' '.join('-r ' + name for name in files)
    return [(VENV + ' && ' + install, ', '.join(files))]


def detect(root):
    """The worktree_setup value for a checkout: one step per lockfile, from the root and its first-level folders."""
    root = Path(root)
    folders = [root] + sorted(path for path in root.iterdir() if path.is_dir() and not path.is_symlink()
                              and not path.name.startswith('.') and path.name not in SKIPPED) if root.is_dir() else []
    steps = []
    for folder in folders:
        relative = '.' if folder == root else folder.relative_to(root).as_posix()
        found = [node_step(folder)] + python_steps(folder, relative)
        for command, source in (item for item in found if item):
            step = {'run': command, 'from': source if relative == '.' else relative + '/' + source}
            if relative != '.':
                step['dir'] = relative
            steps.append(step)
    return {'steps': steps}


def read_setting(root):
    """The project's worktree_setup value, or None when the project declares none."""
    path = Path(root) / STATE
    if not path.is_file():
        return None
    return json.loads(path.read_text(encoding='utf-8')).get(FIELD)


def git_dir(root):
    """The checkout's own Git folder (a worktree's is under the main one's worktrees/), read without running Git."""
    root = checkout_of(root)  # The project folder may sit below the checkout's top (a monorepo).
    if root is None:
        return None
    marker = root / '.git'
    if marker.is_dir():
        return marker
    if not marker.is_file():
        return None
    line = marker.read_text(encoding='utf-8', errors='replace').strip()
    if not line.startswith('gitdir:'):
        return None
    location = Path(line[len('gitdir:'):].strip())
    return location if location.is_absolute() else (root / location).resolve()


def checkout_of(path):
    """The checkout holding a folder: the nearest folder at or above it with a .git entry, or None."""
    try:
        here = Path(path).resolve()
    except (OSError, ValueError):
        return None
    return next((folder for folder in (here, *here.parents) if (folder / '.git').exists()), None)


def folder_of(root):
    location = git_dir(root)
    return location / FOLDER if location else None


def write_json(path, data):
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    os.replace(temporary, path)


def read_status(folder):
    try:
        return json.loads((folder / 'status.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None


def describe(step):
    return '`' + step['run'] + '`' + (' in ' + step['dir'] if step.get('dir') else '')


def fail(folder, status, problem):
    status.update(state='failed', problem=problem, finished=time.time())
    write_json(folder / 'status.json', status)
    (folder / 'pending').touch()


def new_worktree(hook_arguments):
    """Whether post-checkout's arguments (previous HEAD, new HEAD, branch flag) describe a new worktree: the previous
    HEAD is all zeros. No arguments: the caller has already decided."""
    if not hook_arguments:
        return True
    previous = hook_arguments[0]
    flag = hook_arguments[2] if len(hook_arguments) > 2 else '1'
    return bool(previous) and set(previous) == {'0'} and flag == '1'


def start(root):
    """Begin setup for a new worktree in the background. Returns a short line saying what happened."""
    root = Path(root)
    setting = read_setting(root)
    if setting is None or (isinstance(setting, dict) and setting.get('steps') == []):
        return 'no worktree_setup steps declared'
    folder = folder_of(root)
    if folder is None:
        return 'not a Git checkout'
    folder.mkdir(parents=True, exist_ok=True)
    log = folder / 'setup.log'
    steps = setting.get('steps') if isinstance(setting, dict) else None
    status = {'state': 'running', 'pid': None, 'started': time.time(), 'log': str(log),
              'steps': steps if isinstance(steps, list) else []}
    try:
        found = problems(setting)
    except ImportError:
        found = ['jsonschema is not installed in ' + sys.executable + '; the hooks\' Python made by setup_pc.py has it']
    if found:
        fail(folder, status, 'worktree_setup in ' + STATE + ' is not valid: ' + '; '.join(found))
        return 'refused: ' + status['problem']
    write_json(folder / 'status.json', status)  # Before the runner starts, so the gate never sees a gap.
    (folder / 'pending').touch()
    command = [sys.executable, '-B', str(Path(__file__).resolve()), 'run', str(root)]
    with open(log, 'ab') as output:
        options = dict(cwd=str(root), stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                       close_fds=True)
        if os.name == 'nt':
            # Hidden, in its own group, and out of the caller's job object where it allows that, so it outlives git.
            flags = HIDDEN | subprocess.CREATE_NEW_PROCESS_GROUP
            try:
                subprocess.Popen(command, creationflags=flags | 0x01000000, **options)  # CREATE_BREAKAWAY_FROM_JOB
            except OSError:
                subprocess.Popen(command, creationflags=flags, **options)
        else:
            subprocess.Popen(command, start_new_session=True, creationflags=HIDDEN, **options)
    return 'started; log ' + str(log)


def environment(folder):
    """The steps' environment: Git's hook variables removed, the folder's virtual environment first on PATH."""
    values = {key: value for key, value in os.environ.items() if not key.upper().startswith('GIT_')}
    venv = [str(folder / '.venv' / 'bin'), str(folder / '.venv' / 'Scripts')]
    values['PATH'] = os.pathsep.join(venv + [values.get('PATH', '')])
    return values


def run(root):
    """Run the declared steps in order; the first failure stops the rest. Returns the exit code."""
    root = Path(root)
    folder = folder_of(root)
    status = read_status(folder) or {'started': time.time(), 'log': str(folder / 'setup.log')}
    status.update(state='running', pid=os.getpid())
    steps = read_setting(root)['steps']
    status['steps'] = steps
    write_json(folder / 'status.json', status)
    shell = shutil.which('sh')
    if shell is None:
        fail(folder, status, 'no sh on PATH to run the steps (Git Bash provides it on Windows)')
        return 1
    with open(folder / 'setup.log', 'ab') as log:
        for number, step in enumerate(steps, 1):
            status['step'] = number
            write_json(folder / 'status.json', status)
            where = root / step.get('dir', '.')
            log.write(('\n== Fleet worktree setup, step ' + str(number) + ' of ' + str(len(steps)) + ': '
                       + describe(step) + '\n').encode('utf-8'))
            log.flush()
            try:
                result = subprocess.run([shell, '-c', step['run']], cwd=str(where), env=environment(where),
                                        stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                                        creationflags=HIDDEN)
                code = result.returncode
            except OSError as error:
                log.write((str(error) + '\n').encode('utf-8'))
                code = None
            if code != 0:
                status['exit_code'] = code
                fail(folder, status, 'step ' + str(number) + ' of ' + str(len(steps)) + ' (' + describe(step)
                     + ') ' + ('exited with ' + str(code) if code is not None else 'could not start'))
                log.write(('== failed: ' + status['problem'] + '\n').encode('utf-8'))
                return 1
        log.write(b'== done\n')
    status.update(state='done', finished=time.time())
    status.pop('step', None)
    write_json(folder / 'status.json', status)
    try:
        (folder / 'pending').unlink()
    except FileNotFoundError:
        pass
    return 0


def alive(pid):
    if not pid:
        return False
    if os.name == 'nt':
        import ctypes
        kernel = ctypes.windll.kernel32
        handle = kernel.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return False
        code = ctypes.c_ulong()
        kernel.GetExitCodeProcess(handle, ctypes.byref(code))
        kernel.CloseHandle(handle)
        return code.value == 259  # STILL_ACTIVE
    try:
        os.kill(int(pid), 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def stopped(status):
    """Whether a run recorded as running has gone: its process is gone, or it never recorded one in time."""
    if status.get('pid'):
        return not alive(status['pid'])
    return time.time() - float(status.get('started') or 0) > START_GRACE


def deny(reason):
    return {'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny',
                                   'permissionDecisionReason': reason}}


def gate(root, wait=WAIT_SECONDS):
    """The hook's answer for a shell call in this checkout: None to let it run, or a refusal saying why."""
    folder = folder_of(root)
    if folder is None or not (folder / 'pending').exists():
        return None
    deadline = time.monotonic() + wait
    while True:
        status = read_status(folder) or {}
        state = status.get('state')
        if state == 'running' and stopped(status):
            fail(folder, status, 'the setup process stopped before it finished, at step '
                 + str(status.get('step') or 1) + ' of ' + str(len(status.get('steps') or [])))
            continue
        if state != 'running' or time.monotonic() >= deadline:
            break
        time.sleep(POLL_SECONDS)
    log = status.get('log') or str(folder / 'setup.log')
    if state == 'done':
        return None
    if state == 'running':
        steps = status.get('steps') or []
        number = int(status.get('step') or 1)
        step = steps[number - 1] if 0 < number <= len(steps) else {'run': 'unknown'}
        return deny('Fleet worktree setup is still installing this worktree\'s dependencies (step '
                    + str(number) + ' of ' + str(len(steps)) + ': '
                    + describe(step) + '). The call was not run, so it does not meet half-installed packages. '
                    'Run it again to wait further. Log: ' + log)
    try:
        (folder / 'pending').unlink()  # Told once; later calls run, with or without the packages.
    except FileNotFoundError:
        pass
    return deny('Fleet worktree setup failed: ' + str(status.get('problem') or 'no status was recorded')
                + '. This worktree\'s dependencies may be missing or incomplete; read the log, fix the cause and '
                'run the step yourself. The call was not run; run it again to go on. Log: ' + log)


def main(arguments):
    command = arguments[0] if arguments else ''
    if command == 'start':
        print(start(Path.cwd()) if new_worktree(arguments[1:]) else 'not a new worktree')
        return 0
    if command == 'run' and len(arguments) == 2:
        return run(arguments[1])
    if command == 'gate':
        # The call's checkout comes from the hook input's cwd: a session rooted in the main checkout may run its
        # shell in a new worktree. Without one, the launcher's own checkout.
        try:
            data = json.loads(sys.stdin.read() or '{}')
        except (OSError, ValueError):
            data = {}
        where = data.get('cwd') if isinstance(data, dict) else None
        answer = gate((checkout_of(where) if isinstance(where, str) and where else None) or Path.cwd())
        if answer:
            print(json.dumps(answer))
        return 0
    print('Usage: fleet_worktree_setup.py start | run <worktree> | gate', file=sys.stderr)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
