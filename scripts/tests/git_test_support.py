"""Keep temporary test repositories independent of an enclosing Git hook's environment, and let their files settle."""
import os
from pathlib import Path
import time
from unittest.mock import patch

import code_map
import git_hooks


def isolate_git_environment(case):
    # Covers both fixture git commands and in-process scripts that invoke Git themselves.
    case.enterContext(patch.dict(os.environ, git_hooks.git_environment(), clear=True))


def wait_until_settled(root):
    """Wait until the code map counts every file under root as settled, so a map built now is saved for reuse.
    os.utime backdates a file's modified time, but outside Windows the code map also counts its change time, which
    nothing can set back: a file written by the test settles only by ageing, as it does in real use."""
    root = Path(root).resolve()
    deadline = time.monotonic() + code_map.SETTLE_NS / 10**9 + 30
    while not code_map.source_key(root, code_map.git_files(root))[1]:
        if time.monotonic() > deadline:
            raise AssertionError('files under ' + str(root) + ' never settled')
        time.sleep(0.1)
