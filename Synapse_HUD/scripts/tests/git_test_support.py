"""Keep temporary test repositories independent of an enclosing Git hook's environment."""
import os
from unittest.mock import patch

import git_hooks


def isolate_git_environment(case):
    # Covers both fixture git commands and in-process scripts that invoke Git themselves.
    case.enterContext(patch.dict(os.environ, git_hooks.git_environment(), clear=True))
