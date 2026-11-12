# trace: BRN-0006 REQ-0006 ARC-0006 IMP-0006 TST-0006
"""Keep temporary test repositories independent of an enclosing Git hook's environment."""
import os
from unittest.mock import patch

import git_hooks


def isolate_git_environment(case):
    # Covers both fixture git commands and in-process scripts that invoke Git themselves.
    case.enterContext(patch.dict(os.environ, git_hooks.git_environment(), clear=True))
