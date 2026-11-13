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
from git_test_support import isolate_git_environment

HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


class GitCase(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.git('init', '-q', '-b', 'main')
        self.git('config', 'user.name', 'Test')
        self.git('config', 'user.email', 'test@example.com')
        (self.root / '.gitignore').write_text('/.fleet/last-session.md\n/.fleet/sessions/\n', encoding='utf-8')

    def git(self, *args):
        return subprocess.run(['git', *args], cwd=self.root, check=True, capture_output=True, text=True,
                              creationflags=HIDDEN).stdout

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

            def communicate(self, timeout=None):
                waits.append(timeout)
                return b'[]', b''

        clock = iter([0.0, 0.0, 6.0])
        with patch.object(session_brief, 'gh_process', Slow),                 patch.object(session_brief.time, 'monotonic', lambda: next(clock)):
            session_brief.github(self.root)
        self.assertEqual(waits, [session_brief.GH_TIMEOUT, session_brief.GH_TIMEOUT - 6.0])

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
                pass

            def communicate(self, timeout=None):
                if timeout is not None:
                    raise subprocess.TimeoutExpired('gh', timeout)
                return b'', b''

            def kill(self):
                pass

        with patch.object(session_brief, 'gh_process', Offline):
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
