"""One running copy per Windows session (ARC-0002, IMP-0004): the named mutex, stop event and state file, and the
watcher's mutex (synapse_hud/supervisor.py, the process that starts the HUD again after an unexpected stop).

The names for runtime/ are fixed; another runtime folder (the tests) gets names ending in a digest of its path, so
such a copy never meets the real one. Shared by scripts/hud_service.py and synapse_hud/__main__.py.
"""
from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import hashlib
import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / "runtime"
MUTEX, STOP = "Local\\SynapseHUD.Service", "Local\\SynapseHUD.Stop"
WATCH = "Local\\SynapseHUD.Watch"
ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS = 5, 183
SYNCHRONIZE, EVENT_MODIFY_STATE, INFINITE, WAIT_OBJECT_0 = 0x00100000, 0x0002, 0xFFFFFFFF, 0
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

k32 = ctypes.WinDLL("kernel32", use_last_error=True)  # Own instance: these argtypes change nothing else.
for _name, _res, _args in [
    ("CreateMutexW", wt.HANDLE, [ctypes.c_void_p, wt.BOOL, wt.LPCWSTR]),
    ("OpenMutexW", wt.HANDLE, [wt.DWORD, wt.BOOL, wt.LPCWSTR]),
    ("CreateEventW", wt.HANDLE, [ctypes.c_void_p, wt.BOOL, wt.BOOL, wt.LPCWSTR]),
    ("OpenEventW", wt.HANDLE, [wt.DWORD, wt.BOOL, wt.LPCWSTR]),
    ("SetEvent", wt.BOOL, [wt.HANDLE]),
    ("WaitForSingleObject", wt.DWORD, [wt.HANDLE, wt.DWORD]),
    ("CloseHandle", wt.BOOL, [wt.HANDLE]),
    ("OpenProcess", wt.HANDLE, [wt.DWORD, wt.BOOL, wt.DWORD]),
    ("GetExitCodeProcess", wt.BOOL, [wt.HANDLE, ctypes.POINTER(wt.DWORD)]),
]:
    _f = getattr(k32, _name)
    _f.restype, _f.argtypes = _res, _args


def names(runtime=RUNTIME):
    """(mutex name, stop event name) for a runtime folder."""
    runtime = Path(runtime).resolve()
    if runtime == RUNTIME:
        return MUTEX, STOP
    tag = hashlib.sha256(str(runtime).lower().encode("utf-8")).hexdigest()[:12]
    return f"{MUTEX}.{tag}", f"{STOP}.{tag}"


def watch_name(runtime=RUNTIME):
    """The watcher's mutex name for a runtime folder (the same digest rule as names)."""
    mutex = names(runtime)[0]
    return WATCH + mutex[len(MUTEX):]


def state_path(runtime=RUNTIME):
    return Path(runtime) / "service.json"


def read_state(runtime=RUNTIME):
    """{"pid": int, ...} of the copy that wrote it, or None when there is no readable record."""
    try:
        state = json.loads(state_path(runtime).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return state if isinstance(state, dict) and type(state.get("pid")) is int else None


def write_state(runtime=RUNTIME, **extra):
    Path(runtime).mkdir(parents=True, exist_ok=True)
    state_path(runtime).write_text(json.dumps({"pid": os.getpid(), **extra}), encoding="utf-8")


def clear_state(runtime=RUNTIME):
    state_path(runtime).unlink(missing_ok=True)


def _open(opener, access, name):
    """A handle to the named object, or None when it does not exist. PermissionError when it exists but this user may
    not open it (a copy started elevated or by another user), which must not be taken for none running."""
    ctypes.set_last_error(0)
    handle = opener(access, False, name)
    if not handle and ctypes.get_last_error() == ERROR_ACCESS_DENIED:
        raise PermissionError("a copy is running that this user cannot reach (was it started elevated?)")
    return handle


def running(runtime=RUNTIME):
    """Whether a copy holds runtime's mutex."""
    handle = _open(k32.OpenMutexW, SYNCHRONIZE, names(runtime)[0])
    if handle:
        k32.CloseHandle(handle)
    return bool(handle)


def held(name):
    """Whether a process holds the named mutex (Synapse_Overlay's service, for the hotkeys: core/hotkeys.py). One this
    user may not open counts as held, so nothing it may hold is taken."""
    try:
        handle = _open(k32.OpenMutexW, SYNCHRONIZE, name)
    except PermissionError:
        return True
    if handle:
        k32.CloseHandle(handle)
    return bool(handle)


def watched(runtime=RUNTIME):
    """Whether a watcher holds runtime's watch mutex (it is running the HUD, or waiting to start it again)."""
    handle = _open(k32.OpenMutexW, SYNCHRONIZE, watch_name(runtime))
    if handle:
        k32.CloseHandle(handle)
    return bool(handle)


def request_stop(runtime=RUNTIME):
    """Set runtime's stop event. False when no copy has made it (none is running)."""
    handle = _open(k32.OpenEventW, EVENT_MODIFY_STATE, names(runtime)[1])
    if not handle:
        return False
    try:
        return bool(k32.SetEvent(handle))
    finally:
        k32.CloseHandle(handle)


class Claim:
    """The running copy's hold on the mutex and its stop event. `Claim.take(runtime)` is None when one is running."""

    def __init__(self, mutex, event):
        self.mutex, self.event = mutex, event

    @classmethod
    def take(cls, runtime=RUNTIME):
        mutex_name, stop_name = names(runtime)
        ctypes.set_last_error(0)
        mutex = k32.CreateMutexW(None, False, mutex_name)
        if not mutex:
            raise ctypes.WinError(ctypes.get_last_error())
        if ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
            k32.CloseHandle(mutex)
            return None
        event = k32.CreateEventW(None, True, False, stop_name)  # Manual reset: stays set until the copy exits.
        if not event:
            k32.CloseHandle(mutex)
            raise ctypes.WinError(ctypes.get_last_error())
        return cls(mutex, event)

    @classmethod
    def watch(cls, runtime=RUNTIME):
        """The watcher's hold: its own mutex, and the stop event held open from before the HUD starts until the
        watcher ends, so a stop asked while the HUD is down (waiting to start again) is still seen. None when a
        watcher is already running."""
        ctypes.set_last_error(0)
        mutex = k32.CreateMutexW(None, False, watch_name(runtime))
        if not mutex:
            raise ctypes.WinError(ctypes.get_last_error())
        if ctypes.get_last_error() == ERROR_ALREADY_EXISTS:
            k32.CloseHandle(mutex)
            return None
        event = k32.CreateEventW(None, True, False, names(runtime)[1])  # The HUD's Claim opens this same event.
        if not event:
            k32.CloseHandle(mutex)
            raise ctypes.WinError(ctypes.get_last_error())
        return cls(mutex, event)

    def wait_for_stop(self, timeout_s=None):
        """Wait for the stop event (no timeout: until it is set). True when it is set."""
        ms = INFINITE if timeout_s is None else max(0, int(timeout_s * 1000))
        return k32.WaitForSingleObject(self.event, ms) == WAIT_OBJECT_0

    def stop_asked(self):
        return self.wait_for_stop(0)

    def release(self):
        for handle in (self.event, self.mutex):
            k32.CloseHandle(handle)


class Process:
    """A running process held by its pid, waited for as Popen's wait is: wait(timeout) returns its exit code, or raises
    subprocess.TimeoutExpired while it runs. The watcher holds the HUD it adopts this way, and the HUD its watcher
    (supervisor.py). The handle is taken at once, so the pid cannot be given to another process while it is held; a
    process already gone (or not this user's) gives no handle, and wait() then returns None at once."""

    def __init__(self, pid):
        self.pid, self.code = pid, None
        self.handle = k32.OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, False, pid)

    def wait(self, timeout=None):
        if not self.handle:
            return self.code
        ms = INFINITE if timeout is None else max(0, int(timeout * 1000))
        if k32.WaitForSingleObject(self.handle, ms) != WAIT_OBJECT_0:
            raise subprocess.TimeoutExpired(f"pid {self.pid}", timeout)
        code = wt.DWORD()
        if k32.GetExitCodeProcess(self.handle, ctypes.byref(code)):
            self.code = code.value
        self.close()
        return self.code

    def close(self):
        if self.handle:
            k32.CloseHandle(self.handle)
            self.handle = None
