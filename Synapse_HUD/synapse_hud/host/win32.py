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
WDA_NONE, WDA_EXCLUDEFROMCAPTURE = 0x0, 0x11
GW_HWNDFIRST, GW_HWNDNEXT = 0, 2
VK_LBUTTON, VK_RBUTTON, SM_SWAPBUTTON = 0x01, 0x02, 23
VK_ESCAPE = 0x1B
VK_RETURN = 0x0D
DWM_BB_ENABLE, DWM_BB_BLURREGION = 0x1, 0x2
DWMWA_SYSTEMBACKDROP_TYPE, DWMSBT_NONE, DWMWA_CLOAK = 38, 1, 13
DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = H(-4)
MONITORINFOF_PRIMARY = 1


class MONITORINFOEXW(ctypes.Structure):  # noqa: N801 - the Windows name.
    _fields_ = [("cbSize", wt.DWORD), ("rcMonitor", wt.RECT), ("rcWork", wt.RECT), ("dwFlags", wt.DWORD),
                ("szDevice", wt.WCHAR * 32)]


class DWM_BLURBEHIND(ctypes.Structure):  # noqa: N801
    _fields_ = [("dwFlags", wt.DWORD), ("fEnable", wt.BOOL), ("hRgnBlur", H), ("fTransitionOnMaximized", wt.BOOL)]


class RAWINPUTDEVICE(ctypes.Structure):  # noqa: N801
    _fields_ = [("usUsagePage", wt.USHORT), ("usUsage", wt.USHORT), ("dwFlags", wt.DWORD), ("hwndTarget", H)]


class RAWINPUTHEADER(ctypes.Structure):  # noqa: N801
    _fields_ = [("dwType", wt.DWORD), ("dwSize", wt.DWORD), ("hDevice", H), ("wParam", wt.WPARAM)]


class RAWMOUSE(ctypes.Structure):  # noqa: N801 - usButtonFlags sits in a 4-byte aligned union after usFlags.
    _fields_ = [("usFlags", wt.USHORT), ("_pad", wt.USHORT), ("usButtonFlags", wt.USHORT), ("usButtonData", wt.USHORT),
                ("ulRawButtons", wt.ULONG), ("lLastX", wt.LONG), ("lLastY", wt.LONG), ("ulExtraInformation", wt.ULONG)]


class RAWINPUT(ctypes.Structure):  # noqa: N801 - a mouse report (Clicks registers only the mouse).
    _fields_ = [("header", RAWINPUTHEADER), ("mouse", RAWMOUSE)]


class RAWKEYBOARD(ctypes.Structure):  # noqa: N801
    _fields_ = [("MakeCode", wt.USHORT), ("Flags", wt.USHORT), ("Reserved", wt.USHORT), ("VKey", wt.USHORT),
                ("Message", wt.UINT), ("ExtraInformation", wt.ULONG)]


class RAWKEYS(ctypes.Structure):  # A keyboard report (RAWINPUT's keyboard arm: Hotkeys registers only the keyboard).
    _fields_ = [("header", RAWINPUTHEADER), ("keyboard", RAWKEYBOARD)]


MONITORENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, H, wt.HDC, ctypes.POINTER(wt.RECT), wt.LPARAM)
WINEVENTPROC = ctypes.WINFUNCTYPE(None, H, wt.DWORD, H, wt.LONG, wt.LONG, wt.DWORD, wt.DWORD)
WM_QUIT, WM_INPUT, RID_INPUT, RIM_TYPEMOUSE = 0x0012, 0x00FF, 0x10000003, 0
RIDEV_REMOVE, RIDEV_INPUTSINK = 0x1, 0x100
RIM_TYPEKEYBOARD, RI_KEY_BREAK, PM_REMOVE = 1, 0x1, 0x1
HWND_MESSAGE = H(-3)
# RAWMOUSE.usButtonFlags for the device's own left and right buttons (with SM_SWAPBUTTON set, Windows makes the right
# one the primary button).
LEFT_DOWN, LEFT_UP, RIGHT_DOWN, RIGHT_UP = 0x1, 0x2, 0x4, 0x8
MOUSE_MOVE_ABSOLUTE, MOUSE_VIRTUAL_DESKTOP = 0x1, 0x2  # RAWMOUSE.usFlags: a position (over the virtual desktop).
KEEP = 32  # Raw presses and releases kept for page clicks to be matched with.
GA_ROOT = 2
WM_TIMER, WM_HOTKEY, WM_APP_KEYS = 0x0113, 0x0312, 0x8001  # WM_APP_KEYS: the keys to hold changed (Hotkeys).
MOD_NOREPEAT = 0x4000  # A key held down sends one WM_HOTKEY, not one per repeat (Synapse_Overlay's host).
EVENT_SYSTEM_DESKTOPSWITCH, WINEVENT_OUTOFCONTEXT = 0x0020, 0x0  # "The active desktop has been switched."

for _name, _res, _args in [
    ("GetWindowLongPtrW", ctypes.c_ssize_t, [H, ctypes.c_int]),
    ("SetWindowLongPtrW", ctypes.c_ssize_t, [H, ctypes.c_int, ctypes.c_ssize_t]),
    ("SetWindowPos", wt.BOOL, [H, H, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]),
    ("ShowWindow", wt.BOOL, [H, ctypes.c_int]),
    ("SetWindowDisplayAffinity", wt.BOOL, [H, wt.DWORD]),
    ("GetWindowDisplayAffinity", wt.BOOL, [H, ctypes.POINTER(wt.DWORD)]),
    ("GetWindow", H, [H, wt.UINT]),
    ("GetForegroundWindow", H, []),
    ("SetForegroundWindow", wt.BOOL, [H]),
    ("IsWindow", wt.BOOL, [H]),
    ("GetWindowRect", wt.BOOL, [H, ctypes.POINTER(wt.RECT)]),
    ("GetCursorPos", wt.BOOL, [ctypes.POINTER(wt.POINT)]),
    ("WindowFromPoint", H, [wt.POINT]),
    ("GetAncestor", H, [H, wt.UINT]),
    ("GetAsyncKeyState", ctypes.c_short, [ctypes.c_int]),
    ("GetSystemMetrics", ctypes.c_int, [ctypes.c_int]),
    ("GetDpiForWindow", wt.UINT, [H]),
    ("SetProcessDpiAwarenessContext", wt.BOOL, [H]),
    ("EnumDisplayMonitors", wt.BOOL, [wt.HDC, H, MONITORENUMPROC, wt.LPARAM]),
    ("GetMonitorInfoW", wt.BOOL, [H, ctypes.POINTER(MONITORINFOEXW)]),
    ("CreateWindowExW", H, [wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                            ctypes.c_int, H, H, H, ctypes.c_void_p]),
    ("DestroyWindow", wt.BOOL, [H]),
    ("RegisterRawInputDevices", wt.BOOL, [ctypes.POINTER(RAWINPUTDEVICE), wt.UINT, wt.UINT]),
    ("GetRawInputData", wt.UINT, [H, wt.UINT, ctypes.c_void_p, ctypes.POINTER(wt.UINT), wt.UINT]),
    ("GetMessageW", wt.BOOL, [ctypes.POINTER(wt.MSG), H, wt.UINT, wt.UINT]),
    ("DispatchMessageW", wt.LPARAM, [ctypes.POINTER(wt.MSG)]),
    ("PostThreadMessageW", wt.BOOL, [wt.DWORD, wt.UINT, wt.WPARAM, wt.LPARAM]),
    ("PeekMessageW", wt.BOOL, [ctypes.POINTER(wt.MSG), H, wt.UINT, wt.UINT, wt.UINT]),
    ("RegisterHotKey", wt.BOOL, [H, ctypes.c_int, wt.UINT, wt.UINT]),
    ("UnregisterHotKey", wt.BOOL, [H, ctypes.c_int]),
    ("SetTimer", ctypes.c_size_t, [H, ctypes.c_size_t, wt.UINT, ctypes.c_void_p]),
    ("KillTimer", wt.BOOL, [H, ctypes.c_size_t]),
    ("SetWinEventHook", H, [wt.DWORD, wt.DWORD, H, WINEVENTPROC, wt.DWORD, wt.DWORD, wt.DWORD]),
    ("UnhookWinEvent", wt.BOOL, [H]),
]:
    _f = getattr(user32, _name)
    _f.restype, _f.argtypes = _res, _args
kernel32.GetCurrentThreadId.restype, kernel32.GetCurrentThreadId.argtypes = wt.DWORD, []
kernel32.GetTickCount.restype, kernel32.GetTickCount.argtypes = wt.DWORD, []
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


def set_affinity(hwnd, value):
    """SetWindowDisplayAffinity: WDA_NONE lets the window into screen captures, WDA_EXCLUDEFROMCAPTURE keeps it out
    (scene_capture, REQ-0048). Windows refuses it on a layered window (error 8), so the caller reads affinity() back."""
    return bool(user32.SetWindowDisplayAffinity(H(hwnd), value))


def stack_order(hwnds):
    """The given windows, front first, as Windows stacks them now; any it cannot find go last (Synapse_Overlay
    host.py _stack_order)."""
    want, out = set(hwnds), []
    h = user32.GetWindow(H(hwnds[0]), GW_HWNDFIRST) if hwnds else None
    while h and len(out) < len(want):
        if h in want:
            out.append(h)
        h = user32.GetWindow(H(h), GW_HWNDNEXT)
    return out + [x for x in hwnds if x not in out]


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


class OPENFILENAMEW(ctypes.Structure):  # noqa: N801 - the Windows name.
    _fields_ = [("lStructSize", wt.DWORD), ("hwndOwner", wt.HWND), ("hInstance", wt.HINSTANCE),
                ("lpstrFilter", ctypes.c_wchar_p), ("lpstrCustomFilter", ctypes.c_wchar_p), ("nMaxCustFilter", wt.DWORD),
                ("nFilterIndex", wt.DWORD), ("lpstrFile", ctypes.c_void_p), ("nMaxFile", wt.DWORD),
                ("lpstrFileTitle", ctypes.c_wchar_p), ("nMaxFileTitle", wt.DWORD), ("lpstrInitialDir", ctypes.c_wchar_p),
                ("lpstrTitle", ctypes.c_wchar_p), ("Flags", wt.DWORD), ("nFileOffset", wt.WORD),
                ("nFileExtension", wt.WORD), ("lpstrDefExt", ctypes.c_wchar_p), ("lCustData", ctypes.c_void_p),
                ("lpfnHook", ctypes.c_void_p), ("lpTemplateName", ctypes.c_wchar_p), ("pvReserved", ctypes.c_void_p),
                ("dwReserved", wt.DWORD), ("FlagsEx", wt.DWORD)]


PATH_MAX = 260  # MAX_PATH: the longest path the dialog hands back here.
# FILEMUSTEXIST | PATHMUSTEXIST | NOCHANGEDIR | HIDEREADONLY | NODEREFERENCELINKS | DONTADDTORECENT | EXPLORER, as
# Synapse_Overlay's apps.browse: a shortcut comes back as itself, never followed.
OFN_FLAGS = 0x1000 | 0x800 | 0x8 | 0x4 | 0x100000 | 0x2000000 | 0x80000


def browse_file(title, filters, owner=0):
    """Windows' open-file dialog (Synapse_Overlay apps.browse): title, and filters [{label, patterns}] as a menu
    entry's asks_file gives them; owner, a HUD window it stays above. The path picked, or None when the owner cancelled.
    Run on a thread of its own: the dialog runs its own message loop until he closes it."""
    spec = "".join(f"{f['label']} ({';'.join(f['patterns'])})\0{';'.join(f['patterns'])}\0" for f in filters) + "\0"
    buf = ctypes.create_unicode_buffer(PATH_MAX + 1)
    ofn = OPENFILENAMEW()
    ofn.lStructSize = ctypes.sizeof(OPENFILENAMEW)
    ofn.hwndOwner = owner or None
    ofn.lpstrFilter = spec
    ofn.nFilterIndex = 1
    ofn.lpstrFile = ctypes.cast(buf, ctypes.c_void_p)
    ofn.nMaxFile = PATH_MAX + 1
    ofn.lpstrTitle = title
    ofn.Flags = OFN_FLAGS
    ole32 = ctypes.WinDLL("ole32")
    inited = ole32.CoInitializeEx(None, 0x2) in (0, 1)  # COINIT_APARTMENTTHREADED: the dialog's shell parts need it.
    try:
        ok = ctypes.WinDLL("comdlg32").GetOpenFileNameW(ctypes.byref(ofn))
    finally:
        if inited:
            ole32.CoUninitialize()
    return buf.value if ok and buf.value else None


def rect(hwnd):
    r = wt.RECT()
    if not hwnd or not user32.GetWindowRect(H(hwnd), ctypes.byref(r)):
        return None
    return [r.left, r.top, r.right - r.left, r.bottom - r.top]


def cursor():
    """Where the cursor is (device px), (0, 0) if Windows cannot say."""
    pt = wt.POINT()
    return (pt.x, pt.y) if user32.GetCursorPos(ctypes.byref(pt)) else (0, 0)


def root(hwnd):
    """The top-level window a window belongs to (a WebView2 page draws in child windows of its form), or 0."""
    return (user32.GetAncestor(H(hwnd), GA_ROOT) or 0) if hwnd else 0


def hit(x, y):
    """The top-level window Windows sends a click at (x, y) to (device px): click-through windows (layered and
    transparent) are passed over as Windows passes over them."""
    return root(user32.WindowFromPoint(wt.POINT(int(x), int(y))) or 0)


def later(tick, mark):
    """Whether input tick (GetTickCount ms, as WM_INPUT carries) is after mark, across the 49.7-day wrap."""
    return mark is None or 0 < (tick - mark) & 0xFFFFFFFF < 0x80000000


def escape_down():
    """Whether Escape is held now (its state only: no key the owner types is read)."""
    return bool(user32.GetAsyncKeyState(VK_ESCAPE) & 0x8000)


def primary_button_down():
    vk = VK_RBUTTON if user32.GetSystemMetrics(SM_SWAPBUTTON) else VK_LBUTTON
    return bool(user32.GetAsyncKeyState(vk) & 0x8000)


def animations_on():
    """Windows' "Animation effects" (SPI_GETCLIENTAREAANIMATION), which a page sees as prefers-reduced-motion."""
    on = ctypes.c_int(1)
    if not user32.SystemParametersInfoW(0x1042, 0, ctypes.byref(on), 0):
        return True
    return bool(on.value)


def scale(hwnd):
    """Device pixels per page pixel for the window's monitor."""
    dpi = user32.GetDpiForWindow(H(hwnd)) if hwnd else 0
    return (dpi or 96) / 96


TEXT_SIZE_KEY, TEXT_SIZE_VALUE = r"Software\Microsoft\Accessibility", "TextScaleFactor"
TEXT_SIZE_RANGE = (100, 225)  # UISettings.TextScaleFactor's documented range, 1 to 2.25, as a percentage.


def text_scale():
    """Windows' text size (Settings > Accessibility > Text size) as a percentage: UISettings.TextScaleFactor, which
    Windows keeps in HKCU\\Software\\Microsoft\\Accessibility TextScaleFactor (a DWORD percentage; absent until it is
    first changed, so 100). WebView2 multiplies its pages by this unless their scale is pinned (Window.pin_scale)."""
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, TEXT_SIZE_KEY) as key:
            value, kind = winreg.QueryValueEx(key, TEXT_SIZE_VALUE)
    except OSError:
        return TEXT_SIZE_RANGE[0]
    if kind != winreg.REG_DWORD or not isinstance(value, int):
        return TEXT_SIZE_RANGE[0]
    return min(TEXT_SIZE_RANGE[1], max(TEXT_SIZE_RANGE[0], value))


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


def buttons(raw, swapped=False):
    """The primary button's presses and releases in one raw mouse report (RAWINPUT), in order ("down" | "up"), and
    whether the report is injected. The page acts only on the primary button (its click, and pointerdown with button
    0), so no other button is ever paired with a page click. Injected means it came with no device handle: input a
    program makes up (SendInput, mouse_event) has none, which Microsoft does not document but the IMP-0010 VM showed;
    Microsoft documents that a precision touchpad can give none too. Either way it fails closed: a report with no device
    never counts as the owner's hand on his mouse."""
    flags = raw.mouse.usButtonFlags
    down, up = (RIGHT_DOWN, RIGHT_UP) if swapped else (LEFT_DOWN, LEFT_UP)
    out = []
    if flags & down:
        out.append("down")
    if flags & up:
        out.append("up")
    return out, not raw.header.hDevice


class Clicks:
    """The primary mouse button's presses and releases as Windows saw them, from Raw Input (WM_INPUT,
    RIDEV_INPUTSINK) on a hidden message-only window on a thread of its own while start()ed: when, where (the cursor
    when Windows posted it, device pixels), the window Windows sent it to (hit()), its input tick and whether it came
    with no device (buttons()). The trusted ask surface counts only a press and release from a device, and each one
    once (take()). It also adds up the cursor's moves that
    came with real reports (moved()) and whether a device holds the primary button (held()), so an edit-mode drag
    follows the owner's hand and nothing a program makes up. Raw Input only gets a copy: Windows never waits for this
    thread, so it cannot slow the mouse or drop anything, and no window's input is taken."""

    def __init__(self, clock=time.monotonic, ticks=kernel32.GetTickCount):
        self.clock, self.ticks = clock, ticks  # ticks: Windows' input clock (ms), as WM_INPUT's time.
        self.lock = threading.Lock()  # Held only to read or write what was seen.
        self.changed = threading.Condition(self.lock)
        self.life = threading.Lock()  # start and stop one at a time, so there is never a second watcher.
        # The cursor's moves that came with real reports, added up (device px). Never reset: a drag reads it before and
        # during, so a stop and start mid-drag must not move the dock back by every move seen before the drag.
        self.real_moved = (0, 0)
        self._forget()
        self.thread, self.thread_id, self.on = None, 0, False
        self.on_press = None  # Called with the window hit by each press (any, real or not), outside the lock.

    def _forget(self):
        # (number, "down" | "up", at, x, y, injected, window hit, input tick), oldest first, not yet used by a page.
        self.events = []
        self.count = 0
        self.pt = None  # The cursor when the last report of any kind was posted (before that report moved it).
        self.mouse_last = False  # Whether that report was a real mouse's (its move is counted once the next comes).
        self.hand = None  # Where the last real report from a device that gives positions put the cursor.
        self.real_held = False

    def start(self):
        """Watch from now on (a press seen before start() never counts); returns whether it is watching."""
        with self.life:
            if self.thread is not None and self.thread.is_alive():
                return self.on
            with self.lock:
                self._forget()
            ready = threading.Event()
            self.thread = threading.Thread(target=self._run, args=(ready,), daemon=True, name="clicks")
            self.thread.start()
            ready.wait(5)
            return self.on

    def stop(self):
        with self.life:
            thread, tid = self.thread, self.thread_id
            if thread is not None and thread.is_alive() and tid:
                user32.PostThreadMessageW(tid, WM_QUIT, 0, 0)
                thread.join(5)
            with self.lock:
                self._forget()

    def take(self, match, timeout):
        """The presses and releases match(events) names (by their numbers), waiting up to timeout for it to name any:
        Windows posts the raw input here as it sends the click on to the page, so the page's message about the click
        can arrive first. Those named are used up: each real press and release counts for one page message at most.
        Returns them (oldest first), or [] if none."""
        with self.changed:
            got = self.changed.wait_for(lambda: match(list(self.events)), timeout)
            taken = [e for e in self.events if got and e[0] in got]
            self.events = [e for e in self.events if e not in taken]
            return taken

    def seen(self):
        with self.lock:
            return list(self.events)

    def moved(self):
        with self.lock:
            return self.real_moved

    def held(self):
        with self.lock:
            return self.real_held

    def record(self, injected, x, y, presses=(), hand=None, hit=0, tick=None):
        """One raw mouse report: where the cursor was when Windows posted it (before this report moves it, as the
        IMP-0010 VM showed), the primary button's presses and releases in it, and for a device that gives positions
        rather than moves (a pen tablet, a touch screen, remote desktop, a VM's tablet) where it puts the cursor. Only
        real reports' moves count as the owner's: a mouse's move is from its point to the next report's point (so a
        made-up move in between is not counted), a position device's from his last real position to this one (so
        a made-up move it undoes is not counted against him either). hit: the top-level window the presses went to;
        tick: the report's input time (WM_INPUT's), the ticks() clock when not given."""
        with self.changed:
            if self.pt is not None and self.mouse_last:
                self.real_moved = (self.real_moved[0] + x - self.pt[0], self.real_moved[1] + y - self.pt[1])
            if hand is not None and not injected:
                if self.hand is not None:
                    self.real_moved = (self.real_moved[0] + hand[0] - self.hand[0],
                                       self.real_moved[1] + hand[1] - self.hand[1])
                self.hand = hand
            self.pt, self.mouse_last = (x, y), not injected and hand is None
            for kind in presses:
                self.count += 1
                self.events.append((self.count, kind, self.clock(), x, y, injected, hit,
                                    self.ticks() if tick is None else tick))
                if not injected:
                    self.real_held = kind == "down"
            if presses:
                del self.events[:-KEEP]
                self.changed.notify_all()
        if "down" in presses and self.on_press is not None:
            self.on_press(hit)

    def _input(self, handle, pt, tick):
        raw, size = RAWINPUT(), wt.UINT(ctypes.sizeof(RAWINPUT))
        got = user32.GetRawInputData(H(handle), RID_INPUT, ctypes.byref(raw), ctypes.byref(size),
                                     ctypes.sizeof(RAWINPUTHEADER))
        if got in (0, 0xFFFFFFFF) or raw.header.dwType != RIM_TYPEMOUSE:
            return
        presses, injected = buttons(raw, bool(user32.GetSystemMetrics(SM_SWAPBUTTON)))
        hand = None
        if raw.mouse.usFlags & MOUSE_MOVE_ABSOLUTE:  # 0 to 65535 across the virtual desktop or the primary monitor.
            left, top, width, height = (76, 77, 78, 79) if raw.mouse.usFlags & MOUSE_VIRTUAL_DESKTOP else (-1, -1, 0, 1)
            m = [user32.GetSystemMetrics(i) if i >= 0 else 0 for i in (left, top, width, height)]
            hand = (m[0] + raw.mouse.lLastX * m[2] / 65536, m[1] + raw.mouse.lLastY * m[3] / 65536)
        self.record(injected, pt.x, pt.y, presses, hand, hit(pt.x, pt.y) if presses else 0, tick)

    def _run(self, ready):
        self.thread_id = kernel32.GetCurrentThreadId()
        hwnd = user32.CreateWindowExW(0, "STATIC", "Synapse HUD clicks", 0, 0, 0, 0, 0, HWND_MESSAGE, None, None, None)
        mouse = RAWINPUTDEVICE(1, 2, RIDEV_INPUTSINK, hwnd)  # Generic desktop mouse, even with no HUD window in front.
        self.on = bool(hwnd and user32.RegisterRawInputDevices(ctypes.byref(mouse), 1, ctypes.sizeof(RAWINPUTDEVICE)))
        ready.set()
        try:
            msg = wt.MSG()
            while self.on and user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                if msg.message == WM_INPUT:
                    self._input(msg.lParam, msg.pt, msg.time)  # pt: the cursor when Windows posted the message.
                user32.DispatchMessageW(ctypes.byref(msg))  # DefWindowProc frees the raw input.
        finally:
            if self.on:
                gone = RAWINPUTDEVICE(1, 2, RIDEV_REMOVE, None)
                user32.RegisterRawInputDevices(ctypes.byref(gone), 1, ctypes.sizeof(RAWINPUTDEVICE))
            if hwnd:
                user32.DestroyWindow(hwnd)
            self.on, self.thread_id = False, 0


def register_hotkey(ident, bits, vk):
    """Hold a global key for the calling thread (its WM_HOTKEY comes to that thread's queue), with MOD_NOREPEAT. False
    when Windows refuses it (another program holds it). Only the Hotkeys thread calls it; tests pass their own."""
    return bool(user32.RegisterHotKey(None, ident, bits | MOD_NOREPEAT, vk))


def unregister_hotkey(ident):
    user32.UnregisterHotKey(None, ident)


def key_report(handle):
    """One raw keyboard report (WM_INPUT's lParam) as (virtual key, down, injected), or None if it is not one.
    Injected means it came with no device handle, as buttons() reads a mouse report: a key a program makes up with
    SendInput or keybd_event has none, so it fails closed and never counts as the owner's hand on his keyboard."""
    raw, size = RAWKEYS(), wt.UINT(ctypes.sizeof(RAWKEYS))
    got = user32.GetRawInputData(H(handle), RID_INPUT, ctypes.byref(raw), ctypes.byref(size),
                                 ctypes.sizeof(RAWINPUTHEADER))
    if got in (0, 0xFFFFFFFF) or raw.header.dwType != RIM_TYPEKEYBOARD:
        return None
    return raw.keyboard.VKey, not raw.keyboard.Flags & RI_KEY_BREAK, not raw.header.hDevice


def watch_keyboard(hwnd, on):
    """Raw Input from every keyboard to hwnd (RIDEV_INPUTSINK: even with no HUD window in front), or no longer. Only
    the Hotkeys thread calls it; tests pass their own."""
    keyboard = RAWINPUTDEVICE(1, 6, RIDEV_INPUTSINK, hwnd) if on else RAWINPUTDEVICE(1, 6, RIDEV_REMOVE, None)
    return bool(user32.RegisterRawInputDevices(ctypes.byref(keyboard), 1, ctypes.sizeof(RAWINPUTDEVICE)))


def watch_desktops(on_switch):
    """on_switch() each time Windows switches the active desktop (EVENT_SYSTEM_DESKTOPSWITCH), on the calling thread
    (an out-of-context WinEvent hook is called on the thread that set it, from its message loop): Ctrl+Alt+Del, Win+L
    and a UAC prompt switch to Winlogon's secure desktop, where no Raw Input reaches the HUD, so a key let go there never
    sends its key-up here. Returns the call that unhooks it, or None if Windows refused the hook. Only the Hotkeys
    thread calls it; tests pass their own."""
    proc = WINEVENTPROC(lambda *_: on_switch())
    hook = user32.SetWinEventHook(EVENT_SYSTEM_DESKTOPSWITCH, EVENT_SYSTEM_DESKTOPSWITCH, None, proc, 0, 0,
                                  WINEVENT_OUTOFCONTEXT)
    if not hook:
        return None
    return lambda: (user32.UnhookWinEvent(hook), proc)  # proc kept alive with the hook.


class Hotkeys:
    """Synapse's own hotkeys held on a thread of its own (REQ-0032), as Synapse_Overlay's host holds its own on its
    hotkey thread (host.py:2104-2138): Windows posts WM_HOTKEY to the thread that registered the key, so registering,
    letting go and the presses all happen on this one. holder (core/hotkeys.Holder) decides which keys, through the
    register and unregister it was given; this thread runs it on want() and pause() (WM_APP_KEYS), every retry_s
    (a thread timer: a key another program held, or Synapse_Overlay's mutex, looked at again) and hands each press to
    on_press(action) on a thread of its own, so a slow action never holds up the keys. Every key is let go when it
    stops.

    Windows sends WM_HOTKEY for a key a program makes up (SendInput) as well as a real one, and the action runs as
    the owner. So this thread also watches the keyboard through Raw Input (watch: watch_keyboard, on a hidden
    message-only window, as Clicks watches the mouse; read: key_report) and a press counts only when every modifier
    its key needs is held on a keyboard device as WM_HOTKEY is handled (press()): held from a key-down that came with
    a device handle until its key-up from any source. Windows sends no Raw Input report for the key-down that makes a
    hotkey (docs/evidence/hotkeys/raw-input-probe.md), so the modifiers are what can be checked. A press without them
    does nothing and is logged, once until that action is pressed for real again. Every modifier held is let go when
    Windows switches the active desktop (watch_desktops): Ctrl+Alt+Del, Win+L and a UAC prompt take the keyboard to the
    secure desktop, the key-ups of the keys let go there never come here, and a press a program makes up afterwards
    must not count on them. If the keyboard or the desktop switches cannot be watched, no press counts (said once)."""

    def __init__(self, holder, on_press, retry_s, watch=watch_keyboard, read=key_report, desktops=watch_desktops):
        self.holder, self.on_press, self.retry_ms = holder, on_press, max(1000, int(retry_s * 1000))
        self.watch, self.read = watch, read  # The Raw Input boundary (tests pass their own).
        self.desktops = desktops  # The desktop switch boundary (tests pass their own).
        self.life = threading.Lock()
        self.thread, self.thread_id, self.on, self.keys_on = None, 0, False, False
        self.held = set()  # Modifiers (the record's names) held down on a keyboard device now.
        self.faked = set()  # Actions whose made-up press is logged, until they are pressed for real.
        # The launcher's Enter (take_enter): how many times Enter went down on a keyboard device, when it last did, the
        # window in front as it did and how many of those a launcher Enter has used; enter_held: down on a keyboard
        # device and not let go since, so its key repeats are not presses. Only that is kept of Enter, and nothing of
        # any other key.
        self.enter_lock, self.clock = threading.Lock(), time.monotonic
        self.enters, self.enter_at, self.enter_front, self.enters_used = 0, None, 0, 0
        self.enter_held = False

    def start(self):
        with self.life:
            if self.thread is not None and self.thread.is_alive():
                return self.on
            ready = threading.Event()
            self.thread = threading.Thread(target=self._run, args=(ready,), daemon=True, name="hotkeys")
            self.thread.start()
            ready.wait(5)
            return self.on

    def stop(self):
        with self.life:
            thread, tid = self.thread, self.thread_id
            if thread is not None and thread.is_alive() and tid:
                user32.PostThreadMessageW(tid, WM_QUIT, 0, 0)
                thread.join(5)

    def want(self, keys):
        """the owner's keys as the setting has them now: held without a restart if they changed."""
        if self.holder.set_want(keys):
            self._wake()

    def want_docks(self, names):
        """The docks' own keys the shown docks name now (core/autohide.py): held, and the rest let go, at once."""
        if self.holder.set_dock_want(names):
            self._wake()

    def pause(self, owner, on):
        """A Settings window waits on a key (on): every key is let go so the press reaches it; held again when it no
        longer waits."""
        if self.holder.pause(owner, on):
            self._wake()

    def _wake(self):
        tid = self.thread_id
        if tid:
            user32.PostThreadMessageW(tid, WM_APP_KEYS, 0, 0)

    def key(self, vk, down, injected):
        """One raw keyboard report: a modifier is held from its key-down on a keyboard device (one with no device,
        SendInput's, never counts) until its key-up from any source; an Enter key-down on a keyboard device is counted
        for take_enter, with the window in front as it went down, but not its key repeats (Raw Input reports each as
        another key-down): only the first down after a key-up on a keyboard device counts, so an Enter held since
        another app had the keyboard runs nothing in the launcher. Other keys are not kept."""
        if vk == VK_RETURN:
            if injected:  # A program's key-up never lets his held Enter repeat as new presses.
                return
            front = foreground() if down else 0
            with self.enter_lock:
                if down and not self.enter_held:
                    self.enters, self.enter_at, self.enter_front = self.enters + 1, self.clock(), front
                self.enter_held = down
            return
        name = self.holder.rules.modifier_vks.get(vk)
        if name is None:
            return
        if not down:
            self.held.discard(name)
        elif not injected:
            self.held.add(name)

    def switched(self):
        """Windows switched the active desktop: nothing held before counts (a key let go on the secure desktop sends no
        key-up here). A modifier still held down is held again by its next key-down repeat from the keyboard."""
        self.held.clear()
        with self.enter_lock:
            self.enters_used = self.enters  # Nor an Enter from before the switch.
            self.enter_held = False  # Its key-up may have been on the secure desktop: his next press counts.

    def take_enter(self, fresh_s, hwnd):
        """Whether Enter went down on a keyboard device within fresh_s seconds with window hwnd in front and no
        launcher Enter has used that press yet; used up if so, so one press runs one entry (the owner, 19 November 2026:
        Enter runs every launcher entry). A key a program makes up comes with no device and was never counted; nor was
        anything while the keyboard or the desktop switches were not watched (as press()); nor is an Enter pressed in
        another app, just before the launcher opened or while another window had the keyboard."""
        with self.enter_lock:
            fresh = self.enter_at is not None and self.clock() - self.enter_at <= fresh_s
            if self.keys_on and self.enters > self.enters_used and fresh and hwnd and self.enter_front == hwnd:
                self.enters_used = self.enters
                return True
            return False

    def press(self, action, bits):
        """Whether a WM_HOTKEY for action, its key's modifier bits as WM_HOTKEY gives them, is the owner's: every
        modifier those bits name is held on a keyboard device now. Bits that name no modifier never count."""
        rules = self.holder.rules
        need = rules.modifiers_of(bits)
        missing = [m for m in need if m not in self.held] if need else list(rules.modifiers)
        if self.keys_on and not missing:
            self.faked.discard(action)
            return True
        if self.keys_on and action not in self.faked:
            self.faked.add(action)
            self.holder.log(rules.word("faked", action=action, modifiers=" and ".join(missing)))
        return False

    def _input(self, handle):
        report = self.read(handle)
        if report is not None:
            self.key(*report)

    def _drain(self, msg):
        """The keyboard reports already waiting, read before a WM_HOTKEY is judged: GetMessage hands out posted
        messages (WM_HOTKEY) before input ones (WM_INPUT), so the keys behind the press (SendInput's) may still be
        queued, and a key-up among them lets go of its modifier first."""
        while user32.PeekMessageW(ctypes.byref(msg), None, WM_INPUT, WM_INPUT, PM_REMOVE):
            self._input(msg.lParam)
            user32.DispatchMessageW(ctypes.byref(msg))  # DefWindowProc frees the raw input.

    def _run(self, ready):
        msg, waiting = wt.MSG(), wt.MSG()
        user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)  # This thread's message queue, before any key.
        self.thread_id = kernel32.GetCurrentThreadId()
        timer = 0
        hwnd = user32.CreateWindowExW(0, "STATIC", "Synapse HUD keys", 0, 0, 0, 0, 0, HWND_MESSAGE, None, None, None)
        self.held, self.faked, self.enter_held = set(), set(), False
        watching = bool(hwnd and self.watch(hwnd, True))
        unhook = self.desktops(self.switched)
        self.keys_on = watching and unhook is not None
        if not self.keys_on:
            self.holder.log(self.holder.rules.word("unwatched"))
        try:
            self.holder.apply()
            timer = user32.SetTimer(None, 0, self.retry_ms, None)  # WM_TIMER in this thread's queue.
            self.on = True
            ready.set()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                try:
                    if msg.message == WM_INPUT:
                        self._input(msg.lParam)
                        user32.DispatchMessageW(ctypes.byref(msg))  # DefWindowProc frees the raw input.
                    elif msg.message == WM_HOTKEY:
                        ident, bits = int(msg.wParam), int(msg.lParam) & 0xFFFF
                        self._drain(waiting)
                        action = self.holder.action(ident)
                        if action is not None and self.press(action, bits):
                            threading.Thread(target=self.on_press, args=(action,), daemon=True,
                                             name="hotkey-press").start()
                    elif msg.message == WM_APP_KEYS:
                        self.holder.apply()
                    elif msg.message == WM_TIMER:
                        self.holder.retry()
                except Exception as e:  # noqa: BLE001 - logged; the keys already held keep working.
                    self.holder.log(f"hotkeys: {type(e).__name__}: {e}")
        finally:
            ready.set()
            if timer:
                user32.KillTimer(None, timer)
            self.holder.release()
            if unhook is not None:
                unhook()
            if watching:
                self.watch(None, False)
            if hwnd:
                user32.DestroyWindow(hwnd)
            self.on, self.keys_on, self.thread_id = False, False, 0
