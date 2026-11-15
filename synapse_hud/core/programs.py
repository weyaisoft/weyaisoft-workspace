"""Starting and closing programs and scripts (ARC-0006, REQ-0007, BRN-0021): the program.start and program.close
capabilities, and System, the one place that talks to Windows about processes and their windows.

A program is named by the full path of an .exe, or by a packaged app's AppUserModelID; a script by the full path of a
.ps1, .bat, .cmd or .py file. Everything starts with no shell and hidden: subprocess with shell=False and
CREATE_NO_WINDOW, so a console program gets no window and a program's own windows are left as they are; a script runs
through PowerShell (-NonInteractive -NoProfile -ExecutionPolicy Bypass -File), cmd /d /c or this Python, in a process
group of its own.

program.start: a program that is open (one of its processes, however started, has a window the owner sees) is brought
to the front instead of started again; one this capability is still running for (starting, or a script) is not
started twice. Otherwise it starts, in the background or brought to the front (input `start`, usually bound to the
dock's `program.start` setting so the dock decides), and the run reports running with the pid, then done with the
exit code when it ends.

program.close: a program's windows are asked to close as their own close button would (WM_CLOSE): it is never
killed, so unsaved work still asks. A script has no window: its process tree is asked to end (taskkill /T), and only
if it is still there after `program.end_wait_s` is it ended (/F). The close warning before it is the menu entry's
confirmation line (REQ-0006), not code.

How long to wait for a started program's first window before bringing it to the front, and for a script to end, are
the `program` setting's front_wait_s and end_wait_s (the behaviour kind declares it), resolved at the element.
"""
from __future__ import annotations

import ctypes
import os
import re
import subprocess
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path

import psutil

from .capabilities import Capability

CREATE_NO_WINDOW = 0x08000000
CREATE_NEW_PROCESS_GROUP = 0x00000200
SCRIPTS = (".ps1", ".bat", ".cmd", ".py")
ARGS_MAX, ARG_CHARS, PATH_CHARS = 50, 1000, 1000
APP_ID = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}_[a-z0-9]{13}![A-Za-z0-9][A-Za-z0-9._-]{0,63}$"
WM_CLOSE, SW_RESTORE, GW_OWNER = 0x0010, 9, 4
GWL_EXSTYLE, WS_EX_TOOLWINDOW, WS_EX_APPWINDOW, DWMWA_CLOAKED = -20, 0x80, 0x40000, 14
FRAME_HOST = "applicationframehost.exe"

PROGRAM = {"type": "string", "minLength": 4, "maxLength": PATH_CHARS}
IDENTITY = {"program": PROGRAM, "app_id": {"type": "string", "pattern": APP_ID}}
START_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {**IDENTITY,
                   "args": {"type": "array", "maxItems": ARGS_MAX,
                            "items": {"type": "string", "maxLength": ARG_CHARS}},
                   "folder": {"type": "string", "minLength": 3, "maxLength": PATH_CHARS},
                   "start": {"enum": ["background", "front"]}},
    "oneOf": [{"required": ["program"]}, {"required": ["app_id"]}],
}
CLOSE_SCHEMA = {"type": "object", "additionalProperties": False, "properties": IDENTITY,
                "oneOf": [{"required": ["program"]}, {"required": ["app_id"]}]}


def problem(inputs):
    """None when the program or script can start as given, else why not (when set and again when run)."""
    if "app_id" in inputs:
        return None
    program, folder = inputs["program"], inputs.get("folder")
    path = Path(program)
    if "\0" in program or not path.is_absolute():
        return f"program {program[:200]} is not a full path"
    if path.suffix.lower() not in (".exe", *SCRIPTS):
        return f"program {program[:200]} is not an .exe or a script ({', '.join(SCRIPTS)})"
    if not path.is_file():
        return f"program {program[:200]} does not exist"
    if any("\0" in a for a in inputs.get("args", [])):
        return "an argument holds a NUL character"
    if folder is not None and ("\0" in folder or not Path(folder).is_absolute() or not Path(folder).is_dir()):
        return f"folder {folder[:200]} is not a folder's full path"
    return None


def is_script(inputs):
    return "program" in inputs and Path(inputs["program"]).suffix.lower() in SCRIPTS


def command(inputs, python=sys.executable):
    """The argument list Windows is given (never through a shell)."""
    program, args = inputs["program"], list(inputs.get("args", []))
    suffix = Path(program).suffix.lower()
    if suffix == ".ps1":
        return ["powershell.exe", "-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", program,
                *args]
    if suffix in (".bat", ".cmd"):
        return ["cmd.exe", "/d", "/c", program, *args]
    if suffix == ".py":
        return [python, program, *args]
    return [program, *args]


def _norm(path):
    return os.path.normcase(os.path.normpath(path))


class System:
    """Processes and their windows on Windows. Tests stand in for the window calls (the boundary), never for the
    capabilities."""

    def popen(self, argv, folder=None, group=False):
        return subprocess.Popen(argv, shell=False, cwd=folder, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                                creationflags=CREATE_NO_WINDOW | (CREATE_NEW_PROCESS_GROUP if group else 0))

    def activate(self, app_id):
        """Start a packaged app (IApplicationActivationManager::ActivateApplication); returns its pid."""
        return _activate(app_id)

    def wait_pid(self, pid):
        """Wait for a process this capability did not start as a child; its exit code, or None when unknown."""
        try:
            return psutil.Process(pid).wait()
        except psutil.Error:
            return None

    def processes(self):
        """[(pid, exe, cmdline)] of the running processes that can be read."""
        out = []
        for p in psutil.process_iter(["pid", "exe", "cmdline"]):
            try:
                out.append((p.info["pid"], p.info["exe"] or "", p.info["cmdline"] or []))
            except psutil.Error:
                pass
        return out

    def family(self, pid):
        try:
            return {pid, *(c.pid for c in psutil.Process(pid).children(recursive=True))}
        except psutil.Error:
            return {pid}

    def windows(self):
        """[(hwnd, pid)] of the windows the owner sees (as the taskbar and Alt+Tab list them), front to back."""
        return _windows()

    def front(self, pids, wait_s):
        """Bring the frontmost window of pids (or a process they started) to the front, waiting up to wait_s for one
        to show; True when it is then in front."""
        end = time.monotonic() + wait_s
        while True:
            family = set().union(*(self.family(p) for p in pids)) if pids else set()
            hwnd = next((h for h, p in self.windows() if p in family), None)
            if hwnd or time.monotonic() >= end:
                break
            time.sleep(0.1)
        return bool(hwnd) and _to_front(hwnd)

    def close_windows(self, pids):
        """WM_CLOSE to each window of pids and what they started; returns how many were asked. Never ends a process."""
        family = set().union(*(self.family(p) for p in pids)) if pids else set()
        user32 = _user32()
        asked = 0
        for hwnd, pid in self.windows():
            if pid in family:
                user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
                asked += 1
        return asked

    def end_tree(self, pid, force):
        """Ask (taskkill /T) or, with force, make (/F) the process tree end; hidden, no shell."""
        argv = ["taskkill.exe", "/PID", str(pid), "/T", *(["/F"] if force else [])]
        return subprocess.run(argv, shell=False, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, creationflags=CREATE_NO_WINDOW).returncode == 0

    def wait_gone(self, pids, wait_s):
        """The pids still running after waiting up to wait_s for them to end."""
        procs = []
        for pid in pids:
            try:
                procs.append(psutil.Process(pid))
            except psutil.Error:
                pass
        _, alive = psutil.wait_procs(procs, timeout=wait_s)
        return {p.pid for p in alive}


class Programs:
    """program.start and program.close over one System."""

    def __init__(self, system=None):
        self.system = system or System()
        self.lock = threading.Lock()
        self.running = {}  # identity -> pid, for what this capability started and is still waiting on

    def identity(self, inputs):
        return ("app", inputs["app_id"]) if "app_id" in inputs else ("path", _norm(inputs["program"]))

    def pids_of(self, inputs):
        """Every running process of the program or script, however it was started."""
        if "app_id" in inputs:
            family = inputs["app_id"].split("!", 1)[0]
            name, _, publisher = family.rpartition("_")
            out = set()
            for pid, exe, _ in self.system.processes():
                parts = Path(exe).parts
                low = [p.lower() for p in parts]
                if "windowsapps" in low:
                    folder = parts[low.index("windowsapps") + 1] if low.index("windowsapps") + 1 < len(parts) else ""
                    if folder.startswith(name + "_") and folder.endswith("_" + publisher):
                        out.add(pid)
            return out
        target = _norm(inputs["program"])
        if is_script(inputs):
            return {pid for pid, _, cmdline in self.system.processes() if any(_norm(a) == target for a in cmdline)}
        return {pid for pid, exe, _ in self.system.processes() if exe and _norm(exe) == target}

    def open_pids(self, inputs):
        """The program's processes that have a window the owner sees ([] for a script, which has none)."""
        pids = self.pids_of(inputs)
        if not pids or is_script(inputs):
            return set()
        family = set().union(*(self.system.family(p) for p in pids))
        windowed = {pid for _, pid in self.system.windows()}
        return pids if family & windowed else set()

    def prepare(self, ctx):
        why = problem(ctx.inputs)
        return [why] if why else []

    def start(self, ctx):
        inputs, key = ctx.inputs, self.identity(ctx.inputs)
        settings = ctx.settings().get("program", {})
        with self.lock:
            if key in self.running:
                ctx.report("failed", error="it is already starting or running; it has no window to bring forward")
                return
        open_pids = self.open_pids(inputs)
        if open_pids:
            front = self.system.front(open_pids, 0)
            ctx.report("done", result={"open": True, "front": front})
            return
        with self.lock:
            if key in self.running:
                ctx.report("failed", error="it is already starting or running")
                return
            self.running[key] = None
        try:
            if "app_id" in inputs:
                pid, proc = self.system.activate(inputs["app_id"]), None
            else:
                proc = self.system.popen(command(inputs), inputs.get("folder"), group=is_script(inputs))
                pid = proc.pid
        except Exception:
            with self.lock:
                self.running.pop(key, None)
            raise
        with self.lock:
            self.running[key] = pid
        ctx.report("running", pid=pid, start=inputs.get("start", "background"))

        def watch():
            try:
                if inputs.get("start") == "front" and not is_script(inputs):
                    self.system.front({pid}, settings.get("front_wait_s", 10))
                code = proc.wait() if proc is not None else self.system.wait_pid(pid)
            finally:
                with self.lock:
                    self.running.pop(key, None)
            ctx.report("done", exit_code=code)
        ctx.spawn(watch)

    def close(self, ctx):
        inputs = ctx.inputs
        pids = self.pids_of(inputs)
        if not pids:
            ctx.report("done", result={"running": False})
            return
        if not is_script(inputs):
            ctx.report("done", result={"asked": self.system.close_windows(pids)})
            return
        wait_s = ctx.settings().get("program", {}).get("end_wait_s", 5)

        def end():
            for pid in pids:
                self.system.end_tree(pid, force=False)
            left = self.system.wait_gone(pids, wait_s)
            for pid in left:
                self.system.end_tree(pid, force=True)
            ctx.report("done", result={"ended": sorted(pids), "forced": sorted(left)})
        ctx.spawn(end)


def capabilities(programs=None):
    programs = programs if isinstance(programs, Programs) else Programs(programs)
    return [
        Capability("program.start", "Starts a program or script hidden with no shell, in the background or brought "
                   "to the front; an open program is brought to the front instead.", START_SCHEMA, programs.start,
                   prepare=programs.prepare),
        Capability("program.close", "Asks a program's windows to close as their own close button would (never a "
                   "kill); a script's process tree is asked to end, and ended only after a wait.", CLOSE_SCHEMA,
                   programs.close),
    ]


# Windows calls.

def _user32():
    u = ctypes.WinDLL("user32", use_last_error=True)
    H = wintypes.HWND
    for name, res, args in (("GetForegroundWindow", H, []), ("SetForegroundWindow", wintypes.BOOL, [H]),
                            ("BringWindowToTop", wintypes.BOOL, [H]), ("ShowWindow", wintypes.BOOL, [H, ctypes.c_int]),
                            ("IsIconic", wintypes.BOOL, [H]), ("IsWindowVisible", wintypes.BOOL, [H]),
                            ("GetWindow", H, [H, wintypes.UINT]),
                            ("GetWindowThreadProcessId", wintypes.DWORD, [H, ctypes.POINTER(wintypes.DWORD)]),
                            ("AttachThreadInput", wintypes.BOOL, [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]),
                            ("EnumWindows", wintypes.BOOL, [ctypes.c_void_p, wintypes.LPARAM]),
                            ("EnumChildWindows", wintypes.BOOL, [H, ctypes.c_void_p, wintypes.LPARAM]),
                            ("GetWindowLongW", ctypes.c_long, [H, ctypes.c_int]),
                            ("PostMessageW", wintypes.BOOL, [H, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM])):
        f = getattr(u, name)
        f.restype, f.argtypes = res, args
    return u


def _pid_of(u, hwnd):
    pid = wintypes.DWORD()
    u.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value


def _exe_name(pid):
    try:
        return psutil.Process(pid).name().lower()
    except psutil.Error:
        return ""


def _windows():
    u, dwm, found = _user32(), ctypes.WinDLL("dwmapi"), []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        if not u.IsWindowVisible(hwnd) or u.GetWindow(hwnd, GW_OWNER):
            return True
        ex = u.GetWindowLongW(hwnd, GWL_EXSTYLE)
        if ex & WS_EX_TOOLWINDOW and not ex & WS_EX_APPWINDOW:
            return True
        cloaked = wintypes.DWORD()
        if not dwm.DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, ctypes.byref(cloaked), 4) and cloaked.value:
            return True
        pid = _pid_of(u, hwnd)
        if _exe_name(pid) == FRAME_HOST:  # A packaged app's frame: the app is the process of the window inside it.
            inner = []

            @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
            def child(c, _):
                p = _pid_of(u, c)
                if p != pid:
                    inner.append(p)
                    return False
                return True
            u.EnumChildWindows(hwnd, child, 0)
            if not inner:
                return True
            pid = inner[0]
        found.append((hwnd, pid))
        return True
    u.EnumWindows(each, 0)
    return found


def _to_front(hwnd):
    """Windows lets a background process bring a window forward only while it shares the foreground thread's input:
    attach for the moment of asking, restore if minimised, detach. No keys are sent."""
    u, k = _user32(), ctypes.WinDLL("kernel32")
    front = u.GetForegroundWindow()
    theirs = u.GetWindowThreadProcessId(front, None) if front else 0
    mine = k.GetCurrentThreadId()
    joined = bool(theirs and theirs != mine and u.AttachThreadInput(mine, theirs, True))
    try:
        if u.IsIconic(hwnd):
            u.ShowWindow(hwnd, SW_RESTORE)
        u.BringWindowToTop(hwnd)
        u.SetForegroundWindow(hwnd)
    finally:
        if joined:
            u.AttachThreadInput(mine, theirs, False)
    return u.GetForegroundWindow() == hwnd


CLSID_ApplicationActivationManager = "{45BA127D-10A8-46EA-8AB7-56EA9078943C}"
IID_IApplicationActivationManager = "{2e941141-7f97-4756-ba1d-9decde894a3d}"


class _GUID(ctypes.Structure):
    _fields_ = [("Data1", wintypes.DWORD), ("Data2", wintypes.WORD), ("Data3", wintypes.WORD),
                ("Data4", ctypes.c_ubyte * 8)]


def _activate(app_id):
    if not re.match(APP_ID, app_id):
        raise ValueError(f"{app_id[:100]} is not an app ID")
    ole32 = ctypes.oledll.ole32
    hr = ctypes.windll.ole32.CoInitializeEx(None, 2)
    try:
        clsid, iid = _GUID(), _GUID()
        ole32.CLSIDFromString(ctypes.c_wchar_p(CLSID_ApplicationActivationManager), ctypes.byref(clsid))
        ole32.CLSIDFromString(ctypes.c_wchar_p(IID_IApplicationActivationManager), ctypes.byref(iid))
        manager, pid = ctypes.c_void_p(), wintypes.DWORD()
        ole32.CoCreateInstance(ctypes.byref(clsid), None, 4, ctypes.byref(iid), ctypes.byref(manager))
        vtbl = ctypes.cast(manager, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
        try:
            activate = ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_wchar_p,
                                          ctypes.c_int, ctypes.POINTER(wintypes.DWORD))(vtbl[3])
            activate(manager, app_id, None, 0, ctypes.byref(pid))
        finally:
            ctypes.WINFUNCTYPE(wintypes.ULONG, ctypes.c_void_p)(vtbl[2])(manager)
        return pid.value
    finally:
        if hr >= 0:
            ctypes.windll.ole32.CoUninitialize()
