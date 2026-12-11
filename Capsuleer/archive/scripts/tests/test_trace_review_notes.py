# trace: BRN-0002 REQ-0002 BRN-0004 REQ-0004 TST-0004
from pathlib import Path
import re
import unittest

import yaml


def repeated_notes(path):
    manifest = yaml.safe_load(path.read_text(encoding="utf-8"))
    pattern = re.compile(r"\b([a-z]+ here\.) \1")
    return [(entry["path"], ref["id"]) for entry in manifest["files"]
            for ref in entry["references"] if pattern.search(ref["review_note"])]


class ReviewNoteTests(unittest.TestCase):
    def test_review_notes_do_not_repeat_their_tail(self):
        path = Path(__file__).resolve().parents[2] / "PRD/traceability.yaml"
        self.assertEqual(repeated_notes(path), [])
