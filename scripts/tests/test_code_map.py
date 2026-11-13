"""Code map generation on throwaway Git repositories under temp/."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import code_map
from git_test_support import isolate_git_environment


class CodeMapTests(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        (ROOT / 'temp').mkdir(exist_ok=True)
        work = tempfile.TemporaryDirectory(prefix='code-map-tests-', dir=ROOT / 'temp')
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        subprocess.run(['git', 'init', '-q', str(self.root)], check=True, creationflags=code_map.HIDDEN)
        files = {
            'README.md': '# Demo\n\nRun `tools/report.py` to print the report.\n',
            '.gitignore': '/.fleet/codemap.md\nscratch/\n',
            'tools/README.md': '# Report tools\n',
            'tools/report.py': ('"""Print the weekly report. Reads the ledger."""\nfrom ledger import total\n\n\n'
                                'def build():\n    return total()\n\n\ndef _hidden():\n    pass\n\n\n'
                                "if __name__ == '__main__':\n    print(build())\n"),
            'tools/ledger.py': '"""Sum ledger rows."""\n\n\ndef total():\n    return 0\n',
            'tools/broken.py': '# Half-written helper\ndef oops(:\n',
            'web/util.js': '// Shared formatting helpers.\nexport function money(v) { return v; }\nexport const ZERO = 0;\n',
            'web/app.js': "#!/usr/bin/env node\nconst { money } = require('./util');\nconsole.log(money(1));\n",
            'skills/demo/SKILL.md': '---\nname: demo\ndescription: Use when a demo is needed. It shows things.\n---\n# Demo\n',
            'scratch/ignored.py': '"""Never mapped."""\n',
        }
        for name, text in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding='utf-8', newline='\n')

    def line(self, text, name):
        return next(line for line in text.splitlines() if line.startswith('- ' + name))

    def test_files_carry_purpose_entry_points_and_callers(self):
        text, count = code_map.render(self.root)
        self.assertEqual(count, 9)  # Ignored files stay out.
        self.assertNotIn('scratch/ignored.py', text)
        self.assertEqual(self.line(text, 'tools/report.py'),
                         '- tools/report.py: Print the weekly report. | entry: script, build | callers: README.md')
        self.assertEqual(self.line(text, 'tools/ledger.py'),
                         '- tools/ledger.py: Sum ledger rows. | entry: total | callers: tools/report.py')
        self.assertEqual(self.line(text, 'web/util.js'),
                         '- web/util.js: Shared formatting helpers. | entry: money, ZERO | callers: web/app.js')
        self.assertIn('- web/app.js | entry: script', text)
        self.assertIn('- tools/broken.py: Half-written helper', text)  # Unparseable Python falls back to comments.
        self.assertIn('- skills/demo/SKILL.md: Use when a demo is needed.', text)
        self.assertIn('## tools/ (4 files): Report tools', text)

    def test_output_is_deterministic_and_rewritten_only_on_change(self):
        path, count, changed = code_map.write(self.root)
        self.assertEqual(path, self.root.resolve() / '.fleet/codemap.md')
        self.assertTrue(changed)
        first = path.read_bytes()
        self.assertEqual(code_map.write(self.root)[2], False)
        self.assertEqual(path.read_bytes(), first)
        (self.root / 'tools/ledger.py').write_text('"""Sum ledger rows by month."""\n', encoding='utf-8')
        self.assertTrue(code_map.write(self.root)[2])
        self.assertIn('Sum ledger rows by month.', path.read_text(encoding='utf-8'))

    def test_the_map_never_lists_itself(self):
        (self.root / '.gitignore').write_text('scratch/\n', encoding='utf-8')
        code_map.write(self.root)
        self.assertNotIn('codemap.md', code_map.render(self.root)[0])

    def test_old_trace_headers_are_not_taken_as_the_purpose(self):
        trace = '// trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001\n' * 40  # Older Fleet projects keep these headers.
        files = {'core/lib.rs': trace + '//! Evaluates app images.\npub fn run() {}\n',
                 'web/view.ts': '// @vitest-environment node\n' + trace + '// Renders the view.\nexport const v = 1;\n',
                 'tools/old.py': '# trace: BRN-0001\n# Old helper script.\nprint(1)\n'}
        for name, text in files.items():
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            (self.root / name).write_text(text, encoding='utf-8', newline='\n')
        text = code_map.render(self.root)[0]
        self.assertEqual(self.line(text, 'core/lib.rs'), '- core/lib.rs: Evaluates app images. | entry: run')
        self.assertEqual(self.line(text, 'web/view.ts'), '- web/view.ts: Renders the view. | entry: v')
        self.assertEqual(self.line(text, 'tools/old.py'), '- tools/old.py: Old helper script.')
        self.assertNotIn('trace:', text)

    def test_python_too_deep_to_parse_is_still_mapped(self):
        (self.root / 'tools/generated.py').write_text('# Generated totals.\nx = 1' + ' + 1' * 100000 + '\n',
                                                     encoding='utf-8', newline='\n')  # ast.parse: RecursionError.
        text = code_map.render(self.root)[0]
        self.assertEqual(self.line(text, 'tools/generated.py'), '- tools/generated.py: Generated totals.')

    def test_links_out_of_the_repository_and_vendored_folders_are_skipped(self):
        outside = Path(tempfile.mkdtemp(prefix='code-map-outside-', dir=ROOT / 'temp'))
        self.addCleanup(shutil.rmtree, outside, ignore_errors=True)
        (outside / 'secret.py').write_text('"""Outside the repository."""\n', encoding='utf-8')
        if os.name == 'nt':
            import _winapi
            _winapi.CreateJunction(str(outside), str(self.root / 'linked'))  # Git for Windows lists files through it.
        else:
            os.symlink(outside, self.root / 'linked', target_is_directory=True)
        for name in ('vendor/lib.py', 'node_modules/pkg/index.js', 'crate/target/build.rs', 'temp/scratch.py'):
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            (self.root / name).write_text('"""Vendored or build output."""\n', encoding='utf-8')
        text, count = code_map.render(self.root)
        self.assertEqual(count, 9)
        for name in ('secret.py', 'Outside the repository', 'vendor/', 'node_modules', 'target/', 'temp/'):
            self.assertNotIn(name, text)

    def test_git_starts_without_a_console_window(self):
        calls = []
        real = subprocess.run

        def spy(*args, **kwargs):
            calls.append(kwargs)
            return real(*args, **kwargs)

        code_map.subprocess.run = spy
        try:
            code_map.git_files(self.root)
        finally:
            code_map.subprocess.run = real
        self.assertEqual(calls[0].get('creationflags'), getattr(subprocess, 'CREATE_NO_WINDOW', 0))


if __name__ == '__main__':
    unittest.main(failfast=True)
