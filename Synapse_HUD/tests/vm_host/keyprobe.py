"""What Raw Input shows for a hotkey press (PR 249 review A), with the HUD's own win32.watch_keyboard and the raw report
read as win32.key_report reads it: holds Ctrl+Alt+F9 on a hidden message-only window's thread for SECS seconds and logs
every WM_INPUT (virtual key, flags, device handle, GetRawInputData's result, input time) and every WM_HOTKEY (with
whether a WM_INPUT was still waiting in the queue when it was taken), in the order the thread got them. Runs only in
the Windows VM. Usage: keyprobe.py SECS OUTFILE"""
import ctypes
import ctypes.wintypes as wt
import sys
import time

sys.path.insert(0, "C:/hud/app")
from synapse_hud.host import win32 as w  # noqa: E402

secs, out = float(sys.argv[1]), open(sys.argv[2], "w", buffering=1)
u = w.user32
msg, peek = wt.MSG(), wt.MSG()
u.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)
hwnd = u.CreateWindowExW(0, "STATIC", "keyprobe", 0, 0, 0, 0, 0, w.HWND_MESSAGE, None, None, None)
out.write(f"hwnd {hwnd} watch {w.watch_keyboard(hwnd, True)} hotkey {u.RegisterHotKey(None, 1, 0x3 | 0x4000, 0x78)}\n")
timer = u.SetTimer(None, 0, int(secs * 1000), None)
n, t0 = 0, time.monotonic()
while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
    n += 1
    if msg.message == w.WM_INPUT:
        raw, size = w.RAWKEYS(), wt.UINT(ctypes.sizeof(w.RAWKEYS))
        got = u.GetRawInputData(w.H(msg.lParam), w.RID_INPUT, ctypes.byref(raw), ctypes.byref(size),
                                ctypes.sizeof(w.RAWINPUTHEADER))
        k = raw.keyboard
        out.write(f"{n} input type {raw.header.dwType} vk {k.VKey:#04x} flags {k.Flags:#x} make {k.MakeCode:#x} "
                  f"device {raw.header.hDevice} got {got} size {size.value} time {msg.time} "
                  f"at {time.monotonic() - t0:.3f}\n")
        u.DispatchMessageW(ctypes.byref(msg))
    elif msg.message == w.WM_HOTKEY:
        waiting = u.PeekMessageW(ctypes.byref(peek), None, w.WM_INPUT, w.WM_INPUT, 0)
        out.write(f"{n} hotkey id {msg.wParam} lparam {msg.lParam:#x} time {msg.time} input waiting {bool(waiting)} "
                  f"at {time.monotonic() - t0:.3f}\n")
    elif msg.message == w.WM_TIMER:
        break
u.UnregisterHotKey(None, 1)
w.watch_keyboard(None, False)
out.write("done\n")
