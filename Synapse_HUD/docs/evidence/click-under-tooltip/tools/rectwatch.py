"""VM-only probe: logs every HUD window's rect (device px) and DWM cloak state each time either changes, polled every
2 ms for SECONDS, to OUT. Run hidden in the guest: pythonw rectwatch.py SECONDS OUT."""
import ctypes
import sys
import time
from ctypes import wintypes as w

u, dwm = ctypes.windll.user32, ctypes.windll.dwmapi
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
seconds, out = float(sys.argv[1]), sys.argv[2]
hwnds = {}


@ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
def each(h, _):
    n = u.GetWindowTextLengthW(h)
    b = ctypes.create_unicode_buffer(n + 1)
    u.GetWindowTextW(h, b, n + 1)
    if b.value.startswith("Synapse HUD "):
        hwnds[b.value[12:]] = h
    return True


u.EnumWindows(each, 0)
seen, t0 = {}, time.perf_counter()
with open(out, "w", encoding="utf-8") as f:
    f.write(f"windows {sorted(hwnds)}\n")
    while time.perf_counter() - t0 < seconds:
        for name, h in hwnds.items():
            r, c = w.RECT(), ctypes.c_int(0)
            u.GetWindowRect(h, ctypes.byref(r))
            dwm.DwmGetWindowAttribute(h, 14, ctypes.byref(c), 4)  # DWMWA_CLOAKED
            now = (r.left, r.top, r.right - r.left, r.bottom - r.top, c.value)
            if seen.get(name) != now:
                seen[name] = now
                f.write(f"{(time.perf_counter() - t0) * 1000:.1f} {name} [{now[0]}, {now[1]}, {now[2]}, {now[3]}]"
                        f"{' cloaked' if now[4] else ''}\n")
                f.flush()
        time.sleep(0.002)
