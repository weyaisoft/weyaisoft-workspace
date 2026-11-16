"""The records command (scripts/records.py), run against copies of the kit's starter records in isolated Git repositories."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import records
import validate_planning
import validate_records
from git_test_support import isolate_git_environment

# The kit's starter records, kept beside these tests so they run the same in any project: one whose own records
# have grown, and one set up with --json, whose records are JSON files.
FIXTURES = Path(__file__).resolve().parent / 'fixtures' / 'records'
KIT_RECORDS = ['PRD/brainstorm.yaml', 'PRD/prd.yaml', 'PRD/architecture.yaml', 'PRD/implementation.yaml',
               'PRD/adoption.yaml', 'decisions.yaml', 'pitfalls.yaml']


class RecordsCase(unittest.TestCase):
    def setUp(self):
        isolate_git_environment(self)
        (ROOT / 'temp').mkdir(exist_ok=True)
        work = tempfile.TemporaryDirectory(prefix='records-tests-', dir=ROOT / 'temp')
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        for name in KIT_RECORDS:
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(FIXTURES / name, self.root / name)
        shutil.copytree(ROOT / 'templates/schemas', self.root / 'templates/schemas')
        subprocess.run(['git', 'init', '-q', '-b', 'main', str(self.root)], check=True, capture_output=True,
                       creationflags=validate_planning.HIDDEN)

    def run_records(self, *argv):
        """(exit code, stdout, stderr) of one records command."""
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = records.main(['--root', str(self.root), *argv])
        return code, out.getvalue(), err.getvalue()

    def ok(self, *argv):
        code, out, err = self.run_records(*argv)
        self.assertEqual(code, 0, err)
        return out

    def load(self, name):
        return validate_planning.read_yaml(self.root / name)

    def item(self, identity):
        return next(item for name in KIT_RECORDS[:4] for item in self.load(name)['items'] if item['id'] == identity)

    def valid(self):
        validate_records.validate(self.root)


class PlanningCommandTests(RecordsCase):
    def test_add_takes_the_next_number_and_keeps_revision_history_and_origins(self):
        out = self.ok('add', 'REQ', '--kind', 'requirement', '--title', 'Export CSV', '--description',
                      'People can export items.', '--link', 'BRN-0002', 'derives_from', 'Follows the rule.',
                      '--why', 'Owner asked for exports.')
        self.assertIn('Added REQ-0002', out)
        added = self.item('REQ-0002')
        self.assertEqual((added['revision'], added['history'], added['origin_ids'], added['status']),
                         (1, [{'revision': 1, 'summary': 'Owner asked for exports.'}], ['BRN-0002'], 'draft'))
        self.assertEqual(added['links'][0]['reviewed_revision'], 1)
        self.assertEqual(self.load('PRD/prd.yaml')['revision'], 2)
        self.valid()

    def test_set_makes_a_new_revision_with_its_reason(self):
        self.ok('set', 'REQ-0001', '--append', 'Exports are CSV.', '--why', 'Clarified exports.')
        changed = self.item('REQ-0001')
        self.assertTrue(changed['description'].endswith('Exports are CSV.'))
        self.assertEqual((changed['revision'], changed['history'][-1]),
                         (2, {'revision': 2, 'summary': 'Clarified exports.'}))
        self.valid()

    def test_a_reason_left_as_the_hooks_placeholder_is_refused(self):
        before = (self.root / 'PRD/prd.yaml').read_bytes()
        code, _, err = self.run_records('set', 'REQ-0001', '--append', 'Exports are CSV.', '--why', '<why>')
        self.assertEqual(code, 1)
        self.assertIn('placeholder <why>', err)
        self.assertEqual((self.root / 'PRD/prd.yaml').read_bytes(), before)

    def test_a_link_note_left_as_the_hooks_placeholder_is_refused(self):
        before = (self.root / 'PRD/prd.yaml').read_bytes()
        code, _, err = self.run_records('add', 'REQ-0002', '--kind', 'requirement', '--title', 'T', '--description',
                                        'D', '--link', 'BRN-0002', 'derives_from', '<note>', '--why', 'Owner asked.')
        self.assertEqual(code, 1)
        self.assertIn('placeholder <note>', err)
        self.assertEqual((self.root / 'PRD/prd.yaml').read_bytes(), before)

    def test_any_value_left_as_the_hooks_placeholder_is_refused(self):
        before = (self.root / 'PRD/prd.yaml').read_bytes()
        code, _, err = self.run_records('evidence', 'REQ-0001', '--path', 'PRD/prd.yaml', '--check', '<check>',
                                        '--why', 'Checked it.')
        self.assertEqual(code, 1)
        self.assertIn('placeholder <check>', err)
        self.assertEqual((self.root / 'PRD/prd.yaml').read_bytes(), before)

    def test_replace_needs_the_text_exactly_once(self):
        code, _, err = self.run_records('set', 'REQ-0001', '--replace', 'no such text', 'x', '--why', 'Edit.')
        self.assertEqual(code, 1)
        self.assertIn('0 times, not once', err)

    def test_a_new_link_carries_origins_downstream_with_revisions(self):
        self.ok('add', 'BRN', '--kind', 'idea', '--title', 'Exports', '--description', 'An export idea.',
                '--why', 'Owner idea.')
        self.ok('link', 'REQ-0001', 'BRN-0003', 'derives_from', '--note', 'Takes the idea.', '--why', 'Follows BRN-0003.')
        for identity in ('REQ-0001', 'ARC-0001', 'IMP-0001', 'TST-0001'):
            item = self.item(identity)
            self.assertIn('BRN-0003', item['origin_ids'], identity)
            self.assertEqual(item['revision'], 2, identity)
        self.assertEqual(self.item('ARC-0001')['history'][-1]['summary'], 'Origins follow the links: Follows BRN-0003.')
        self.valid()

    def test_review_refreshes_links_without_a_new_revision(self):
        self.ok('set', 'REQ-0001', '--title', 'Planning traceability', '--why', 'Renamed.')
        out = self.ok('review', 'ARC-0001', '--note', 'Rename only; no change needed.')
        self.assertIn('REQ-0001', out)
        link = next(link for link in self.item('ARC-0001')['links'] if link['id'] == 'REQ-0001')
        self.assertEqual((link['reviewed_revision'], link['review_note']), (2, 'Rename only; no change needed.'))
        self.assertEqual(self.item('ARC-0001')['revision'], 1)
        self.valid()

    def test_an_invalid_change_is_refused_and_nothing_is_written(self):
        before = {name: (self.root / name).read_bytes() for name in KIT_RECORDS}
        code, out, err = self.run_records('set', 'REQ-0001', '--status', 'verified', '--why', 'Claim it.')
        self.assertEqual((code, out), (1, ''))
        self.assertEqual(err.strip(), 'Refused, nothing written: REQ-0001: verified item needs evidence')
        code, _, err = self.run_records('set', 'ARC-0001', '--kind', 'task', '--why', 'Wrong stage kind.')
        self.assertEqual(code, 1)
        self.assertIn("'task' is not one of", err)
        self.assertEqual({name: (self.root / name).read_bytes() for name in KIT_RECORDS}, before)

    def test_evidence_lets_an_item_be_verified(self):
        (self.root / 'evidence').mkdir()
        (self.root / 'evidence/run.txt').write_text('passed\n', encoding='utf-8')
        self.ok('evidence', 'TST-0001', '--path', 'evidence/run.txt', '--check', 'unit tests passed', '--why', 'Ran it.')
        self.ok('set', 'TST-0001', '--status', 'verified', '--why', 'Verified by the run.')
        self.assertEqual(self.item('TST-0001')['revision'], 3)
        self.valid()

    def test_mockup_and_source_commands(self):
        (self.root / 'PRD/mockups').mkdir()
        (self.root / 'PRD/mockups/REQ-0001.html').write_text('<!doctype html>\n', encoding='utf-8')
        self.ok('mockup', 'REQ-0001', '--state', 'approved', '--date', '2026-11-15', '--why', 'Owner approved it.')
        self.assertEqual(self.item('REQ-0001')['mockup'],
                         {'path': 'PRD/mockups/REQ-0001.html', 'approval': {'state': 'approved', 'date': '2026-11-15'}})
        self.ok('add', 'BRN', '--kind', 'research_finding', '--title', 'Finding', '--description', 'A finding.',
                '--source', 'https://example.org', '2026-11-14', '--why', 'Researched.')
        self.ok('source', 'BRN-0003', '--ref', 'docs/notes.md', '--checked', '2026-11-15', '--why', 'Second source.')
        self.assertEqual(len(self.item('BRN-0003')['sources']), 2)
        self.valid()

    def test_unlink_and_document_commands(self):
        self.ok('link', 'REQ-0001', 'BRN-0002', 'derives_from', '--note', 'Rule applies.', '--why', 'Linked rule.')
        self.ok('unlink', 'REQ-0001', 'BRN-0002', '--why', 'Rule link not needed.')
        self.assertEqual([link['id'] for link in self.item('REQ-0001')['links']], ['BRN-0001'])
        self.ok('document', 'prd', '--status', 'accepted')
        self.assertEqual(self.load('PRD/prd.yaml')['status'], 'accepted')
        self.valid()


class OtherRecordTests(RecordsCase):
    def test_decisions_pitfalls_and_adoption_change_through_the_command(self):
        self.ok('decision', '--text', 'Use CSV.', '--why', 'Simple.', '--file', 'src/export.py', '--date', '2026-11-15')
        self.ok('pitfall', '--text', 'Excel opens CSV as ANSI.', '--fix', 'Write a BOM.', '--file', 'src/export.py')
        self.ok('put', 'adoption', 'baseline', 'abc123')
        self.ok('append', 'adoption', 'checks', json.dumps({'name': 'records', 'command': 'validate_records.py',
                                                            'result': 'pass', 'evidence': 'Passed.'}))
        self.ok('remove', 'adoption', 'checks.0')
        self.assertEqual(self.load('decisions.yaml')['decisions'],
                         [{'date': '2026-11-15', 'text': 'Use CSV.', 'why': 'Simple.', 'files': ['src/export.py']}])
        self.assertEqual(len(self.load('pitfalls.yaml')['pitfalls']), 1)
        self.assertEqual((self.load('PRD/adoption.yaml')['baseline'], self.load('PRD/adoption.yaml')['checks']),
                         ('abc123', []))
        self.valid()

    def test_put_refuses_planning_records_and_invalid_values(self):
        code, _, err = self.run_records('put', 'prd', 'title', 'X')
        self.assertEqual(code, 1)
        self.assertIn('planning document', err)
        code, _, err = self.run_records('put', 'adoption', 'status', 'finished')
        self.assertEqual(code, 1)
        self.assertIn("PRD/adoption.yaml:status: 'finished' is not one of", err)


class FormatTests(RecordsCase):
    def test_json_records_keep_crlf_and_yaml_records_keep_their_comment_header(self):
        path = self.root / 'PRD/prd.yaml'
        data = yaml.safe_load(path.read_text(encoding='utf-8'))
        path.unlink()
        (self.root / 'PRD/prd.json').write_bytes(json.dumps(data, indent=2).replace('\n', '\r\n').encode() + b'\r\n')
        self.ok('set', 'REQ-0001', '--append', 'More.', '--why', 'More detail.')
        raw = (self.root / 'PRD/prd.json').read_bytes()
        self.assertNotIn(b'\n', raw.replace(b'\r\n', b''))
        self.assertEqual(json.loads(raw)['items'][0]['revision'], 2)
        header = (self.root / 'decisions.yaml').read_text(encoding='utf-8').split('schema_version')[0]
        self.ok('decision', '--text', 'Keep it.', '--why', 'Because.', '--file', 'README.md')
        self.assertTrue((self.root / 'decisions.yaml').read_text(encoding='utf-8').startswith(header))
        self.assertTrue(header.startswith('# Decisions'))
        self.valid()

    def test_records_that_already_fail_still_take_a_change_but_not_a_new_schema_error(self):
        doc = self.load('PRD/architecture.yaml')
        doc['items'][0]['links'] = []  # Breaks the graph: an architecture item must implement a requirement.
        (self.root / 'PRD/architecture.yaml').write_text(yaml.safe_dump(doc, sort_keys=False), encoding='utf-8')
        out = self.ok('decision', '--text', 'Still allowed.', '--why', 'Unrelated.', '--file', 'README.md')
        self.assertIn('already failed before this change', out)
        code, _, err = self.run_records('put', 'adoption', 'status', 'finished')
        self.assertEqual(code, 1)
        self.assertIn("'finished' is not one of", err)


class RecordListTests(unittest.TestCase):
    def test_the_schemas_list_exactly_the_files_the_validators_check(self):
        listed = records.record_files(ROOT)
        expected = {path.rsplit('.', 1)[0]: 'planning.schema.json' for path in validate_planning.DOCUMENTS}
        expected.update({path.rsplit('.', 1)[0]: schema + '.schema.json'
                         for path, schema in validate_records.RECORDS.items()})
        self.assertEqual(listed, expected)


if __name__ == '__main__':
    unittest.main()
