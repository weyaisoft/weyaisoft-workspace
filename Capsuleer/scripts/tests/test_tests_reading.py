from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import tests_reading

ROOT = Path(__file__).resolve().parents[2]
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)

FIXTURE = {
    'app/data.json': '{}',
    'app/other.json': '{}',
    'app/src/forms.tsx': 'export const iconNames = []',
    'app/src/helper.ts': "import { readFile } from 'node:fs/promises'\nexport const load = () => readFile('data.json', 'utf8')\n",
    'app/src/unrelated.ts': "// reads nothing; data.json is only named in this comment\nexport const x = 1\n",
    'app/reads-by-name.test.mjs': "import { readFile } from 'node:fs/promises'\nawait readFile('data.json', 'utf8')\n",
    'app/imports-json.test.ts': "import data from '../data.json'\n",
    'app/via-helper.test.ts': "import { load } from './src/helper'\n",
    'app/comment-only.test.ts': "// data.json is described here\nimport { x } from './src/unrelated'\n",
    'app/imports-source.test.tsx': "import { iconNames } from './src/forms'\n",
    'app/fetches.test.mjs': "await fetch('http://localhost/other.json')\n",
    'app/globs.test.ts': "const all = import.meta.glob(['../packages/cas/frame/*.json'])\n",
    'packages/cas/frame/page.json': '{}',
    'packages/cas/frame/bar.json': '{}',
    'app/cas-image.json': '{}',
    'app/reads-image.test.mjs': "await readFile('cas-image.json')\n",
    'app/reads-folder.test.mjs': "const dir = 'packages/cas/frame'\n",
    'capsuleer-schemas/examples/valid/x.json': '{}',
    'crates/a/tests/reads.rs': 'let t = include_str!("../../../capsuleer-schemas/examples/valid/x.json");\n',
    'crates/a/tests/other.rs': 'fn main() {}\n',
    'crates/a/src/lib.rs': '#[cfg(test)]\nmod tests { fn t() { read("examples/valid") } }\n',
    'scripts/tests/test_reads.py': "open('app/data.json')\n",
    'node_modules/pkg/data.test.js': "readFile('data.json')\n",
}


class FixtureTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory(prefix='capsuleer-tests-reading-')
        self.addCleanup(self.dir.cleanup)
        self.root = Path(self.dir.name)
        for path, text in FIXTURE.items():
            file = self.root / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(text, encoding='utf-8')

    def found(self, *paths):
        return sorted(tests_reading.tests_reading(self.root, list(paths)))

    def test_a_data_file_is_read_by_name_import_and_helper(self):
        self.assertEqual(self.found('app/data.json'), [
            'app/imports-json.test.ts', 'app/reads-by-name.test.mjs', 'app/via-helper.test.ts',
            'scripts/tests/test_reads.py'])

    def test_a_comment_that_names_the_file_is_not_a_read_and_other_files_are_not_listed(self):
        found = self.found('app/data.json')
        self.assertNotIn('app/comment-only.test.ts', found)
        self.assertNotIn('app/fetches.test.mjs', found)
        self.assertEqual(self.found('app/other.json'), ['app/fetches.test.mjs'])

    def test_a_fixture_in_a_build_folder_is_not_searched(self):
        self.assertNotIn('node_modules/pkg/data.test.js', self.found('app/data.json'))

    def test_a_source_file_is_read_by_the_tests_that_import_it(self):
        self.assertEqual(self.found('app/src/forms.tsx'), ['app/imports-source.test.tsx'])

    def test_a_folder_and_a_glob_that_hold_the_file_list_the_tests_that_name_them(self):
        found = self.found('packages/cas/frame/page.json')
        self.assertIn('app/reads-folder.test.mjs', found)
        self.assertIn('app/globs.test.ts', found)

    def test_a_frame_file_is_read_by_the_tests_that_read_the_image_it_is_built_into(self):
        how = tests_reading.tests_reading(self.root, ['packages/cas/frame/bar.json'])
        self.assertIn('built into app/cas-image.json', how['app/reads-image.test.mjs']['packages/cas/frame/bar.json'])

    def test_rust_tests_read_through_include_str_and_a_folder_and_inline_tests_count(self):
        found = self.found('capsuleer-schemas/examples/valid/x.json')
        self.assertEqual(found, ['crates/a/src/lib.rs', 'crates/a/tests/reads.rs'])

    def test_a_changed_test_lists_itself_and_a_path_nothing_reads_lists_nothing(self):
        self.assertEqual(self.found('app/reads-by-name.test.mjs'), ['app/reads-by-name.test.mjs'])
        self.assertEqual(self.found('app/never-read.json'), [])


class ShippedRepositoryTests(unittest.TestCase):
    """Files whose tests PR 814 had to find by hand: the tool lists them."""

    def found(self, *paths):
        return set(tests_reading.tests_reading(ROOT, list(paths)))

    def test_the_cas_image_lists_its_browser_and_unit_readers(self):
        found = self.found('app/cas-image.json')
        self.assertLessEqual({'app/about-browser.test.mjs', 'app/capsule-machines.test.mjs', 'app/src/App.test.tsx',
                              'app/fold-store-browser.test.mjs'}, found)
        self.assertGreater(len(found), 100)

    def test_a_frame_file_lists_the_tests_that_read_the_frame_folder_and_the_image(self):
        found = self.found('packages/cas/frame/bar.bottom.command.json')
        self.assertLessEqual({'app/convex/store.test.ts', 'app/src/layouts.test.tsx', 'app/command-browser.test.mjs',
                              'app/src/fold-store.test.tsx', 'app/src/spatial.test.ts',
                              'app/try-theme-browser.test.mjs', 'scripts/tests/test_dev_store.py'}, found)

    def test_the_icon_list_is_read_by_the_tests_that_import_it(self):
        found = self.found('app/src/forms.tsx')
        self.assertLessEqual({'app/src/forms.test.tsx', 'app/src/forms-browser.test.mjs'}, found)
        # Source files are read through direct imports only, so the 90 tests that reach it through App.tsx are not listed.
        self.assertLess(len(found), 10)

    def test_a_schema_example_lists_its_rust_and_node_readers(self):
        found = self.found('capsuleer-schemas/examples/valid/dock-tabs.json')
        self.assertLessEqual({'capsuleer-schemas/frame-examples.test.mjs',
                              'crates/capsule-compiler/tests/app_image.rs'}, found)


class CommandLineTests(unittest.TestCase):
    def run_tool(self, *args):
        return subprocess.run([sys.executable, '-B', str(ROOT / 'scripts' / 'tests_reading.py'), *args],
                              capture_output=True, text=True, encoding='utf-8', creationflags=HIDDEN, cwd=ROOT)

    def test_it_prints_one_test_per_line_and_why_on_request(self):
        plain = self.run_tool('app/src/forms.tsx')
        lines = plain.stdout.splitlines()
        self.assertLessEqual({'app/src/forms-browser.test.mjs', 'app/src/forms.test.tsx'}, set(lines))
        self.assertEqual(lines, sorted(lines))
        why = self.run_tool('--why', 'app/src/forms.tsx')
        self.assertIn('app/src/forms.test.tsx\n    app/src/forms.tsx: imports', why.stdout)

    def test_a_path_no_test_reads_says_so_and_succeeds(self):
        done = self.run_tool('nothing-reads-' + 'this.json')  # joined, so this file does not name it
        self.assertEqual((done.returncode, done.stdout), (0, ''))
        self.assertIn('No test file reads', done.stderr)


class SinceTests(unittest.TestCase):
    """A temporary repository whose main moves on after the branch leaves it."""

    def setUp(self):
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from git_test_support import isolate_git_environment
        isolate_git_environment(self)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.git('init', '-q', '-b', 'main')
        self.git('config', 'user.email', 'test@example.invalid')
        self.git('config', 'user.name', 'test')
        self.commit('start.txt')
        self.git('switch', '-q', '-c', 'feature')
        self.commit('branch.txt')
        self.git('switch', '-q', 'main')
        self.commit('main-only.txt')
        self.git('switch', '-q', 'feature')
        (self.root / 'untracked.txt').write_text('x', encoding='utf-8')

    def git(self, *args):
        subprocess.run(['git', *args], cwd=self.root, check=True, capture_output=True, creationflags=HIDDEN)

    def commit(self, name):
        (self.root / name).write_text(name, encoding='utf-8')
        self.git('add', name)
        self.git('commit', '-q', '-m', name)

    def test_since_lists_only_what_the_branch_changes_from_where_it_left(self):
        # Diffing against main itself listed main-only.txt too, once main had moved on (#820).
        self.assertEqual(tests_reading.changed_since(self.root, 'main'), ['branch.txt', 'untracked.txt'])


if __name__ == '__main__':
    unittest.main()
