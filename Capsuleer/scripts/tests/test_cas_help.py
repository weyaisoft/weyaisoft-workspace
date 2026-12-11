# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0034 ARC-0015 IMP-0020 TST-0018
"""Check that every CAS frame capsule has localised Help."""
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
FRAME = ROOT / 'packages' / 'cas' / 'frame'
CORE_TEXT = ROOT / 'capsuleer-schemas' / 'catalogue' / 'text.en-GB.json'


class CasHelpTests(unittest.TestCase):
    def test_frame_capsules_have_help(self):
        entries = json.loads((FRAME / 'text.en-GB.json').read_text(encoding='utf-8'))['entries']
        core = json.loads(CORE_TEXT.read_text(encoding='utf-8'))['entries']
        for path in sorted(FRAME.glob('*.json')):
            if path.name == 'text.en-GB.json':
                continue
            with self.subTest(file=path.name):
                capsule = json.loads(path.read_text(encoding='utf-8'))
                key = capsule['text'].get('help_key')
                if capsule['type']['id'] == 'setting_field' and (key or '').startswith('setting.'):
                    # A Platform limits row (REQ-0010) shows its setting's own Help from the core catalogue.
                    self.assertRegex(key or '', r'^setting\.[a-z0-9_.]+\.help$')
                    self.assertIn(key, core)
                    continue
                self.assertEqual(key, capsule['id'] + '.help')
                self.assertIn(key, entries)


if __name__ == '__main__':
    unittest.main()
