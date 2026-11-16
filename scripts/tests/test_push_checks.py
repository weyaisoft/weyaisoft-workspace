from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import push_checks
from validate_planning import RecordError


class TypeCheckTests(unittest.TestCase):
    def test_missing_node_modules_is_refused_without_running_npx(self):
        # Without app/node_modules, npx used to fetch and run the unrelated `tsc` package from the registry.
        prefix, label, command, where = push_checks.CHECKS[0]
        self.assertIn('--no-install', command)
        with tempfile.TemporaryDirectory() as root, mock.patch.object(push_checks.subprocess, 'run') as run:
            Path(root, where).mkdir()
            with self.assertRaisesRegex(RecordError, r'app/node_modules is missing. Run npm ci'):
                push_checks.check_changes(root, {'app/src/x.ts'})
            run.assert_not_called()


if __name__ == '__main__':
    unittest.main()
