"""PR 284 review B, VM only: does Windows refuse SetWindowDisplayAffinity on a layered window? Two plain windows of this
process: A as the HUD's docks are made (kept out before it is layered), then let in, layered while let in (the case
0c57e9f3 defers) and kept out again; B layered first and kept out after (the spike's control,
docs/evidence/vm-and-window-spikes.md: error 8)."""
import ctypes
from ctypes import wintypes

u = ctypes.WinDLL("user32", use_last_error=True)
u.CreateWindowExW.restype = wintypes.HWND
u.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int,
                              ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.HMENU,
                              wintypes.HINSTANCE, wintypes.LPVOID]
u.GetWindowLongPtrW.restype = ctypes.c_ssize_t
u.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
LAYERED, GWL_EXSTYLE, POPUP_VISIBLE = 0x80000, -20, 0x80000000 | 0x10000000


def make(x):
    return u.CreateWindowExW(0, "STATIC", "probe", POPUP_VISIBLE, x, 100, 200, 100, None, None, None, None)


def affinity(h, value):
    ok = u.SetWindowDisplayAffinity(h, value)
    err = ctypes.get_last_error() if not ok else 0
    got = wintypes.DWORD()
    u.GetWindowDisplayAffinity(h, ctypes.byref(got))
    return f"set 0x{value:x}: returned {ok} (error {err}), reads 0x{got.value:x}"


def layer(h):
    u.SetWindowLongPtrW(h, GWL_EXSTYLE, u.GetWindowLongPtrW(h, GWL_EXSTYLE) | LAYERED)
    return f"layered: ex 0x{u.GetWindowLongPtrW(h, GWL_EXSTYLE):x}"


a, b = make(100), make(400)
print("A (kept out before layering, as a dock):")
print(" ", affinity(a, 0x11))
print(" ", affinity(a, 0x0), "(let in for a picture)")
print(" ", layer(a), "(made click-through while let in)")
print(" ", affinity(a, 0x11), "(kept out again)")
print("B (layered first, the spike's control):")
print(" ", layer(b))
print(" ", affinity(b, 0x11))
