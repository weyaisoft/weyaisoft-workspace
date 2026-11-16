from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import push_checks
from git_test_support import isolate_git_environment
from validate_planning import RecordError

HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
REAL_RUN = subprocess.run


class TypeCheckTests(unittest.TestCase):
    """A temporary repository with app/ committed. Git runs for real; the type check's npx never does."""

    def setUp(self):
        isolate_git_environment(self)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.write('app/src/x.ts', 'export const x = 1\n')
        self.git('init', '-q', '-b', 'main')
        self.git('config', 'user.email', 'test@example.invalid')
        self.git('config', 'user.name', 'test')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'Start')
        self.checks_run = []
        self.enterContext(mock.patch.object(push_checks.subprocess, 'run', self.fake_run))
        self.enterContext(mock.patch.object(push_checks, 'program', lambda root, name: name))

    def fake_run(self, command, *args, **kwargs):
        if command[0] == 'git':
            return REAL_RUN(command, *args, **kwargs)
        self.checks_run.append(list(command))
        return mock.Mock(returncode=0, stdout='', stderr='')

    def git(self, *args):
        REAL_RUN(['git', *args], cwd=self.root, check=True, capture_output=True, creationflags=HIDDEN)

    def write(self, path, text):
        (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        (self.root / path).write_text(text, encoding='utf-8')

    def install(self, *tools):
        # node_modules is ignored in the real repo; here it is kept out of Git's view through info/exclude.
        (self.root / '.git' / 'info' / 'exclude').write_text('node_modules/\n', encoding='utf-8')
        for tool in tools:
            self.write(f'app/node_modules/.bin/{tool}', '')

    def test_missing_node_modules_is_refused_without_running_npx(self):
        # Without app/node_modules, npx used to fetch and run the unrelated `tsc` package from the registry.
        self.assertIn('--no-install', push_checks.CHECKS[0][2])
        with self.assertRaisesRegex(RecordError, r'app/node_modules is missing. Run npm ci'):
            push_checks.check_changes(self.root, {'app/src/x.ts'})
        self.assertEqual(self.checks_run, [])

    def test_node_modules_without_tsc_is_refused_without_running_npx(self):
        # npx --no-install ran a cached copy of the unrelated `tsc` package when node_modules had no tsc (#822).
        self.install('vite')
        with self.assertRaisesRegex(RecordError, r'app/node_modules/\.bin/tsc is missing. Run npm ci'):
            push_checks.check_changes(self.root, {'app/src/x.ts'})
        self.assertEqual(self.checks_run, [])

    def test_the_type_check_runs_on_a_clean_tree_with_tsc_installed(self):
        for tool in ('tsc', 'tsc.cmd'):
            with self.subTest(tool=tool):
                self.install(tool)
                self.assertEqual(push_checks.check_changes(self.root, {'app/src/x.ts'}), [push_checks.CHECKS[0][1]])
                self.assertEqual(self.checks_run.pop(), ['npx', '--no-install', 'tsc', '-b'])
                (self.root / 'app/node_modules/.bin' / tool).unlink()

    def test_uncommitted_changes_under_the_checked_path_refuse_the_push(self):
        # The check reads the working tree: an uncommitted edit would be checked instead of the pushed commit (#821).
        self.install('tsc')
        for path, text in (('app/src/x.ts', 'export const x = 2\n'), ('app/src/new.ts', 'export const y = 1\n')):
            with self.subTest(path=path):
                self.write(path, text)
                with self.assertRaisesRegex(RecordError, r'app/ has uncommitted changes(.|\n)*' + Path(path).name):
                    push_checks.check_changes(self.root, {'app/src/x.ts'})
                self.assertEqual(self.checks_run, [])
                self.git('checkout', '--', '.')
                self.git('clean', '-fdq', 'app/src')

    def test_uncommitted_changes_outside_the_checked_path_do_not_block_it(self):
        self.install('tsc')
        self.write('README.md', 'notes\n')
        self.assertEqual(push_checks.check_changes(self.root, {'app/src/x.ts'}), [push_checks.CHECKS[0][1]])


if __name__ == '__main__':
    unittest.main()
