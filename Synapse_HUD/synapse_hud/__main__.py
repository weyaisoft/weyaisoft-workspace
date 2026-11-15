"""Entry point (IMP-0004, IMP-0012): `pythonw -m synapse_hud` holds the one-copy mutex, serves the tool server on the
config record's port and runs until its stop event is set.

--runtime DIR runs on another runtime folder (the tests); --port N serves on another port (0: any free one). The
running record (runtime/service.json) holds the pid and the port once the port answers. A config record that cannot be
read, or a port that cannot be taken, exits 2 with the reason in runtime/service.log.
"""
from __future__ import annotations

import argparse
import sys
import traceback
from pathlib import Path

from synapse_hud import lifecycle


def main(argv=None):
    parser = argparse.ArgumentParser(prog="synapse_hud")
    parser.add_argument("--runtime", type=Path, default=lifecycle.RUNTIME)
    parser.add_argument("--port", type=int, default=None)
    args = parser.parse_args(argv)
    claim = lifecycle.Claim.take(args.runtime)
    if claim is None:
        return 0  # One copy per session: a second start finds the mutex held and exits.
    try:
        from synapse_hud.service import build
        try:
            store, services, server = build(args.runtime, port=args.port)
        except Exception as e:  # noqa: BLE001 - logged by type and reason, then exit 2 (REQ-0051).
            args.runtime.mkdir(parents=True, exist_ok=True)
            with open(args.runtime / "service.log", "a", encoding="utf-8") as log:
                log.write(f"start-up failed: {type(e).__name__}: {str(e)[:2000]}\n")
                traceback.print_exc(limit=0, file=log)
            return 2
        try:
            server.start()
            lifecycle.write_state(args.runtime, state="running", port=server.port)
            claim.wait_for_stop()
        finally:
            server.close()
            services.close()
            store.close()
    finally:
        lifecycle.clear_state(args.runtime)
        claim.release()
    return 0


if __name__ == "__main__":
    sys.exit(main())
