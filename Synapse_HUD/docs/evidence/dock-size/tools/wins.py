"""Device-pixel rects of every visible top-level window owned by a python or WebView2 process (per-monitor DPI
aware), plus Windows' text size and the display DPI. VM-only probe for issue 171: runs in the guest, changes nothing."""
import ctypes
import winreg
from ctypes import wintypes as w
u, k = ctypes.windll.user32, ctypes.windll.kernel32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
def exe(pid):
    h = k.OpenProcess(0x1000, False, pid)
    if not h:
        return "?"
    b = ctypes.create_unicode_buffer(520); n = w.DWORD(520)
    k.QueryFullProcessImageNameW(h, 0, b, ctypes.byref(n)); k.CloseHandle(h)
    return b.value.rsplit("\\", 1)[-1].lower()
rows = []
@ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
def each(h, _):
    if not u.IsWindowVisible(h):
        return True
    pid = w.DWORD(); u.GetWindowThreadProcessId(h, ctypes.byref(pid)); name = exe(pid.value)
    if not (name.startswith("python") or name.startswith("msedgewebview2")):
        return True
    t = ctypes.create_unicode_buffer(256); u.GetWindowTextW(h, t, 256)
    c = ctypes.create_unicode_buffer(256); u.GetClassNameW(h, c, 256)
    r = w.RECT(); u.GetWindowRect(h, ctypes.byref(r))
    rows.append(f"{name} pid {pid.value} dpi {u.GetDpiForWindow(h)} [{r.left}, {r.top}, {r.right - r.left}x{r.bottom - r.top}] "
                f"class {c.value!r} title {t.value!r}")
    return True
u.EnumWindows(each, 0)
try:
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Accessibility") as key:
        text = winreg.QueryValueEx(key, "TextScaleFactor")[0]
except OSError:
    text = "unset (100)"
print(f"TextScaleFactor {text}; system DPI {u.GetDpiForSystem()}")
print("\n".join(sorted(rows)))
