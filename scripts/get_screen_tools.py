"""Fetch the pinned tools the screens use into runtime/tools: Google's platform-tools (adb, for finding and driving the
phones, tablets and TVs) and Genymobile's scrcpy-server (for their cameras), as Synapse_Overlay's
get_platform_tools.py and get_scrcpy_server.py do.

  python scripts/get_screen_tools.py                  fetch what runtime/tools lacks
  python scripts/get_screen_tools.py --force          fetch both again, replacing what is there
  python scripts/get_screen_tools.py --runtime DIR    another runtime folder (a test's or a VM's)

Each download is refused unless it is exactly the version, size and SHA-256 pinned in synapse_hud/core/screens/adb.py
and synapse_hud/core/cameras/phone.py (Synapse_Overlay's pins); nothing is run. The running service picks adb up within
a minute. The screens service never downloads by itself.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from synapse_hud.core.cameras.phone import SCRCPY, fetch_scrcpy_server  # noqa: E402
from synapse_hud.core.cameras.readers import ReaderError  # noqa: E402
from synapse_hud.core.screens.adb import PLATFORM_TOOLS, AdbError, adb_exe, fetch_platform_tools  # noqa: E402

RUNTIME = Path(__file__).resolve().parents[1] / "runtime"


def main(argv=None, out=print):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--runtime", type=Path, default=RUNTIME, help="the runtime folder (default runtime/)")
    parser.add_argument("--force", action="store_true", help="fetch again even if they are there")
    args = parser.parse_args(argv)
    tools = args.runtime / "tools"
    try:
        if args.force or not adb_exe(tools).is_file():
            out(f"platform-tools {PLATFORM_TOOLS['version']}: {fetch_platform_tools(tools)}")
        else:
            out(f"platform-tools: already at {adb_exe(tools)}")
        jar = tools / SCRCPY["file"]
        if args.force or not jar.is_file():
            out(f"scrcpy-server {SCRCPY['version']}: {fetch_scrcpy_server(tools)}")
        else:
            out(f"scrcpy-server: already at {jar}")
    except (AdbError, ReaderError, OSError) as e:
        out(f"not fetched: {e}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
