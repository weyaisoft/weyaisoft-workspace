# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from record_io import dump_record, resolve_record
from validate_traceability import TraceError, read_yaml
import session_brief
import merge_trace_map


class RecordFormatTests(unittest.TestCase):
    def test_json_map_merge_keeps_disjoint_entries(self):
        base = {'schema_version': 1, 'files': [{'path': 'base.py', 'reviewed_sha256': None}]}
        ours = {**base, 'files': base['files'] + [{'path': 'ours.py', 'reviewed_sha256': None}]}
        theirs = {**base, 'files': base['files'] + [{'path': 'theirs.py', 'reviewed_sha256': None}]}
        result, conflicts, cleared = merge_trace_map.merge(*(json.dumps(value) for value in (base, ours, theirs)))
        self.assertEqual(conflicts, [])
        self.assertEqual({value['path'] for value in json.loads(result)['files']}, {'base.py', 'ours.py', 'theirs.py'})

    def test_json_map_merge_conflicts_do_not_discard_either_side(self):
        base = {'schema_version': 1, 'files': [{'path': 'file.py', 'reason': 'base'}]}
        ours = {**base, 'files': [{'path': 'file.py', 'reason': 'ours'}]}
        theirs = {**base, 'files': [{'path': 'file.py', 'reason': 'theirs'}]}
        result, conflicts, cleared = merge_trace_map.merge(*(json.dumps(value) for value in (base, ours, theirs)))
        self.assertEqual(conflicts, ['file.py'])
        self.assertIn('"reason": "ours"', result)
        self.assertIn('"reason": "theirs"', result)

    def test_json_is_read_through_the_canonical_record_name(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'memory.json'
            data = {'active_tasks': [], 'open_questions': []}
            path.write_text(json.dumps(data), encoding='utf-8')
            self.assertEqual(read_yaml(path.with_suffix('.yaml')), data)
            self.assertIn('Active tasks: none.', session_brief.brief(path.parent))

    def test_parallel_formats_are_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'memory.yaml'
            path.write_text('{}', encoding='utf-8')
            path.with_suffix('.json').write_text('{}', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'Ambiguous'):
                resolve_record(path)

    def test_json_output_has_no_yaml_trace_header(self):
        data = {'name': 'Unicode \u00a3', 'enabled': True}
        output = dump_record('memory.json', data, '# trace: fixture\n')
        self.assertEqual(json.loads(output), data)
        self.assertFalse(output.startswith('#'))

    def test_yaml_output_retains_the_trace_header(self):
        self.assertTrue(dump_record('memory.yaml', {'name': 'record'}, '# trace: fixture\n').startswith('# trace: fixture\n'))

    def test_json_rejects_yaml_duplicate_keys_and_non_finite_numbers(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'memory.json'
            for invalid in ('name: yaml\n', '{"name":1,"name":2}', '{"number":NaN}', '{"number":1e999}'):
                with self.subTest(invalid=invalid):
                    path.write_text(invalid, encoding='utf-8')
                    with self.assertRaises(TraceError):
                        read_yaml(path)


if __name__ == '__main__':
    unittest.main(failfast=True)
