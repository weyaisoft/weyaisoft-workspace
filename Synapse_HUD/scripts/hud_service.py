"""Start, stop and check the HUD service (ARC-0002, IMP-0004).

  start    launch .venv's pythonw -m synapse_hud.supervisor (the watcher) detached and hidden (DETACHED_PROCESS |
           CREATE_NO_WINDOW), which starts pythonw -m synapse_hud the same way, and wait for the HUD to write
           runtime/service.json, which it does once the tool server's port answers; the window host (every dock its
           own window, never taking focus) starts with it. The watcher starts the HUD again when it stops unexpectedly
           (killed, a crash), as the config record's restart_* values say, and gives up after too many
           (synapse_hud/supervisor.py; each restart is a line in runtime/service.log). A start made while the
           watcher waits to start the HUD again waits for that: restart_wait_s more than its own wait
  stop     set its stop event and wait for the HUD and its watcher to exit; it stays stopped
  status   running or not, with its pid and port (read from runtime/service.json, which the HUD process writes
           itself), and "not watched" when no watcher holds it; while the watcher is waiting to start the HUD again:
           not running, starting again
  logon-on   add the per-user Task Scheduler task "Synapse HUD": pythonw -m synapse_hud.supervisor (the watcher, so a
             HUD that dies is started again) in this folder at the owner's logon, without elevation, no time limit, on
             battery too, one copy (as Synapse_Overlay's overlay_service.py logon-on)
  logon-off  remove that task

Exit 0 when the command did what it says (start and stop also when already so; status when running), 1 otherwise.
The logon task always runs on runtime/. --runtime DIR acts on a copy run on another runtime folder and --port N starts
it on another port (0: any free one; the tests). Without --port the service takes the config record's port (default
8850). --no-windows starts the tool server alone (the tests use it, so no window opens on the owner's PC). Every child
process starts hidden.
Run: .venv/Scripts/python.exe scripts/hud_service.py status
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import tempfile
import time
import warnings
from pathlib import Path
from xml.sax.saxutils import escape

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from synapse_hud import lifecycle, supervisor  # noqa: E402

PYTHONW = lifecycle.ROOT / ".venv" / "Scripts" / "pythonw.exe"
DETACHED_PROCESS, CREATE_NO_WINDOW = 0x00000008, 0x08000000
WAIT_S = 30
TASK = "Synapse HUD"  # The logon task's name in Task Scheduler.
SCHTASKS = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "schtasks.exe"


def service_command(runtime=lifecycle.RUNTIME, port=None, windows=True):
    runtime = Path(runtime).resolve()
    return [str(PYTHONW), "-m", "synapse_hud.supervisor",
            *(["--runtime", str(runtime)] if runtime != lifecycle.RUNTIME else []),
            *(["--port", str(port)] if port is not None else []), *([] if windows else ["--no-windows"])]


def _wait(until, wait_s):
    deadline = time.monotonic() + wait_s
    while not until() and time.monotonic() < deadline:
        time.sleep(0.1)
    return until()


def start(runtime=lifecycle.RUNTIME, wait_s=WAIT_S, out=print, port=None, windows=True,
          values=supervisor.restart_values):
    if lifecycle.running(runtime):
        state = lifecycle.read_state(runtime) or {}
        out(f"already running: pid {state.get('pid', 'unknown')}")
        return 0
    if lifecycle.watched(runtime):  # Its watcher is starting it again: wait for that, rather than start another.
        try:  # The watcher may still be waiting restart_wait_s before it starts it, then it takes as long as a start.
            wait_s += values(runtime)[0]
        except Exception:  # noqa: BLE001 - unreadable: the watcher gives up on it too, and ends.
            pass
        _wait(lambda: lifecycle.read_state(runtime) is not None or not lifecycle.watched(runtime), wait_s)
        return status(runtime, out)
    lifecycle.clear_state(runtime)  # A record left by a copy that died without clearing it.
    proc = subprocess.Popen(service_command(runtime, port, windows), cwd=str(lifecycle.ROOT),
                            creationflags=DETACHED_PROCESS | CREATE_NO_WINDOW,
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    _wait(lambda: lifecycle.read_state(runtime) is not None or proc.poll() is not None, wait_s)
    state, launcher, code = lifecycle.read_state(runtime), proc.pid, proc.poll()
    with warnings.catch_warnings():  # A launcher still running is the detached service itself, not a leak.
        warnings.simplefilter("ignore", ResourceWarning)
        del proc
    if state:
        out(f"started: pid {state['pid']}, port {state.get('port')}")
        return 0
    out(f"did not start (launcher pid {launcher}, exit {code})")
    return 1


def stop(runtime=lifecycle.RUNTIME, wait_s=WAIT_S, out=print):
    if not lifecycle.request_stop(runtime):
        out("not running")
        return 0
    if _wait(lambda: not lifecycle.running(runtime) and not lifecycle.watched(runtime), wait_s):
        out("stopped")
        return 0
    out(f"still running {wait_s} s after the stop event")
    return 1


def status(runtime=lifecycle.RUNTIME, out=print):
    if not lifecycle.running(runtime):
        out("not running, starting again after an unexpected stop" if lifecycle.watched(runtime) else "not running")
        return 1
    state = lifecycle.read_state(runtime) or {}
    watched = "" if lifecycle.watched(runtime) else "; not watched (nothing starts it again if it stops)"
    out(f"running: pid {state.get('pid', 'unknown')}, port {state.get('port')}{watched}")
    return 0


# The logon task -------------------------------------------------------------------------------------------------------
def task_xml(user):
    """The task: a logon trigger for user alone, run as user without elevation, the HUD's watcher in this folder."""
    user, command, folder = escape(user), escape(f'"{PYTHONW}"'), escape(str(lifecycle.ROOT))  # Quoted: spaces.
    return f"""<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Synapse HUD service (scripts/hud_service.py logon-on)</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>{user}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author">
    <UserId>{user}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel>
  </Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec>
    <Command>{command}</Command><Arguments>-m synapse_hud.supervisor</Arguments>
    <WorkingDirectory>{folder}</WorkingDirectory>
  </Exec></Actions>
</Task>
"""


def _schtasks(args, run, out):
    done = run([str(SCHTASKS), *args], capture_output=True, text=True, errors="replace", creationflags=CREATE_NO_WINDOW)
    out((done.stdout or done.stderr or "").strip() or f"schtasks exit {done.returncode}")
    return 0 if done.returncode == 0 else 1


def logon_on(run=subprocess.run, out=print, environ=os.environ):
    user = f"{environ['USERDOMAIN']}\\{environ['USERNAME']}"
    with tempfile.TemporaryDirectory(prefix="hud-task-") as folder:
        path = Path(folder) / "task.xml"
        path.write_text(task_xml(user), encoding="utf-16")  # schtasks reads task XML as UTF-16.
        return _schtasks(["/Create", "/TN", TASK, "/XML", str(path), "/F"], run, out)


def logon_off(run=subprocess.run, out=print):
    return _schtasks(["/Delete", "/TN", TASK, "/F"], run, out)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Start, stop and check the HUD service; run it at logon.")
    parser.add_argument("command", choices=["start", "stop", "status", "logon-on", "logon-off"])
    parser.add_argument("--runtime", type=Path, default=lifecycle.RUNTIME, help="the runtime folder (default runtime/)")
    parser.add_argument("--port", type=int, default=None, help="start on this port (default: the config record's)")
    parser.add_argument("--no-windows", action="store_true", help="start the tool server without the window host")
    args = parser.parse_args(argv)
    if args.command in ("logon-on", "logon-off"):
        if Path(args.runtime).resolve() != lifecycle.RUNTIME or args.port is not None or args.no_windows:
            parser.error("the logon task always runs the HUD on runtime/, its own port and its windows")
        return logon_on() if args.command == "logon-on" else logon_off()
    try:
        if args.command == "start":
            return start(args.runtime, port=args.port, windows=not args.no_windows)
        return {"stop": stop, "status": status}[args.command](args.runtime)
    except PermissionError as e:
        print(e)
        return 1


if __name__ == "__main__":
    sys.exit(main())
