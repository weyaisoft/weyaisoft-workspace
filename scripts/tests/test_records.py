# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
"""Records brief behaviour using isolated folders; never run project hooks."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import session_brief
from validate_traceability import TraceError


class RecordsBriefTests(unittest.TestCase):
    def test_missing_records_are_explicit(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertIn('memory.yaml not found', session_brief.brief(directory))

    def test_real_yaml_multiline_fields_are_read_without_layout_assumptions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            memory = {'active_tasks':[{'id':'task-one','status':'in_progress','outcome':'Check the records'}], 'open_questions':[]}
            (root / 'memory.yaml').write_text(yaml.safe_dump(memory), encoding='utf-8')
            (root / 'decisions.yaml').write_text('decisions:\n- id: decision-one\n  status: accepted\n  title: >-\n    One durable\n    decision\n- id: old\n  status: superseded\n  title: Old choice\n', encoding='utf-8')
            result = session_brief.brief(root)
            self.assertIn('task-one [in_progress]: Check the records', result)
            self.assertIn('decision-one [accepted]: One durable decision', result)
            self.assertNotIn('Old choice', result)

    def test_malformed_records_are_not_reported_as_empty(self):
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / 'memory.yaml').write_text('active_tasks: {}\nopen_questions: []\n', encoding='utf-8')
            with self.assertRaisesRegex(TraceError, 'must be an array'):
                session_brief.brief(directory)


if __name__ == '__main__':
    unittest.main(failfast=True)
