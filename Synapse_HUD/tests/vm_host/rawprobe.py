"""Where Windows says the cursor is on each raw mouse report (review B loop 2, IMP-0010): runs hidden in the Windows VM
only. Watches with the host's own win32.Clicks and logs every report (injected, the message's cursor point, the raw
flags and lLastX/lLastY), while it makes up absolute moves to known points; hardware moves come from qclick.py on
linux-host during its SECONDS. Log: C:/hud/rawprobe.log."""
import ctypes
import sys
import time

sys.path.insert(0, "C:/hud/app")
from synapse_hud.host import win32  # noqa: E402

win32.dpi_aware()
out = open("C:/hud/rawprobe.log", "w", encoding="utf-8")
clicks = win32.Clicks()
real_input = clicks._input


def logged(handle, pt):
    raw, size = win32.RAWINPUT(), win32.wt.UINT(ctypes.sizeof(win32.RAWINPUT))
    win32.user32.GetRawInputData(win32.H(handle), win32.RID_INPUT, ctypes.byref(raw), ctypes.byref(size),
                                 ctypes.sizeof(win32.RAWINPUTHEADER))
    out.write(f"{time.monotonic():.3f} injected={not raw.header.hDevice} pt=({pt.x},{pt.y})"
              f" flags=0x{raw.mouse.usFlags:x} last=({raw.mouse.lLastX},{raw.mouse.lLastY}) buttons=0x{raw.mouse.usButtonFlags:x}"
              f" cursor_now={win32.cursor_now()}\n")
    out.flush()
    real_input(handle, pt)


def cursor_now():
    p = win32.wt.POINT()
    win32.user32.GetCursorPos(ctypes.byref(p))
    return p.x, p.y


win32.cursor_now = cursor_now
clicks._input = logged
print("watching", clicks.start(), file=out, flush=True)
for x, y in ((100, 100), (500, 500), (200, 300)):
    out.write(f"-- making up an absolute move to ({x},{y})\n")
    out.flush()
    user32 = ctypes.WinDLL("user32")
    user32.mouse_event(0x8001, round(x * 65535 / 1279), round(y * 65535 / 799), 0, 0)
    time.sleep(0.5)
out.write("-- making up a relative move by (40,0)\n")
out.flush()
ctypes.WinDLL("user32").mouse_event(0x1, 40, 0, 0, 0)
time.sleep(float(sys.argv[1]) if len(sys.argv) > 1 else 20)
clicks.stop()
out.write("done\n")
