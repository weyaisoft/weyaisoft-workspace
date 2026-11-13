import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from record_io import dump_record, resolve_record
from validate_planning import RecordError, read_yaml
import session_brief


class RecordFormatTests(unittest.TestCase):
    def test_json_is_read_through_the_canonical_record_name(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'pitfalls.json'
            data = {'schema_version': 1, 'pitfalls': []}
            path.write_text(json.dumps(data), encoding='utf-8')
            self.assertEqual(read_yaml(path.with_suffix('.yaml')), data)
            self.assertIn('pitfalls.json (0)', session_brief.brief(path.parent))

    def test_parallel_formats_are_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'pitfalls.yaml'
            path.write_text('{}', encoding='utf-8')
            path.with_suffix('.json').write_text('{}', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'Ambiguous'):
                resolve_record(path)

    def test_json_output_has_no_yaml_comment_header(self):
        data = {'name': 'Unicode \u00a3', 'enabled': True}
        output = dump_record('pitfalls.json', data, '# Pitfalls\n')
        self.assertEqual(json.loads(output), data)
        self.assertFalse(output.startswith('#'))

    def test_yaml_output_retains_the_comment_header(self):
        self.assertTrue(dump_record('pitfalls.yaml', {'name': 'record'}, '# Pitfalls\n').startswith('# Pitfalls\n'))

    def test_json_rejects_yaml_duplicate_keys_and_non_finite_numbers(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'pitfalls.json'
            for invalid in ('name: yaml\n', '{"name":1,"name":2}', '{"number":NaN}', '{"number":1e999}'):
                with self.subTest(invalid=invalid):
                    path.write_text(invalid, encoding='utf-8')
                    with self.assertRaises(RecordError):
                        read_yaml(path)


if __name__ == '__main__':
    unittest.main(failfast=True)
