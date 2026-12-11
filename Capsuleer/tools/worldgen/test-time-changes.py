# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0011 REQ-0012 REQ-0014 REQ-0024 REQ-0025 ARC-0009 ARC-0014 IMP-0010 TST-0007
"""Check the stage-two timing gate with synthetic observations, without running Cargo."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('time_changes', Path(__file__).with_name('time-changes.py'))
timing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(timing)


class WallTargetTests(unittest.TestCase):
    def observations(self, times, size=50000, mode='incremental'):
        return [{'capsules': size, 'mode': mode, 'wall_seconds': seconds} for seconds in times]

    def test_accepts_median_below_target_despite_one_slow_run(self):
        timing.check_wall_target(self.observations([0.49, 0.48, 0.9]))

    def test_rejects_at_or_above_target_before_semantic_runs(self):
        for times in ([0.49, 0.5, 0.51], [0.1, 0.6, 0.7]):
            with self.subTest(times=times), self.assertRaisesRegex(RuntimeError, 'whole incremental check'):
                timing.check_wall_target(self.observations(times))

    def test_waits_for_three_incremental_runs_at_target_size(self):
        for times in ([], [0.9], [0.9, 0.8]):
            with self.subTest(times=times):
                timing.check_wall_target(self.observations(times))
        timing.check_wall_target(self.observations([1.0] * 3, size=10000))
        timing.check_wall_target(self.observations([1.0] * 3, mode='full'))
        timing.check_wall_target(self.observations([1.0] * 3, mode='semantic'))


if __name__ == '__main__':
    unittest.main()
