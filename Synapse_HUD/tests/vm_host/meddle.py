"""Another program meddling while the owner clicks or drags (review B loop 2, IMP-0010). Runs hidden in the Windows VM
only (run.ps1 step meddle), once, then exits; what it saw goes to C:/hud/meddle.log.
  click            as soon as the primary button is let go, clicks again at the cursor with mouse_event (inside the
                   host's wait for the real click's raw input)
  move DELAY DX    DELAY s after the button goes down, moves the cursor DX right with mouse_event (injected raw input)
  setpos DELAY DX  the same with SetCursorPos (no raw input at all)
  post DOCK        as soon as the primary button is let go, posts a click at the cursor straight to the page of the
                   HUD window of dock DOCK (WM_LBUTTONDOWN and WM_LBUTTONUP to its WebView2 input window: no raw input,
                   and it reaches a click-through window too); review B loop 3
Logs the cursor when the button went down, before and after its own move, and when the button came up."""
import ctypes
import ctypes.wintypes as wt
import sys
import time

user32 = ctypes.WinDLL("user32")
user32.FindWindowW.restype = wt.HWND
user32.PostMessageW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))  # Device pixels, like the host.
MOVE, DOWN, UP = 0x1, 0x2, 0x4
out = open("C:/hud/meddle.log", "a", encoding="utf-8")


def log(line):
    out.write(f"{time.strftime('%H:%M:%S')} {line}\n")
    out.flush()


def cursor():
    pt = wt.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return pt.x, pt.y


def held():
    return bool(user32.GetAsyncKeyState(1) & 0x8000)


def wait(test, limit=60):
    end = time.monotonic() + limit
    while not test():
        if time.monotonic() > end:
            log("gave up waiting")
            sys.exit(1)
        time.sleep(0.002)


mode = sys.argv[1]
log(f"{mode} {sys.argv[2:]}: waiting")
wait(held)
log(f"down at {cursor()}")
if mode == "post":
    wait(lambda: not held())
    x, y = cursor()
    title = f"Synapse HUD {sys.argv[2]}"
    top = user32.FindWindowW(None, title)
    found = []
    each = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def child(hwnd, _):
        name = ctypes.create_unicode_buffer(64)
        user32.GetClassNameW(hwnd, name, 64)
        if name.value == "Chrome_RenderWidgetHostHWND":
            found.append(hwnd)
        return True

    user32.EnumChildWindows(top, each(child), 0)
    if not found:
        log(f"up at {(x, y)}; no page input window under '{title}' (0x{top or 0:x})")
        sys.exit(1)
    pt = wt.POINT(x, y)
    user32.ScreenToClient(found[0], ctypes.byref(pt))
    lp = (pt.y & 0xFFFF) << 16 | (pt.x & 0xFFFF)
    for msg, wp in ((0x0200, 0), (0x0201, 1), (0x0202, 0)):  # WM_MOUSEMOVE, WM_LBUTTONDOWN (MK_LBUTTON), WM_LBUTTONUP
        user32.PostMessageW(found[0], msg, wp, lp)
        time.sleep(0.03)
    log(f"up at {(x, y)}; posted a click at client {(pt.x, pt.y)} to 0x{found[0]:x} in '{title}'")
elif mode == "click":
    wait(lambda: not held())
    log(f"up at {cursor()}; clicking there with mouse_event")
    user32.mouse_event(DOWN, 0, 0, 0, 0)
    user32.mouse_event(UP, 0, 0, 0, 0)
else:
    time.sleep(float(sys.argv[2]))
    dx, before = int(sys.argv[3]), cursor()
    if mode == "move":
        user32.mouse_event(MOVE, dx, 0, 0, 0)
    else:
        user32.SetCursorPos(before[0] + dx, before[1])
    after = cursor()
    log(f"moved the cursor from {before} to {after}: {after[0] - before[0]},{after[1] - before[1]} made up")
    wait(lambda: not held())
    log(f"up at {cursor()}")
