"""Which program's window is in front (REQ-0028), for layouts per program: Windows' EVENT_SYSTEM_FOREGROUND heard on a
thread of its own with its own message loop, as Synapse_Overlay's program_layouts.ForegroundWatch does. Each window that
comes to the front is told to on_front(pid, exe) unless it is left out: none, the HUD's own windows (this process and
the WebView2 processes it started), the taskbars, the task switchers, the desktop, the notification overflow, and the
notifications and Start (a Windows.UI.Core.CoreWindow of ShellExperienceHost or StartMenuExperienceHost). The watch's
loop also runs poll() whenever it wakes, at the latest wait_s() seconds on (a program in front settling)."""
from __future__ import annotations

import ctypes
import os
import threading
import time
from ctypes import wintypes

import psutil

IGNORED_CLASSES = ("Shell_TrayWnd", "Shell_SecondaryTrayWnd", "MultitaskingViewFrame", "XamlExplorerHostIslandWindow",
                   "ForegroundStaging", "TaskSwitcherWnd", "Progman", "WorkerW", "NotifyIconOverflowWindow")
SHELL_CORE = "Windows.UI.Core.CoreWindow"
SHELL_HOSTS = ("shellexperiencehost.exe", "startmenuexperiencehost.exe")
EVENT_SYSTEM_FOREGROUND, WINEVENT_OUTOFCONTEXT = 0x0003, 0x0000
QS_ALLINPUT, PM_REMOVE, WM_QUIT, INFINITE = 0x04FF, 0x0001, 0x0012, 0xFFFFFFFF
OWN_S = 5.0  # How long the HUD's own processes are kept between looks.


def ignored(cls, pid, exe, own):
    """Whether a window coming to the front is left out: none, the HUD's own (own: its pids), or the shell's."""
    return (not pid or pid in own or cls in IGNORED_CLASSES
            or (cls == SHELL_CORE and os.path.basename(exe or "").lower() in SHELL_HOSTS))


def own_pids(pid=None, clock=time.monotonic):
    """A callable giving the HUD's own processes: this one and the WebView2 processes it started, looked at again at
    most every OWN_S seconds. A program a program button starts is a child of this process too, but it is the owner's,
    so its window coming to the front is heard (as the overlay leaves out only its host and its WebView2)."""
    pid, kept = pid or os.getpid(), [None, set()]

    def get():
        now = clock()
        if kept[0] is None or now - kept[0] >= OWN_S:
            found = {pid}
            try:
                for c in psutil.Process(pid).children(recursive=True):
                    try:
                        if c.name().lower() == "msedgewebview2.exe":
                            found.add(c.pid)
                    except psutil.Error:
                        pass
            except psutil.Error:
                pass
            kept[0], kept[1] = now, found
        return kept[1]
    return get


class Win:
    """What the watch asks of Windows (user32 and psutil), one place for tests to stand in for."""

    def __init__(self):
        self.u = ctypes.WinDLL("user32", use_last_error=True)
        self.u.GetClassNameW.restype, self.u.GetClassNameW.argtypes = ctypes.c_int, [wintypes.HWND, wintypes.LPWSTR,
                                                                                    ctypes.c_int]
        self.u.GetWindowThreadProcessId.restype = wintypes.DWORD
        self.u.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]

    def class_of(self, hwnd):
        buf = ctypes.create_unicode_buffer(256)
        return buf.value if self.u.GetClassNameW(hwnd, buf, 256) else ""

    def pid_of(self, hwnd):
        pid = wintypes.DWORD()
        self.u.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        return pid.value

    def exe_of(self, pid):
        try:
            return psutil.Process(pid).exe() or None
        except (psutil.Error, OSError):
            return None


WINEVENTPROC = ctypes.WINFUNCTYPE(None, wintypes.HANDLE, wintypes.DWORD, wintypes.HWND, wintypes.LONG, wintypes.LONG,
                                  wintypes.DWORD, wintypes.DWORD)


class ForegroundWatch:
    def __init__(self, on_front, own, win=None, poll=None, wait_s=None, log=lambda line: None):
        self.on_front, self.own, self.win = on_front, own, win
        self.poll, self.wait_s, self.log = poll or (lambda: None), wait_s or (lambda: None), log
        self.seen, self.thread, self.thread_id, self.hooked = 0, None, None, False
        self.stopping, self.ready = False, threading.Event()

    def event(self, hwnd):
        """One EVENT_SYSTEM_FOREGROUND: the window's program, unless it is one left out."""
        self.seen += 1
        if not hwnd:
            return
        cls, pid = self.win.class_of(hwnd), self.win.pid_of(hwnd)
        exe = self.win.exe_of(pid) if pid else None
        if exe and not ignored(cls, pid, exe, self.own()):
            self.on_front(pid, exe)

    def start(self):
        self.win = self.win or Win()
        self.thread = threading.Thread(target=self._run, daemon=True, name="foreground-watch")
        self.thread.start()
        self.ready.wait(5)
        return self.hooked

    def stop(self, wait_s=2.0):
        self.stopping = True
        if self.thread_id:
            ctypes.WinDLL("user32").PostThreadMessageW(self.thread_id, WM_QUIT, 0, 0)
        if self.thread is not None:
            self.thread.join(wait_s)

    def _on_event(self, hook, event, hwnd, obj, child, thread, ms):
        try:
            self.event(hwnd)
        except Exception as e:  # noqa: BLE001 - never out of a callback Windows makes; the next event is heard.
            self.log(f"foreground: an event could not be read: {type(e).__name__}: {e}"[:300])

    def _run(self):
        u = ctypes.WinDLL("user32", use_last_error=True)
        u.SetWinEventHook.restype = wintypes.HANDLE
        u.SetWinEventHook.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.HMODULE, WINEVENTPROC, wintypes.DWORD,
                                      wintypes.DWORD, wintypes.DWORD]
        u.UnhookWinEvent.argtypes = [wintypes.HANDLE]
        u.MsgWaitForMultipleObjects.restype = wintypes.DWORD
        u.MsgWaitForMultipleObjects.argtypes = [wintypes.DWORD, ctypes.c_void_p, wintypes.BOOL, wintypes.DWORD,
                                                wintypes.DWORD]
        u.PeekMessageW.argtypes = [ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT,
                                   wintypes.UINT]
        u.TranslateMessage.argtypes = u.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
        self.thread_id = ctypes.WinDLL("kernel32").GetCurrentThreadId()
        proc = WINEVENTPROC(self._on_event)  # Kept for the hook's life.
        hook = u.SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, proc, 0, 0,
                                 WINEVENT_OUTOFCONTEXT)
        self.hooked = bool(hook)
        self.ready.set()
        if not hook:
            self.log(f"foreground: the watch could not start: {ctypes.WinError(ctypes.get_last_error())}"[:300])
            return
        msg = wintypes.MSG()
        try:
            while not self.stopping:
                wait = self.wait_s()
                u.MsgWaitForMultipleObjects(0, None, False, INFINITE if wait is None else int(wait * 1000) + 1,
                                            QS_ALLINPUT)
                while u.PeekMessageW(ctypes.byref(msg), None, 0, 0, PM_REMOVE):
                    if msg.message == WM_QUIT:
                        self.stopping = True
                        break
                    u.TranslateMessage(ctypes.byref(msg))
                    u.DispatchMessageW(ctypes.byref(msg))
                try:
                    self.poll()
                except Exception as e:  # noqa: BLE001 - a switch that failed is logged; the watch goes on.
                    self.log(f"foreground: a layout switch failed: {type(e).__name__}: {e}"[:300])
        finally:
            u.UnhookWinEvent(hook)
