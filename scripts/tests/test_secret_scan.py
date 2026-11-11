# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
"""Optional secret scan: classify without exposing suspected values."""
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts'))
import git_hooks


class SecretScanTests(unittest.TestCase):
    def test_secret_assignment_is_refused_without_returning_its_value(self):
        value = 'example-placeholder-' + 'x' * 20
        findings = git_hooks.scan_diff('diff --git a/config.py b/config.py\n+++ b/config.py\n@@ -0,0 +1 @@\n+password = "' + value + '"\n')
        self.assertEqual(findings, [('config.py', 1, 'credential assignment')])
        self.assertNotIn(value, repr(findings))

    def test_explicit_safe_example_is_allowlisted(self):
        findings = git_hooks.scan_diff('diff --git a/config.py b/config.py\n+++ b/config.py\n@@ -0,0 +1 @@\n+password = "example-only-value" # pragma: allowlist secret\n')
        self.assertEqual(findings, [])

    def test_git_read_error_fails_closed(self):
        import subprocess
        from unittest.mock import patch
        with patch.object(git_hooks, 'run', return_value=subprocess.CompletedProcess([], 1, '', 'read failed')):
            self.assertEqual(git_hooks.pre_commit(ROOT), 1)


if __name__ == '__main__':
    unittest.main(failfast=True)
