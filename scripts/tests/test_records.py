"""SessionStart brief and session-end note, in isolated Git repositories; never run project hooks."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import session_brief
import session_note
from git_test_support import isolate_git_environment, wait_until_settled

HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
# Stands in for the PC's Fleet event log writer, which Fleet's PC setup installs: it keeps each call in a scratch file.
FAKE_WRITER = '''import json, os
def record(hook, event, decision, reason_code=None, reason=None, **options):
    with open(os.environ['FAKE_FLEET_EVENTS'], 'a', encoding='utf-8') as stream:
        stream.write(json.dumps([hook, event, decision, reason_code, options.get('detail')]) + '\\n')
'''


class GitCase(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        writer = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (writer / 'fleet_events.py').write_text(FAKE_WRITER, encoding='utf-8')
        self.events = writer / 'events.jsonl'
        self.enterContext(patch.dict(os.environ, {'FLEET_MEMORY_HOME': str(writer), 'FAKE_FLEET_EVENTS': str(self.events)}))
        self.git('init', '-q', '-b', 'main')
        self.git('config', 'user.name', 'Test')
        self.git('config', 'user.email', 'test@example.com')
        (self.root / '.gitignore').write_text('/.fleet/last-session.md\n/.fleet/sessions/\n', encoding='utf-8')

    def git(self, *args):
        return subprocess.run(['git', *args], cwd=self.root, check=True, capture_output=True, text=True,
                              creationflags=HIDDEN).stdout

    def logged(self):
        """[hook, event, decision, reason code, detail] for each event-log call a script made in a child process."""
        return [json.loads(line) for line in self.events.read_text(encoding='utf-8').splitlines()] \
            if self.events.is_file() else []

    def commit(self, name, message):
        (self.root / name).write_text(message + '\n', encoding='utf-8')
        self.git('add', name)
        self.git('commit', '-q', '-m', message)


class SessionNoteTests(GitCase):
    def test_note_lists_the_branch_the_session_commits_and_uncommitted_files(self):
        self.commit('a.txt', 'Before the session')
        session_note.record_start(self.root, {'session_id': 'one'})
        self.git('switch', '-q', '-c', 'feat/x')
        self.commit('b.txt', 'First change')
        self.commit('c.txt', 'Second change')
        (self.root / 'a.txt').write_text('edited\n', encoding='utf-8')
        (self.root / 'new file.txt').write_text('new\n', encoding='utf-8')
        session_note.write(self.root, {'session_id': 'one'})
        note = session_note.read(self.root)
        self.assertIn('Branch at end: feat/x', note)
        self.assertIn('on main', note)
        self.assertIn('Commits this session (2):', note)
        self.assertLess(note.index('First change'), note.index('Second change'))
        self.assertNotIn('Before the session', note)
        self.assertIn('- .M a.txt', note)
        self.assertIn('- ?? new file.txt', note)
        self.assertNotIn('.fleet', note)  # The note and start records are ignored, so never listed.
        self.assertFalse((self.root / '.fleet/sessions/one.json').exists())

    def test_a_resumed_session_keeps_its_first_start(self):
        self.commit('a.txt', 'Start')
        session_note.record_start(self.root, {'session_id': 'one'})
        self.commit('b.txt', 'Made before compaction')
        session_note.record_start(self.root, {'session_id': 'one', 'source': 'compact'})
        session_note.write(self.root, {'session_id': 'one'})
        self.assertIn('Made before compaction', session_note.read(self.root))

    def test_without_a_start_record_commits_are_unknown(self):
        self.commit('a.txt', 'Start')
        session_note.write(self.root, {'session_id': 'never-started'})
        note = session_note.read(self.root)
        self.assertIn('Commits: unknown', note)
        self.assertIn('Uncommitted files (1):\n- ?? .gitignore', note)

    def test_a_tampered_start_record_never_reaches_git_as_an_option(self):
        self.commit('a.txt', 'Start')
        start = self.root / '.fleet/sessions/bad.json'
        start.parent.mkdir(parents=True)
        start.write_text(json.dumps({'session_id': 'bad', 'started': 'x', 'branch': 'main', 'head': '--output=leak'}),
                         encoding='utf-8')
        session_note.write(self.root, {'session_id': 'bad'})
        self.assertIn('Commits: unknown', session_note.read(self.root))
        self.assertFalse((self.root / 'leak..HEAD').exists())

    def test_a_repository_without_commits_counts_every_commit(self):
        session_note.record_start(self.root, {'session_id': '../odd id'})
        self.assertTrue((self.root / '.fleet/sessions/_odd_id.json').is_file())  # Never a path outside .fleet.
        self.commit('a.txt', 'Very first')
        session_note.write(self.root, {'session_id': '../odd id'})
        self.assertIn('Commits this session (1):', session_note.read(self.root))

    def test_outside_git_nothing_is_written(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertIsNone(session_note.write(directory, {'session_id': 'one'}))
            self.assertFalse((Path(directory) / '.fleet').exists())

    def test_the_hook_prints_nothing_on_success(self):
        self.commit('a.txt', 'Start')
        result = subprocess.run([sys.executable, '-B', str(ROOT / 'scripts/session_note.py'), '--root', str(self.root)],
                                input='{"session_id": "s", "hook_event_name": "SessionEnd"}', capture_output=True,
                                text=True, creationflags=HIDDEN)
        self.assertEqual((result.returncode, result.stdout, result.stderr), (0, '', ''))
        self.assertTrue((self.root / '.fleet/last-session.md').is_file())
        self.assertEqual(self.logged(), [['session-note', 'SessionEnd', 'recorded', 'note',
                                          {'commits': None, 'uncommitted': 1}]])  # The untracked .gitignore.

    def test_a_byte_order_mark_from_a_powershell_pipe_is_accepted(self):
        self.commit('a.txt', 'Start')
        result = subprocess.run([sys.executable, '-B', str(ROOT / 'scripts/session_note.py'), '--root', str(self.root)],
                                input=b'\xef\xbb\xbf{"session_id": "bom"}\r\n', capture_output=True,
                                creationflags=HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Session bom:', session_note.read(self.root))


class BriefTests(GitCase):
    def test_brief_shows_branches_last_session_and_record_counts(self):
        self.commit('a.txt', 'Start')
        self.git('branch', 'merged-already')
        self.git('switch', '-q', '-c', 'feat/open')
        self.commit('b.txt', 'Open work')
        (self.root / 'decisions.yaml').write_text(
            "schema_version: 1\ndecisions:\n- date: '2026-11-12'\n  text: Use Git for progress\n  why: Derived\n"
            "  files: [scripts/session_brief.py]\n", encoding='utf-8')
        session_note.write(self.root, {'session_id': 'before'})
        result = session_brief.brief(self.root)
        self.assertIn('Branch: feat/open (default branch: main).', result)
        self.assertIn('Open branches, not merged into main: feat/open', result)
        self.assertNotIn('merged-already', result)
        self.assertIn('GitHub: no Git remote', result)
        self.assertIn('Last session: Session before:', result)
        self.assertIn('decisions.yaml (1), pitfalls.yaml missing', result)

    def test_open_branches_are_measured_against_origins_default_branch(self):
        # A pull request merged on GitHub reaches origin/main; the local main is stale until pulled.
        self.commit('a.txt', 'Start')
        self.git('switch', '-q', '-c', 'feat/merged')
        self.commit('b.txt', 'Merged on GitHub')
        self.git('switch', '-q', 'main')
        self.git('update-ref', 'refs/remotes/origin/main', 'feat/merged')
        self.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
        self.assertEqual(session_brief.default_branch(self.root), 'main')
        self.assertEqual(session_brief.open_branches(self.root, 'main'), [])

    def test_both_gh_calls_share_one_deadline(self):
        self.git('remote', 'add', 'origin', 'https://example.invalid/repo.git')
        waits = []

        class Slow:
            returncode = 0

            def __init__(self, root, command, environment):
                pass

            def communicate(self):
                return b'[]', b''

        def wait(call, timeout):
            waits.append(timeout)
            return 0, '[]', ''

        clock = iter([0.0, 0.0, 2.0])
        with patch.object(session_brief, 'gh_process', Slow), patch.object(session_brief.GhCall, 'wait', wait), \
                patch.object(session_brief.time, 'monotonic', lambda: next(clock)):
            session_brief.github(self.root)
        self.assertEqual(waits, [session_brief.GH_TIMEOUT, session_brief.GH_TIMEOUT - 2.0])

    def test_a_long_gh_answer_is_read_while_the_local_steps_run(self):
        # A pipe holds 4 KB on Windows: an answer longer than that, unread until the local steps end, kept gh
        # waiting on its write past the deadline, and a gh that had answered in time was reported as no answer.
        self.git('remote', 'add', 'origin', 'https://example.invalid/repo.git')
        answer = json.dumps([{'number': n, 'title': 'x' * 200, 'headRefName': 'b'} for n in range(30)])
        script = f'import sys, time\nsys.stdout.write({answer!r})\nsys.stdout.flush()\ntime.sleep(0.5)\n'

        def long_gh(root, command, environment):
            return subprocess.Popen([sys.executable, '-c', script], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, creationflags=HIDDEN)

        stats = {}
        with patch.object(session_brief, 'gh_process', long_gh), patch.object(session_brief, 'GH_TIMEOUT', 2):
            started = session_brief.github_start(self.root, stats)
            time.sleep(2.5)  # The local steps, ending after the deadline.
            lines = session_brief.github(self.root, started, stats)
        self.assertEqual(stats['github'], 'listed', lines)
        self.assertEqual(lines[0], 'Open pull requests (30):')

    def test_github_lists_open_pull_requests_and_issues(self):
        self.git('remote', 'add', 'origin', 'https://example.invalid/repo.git')
        answers = {'pr': b'[{"number": 41, "title": "Skills", "headRefName": "feat/skills"}]', 'issue': b'[]'}

        class Fake:
            def __init__(self, root, command, environment):
                assert environment['GH_PROMPT_DISABLED'] == '1'
                self.output, self.returncode = answers[command[1]], 0

            def communicate(self, timeout=None):
                return self.output, b''

        with patch.object(session_brief, 'gh_process', Fake):
            lines = session_brief.github(self.root)
        self.assertEqual(lines, ['Open pull requests (1):', '- #41 Skills [feat/skills]', 'Open issues: none.'])

    def test_github_fails_soft_in_one_line(self):
        self.git('remote', 'add', 'origin', 'https://example.invalid/repo.git')

        def missing(*args, **options):
            raise FileNotFoundError('gh')

        with patch.object(session_brief, 'gh_process', missing):
            self.assertEqual(session_brief.github(self.root),
                             ['GitHub: gh is not installed, so open pull requests and issues are not shown.'])

        class Offline:
            returncode = None

            def __init__(self, root, command, environment):
                self.killed = threading.Event()

            def communicate(self):
                self.killed.wait(30)
                return b'', b''

            def kill(self):
                self.killed.set()

        with patch.object(session_brief, 'gh_process', Offline), patch.object(session_brief, 'GH_TIMEOUT', 0.2):
            lines = session_brief.github(self.root)
        self.assertEqual(len(lines), 1)
        self.assertIn('no answer', lines[0])

    def test_the_brief_names_no_retired_skill(self):
        # prd-records is retired; a brief that sends agents to it points at a missing skill.
        with tempfile.TemporaryDirectory() as directory:
            self.assertNotIn('prd-records', session_brief.brief(directory))

    def test_outside_git_the_brief_says_so(self):
        with tempfile.TemporaryDirectory() as directory:
            result = session_brief.brief(directory)
        self.assertIn('Git: not a repository', result)
        self.assertIn('decisions.yaml missing, pitfalls.yaml missing', result)

    def test_session_start_records_where_the_session_began(self):
        self.commit('a.txt', 'Start')
        scripts = self.root / 'scripts'
        shutil.copytree(ROOT / 'scripts', scripts, ignore=shutil.ignore_patterns('tests', '__pycache__'))
        environment = {k: v for k, v in os.environ.items() if k != 'FLEET_READ_ONLY'}
        result = subprocess.run([sys.executable, '-B', str(scripts / 'session_brief.py'), '--root', str(self.root)],
                                input='{"session_id": "abc", "source": "startup"}', capture_output=True, text=True,
                                env=environment, creationflags=HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        start = json.loads((self.root / '.fleet/sessions/abc.json').read_text(encoding='utf-8'))
        self.assertEqual((start['branch'], start['head']), ('main', self.git('rev-parse', 'HEAD').strip()))

    def test_a_broken_code_map_does_not_stop_the_brief(self):
        scripts = self.root / 'scripts'
        shutil.copytree(ROOT / 'scripts', scripts, ignore=shutil.ignore_patterns('tests', '__pycache__'))
        (scripts / 'code_map.py').write_text('def write(:\n', encoding='utf-8')  # A syntax error.
        environment = {k: v for k, v in os.environ.items() if k != 'FLEET_READ_ONLY'}
        result = subprocess.run([sys.executable, '-B', str(scripts / 'session_brief.py'), '--root', str(self.root)],
                                input='{}', capture_output=True, text=True, env=environment, creationflags=HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        context = json.loads(result.stdout)['hookSpecificOutput']['additionalContext']
        self.assertIn('Last session: no note yet.', context)
        self.assertIn('Code map not rebuilt (SyntaxError)', context)

    def test_the_brief_runs_beside_older_edited_helpers_an_upgrade_kept(self):
        # Adoption keeps a project's own edited session_note.py and code_map.py and still installs the new brief.
        self.commit('a.txt', 'Start')
        scripts = self.root / 'scripts'
        shutil.copytree(ROOT / 'scripts', scripts, ignore=shutil.ignore_patterns('tests', '__pycache__'))
        for name, old in (('session_note.py', 'def read_event(stats=None):'), ('code_map.py', 'def refresh(root):')):
            text = (scripts / name).read_text(encoding='utf-8')
            self.assertIn(old, text)
            if name == 'session_note.py':  # The earlier read_event took no argument.
                text = text.replace(old, 'def read_event():\n    stats = None')
            else:  # The earlier code map had no refresh().
                text = text.replace(old, 'def _retired_refresh(root):')
            (scripts / name).write_text(text, encoding='utf-8')
        environment = {k: v for k, v in os.environ.items() if k != 'FLEET_READ_ONLY'}
        result = subprocess.run([sys.executable, '-B', str(scripts / 'session_brief.py'), '--root', str(self.root)],
                                input='{"session_id": "kept"}', capture_output=True, text=True, env=environment,
                                creationflags=HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        context = json.loads(result.stdout)['hookSpecificOutput']['additionalContext']
        self.assertIn('it is rebuilt at each session start, never edited by hand.', context)
        self.assertTrue((self.root / '.fleet/sessions/kept.json').is_file())
        self.assertTrue((self.root / '.fleet/codemap.md').is_file())


class BriefSpeedTests(GitCase):
    """The brief does only the work a change calls for, and nothing outside the project can hold it."""

    def setUp(self):
        super().setUp()
        home = Path(self.enterContext(tempfile.TemporaryDirectory()))  # The brief runs as a child: a scratch home.
        (home / 'gitconfig').write_text('', encoding='utf-8')
        self.enterContext(patch.dict(os.environ, {
            'HOME': str(home), 'USERPROFILE': str(home), 'LOCALAPPDATA': str(home), 'APPDATA': str(home),
            'GIT_CONFIG_GLOBAL': str(home / 'gitconfig'), 'GIT_CONFIG_NOSYSTEM': '1', 'GH_CONFIG_DIR': str(home)}))
        self.scripts = self.root / 'scripts'
        shutil.copytree(ROOT / 'scripts', self.scripts, ignore=shutil.ignore_patterns('tests', '__pycache__'))
        with (self.root / '.gitignore').open('a', encoding='utf-8') as ignore:
            ignore.write('/.fleet/codemap.md\n')
        for number in range(300):
            path = self.root / 'src' / f'part{number % 10}' / f'module{number}.py'
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f'"""Module {number}."""\nfrom . import module{(number + 1) % 300}\n', encoding='utf-8')
        earlier = time.time() - 3600  # Settled: written well before the brief looks at them.
        for path in self.root.rglob('*'):
            if '.git' not in path.parts:
                os.utime(path, (earlier, earlier))
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'Start')
        wait_until_settled(self.root)  # Outside Windows the change times are only now settling.

    def brief_process(self, **options):
        environment = {k: v for k, v in os.environ.items() if k != 'FLEET_READ_ONLY'}
        return subprocess.Popen([sys.executable, '-B', str(self.scripts / 'session_brief.py'), '--root', str(self.root)],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment, creationflags=HIDDEN,
                                **options)

    def run_brief(self):
        clock = time.perf_counter()
        process = self.brief_process(stdin=subprocess.PIPE)
        output, errors = process.communicate(b'{"session_id": "s"}', timeout=60)
        self.assertEqual(process.returncode, 0, errors)
        context = json.loads(output)['hookSpecificOutput']['additionalContext']
        return context, self.logged()[-1][4], time.perf_counter() - clock

    def test_an_unchanged_project_reuses_the_map_and_the_brief_is_fast(self):
        first, built, _ = self.run_brief()
        self.assertEqual(built['code_map'], 'rebuilt')
        self.assertIn('it is rebuilt at each session start, never edited by hand.', first)
        saved = (self.root / '.fleet/codemap.md').read_bytes()
        context, detail, elapsed = self.run_brief()
        self.assertEqual((detail['code_map'], detail['code_map_files']), ('reused', built['code_map_files']))
        self.assertIn('it is checked at each session start and rebuilt when a file changes', context)
        self.assertEqual((self.root / '.fleet/codemap.md').read_bytes(), saved)
        self.assertLess(elapsed, 5, 'the brief took too long on an unchanged project')
        import code_map
        with patch.object(code_map, 'describe', side_effect=AssertionError('rebuilt an unchanged project')):
            self.assertIn('checked at each session start', session_brief.code_map_line(self.root))
        self.assertEqual(self.git('status', '--porcelain'), '')  # Nothing the brief keeps shows as a change.

    def test_a_changed_new_or_deleted_file_or_a_new_commit_rebuilds_the_map(self):
        self.run_brief()
        module, added = self.root / 'src/part0/module0.py', self.root / 'src/added.py'
        changes = [  # (name, the change, the file it writes)
            ('changed, same size', lambda: module.write_text('"""Change 0."""\nfrom . import module1\n',
                                                             encoding='utf-8'), module),
            ('new', lambda: added.write_text('"""Added module."""\n', encoding='utf-8'), added),
            ('deleted', lambda: (self.root / 'src/part1/module1.py').unlink(), None),
            ('new commit', lambda: self.git('commit', '-q', '--allow-empty', '-m', 'Next'), None),
        ]
        for index, (name, change, written) in enumerate(changes):
            with self.subTest(name):
                self.assertEqual(self.run_brief()[1]['code_map'], 'reused')  # Settled before the change.
                change()
                if written:  # Settled at once, so only the change itself can tell this run to rebuild.
                    when = time.time() - 7200 - 60 * index
                    os.utime(written, (when, when))
                    wait_until_settled(self.root)
                context, detail, _ = self.run_brief()
                self.assertEqual(detail['code_map'], 'rebuilt')
                self.assertIn('it is rebuilt at each session start, never edited by hand.', context)
        text = (self.root / '.fleet/codemap.md').read_text(encoding='utf-8')
        self.assertIn('- src/part0/module0.py: Change 0.', text)
        self.assertIn('- src/added.py: Added module.', text)
        self.assertNotIn('src/part1/module1.py', text)

    def test_a_remote_that_never_answers_does_not_hold_the_brief(self):
        self.git('remote', 'add', 'origin', 'https://example.invalid/repo.git')
        pids = Path(self.enterContext(tempfile.TemporaryDirectory())) / 'pids'
        # A gh that never answers, and a process it started that keeps gh's output open after gh itself is stopped.
        never = ('import subprocess, sys, time\n'
                 'held = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], stdout=sys.stdout,'
                 ' stderr=sys.stderr, stdin=subprocess.DEVNULL, creationflags=%d)\n'
                 'open(sys.argv[1], "a").write(str(held.pid) + "\\n")\n'
                 'time.sleep(60)\n' % HIDDEN)
        started = []

        def silent_gh(root, command, environment):
            started.append(subprocess.Popen([sys.executable, '-c', never, str(pids)], stdin=subprocess.DEVNULL,
                                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=HIDDEN))
            return started[-1]

        def stop_all():  # The holders first: closing a pipe a read is still waiting on would wait with it.
            for process in started:
                process.kill()
            for pid in (pids.read_text().split() if pids.is_file() else []):
                subprocess.run(['taskkill', '/F', '/PID', pid] if os.name == 'nt' else ['kill', '-9', pid],
                               capture_output=True, stdin=subprocess.DEVNULL, creationflags=HIDDEN)
            for process in started:
                process.wait()
                process.stdout.close()
                process.stderr.close()

        self.addCleanup(stop_all)
        stats = {}
        with patch.object(session_brief, 'gh_process', silent_gh), patch.object(session_brief, 'GH_TIMEOUT', 1):
            clock = time.monotonic()
            result = session_brief.brief(self.root, stats=stats)
            elapsed = time.monotonic() - clock
        self.assertIn('GitHub: gh gave no answer in 1 seconds (offline?); pull requests and issues not shown.', result)
        self.assertEqual(stats['github'], 'timeout')
        self.assertLess(elapsed, 10)  # Not the 60 seconds the held output would take.
        self.assertTrue(all(process.poll() is not None for process in started))

    def test_a_stdin_nobody_closes_does_not_hold_the_brief(self):
        for written in (b'', b'{"session_id": "open"}'):
            with self.subTest(written=written):
                process = self.brief_process(stdin=subprocess.PIPE)
                watchdog = threading.Timer(60, process.kill)
                watchdog.start()
                self.addCleanup(watchdog.cancel)
                if written:
                    process.stdin.write(written)
                    process.stdin.flush()
                output = process.stdout.read()  # Returns once the brief exits, its stdin still open.
                process.wait()
                process.stdin.close()
                process.stderr.close()
                self.assertEqual(process.returncode, 0)
                self.assertEqual(json.loads(output)['hookSpecificOutput']['hookEventName'], 'SessionStart')
                detail = self.logged()[-1][4]
                if written:  # A whole event is taken at once, without waiting for the end of input.
                    self.assertNotIn('stdin', detail)
                    self.assertTrue((self.root / '.fleet/sessions/open.json').is_file())
                else:
                    self.assertEqual(detail['stdin'], 'timeout')


class CleanupTests(GitCase):
    """The session brief tidies finished branches and worktrees by itself, in real scratch repositories."""

    def setUp(self):
        super().setUp()
        self.quarantine = Path(self.enterContext(tempfile.TemporaryDirectory()))
        # Housekeeping moves removed worktree folders to %LOCALAPPDATA%/housekeeping: keep that inside the scratch.
        self.enterContext(patch.dict(os.environ, {'LOCALAPPDATA': str(self.quarantine)}))
        self.commit('a.txt', 'Start')
        origin = Path(self.enterContext(tempfile.TemporaryDirectory())) / 'origin.git'
        subprocess.run(['git', 'init', '-q', '--bare', '-b', 'main', str(origin)], check=True, creationflags=HIDDEN)
        self.git('remote', 'add', 'origin', str(origin))
        self.git('push', '-q', '-u', 'origin', 'main')
        self.git('remote', 'set-head', 'origin', 'main')
        (self.root / 'temp').mkdir()

    def branches(self):
        return set(self.git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split())

    def worktree(self, name, branch, age_days=0, uncommitted=False, own_commit=False):
        """A worktree under temp/ on a new branch from main, left untouched for `age_days`."""
        path = self.root / 'temp' / name
        self.git('worktree', 'add', '-q', str(path), '-b', branch, 'main')
        if uncommitted or own_commit:
            (path / 'notes.txt').write_text('notes\n', encoding='utf-8')
        if own_commit:
            for command in (['add', 'notes.txt'], ['commit', '-q', '-m', 'Own work']):
                subprocess.run(['git', '-C', str(path), '-c', 'user.name=T', '-c', 'user.email=t@example.com',
                                *command], check=True, creationflags=HIDDEN)
        when = time.time() - age_days * 86400
        for item in [path, *path.rglob('*')]:
            os.utime(item, (when, when))
        return path

    def scripts_copy(self):
        scripts = self.root / 'scripts'
        shutil.copytree(ROOT / 'scripts', scripts, ignore=shutil.ignore_patterns('tests', '__pycache__'))
        return scripts

    def run_brief(self, scripts, read_only=False):
        environment = {k: v for k, v in os.environ.items() if k != 'FLEET_READ_ONLY'}
        if read_only:
            environment['FLEET_READ_ONLY'] = '1'
        result = subprocess.run([sys.executable, '-B', str(scripts / 'session_brief.py'), '--root', str(self.root)],
                                input='{"session_id": "c"}', capture_output=True, text=True, env=environment,
                                creationflags=HIDDEN)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, '')
        return json.loads(result.stdout)['hookSpecificOutput']['additionalContext']

    def test_a_merged_branch_is_deleted_at_session_start_and_named_in_the_brief(self):
        self.git('branch', 'merged-already')
        self.git('switch', '-q', '-c', 'feat/open')
        self.commit('b.txt', 'Open work')
        context = self.run_brief(self.scripts_copy())
        self.assertIn('Cleanup at session start removed 1 merged branch (merged-already).', context)
        self.assertEqual(self.branches(), {'main', 'feat/open'})
        hook, event, decision, code, detail = self.logged()[-1]
        self.assertEqual((hook, event, decision, code), ('session-brief', 'SessionStart', 'injected', 'brief'))
        self.assertEqual((detail['cleanup'], detail['removed_branches'], detail['removed_worktrees'], detail['code_map']),
                         ('done', 1, 0, 'rebuilt'))
        self.assertNotIn('merged-already', json.dumps(self.logged()))  # Counts, not branch names.

    def test_nothing_that_housekeeping_would_keep_is_removed_and_the_brief_stays_silent(self):
        self.git('branch', 'eval/fixture')  # Merged, but a skill test fixture.
        self.git('switch', '-q', '-c', 'feat/unmerged')
        self.commit('b.txt', 'Unmerged work')
        self.git('switch', '-q', 'main')
        self.git('switch', '-q', '-c', 'feat/current')  # Merged, but it is the branch checked out here.
        self.git('worktree', 'add', '-q', str(self.root / 'elsewhere'), '-b', 'merged-in-worktree', 'main')
        self.worktree('wt-fresh', 'merged-fresh')  # Merged and clean, but only just made.
        self.worktree('wt-dirty', 'merged-dirty', age_days=30, uncommitted=True)
        self.worktree('wt-ahead', 'has-own-work', age_days=30, own_commit=True)
        before = self.branches()
        context = self.run_brief(self.scripts_copy())
        self.assertNotIn('Cleanup', context)
        self.assertEqual(self.branches(), before)
        self.assertEqual(before, {'main', 'feat/current', 'feat/unmerged', 'eval/fixture', 'merged-in-worktree',
                                  'merged-fresh', 'merged-dirty', 'has-own-work'})
        for kept in ('elsewhere', 'temp/wt-fresh', 'temp/wt-dirty', 'temp/wt-ahead'):
            self.assertTrue((self.root / kept).is_dir(), kept)

    def test_a_finished_worktree_and_its_branch_go_together(self):
        gone = self.worktree('wt-done', 'feat/done', age_days=30)
        self.git('branch', 'merged-a')
        self.git('branch', 'merged-b')
        self.git('branch', 'merged-c')
        line = session_brief.cleanup_line(self.root)
        self.assertEqual(line, 'Cleanup at session start removed 4 merged branches and 1 finished worktree '
                               '(wt-done; moved to the housekeeping quarantine, not deleted).')
        self.assertFalse(gone.exists())
        self.assertEqual(self.branches(), {'main'})
        self.assertTrue(any(self.quarantine.rglob('wt-done')))  # Moved, not deleted.
        self.assertIsNone(session_brief.cleanup_line(self.root))  # Nothing left to do: silent.

    def test_read_only_mode_changes_nothing(self):
        gone = self.worktree('wt-done', 'feat/done', age_days=30)
        self.git('branch', 'merged-already')
        before = self.branches()
        with patch.dict(os.environ, {'FLEET_READ_ONLY': '1'}):
            self.assertIsNone(session_brief.cleanup_line(self.root))
        self.assertEqual(self.branches(), before)
        self.assertTrue(gone.is_dir())
        context = self.run_brief(self.scripts_copy(), read_only=True)
        self.assertNotIn('Cleanup', context)
        self.assertEqual(self.branches(), before)
        self.assertEqual(self.logged(), [])  # Read-only writes nothing, the event log included.

    def test_a_broken_or_missing_housekeeping_module_does_not_stop_the_brief(self):
        self.git('branch', 'merged-already')
        scripts = self.scripts_copy()
        (scripts / 'housekeeping.py').write_text('def tidy_git(:\n', encoding='utf-8')  # A syntax error.
        context = self.run_brief(scripts)
        self.assertIn('Cleanup of finished branches and worktrees skipped (SyntaxError)', context)
        self.assertIn('Last session: no note yet.', context)
        (scripts / 'housekeeping.py').unlink()
        context = self.run_brief(scripts)
        self.assertIn('Cleanup of finished branches and worktrees skipped (ModuleNotFoundError)', context)
        self.assertIn('merged-already', self.branches())

    def test_a_failure_is_one_plain_line_with_no_stack_trace(self):
        import housekeeping
        with patch.object(housekeeping, 'tidy_git', side_effect=RuntimeError('boom')):
            line = session_brief.cleanup_line(self.root)
        self.assertEqual(line, 'Cleanup of finished branches and worktrees skipped (RuntimeError); '
                               'run scripts/housekeeping.py --apply git.')
        (self.root / 'temp' / 'retention.json').write_text('{"entries": 5}', encoding='utf-8')
        line = session_brief.cleanup_line(self.root)  # housekeeping stops with SystemExit here.
        self.assertIn("'entries' must be an object", line)
        self.assertNotIn('\n', line)
        self.assertNotIn('Traceback', line)

    def test_a_cleanup_that_runs_out_of_time_is_left_behind(self):
        import housekeeping
        release = threading.Event()
        self.addCleanup(release.set)
        with patch.object(housekeeping, 'tidy_git', lambda root, stop: release.wait(30)), \
                patch.object(session_brief, 'CLEANUP_TIMEOUT', 0.05):
            line = session_brief.cleanup_line(self.root)
        self.assertEqual(line, 'Cleanup of finished branches and worktrees did not finish in 0.05 seconds and was '
                               'stopped; run scripts/housekeeping.py --apply git.')

    def test_a_cleanup_that_runs_out_of_time_removes_nothing_afterwards(self):
        import housekeeping
        kept = self.worktree('wt-done', 'feat/done', age_days=30)
        self.git('branch', 'merged-already')
        release, applied = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        classify, apply = housekeeping.classify_git, housekeeping.apply

        def slow_classify(*args, **kwargs):  # Still sorting when the time runs out.
            release.wait(30)
            return classify(*args, **kwargs)

        def watched_apply(*args, **kwargs):
            try:
                return apply(*args, **kwargs)
            finally:
                applied.set()

        with patch.object(housekeeping, 'classify_git', slow_classify), \
                patch.object(housekeeping, 'apply', watched_apply), \
                patch.object(session_brief, 'CLEANUP_TIMEOUT', 0.05):
            line = session_brief.cleanup_line(self.root)
            release.set()
            self.assertTrue(applied.wait(30))
        self.assertIn('did not finish', line)
        self.assertIn('merged-already', self.branches())
        self.assertTrue(kept.is_dir())

    def test_outside_git_there_is_nothing_to_clean(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertIsNone(session_brief.cleanup_line(directory))


if __name__ == '__main__':
    unittest.main(failfast=True)
