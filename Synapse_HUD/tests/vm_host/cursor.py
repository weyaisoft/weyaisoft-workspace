"""The cursor shape Windows reports right now (GetCursorInfo), named against the shared system cursors, and the window
under it. VM-only probe: a QEMU screendump does not draw the pointer."""
import ctypes
from ctypes import wintypes as w

u = ctypes.windll.user32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
u.LoadCursorW.restype = w.HANDLE
u.WindowFromPoint.restype = w.HWND
u.GetAncestor.restype = w.HWND
NAMES = {32512: "arrow", 32513: "ibeam", 32514: "wait", 32515: "cross", 32516: "uparrow", 32642: "size-nwse",
         32643: "size-nesw", 32644: "size-we", 32645: "size-ns", 32646: "size-all (move)", 32648: "no",
         32649: "hand", 32650: "appstarting"}
shared = {u.LoadCursorW(None, ctypes.c_void_p(k)): v for k, v in NAMES.items()}


class CI(ctypes.Structure):
    _fields_ = [("cbSize", w.DWORD), ("flags", w.DWORD), ("hCursor", w.HANDLE), ("pt", w.POINT)]


ci = CI(cbSize=ctypes.sizeof(CI))
if not u.GetCursorInfo(ctypes.byref(ci)):
    raise SystemExit(f"GetCursorInfo failed: {ctypes.GetLastError()}")
top = u.GetAncestor(u.WindowFromPoint(ci.pt), 2)
b = ctypes.create_unicode_buffer(256)
u.GetWindowTextW(top, b, 256)
print(f"cursor at ({ci.pt.x},{ci.pt.y}) shape {shared.get(ci.hCursor, 'other 0x%x' % (ci.hCursor or 0))} "
      f"over '{b.value}'")
