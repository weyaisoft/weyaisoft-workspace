from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import failure_log
from git_test_support import isolate_git_environment
from validate_planning import RecordError

ROOT = Path(__file__).resolve().parents[2]
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
ENTRY = """  - id: FAIL-0002
    date: '2026-11-15'
    kind: compiler_fault
    what_failed: 'capc refused the shown port on a table.'
    concerns: {schema: capsuleer-schemas/schemas/capsule.schema.json}
    status: closed
    fix: 'PR 9: the content-port check leaves the shown port out'
    test: {file: crates/capsule-compiler/src/types.rs, name: the_shown_port_is_no_content_input}
"""


class ShippedLogTests(unittest.TestCase):
    def test_the_shipped_log_matches_its_schema_and_names_files_and_tests_that_exist(self):
        entries = failure_log.check_log(ROOT, failure_log.working_tree(ROOT))
        self.assertGreaterEqual(len(entries), 55)
        self.assertIn('platform_code', {entry['kind'] for entry in entries})

    def test_a_closed_entry_without_its_fix_or_proof_or_with_a_missing_test_is_refused(self):
        text = (ROOT / failure_log.LOG).read_text(encoding='utf-8')
        cases = {
            'no fix': ("    fix: 'PR 717: the refusal", "    fixed_by: 'PR 717: the refusal"),
            'unknown kind': ('    kind: compiler_fault\n', '    kind: renderer_fault\n'),
            'test not declared': ('two_scripts_setting_one_variable_are_refused', 'no_such_test'),
            'file missing': ('crates/capsule-compiler/tests/variable_writers.rs', 'crates/capsule-compiler/tests/gone.rs'),
            'repeated id': ('id: FAIL-0031', 'id: FAIL-0030'),
            'platform code naming no code file': ('code: app/src/frame.tsx}\n    status: closed\n    fix: \'PR 706',
                                                  'schema: app/src/frame.tsx}\n    status: closed\n    fix: \'PR 706'),
            'code file on another class': ("{schema: capsuleer-schemas/schemas/capsule.schema.json}\n    status: closed\n    fix: 'PR 717",
                                           "{code: app/src/frame.tsx}\n    status: closed\n    fix: 'PR 717"),
            'code file missing': ('code: app/src/sizes.ts', 'code: app/src/gone.ts'),
        }
        for name, (old, new) in cases.items():
            with self.subTest(name):
                self.assertIn(old, text)
                broken = text.replace(old, new)
                read = lambda path: broken if path == failure_log.LOG else failure_log.working_tree(ROOT)(path)
                with self.assertRaises(RecordError):
                    failure_log.check_log(ROOT, read)


class PushTests(unittest.TestCase):
    """A temporary repository with the log, its schema and a compiler file, branched from main."""

    def setUp(self):
        isolate_git_environment(self)
        self.repo = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for path in ('templates/schemas/failure-log.schema.json', 'crates/capsule-compiler/src/types.rs',
                     'capsuleer-schemas/schemas/capsule.schema.json'):
            (self.repo / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / path, self.repo / path)
        self.write(failure_log.LOG, 'schema_version: 1\nfailures:\n' + ENTRY.replace('FAIL-0002', 'FAIL-0001'))
        self.git('init', '-q', '-b', 'main')
        self.git('config', 'user.email', 'test@example.invalid')
        self.git('config', 'user.name', 'test')
        self.commit('Start')

    def git(self, *args):
        return subprocess.run(['git', *args], cwd=self.repo, check=True, capture_output=True, text=True,
                              creationflags=HIDDEN).stdout.strip()

    def write(self, path, text):
        (self.repo / path).parent.mkdir(parents=True, exist_ok=True)
        with open(self.repo / path, 'a', encoding='utf-8', newline='\n') as file:
            file.write(text)

    def commit(self, message):
        self.git('add', '-A')
        self.git('commit', '-q', '-m', message)
        return self.git('rev-parse', 'HEAD')

    def push(self, branch, tip):
        failure_log.pre_push(self.repo, [f'refs/heads/{branch} {tip} refs/heads/{branch} {"0" * 40}'])

    def test_a_fix_branch_changing_the_compiler_is_refused_without_a_log_entry_and_pushes_with_one(self):
        self.git('checkout', '-q', '-b', 'fix/shown-port')
        self.write('crates/capsule-compiler/src/types.rs', '\n// the shown port is no content input\n')
        tip = self.commit('Logic can show and hide a table')
        with self.assertRaisesRegex(RecordError, 'branch fix/shown-port .* adds no entry'):
            self.push('fix/shown-port', tip)
        # git push origin HEAD names the local ref HEAD; the branch is the remote ref it lands on.
        with self.assertRaisesRegex(RecordError, 'branch fix/shown-port .* adds no entry'):
            failure_log.pre_push(self.repo, [f'HEAD {tip} refs/heads/fix/shown-port {"0" * 40}'])
        self.write(failure_log.LOG, ENTRY)
        self.push('fix/shown-port', self.commit('Log the shown port fault'))

    def test_a_commit_that_says_it_fixes_an_issue_needs_an_entry_on_any_branch(self):
        self.git('checkout', '-q', '-b', 't3/abc123')
        self.write('capsuleer-schemas/schemas/capsule.schema.json', '\n')
        tip = self.commit('A trigger names its capsules\n\nFixes #584.')
        with self.assertRaisesRegex(RecordError, 'commit .* adds no entry'):
            self.push('t3/abc123', tip)

    def test_a_fix_in_the_code_that_draws_or_runs_capsules_needs_an_entry_too(self):
        paths = ['app/src/frame.tsx', 'app/convex/store.ts', 'crates/capsule-runtime/src/script.rs',
                 'crates/capsule-runtime-wasm/src/lib.rs', 'crates/capsule-store/src/lib.rs',
                 'scripts/agent-tool/tools.ts', 'scripts/dev_store.py']
        for number, path in enumerate(paths):
            with self.subTest(path):
                branch = f'fix/code-{number}'
                self.git('checkout', '-q', '-b', branch, 'main')
                self.write(path, '\n// change\n')
                with self.assertRaisesRegex(RecordError, f'branch {branch} .*{path}.* adds no entry'):
                    self.push(branch, self.commit('Choosing a page records it in the address'))
        self.write(failure_log.LOG, ENTRY.replace('FAIL-0002', 'FAIL-0003').replace(
            'kind: compiler_fault', 'kind: platform_code').replace(
            '{schema: capsuleer-schemas/schemas/capsule.schema.json}', '{code: scripts/dev_store.py}'))
        self.push(branch, self.commit('Log the fault'))

    def test_feature_work_a_fix_outside_the_platform_and_a_declared_non_failure_push(self):
        cases = [
            ('feat/new-setting', 'crates/capsule-compiler/src/types.rs', 'Goal 30: a new setting'),
            ('feat/new-page', 'app/src/frame.tsx', 'Fix the review findings of the new page'),
            ('fix/setup-note', 'README.md', 'Setup names the Node it needs'),
            ('fix/flaky-test', 'app/src/frame.test.tsx', 'Wait for the redraw before the keys'),
            ('fix/store-fixture', 'crates/capsule-store/tests/undo.rs', 'Fix the undo test'),
            ('fix/typo', 'crates/capsule-compiler/src/types.rs', 'Fix a comment\n\nFailure-log: none, a comment typo'),
        ]
        for branch, path, message in cases:
            with self.subTest(branch):
                self.git('checkout', '-q', '-b', branch, 'main')
                self.write(path, '\n// change\n')
                self.push(branch, self.commit(message))

    def test_a_deleted_branch_and_an_invalid_log_entry(self):
        failure_log.pre_push(self.repo, [f'(delete) {"0" * 40} refs/heads/fix/gone {"1" * 40}'])
        self.git('checkout', '-q', '-b', 'fix/bad-entry')
        self.write('crates/capsule-compiler/src/types.rs', '\n')
        self.write(failure_log.LOG, ENTRY.replace('status: closed', 'status: done'))
        with self.assertRaisesRegex(RecordError, 'failures.yaml'):
            self.push('fix/bad-entry', self.commit('Bad entry'))


if __name__ == '__main__':
    unittest.main(failfast=True)
