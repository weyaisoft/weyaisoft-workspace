"""Presses a key combination with SendInput, as a program in the guest would fake it (PR 249 review A: a hotkey a
program makes up must do nothing). Runs only in the Windows VM, never on the owner's PC: it sends keys.
Usage: fakekeys.py VK [VK ...]   virtual keys in hex, pressed in order and let go in reverse (11 12 08: Ctrl+Alt+Backspace)
Prints how many of the inputs Windows took."""
import ctypes
import ctypes.wintypes as wt
import sys

KEYEVENTF_KEYUP = 0x2


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wt.WORD), ("wScan", wt.WORD), ("dwFlags", wt.DWORD), ("time", wt.DWORD),
                ("dwExtraInfo", ctypes.c_size_t)]


class MOUSEINPUT(ctypes.Structure):  # In the union only so INPUT has Windows' size.
    _fields_ = [("dx", wt.LONG), ("dy", wt.LONG), ("mouseData", wt.DWORD), ("dwFlags", wt.DWORD), ("time", wt.DWORD),
                ("dwExtraInfo", ctypes.c_size_t)]


class INPUT(ctypes.Structure):
    class _U(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]
    _anonymous_ = ("u",)
    _fields_ = [("type", wt.DWORD), ("u", _U)]


vks = [int(v, 16) for v in sys.argv[1:]]
events = [(vk, 0) for vk in vks] + [(vk, KEYEVENTF_KEYUP) for vk in reversed(vks)]
inputs = (INPUT * len(events))(*[INPUT(type=1, ki=KEYBDINPUT(wVk=vk, dwFlags=flags)) for vk, flags in events])
user32 = ctypes.WinDLL("user32", use_last_error=True)
user32.SendInput.argtypes = [wt.UINT, ctypes.POINTER(INPUT), ctypes.c_int]
sent = user32.SendInput(len(events), inputs, ctypes.sizeof(INPUT))
print(f"SendInput took {sent} of {len(events)} inputs (error {ctypes.get_last_error()})")
