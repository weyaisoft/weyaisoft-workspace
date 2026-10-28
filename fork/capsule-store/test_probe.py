# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0024 REQ-0025 ARC-0014 IMP-0010 TST-0008
"""Host-log parsing checks; these never contact a Fork server."""
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('s4_fork', Path(__file__).with_name('run-fork.py'))
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class LogTests(unittest.TestCase):
    def records(self, accepted=True):
        return [{'message': m} for m in [
            'an unrelated log',
            'S4_BEGIN ' + json.dumps({'name': 'change-ten', 'linear_bytes': 65536}),
            'Timing span "s4/read": 12.5ms',
            'S4_MEMORY ' + json.dumps({'phase': 'read', 'linear_bytes': 131072}),
            'Timing span "s4/check": 1.5s',
            *(['Timing span "s4/write": 25µs'] if accepted else []),
            'Timing span "s4/total": 1.6s',
            'S4_END ' + json.dumps({'name': 'change-ten', 'accepted': accepted, 'linear_bytes': 196608})]]

    def test_reads_all_blocks_and_duration_units(self):
        row = probe.parse_logs(self.records(), True)
        self.assertEqual(row['peak_linear_memory_bytes'], 196608)
        self.assertEqual(row['phases_seconds']['read'], 0.0125)
        self.assertAlmostEqual(row['phases_seconds']['write'], 0.000025)
        self.assertEqual(row['phases_seconds']['total'], 1.6)

    def test_refusal_has_no_writes_and_uses_last_invocation(self):
        row = probe.parse_logs(self.records() + self.records(False), False)
        self.assertNotIn('write', row['phases_seconds'])

    def test_missing_or_duplicate_spans_and_traps_are_not_successes(self):
        for records in ([], self.records()[:-1], self.records() + [{'message': 'S4_BEGIN {}'}],
                        self.records() + [{'message': 'Timing span "s4/check": 1s'}],
                        [r for r in self.records() if 's4/total' not in r['message']]):
            with self.subTest(records=records), self.assertRaises(ValueError):
                probe.parse_logs(records, True)

    def test_verdict_mismatch_is_refused(self):
        with self.assertRaises(ValueError):
            probe.parse_logs(self.records(False), True)


if __name__ == '__main__':
    unittest.main()
