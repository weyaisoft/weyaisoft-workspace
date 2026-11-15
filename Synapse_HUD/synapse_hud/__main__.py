"""Placeholder entry point (IMP-0004): `pythonw -m synapse_hud` holds the one-copy mutex and idles until stopped.

The later service (port 8850) replaces the idle wait. --runtime DIR runs on another runtime folder (the tests).
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from synapse_hud import lifecycle


def main(argv=None):
    parser = argparse.ArgumentParser(prog="synapse_hud")
    parser.add_argument("--runtime", type=Path, default=lifecycle.RUNTIME)
    args = parser.parse_args(argv)
    claim = lifecycle.Claim.take(args.runtime)
    if claim is None:
        return 0  # One copy per session: a second start finds the mutex held and exits.
    try:
        lifecycle.write_state(args.runtime, state="idle", port=None)
        claim.wait_for_stop()
    finally:
        lifecycle.clear_state(args.runtime)
        claim.release()
    return 0


if __name__ == "__main__":
    sys.exit(main())
