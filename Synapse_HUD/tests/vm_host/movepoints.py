"""Can the host tell a pointer moved by SetCursorPos (no raw input) from one moved by the hand (review B loop 3,
IMP-0010, A's T6)? Runs hidden in the Windows VM only. Logs every raw mouse report (its message time and point,
injected, raw data) with what GetMouseMovePointsEx's history holds for that point, while this program moves the
cursor with SetCursorPos and with mouse_event at known moments; hardware moves and clicks come from qclick.py on
linux-host during SECONDS. Log: C:/hud/movepoints.log.
Usage: movepoints.py [SECONDS]"""
import ctypes
import ctypes.wintypes as wt
import sys
import threading
import time

sys.path.insert(0, "C:/hud/app")
from synapse_hud.host import win32  # noqa: E402

win32.dpi_aware()
u = win32.user32
out = open("C:/hud/movepoints.log", "w", encoding="utf-8")
lock = threading.Lock()


class MOUSEMOVEPOINT(ctypes.Structure):  # noqa: N801
    _fields_ = [("x", ctypes.c_int), ("y", ctypes.c_int), ("time", wt.DWORD), ("dwExtraInfo", ctypes.c_size_t)]


u.GetMouseMovePointsEx.restype = ctypes.c_int
u.GetMouseMovePointsEx.argtypes = [wt.UINT, ctypes.POINTER(MOUSEMOVEPOINT), ctypes.POINTER(MOUSEMOVEPOINT),
                                   ctypes.c_int, wt.DWORD]
u.GetTickCount = ctypes.WinDLL("kernel32").GetTickCount
GMMP_USE_DISPLAY_POINTS = 1


def log(line):
    with lock:
        out.write(f"{time.monotonic():.3f} {line}\n")
        out.flush()


def history(x, y, t=0, n=4):
    """The newest n points of the history up to and including (x, y[, t]), newest first, or the error."""
    pt, buf = MOUSEMOVEPOINT(x, y, t, 0), (MOUSEMOVEPOINT * 64)()
    got = u.GetMouseMovePointsEx(ctypes.sizeof(MOUSEMOVEPOINT), ctypes.byref(pt), buf, 64, GMMP_USE_DISPLAY_POINTS)
    if got < 0:
        return f"none (error {ctypes.get_last_error()})"
    return " ".join(f"({p.x},{p.y})@{p.time}" for p in buf[:min(got, n)]) + f" [{got}]"


def cursor():
    p = wt.POINT()
    u.GetCursorPos(ctypes.byref(p))
    return p.x, p.y


def watch(ready):
    hwnd = u.CreateWindowExW(0, "STATIC", "movepoints", 0, 0, 0, 0, 0, win32.HWND_MESSAGE, None, None, None)
    dev = win32.RAWINPUTDEVICE(1, 2, win32.RIDEV_INPUTSINK, hwnd)
    log(f"watching {bool(u.RegisterRawInputDevices(ctypes.byref(dev), 1, ctypes.sizeof(win32.RAWINPUTDEVICE)))}")
    ready.set()
    msg = wt.MSG()
    while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        if msg.message == win32.WM_INPUT:
            raw, size = win32.RAWINPUT(), wt.UINT(ctypes.sizeof(win32.RAWINPUT))
            u.GetRawInputData(win32.H(msg.lParam), win32.RID_INPUT, ctypes.byref(raw), ctypes.byref(size),
                              ctypes.sizeof(win32.RAWINPUTHEADER))
            m = raw.mouse
            log(f"raw time={msg.time} pt=({msg.pt.x},{msg.pt.y}) injected={not raw.header.hDevice} "
                f"flags=0x{m.usFlags:x} last=({m.lLastX},{m.lLastY}) buttons=0x{m.usButtonFlags:x} "
                f"cursor_now={cursor()} history_at_pt: {history(msg.pt.x, msg.pt.y)}")
        u.DispatchMessageW(ctypes.byref(msg))


ready = threading.Event()
threading.Thread(target=watch, args=(ready,), daemon=True).start()
ready.wait(5)
seconds = float(sys.argv[1]) if len(sys.argv) > 1 else 30
time.sleep(2)
for label, act in (("SetCursorPos to (400,300)", lambda: u.SetCursorPos(400, 300)),
                   ("SetCursorPos by (+60,0)", lambda: u.SetCursorPos(cursor()[0] + 60, cursor()[1])),
                   ("mouse_event relative (+40,0)", lambda: u.mouse_event(0x1, 40, 0, 0, 0)),
                   ("mouse_event absolute to (700,500)", lambda: u.mouse_event(0x8001, round(700 * 65535 / 1279),
                                                                              round(500 * 65535 / 799), 0, 0))):
    before = cursor()
    act()
    time.sleep(0.2)
    now = cursor()
    log(f"-- {label}: cursor {before} -> {now} tick={u.GetTickCount()} history_at_cursor: {history(*now)}")
    time.sleep(1)
log("-- hardware window open")
time.sleep(seconds)
log("done")
