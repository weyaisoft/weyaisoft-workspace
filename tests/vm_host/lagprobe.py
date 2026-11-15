"""Click delay probe for the IMP-0010 VM proof (runs only in the throwaway Windows VM, with pythonw).
A plain window at (40, 540), 250 x 140, that takes each left press twice: as raw input (WM_INPUT, posted as Windows
reads the device) and as the ordinary WM_LBUTTONDOWN Windows delivers after any low-level mouse hooks have run. It
logs the gap between the two (QueryPerformanceCounter, ms) to C:/hud/lag.log, so a slower mouse path shows as a
bigger gap. Usage: pythonw lagprobe.py"""
import ctypes
import ctypes.wintypes as wt
import time

u = ctypes.WinDLL("user32")
k = ctypes.WinDLL("kernel32")
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
u.DefWindowProcW.restype, u.DefWindowProcW.argtypes = ctypes.c_ssize_t, [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
u.CreateWindowExW.restype = wt.HWND
u.CreateWindowExW.argtypes = [wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                              ctypes.c_int, wt.HWND, wt.HMENU, wt.HINSTANCE, ctypes.c_void_p]


class WNDCLASSW(ctypes.Structure):
    _fields_ = [("style", wt.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int),
                ("cbWndExtra", ctypes.c_int), ("hInstance", wt.HINSTANCE), ("hIcon", wt.HICON),
                ("hCursor", wt.HANDLE), ("hbrBackground", wt.HBRUSH), ("lpszMenuName", wt.LPCWSTR),
                ("lpszClassName", wt.LPCWSTR)]


class RID(ctypes.Structure):
    _fields_ = [("page", wt.USHORT), ("usage", wt.USHORT), ("flags", wt.DWORD), ("hwnd", wt.HWND)]


class RAW(ctypes.Structure):
    _fields_ = [("type", wt.DWORD), ("size", wt.DWORD), ("dev", ctypes.c_void_p), ("wp", wt.WPARAM),
                ("usFlags", wt.USHORT), ("pad", wt.USHORT), ("buttons", wt.USHORT), ("data", wt.USHORT),
                ("rest", wt.ULONG * 4)]


proc = WNDPROC(lambda h, m, w, l: u.DefWindowProcW(h, m, w, l))
wc = WNDCLASSW(lpfnWndProc=proc, lpszClassName="LagProbe", hbrBackground=ctypes.c_void_p(6))
u.RegisterClassW(ctypes.byref(wc))
hwnd = u.CreateWindowExW(0x8, "LagProbe", "LagProbe", 0x10C00000, 40, 540, 250, 140, None, None, None, None)
u.ShowWindow(hwnd, 5)
u.ShowWindow(hwnd, 5)
rid = RID(1, 2, 0x100, hwnd)
u.RegisterRawInputDevices(ctypes.byref(rid), 1, ctypes.sizeof(RID))
freq, now = ctypes.c_int64(), ctypes.c_int64()
k.QueryPerformanceFrequency(ctypes.byref(freq))
raw_at = None
msg = wt.MSG()
out = open("C:/hud/lag.log", "a", buffering=1)
out.write(f"probe up {time.strftime('%H:%M:%S')}\n")
while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
    k.QueryPerformanceCounter(ctypes.byref(now))
    if msg.message == 0xFF:
        raw, size = RAW(), wt.UINT(ctypes.sizeof(RAW))
        u.GetRawInputData(ctypes.c_void_p(msg.lParam), 0x10000003, ctypes.byref(raw), ctypes.byref(size), 24)
        if raw.buttons & 0x1:
            raw_at = now.value
    elif msg.message == 0x201 and raw_at is not None:
        out.write(f"gap_ms {(now.value - raw_at) * 1000 / freq.value:.3f}\n")
        raw_at = None
    u.TranslateMessage(ctypes.byref(msg))
    u.DispatchMessageW(ctypes.byref(msg))
