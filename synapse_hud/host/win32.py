"""The Win32 calls the window host makes (ARC-0011), through ctypes on each window's handle. Own DLL instances, so
the argument types set here change nothing for pywebview or anything else in the process.

The flags, in the order proven on WebView2 in the IMP-0003 VM spike (docs/evidence/vm-and-window-spikes.md):
exclude_from_capture() once while the window is not layered (Windows refuses it after layering), then WS_EX_NOACTIVATE
and WS_EX_TOOLWINDOW (no taskbar button or Alt+Tab tile) and topmost; click-through by WS_EX_LAYERED plus
WS_EX_TRANSPARENT, turned off by removing only WS_EX_TRANSPARENT.
"""
from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import threading
import time

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
dwmapi = ctypes.WinDLL("dwmapi")
gdi32 = ctypes.WinDLL("gdi32")
H = ctypes.c_void_p

GWL_EXSTYLE = -20
WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_EX_TOOLWINDOW, WS_EX_APPWINDOW = 0x8, 0x20, 0x80, 0x40000
WS_EX_LAYERED, WS_EX_NOACTIVATE = 0x80000, 0x08000000
SWP_NOSIZE, SWP_NOMOVE, SWP_NOZORDER, SWP_NOACTIVATE, SWP_FRAMECHANGED = 0x1, 0x2, 0x4, 0x10, 0x20
SW_HIDE, SW_SHOWNOACTIVATE = 0, 4
HWND_TOPMOST = H(-1)
OFFSCREEN = -32000
WDA_EXCLUDEFROMCAPTURE = 0x11
VK_LBUTTON, VK_RBUTTON, SM_SWAPBUTTON = 0x01, 0x02, 23
DWM_BB_ENABLE, DWM_BB_BLURREGION = 0x1, 0x2
DWMWA_SYSTEMBACKDROP_TYPE, DWMSBT_NONE, DWMWA_CLOAK = 38, 1, 13
DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = H(-4)
MONITORINFOF_PRIMARY = 1


class MONITORINFOEXW(ctypes.Structure):  # noqa: N801 - the Windows name.
    _fields_ = [("cbSize", wt.DWORD), ("rcMonitor", wt.RECT), ("rcWork", wt.RECT), ("dwFlags", wt.DWORD),
                ("szDevice", wt.WCHAR * 32)]


class DWM_BLURBEHIND(ctypes.Structure):  # noqa: N801
    _fields_ = [("dwFlags", wt.DWORD), ("fEnable", wt.BOOL), ("hRgnBlur", H), ("fTransitionOnMaximized", wt.BOOL)]


class MSLLHOOKSTRUCT(ctypes.Structure):  # noqa: N801
    _fields_ = [("pt", wt.POINT), ("mouseData", wt.DWORD), ("flags", wt.DWORD), ("time", wt.DWORD),
                ("dwExtraInfo", ctypes.c_size_t)]


MONITORENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, H, wt.HDC, ctypes.POINTER(wt.RECT), wt.LPARAM)
HOOKPROC = ctypes.WINFUNCTYPE(wt.LPARAM, ctypes.c_int, wt.WPARAM, wt.LPARAM)
WH_MOUSE_LL, HC_ACTION, WM_QUIT = 14, 0, 0x0012
LLMHF_INJECTED, LLMHF_LOWER_IL_INJECTED = 0x1, 0x2
# Every mouse button's press and release (left, right, middle, X).
BUTTON_MESSAGES = {0x201: "down", 0x202: "up", 0x204: "down", 0x205: "up", 0x207: "down", 0x208: "up",
                   0x20B: "down", 0x20C: "up"}

for _name, _res, _args in [
    ("GetWindowLongPtrW", ctypes.c_ssize_t, [H, ctypes.c_int]),
    ("SetWindowLongPtrW", ctypes.c_ssize_t, [H, ctypes.c_int, ctypes.c_ssize_t]),
    ("SetWindowPos", wt.BOOL, [H, H, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]),
    ("ShowWindow", wt.BOOL, [H, ctypes.c_int]),
    ("SetWindowDisplayAffinity", wt.BOOL, [H, wt.DWORD]),
    ("GetWindowDisplayAffinity", wt.BOOL, [H, ctypes.POINTER(wt.DWORD)]),
    ("GetForegroundWindow", H, []),
    ("SetForegroundWindow", wt.BOOL, [H]),
    ("IsWindow", wt.BOOL, [H]),
    ("GetWindowRect", wt.BOOL, [H, ctypes.POINTER(wt.RECT)]),
    ("GetCursorPos", wt.BOOL, [ctypes.POINTER(wt.POINT)]),
    ("GetAsyncKeyState", ctypes.c_short, [ctypes.c_int]),
    ("GetSystemMetrics", ctypes.c_int, [ctypes.c_int]),
    ("GetDpiForWindow", wt.UINT, [H]),
    ("SetProcessDpiAwarenessContext", wt.BOOL, [H]),
    ("EnumDisplayMonitors", wt.BOOL, [wt.HDC, H, MONITORENUMPROC, wt.LPARAM]),
    ("GetMonitorInfoW", wt.BOOL, [H, ctypes.POINTER(MONITORINFOEXW)]),
    ("SetWindowsHookExW", H, [ctypes.c_int, HOOKPROC, H, wt.DWORD]),
    ("CallNextHookEx", wt.LPARAM, [H, ctypes.c_int, wt.WPARAM, wt.LPARAM]),
    ("UnhookWindowsHookEx", wt.BOOL, [H]),
    ("GetMessageW", wt.BOOL, [ctypes.POINTER(wt.MSG), H, wt.UINT, wt.UINT]),
    ("PostThreadMessageW", wt.BOOL, [wt.DWORD, wt.UINT, wt.WPARAM, wt.LPARAM]),
]:
    _f = getattr(user32, _name)
    _f.restype, _f.argtypes = _res, _args
kernel32.GetModuleHandleW.restype, kernel32.GetModuleHandleW.argtypes = H, [wt.LPCWSTR]
kernel32.GetCurrentThreadId.restype, kernel32.GetCurrentThreadId.argtypes = wt.DWORD, []
dwmapi.DwmEnableBlurBehindWindow.restype = ctypes.c_long
dwmapi.DwmEnableBlurBehindWindow.argtypes = [H, ctypes.POINTER(DWM_BLURBEHIND)]
dwmapi.DwmSetWindowAttribute.restype = ctypes.c_long
dwmapi.DwmSetWindowAttribute.argtypes = [H, wt.DWORD, ctypes.c_void_p, wt.DWORD]
gdi32.CreateRectRgn.restype, gdi32.CreateRectRgn.argtypes = H, [ctypes.c_int] * 4
gdi32.DeleteObject.restype, gdi32.DeleteObject.argtypes = wt.BOOL, [H]


def dpi_aware():
    """Per-monitor DPI awareness for the process, before any window exists: positions are device pixels."""
    return bool(user32.SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))


def ex(hwnd):
    return user32.GetWindowLongPtrW(H(hwnd), GWL_EXSTYLE) & 0xFFFFFFFF


def set_ex(hwnd, add=0, remove=0):
    """Change the extended style; its place in the stack, position and size stay, and it is not activated."""
    before = ex(hwnd)
    after = (before | add) & ~remove
    if after != before:
        user32.SetWindowLongPtrW(H(hwnd), GWL_EXSTYLE, after)
        user32.SetWindowPos(H(hwnd), None, 0, 0, 0, 0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED)
    return ex(hwnd)


def exclude_from_capture(hwnd):
    """WDA_EXCLUDEFROMCAPTURE. Only while the window is not layered: Windows refuses it after (error 8)."""
    return bool(user32.SetWindowDisplayAffinity(H(hwnd), WDA_EXCLUDEFROMCAPTURE))


def affinity(hwnd):
    value = wt.DWORD()
    return value.value if user32.GetWindowDisplayAffinity(H(hwnd), ctypes.byref(value)) else None


def see_through(hwnd):
    """DWM blends the window per pixel (blur-behind over an empty region blurs nothing), with no system backdrop, so
    the page's see-through pixels show what is behind. Never a whole-window alpha."""
    region = gdi32.CreateRectRgn(0, 0, -1, -1)
    try:
        bb = DWM_BLURBEHIND(DWM_BB_ENABLE | DWM_BB_BLURREGION, True, region, False)
        blended = dwmapi.DwmEnableBlurBehindWindow(H(hwnd), ctypes.byref(bb)) == 0
    finally:
        gdi32.DeleteObject(region)
    none = ctypes.c_int(DWMSBT_NONE)
    dwmapi.DwmSetWindowAttribute(H(hwnd), DWMWA_SYSTEMBACKDROP_TYPE, ctypes.byref(none), 4)
    return blended


def to_front(hwnd, rect=None):
    """Topmost and in front of the other topmost windows, not activated: only for a first show, the owner's mouse-down
    and an agent's raise."""
    if rect is None:
        return bool(user32.SetWindowPos(H(hwnd), HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE))
    x, y, w, h = rect
    return bool(user32.SetWindowPos(H(hwnd), HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE))


def place(hwnd, rect):
    """New position and size, same place in the stack: redraws never bring a window forward."""
    x, y, w, h = rect
    return bool(user32.SetWindowPos(H(hwnd), None, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE))


def cloak(hwnd, on):
    """Shown to Windows but not drawn (DWMWA_CLOAK), so a window can be readied out of sight."""
    value = ctypes.c_int(1 if on else 0)
    return dwmapi.DwmSetWindowAttribute(H(hwnd), DWMWA_CLOAK, ctypes.byref(value), 4) == 0


def put_away(hwnd):
    """Hide a window that has been shown: cloaked (DWMWA_CLOAK: not drawn, no clicks) and moved off every screen,
    never SW_HIDE. Seen in the VM: a capture-excluded window hidden with SW_HIDE and shown again shows as a black box
    in screen captures, and setting the exclusion again does not mend it."""
    cloak(hwnd, True)
    return bool(user32.SetWindowPos(H(hwnd), None, OFFSCREEN, OFFSCREEN, 0, 0,
                                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE))


def bring_back(hwnd, rect):
    """Show a window put away: placed (same place in the stack), then drawn again."""
    place(hwnd, rect)
    return cloak(hwnd, False)


def show(hwnd):
    return bool(user32.ShowWindow(H(hwnd), SW_SHOWNOACTIVATE))


def hide(hwnd):
    return bool(user32.ShowWindow(H(hwnd), SW_HIDE))


def foreground():
    return user32.GetForegroundWindow() or 0


def give_foreground(hwnd):
    return bool(hwnd and user32.IsWindow(H(hwnd)) and user32.SetForegroundWindow(H(hwnd)))


def rect(hwnd):
    r = wt.RECT()
    if not hwnd or not user32.GetWindowRect(H(hwnd), ctypes.byref(r)):
        return None
    return [r.left, r.top, r.right - r.left, r.bottom - r.top]


def cursor():
    pt = wt.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return pt.x, pt.y


def primary_button_down():
    vk = VK_RBUTTON if user32.GetSystemMetrics(SM_SWAPBUTTON) else VK_LBUTTON
    return bool(user32.GetAsyncKeyState(vk) & 0x8000)


def scale(hwnd):
    """Device pixels per page pixel for the window's monitor."""
    dpi = user32.GetDpiForWindow(H(hwnd)) if hwnd else 0
    return (dpi or 96) / 96


def monitors():
    """Every monitor: {name, rect, work, primary}, rects as [x, y, width, height] in device pixels."""
    out = []

    def each(handle, _hdc, _rc, _data):
        info = MONITORINFOEXW()
        info.cbSize = ctypes.sizeof(MONITORINFOEXW)
        if user32.GetMonitorInfoW(handle, ctypes.byref(info)):
            m, w = info.rcMonitor, info.rcWork
            out.append({"name": info.szDevice, "rect": [m.left, m.top, m.right - m.left, m.bottom - m.top],
                        "work": [w.left, w.top, w.right - w.left, w.bottom - w.top],
                        "primary": bool(info.dwFlags & MONITORINFOF_PRIMARY)})
        return True

    user32.EnumDisplayMonitors(None, None, MONITORENUMPROC(each), 0)
    return out


class Clicks:
    """Mouse button presses and releases as Windows saw them, from a low-level mouse hook (WH_MOUSE_LL) on a thread of
    its own while start()ed: when, where (device pixels) and whether Windows marked each one injected (SendInput,
    mouse_event or any other program's made-up input). The trusted ask surface counts only a press and release that
    were not injected. The hook only watches: every event is passed on unchanged, and no key is ever taken."""

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.lock = threading.Lock()  # Held only to read or write last: the hook never waits on anything slower.
        self.life = threading.Lock()  # start, stop and restart one at a time, so there is never a second hook.
        self.last = {}  # "down" | "up" -> (at, x, y, injected)
        self.thread, self.thread_id, self.hooked = None, 0, False

    def start(self):
        """Watch from now on (a press seen before start() never counts); returns whether the hook is on."""
        with self.life:
            return self._start()

    def stop(self):
        with self.life:
            self._stop()

    def restart(self):
        """A new hook. Windows removes a low-level hook that once answers too slowly (LowLevelHooksTimeout) and says
        nothing, so the host calls this when a click reaches a page that the hook did not see."""
        with self.life:
            self._stop()
            return self._start()

    def _start(self):
        if self.thread is not None and self.thread.is_alive():
            return self.hooked
        with self.lock:
            self.last = {}
        ready = threading.Event()
        self.thread = threading.Thread(target=self._run, args=(ready,), daemon=True, name="clicks")
        self.thread.start()
        ready.wait(5)
        return self.hooked

    def _stop(self):
        thread, tid = self.thread, self.thread_id
        if thread is not None and thread.is_alive() and tid:
            user32.PostThreadMessageW(tid, WM_QUIT, 0, 0)
            thread.join(5)
        with self.lock:
            self.last = {}

    def seen(self):
        with self.lock:
            return dict(self.last)

    def _hook(self, code, wparam, lparam):
        if code == HC_ACTION and wparam in BUTTON_MESSAGES:
            info = ctypes.cast(ctypes.c_void_p(lparam), ctypes.POINTER(MSLLHOOKSTRUCT)).contents
            injected = bool(info.flags & (LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED))
            with self.lock:
                self.last[BUTTON_MESSAGES[wparam]] = (self.clock(), info.pt.x, info.pt.y, injected)
        return user32.CallNextHookEx(None, code, wparam, lparam)

    def _run(self, ready):
        proc = HOOKPROC(self._hook)  # Held for the hook's life: ctypes frees a callback nothing refers to.
        self.thread_id = kernel32.GetCurrentThreadId()
        hook = user32.SetWindowsHookExW(WH_MOUSE_LL, proc, kernel32.GetModuleHandleW(None), 0)
        self.hooked = bool(hook)
        ready.set()
        if not hook:
            return
        try:
            msg = wt.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                pass
        finally:
            user32.UnhookWindowsHookEx(hook)
            self.hooked, self.thread_id = False, 0
