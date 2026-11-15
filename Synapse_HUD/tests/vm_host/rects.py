"""Device-pixel rects of the HUD's windows (per-monitor DPI aware), and the work area. VM-only probe."""
import ctypes
from ctypes import wintypes as w
u = ctypes.windll.user32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
out = []
@ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
def each(h, _):
    n = u.GetWindowTextLengthW(h)
    b = ctypes.create_unicode_buffer(n + 1)
    u.GetWindowTextW(h, b, n + 1)
    if b.value.startswith("Synapse HUD") and u.IsWindowVisible(h):
        r = w.RECT(); u.GetWindowRect(h, ctypes.byref(r))
        out.append(f"{b.value[12:]}: [{r.left}, {r.top}, {r.right - r.left}, {r.bottom - r.top}]")
    return True
u.EnumWindows(each, 0)
r = w.RECT(); u.SystemParametersInfoW(0x30, 0, ctypes.byref(r), 0)
print(f"work [{r.left}, {r.top}, {r.right}, {r.bottom}]; " + "; ".join(sorted(out)))
