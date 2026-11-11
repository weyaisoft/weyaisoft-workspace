# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001 TST-0001
"""Keep temporary test repositories independent of an enclosing Git hook's environment."""
import os
from unittest.mock import patch

import git_hooks


def isolate_git_environment(case):
    # Covers both fixture git commands and in-process scripts that invoke Git themselves.
    case.enterContext(patch.dict(os.environ, git_hooks.git_environment(), clear=True))
