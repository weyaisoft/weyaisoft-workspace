"""Off-screen capture for the render tool (ARC-0012): a render job drawn by WebView2 itself and captured with WebView2's
own capture, so the image comes from the same engine as the live window, with nothing shown on screen.

capture(job, timeout_s) copies the render page (render.html, render.js, render.css) and the drawing engine (draw.js,
draw.css) into a new temp folder with the job as job.js, and runs `python -m synapse_hud.core.capture FOLDER` as a
hidden child process (CREATE_NO_WINDOW). The child opens one pywebview window, created hidden as a tool window
(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, set before pywebview first shows it, with the foreground locked only until that
first show is over; see main) and shown without activation at -32000, -32000: it never becomes the foreground window,
has no taskbar or Alt+Tab tile and is on no monitor, but WebView2 draws it. When the page has drawn (window.RENDER), the
child sizes the page to the sheet (DevTools Emulation.setDeviceMetricsOverride, at the monitor's scale) and captures
it (Page.captureScreenshot from the surface, beyond the window's viewport), writes out.png and report.json and closes.
The temp folder is removed afterwards. The window, the process and the folder last only as long as one render.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PAGE_FILES = ("render.html", "render.js", "render.css", "draw.js", "draw.css")
CREATE_NO_WINDOW = 0x08000000
OFF_SCREEN = -32000
GWL_EXSTYLE, WS_EX_TOOLWINDOW, WS_EX_NOACTIVATE, SW_SHOWNOACTIVATE = -20, 0x80, 0x08000000, 4
LSFW_LOCK, LSFW_UNLOCK = 1, 2
CDP_WAIT_MS = 60000


class CaptureError(RuntimeError):
    """A render the page or WebView2 could not finish, in plain words."""


def capture(job, timeout_s):
    """{"png": bytes, "width", "height", "report"} for a render job (see renders.py), drawn and captured off-screen."""
    from synapse_hud.pages import PAGES

    from .renders import job_json
    folder = Path(tempfile.mkdtemp(prefix="hud-render-"))
    try:
        for name in PAGE_FILES:
            shutil.copy(PAGES / name, folder / name)
        (folder / "job.js").write_text(job_json(job), encoding="utf-8")
        flags = CREATE_NO_WINDOW if sys.platform == "win32" else 0
        try:
            subprocess.run([sys.executable, "-m", "synapse_hud.core.capture", str(folder)], cwd=str(ROOT),
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           timeout=timeout_s, creationflags=flags, check=False)
        except subprocess.TimeoutExpired:
            raise CaptureError(f"the render did not finish within {timeout_s} s") from None
        error = folder / "error.json"
        if error.exists():
            raise CaptureError("the render failed: " + json.loads(error.read_text(encoding="utf-8"))["error"][:300])
        if not (folder / "out.png").exists():
            raise CaptureError("the render process ended without an image")
        report = json.loads((folder / "report.json").read_text(encoding="utf-8"))
        return {"png": (folder / "out.png").read_bytes(), **report}
    finally:
        shutil.rmtree(folder, ignore_errors=True)


# The child process.

def _cdp(win, method, params):
    from System import Func, Type
    box = {}

    def start():
        box["task"] = win.native.webview.CoreWebView2.CallDevToolsProtocolMethodAsync(method, json.dumps(params))
    win.native.Invoke(Func[Type](start))  # CoreWebView2 is used on its UI thread only.
    task = box["task"]
    if not task.Wait(CDP_WAIT_MS):
        raise CaptureError(f"WebView2 did not answer {method}")
    return json.loads(str(task.Result))


def _tool_window(win):
    """Before pywebview first shows the window (its hidden start still calls Show and Hide): a tool window that does
    not activate, so it has no taskbar or Alt+Tab tile."""
    import ctypes
    user32 = ctypes.windll.user32
    hwnd = win.native.Handle.ToInt32()
    user32.SetWindowLongW(hwnd, GWL_EXSTYLE, user32.GetWindowLongW(hwnd, GWL_EXSTYLE) | WS_EX_TOOLWINDOW
                          | WS_EX_NOACTIVATE)


def _show_off_screen(win):
    import ctypes

    from System import Func, Type
    user32 = ctypes.windll.user32

    def show():
        hwnd = win.native.Handle.ToInt32()
        _tool_window(win)
        user32.SetWindowPos(hwnd, 0, OFF_SCREEN, OFF_SCREEN, 0, 0, 0x0001 | 0x0004 | 0x0010)  # NOSIZE|NOZORDER|NOACTIVATE
        user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)  # WinForms sees WM_SHOWWINDOW, so WebView2 starts drawing.
    win.native.Invoke(Func[Type](show))


def _run(win, folder):
    import base64
    try:
        win.events.loaded.wait(60)
        _show_off_screen(win)
        while not win.evaluate_js("!!(window.RENDER && window.RENDER.done)"):
            time.sleep(0.05)
        result = json.loads(win.evaluate_js("JSON.stringify(window.RENDER)"))
        if result.get("error"):
            raise CaptureError(result["error"])
        width, height, scale = int(result["width"]), int(result["height"]), float(result["scale"])
        most = int(win.evaluate_js("window.JOB.max_pixels || 0"))
        if not 0 < width * height * scale * scale <= most:
            raise CaptureError(f"a {round(width * scale)} x {round(height * scale)} image is more pixels than one "
                               f"render draws ({most}, style.render options.limits.pixels)")
        _cdp(win, "Emulation.setDeviceMetricsOverride",
             {"width": width, "height": height, "deviceScaleFactor": scale, "mobile": False})
        shot = _cdp(win, "Page.captureScreenshot",
                    {"format": "png", "fromSurface": True, "captureBeyondViewport": True,
                     "clip": {"x": 0, "y": 0, "width": width, "height": height, "scale": 1}})
        png = base64.b64decode(shot["data"], validate=True)
        (folder / "out.png").write_bytes(png)
        (folder / "report.json").write_text(json.dumps({"width": round(width * scale), "height": round(height * scale),
                                                        "report": result["report"]}), encoding="utf-8")
    except Exception as e:  # noqa: BLE001 - the parent reports it in plain words.
        (folder / "error.json").write_text(json.dumps({"error": f"{type(e).__name__}: {e}"}), encoding="utf-8")
    finally:
        win.destroy()


def main(folder):
    import ctypes
    user32 = ctypes.windll.user32
    # pywebview's hidden start shows the new form (at opacity 0) and hides it again; when this process may set the
    # foreground (started by the foreground process, or no input for the foreground lock timeout) that show makes it
    # the foreground window. Locking first stops that; a process without that right cannot take the foreground anyway,
    # and its lock call simply fails. The lock is system-wide, so it is held only until that first show is over (the
    # form's Shown event): from then on the window is a non-activating tool window shown without activation, and
    # the owner's own programs can come forward while the render draws. Windows drops the lock if this process dies.
    locked = bool(user32.LockSetForegroundWindow(LSFW_LOCK))
    held = threading.Lock()

    def unlock():
        nonlocal locked
        with held:
            if locked:
                locked = False
                user32.LockSetForegroundWindow(LSFW_UNLOCK)
    folder = Path(folder)
    try:
        import webview
        win = webview.create_window("Synapse HUD render", url=(folder / "render.html").as_uri(), x=OFF_SCREEN,
                                    y=OFF_SCREEN, width=640, height=480, hidden=True, focus=False, frameless=True)
        win.events.before_show += _tool_window
        win.events.shown += unlock
        webview.start(_run, (win, folder))
    finally:
        unlock()
    return 0 if (folder / "out.png").exists() else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
