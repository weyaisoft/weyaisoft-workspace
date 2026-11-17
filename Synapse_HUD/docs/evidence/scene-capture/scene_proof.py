"""PR 284 VM proof of scene_capture (REQ-0048), run only inside a throwaway Windows VM forked from synhud-win150, with
C:/hud/app/.venv's Python. It calls the HUD's own tool server with the tokens issued in the guest (C:/hud/tokens) and
reads the HUD's windows back from Windows. Never run on the owner's PC.

    python scene_proof.py windows                  each HUD window: title, shown, rect, affinity, layered, transparent
    python scene_proof.py hover X Y                the cursor to X, Y (device pixels): a tooltip shows over a key
    python scene_proof.py grab NAME                another program's screen capture now, to C:/hud/shots/NAME.png
    python scene_proof.py call WHO TOOL JSON|@FILE one tool call; prints the status and the reply
    python scene_proof.py compare A B              each shown HUD window's rect in A against B (mean difference, mean
                                                   brightness): no black box where a window was let in and taken out
    python scene_proof.py midpicture DOCK          review A's check for 0c57e9f3: a scene_capture with the owner's Edit
                                                   key pressed through act while the picture is taken, DOCK's window
                                                   style and affinity polled throughout
"""
import ctypes
import http.client
import json
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path

user32 = ctypes.WinDLL("user32", use_last_error=True)
user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))  # Per-monitor v2: rects in device pixels.
LAYERED, TRANSPARENT, GWL_EXSTYLE = 0x80000, 0x20, -20
user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
SHOTS = Path("C:/hud/shots")


def windows():
    out = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        n = user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(n + 1)
        user32.GetWindowTextW(hwnd, buf, n + 1)
        if buf.value.startswith("Synapse HUD "):
            r, aff = wintypes.RECT(), wintypes.DWORD()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            ok = user32.GetWindowDisplayAffinity(hwnd, ctypes.byref(aff))
            ex = user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)
            out.append({"title": buf.value, "hwnd": hex(hwnd or 0), "shown": bool(user32.IsWindowVisible(hwnd)),
                        "rect": [r.left, r.top, r.right, r.bottom],
                        "affinity": hex(aff.value) if ok else None,
                        "layered": bool(ex & LAYERED), "transparent": bool(ex & TRANSPARENT)})
        return True
    user32.EnumWindows(each, 0)
    return sorted(out, key=lambda w: w["title"])


def call(who, tool, args):
    raw = Path(f"C:/hud/tokens/{who}.txt").read_bytes()  # PowerShell's *> writes UTF-16.
    token = (raw.decode("utf-16") if raw[:2] == bytes([0xFF, 0xFE]) else raw.decode("utf-8-sig")).strip()
    token = token.splitlines()[-1].strip()
    port = json.loads(Path("C:/hud/app/runtime/service.json").read_text(encoding="utf-8"))["port"]
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
    conn.request("POST", f"/tools/{tool}", body=json.dumps(args),
                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    reply = conn.getresponse()
    return reply.status, json.loads(reply.read() or b"null")


def grab(name):
    from PIL import ImageGrab
    SHOTS.mkdir(parents=True, exist_ok=True)
    path = SHOTS / f"{name}.png"
    ImageGrab.grab(all_screens=True).save(path)
    return str(path)


def compare(a, b):
    from PIL import Image, ImageChops, ImageStat
    ia, ib = Image.open(SHOTS / f"{a}.png").convert("RGB"), Image.open(SHOTS / f"{b}.png").convert("RGB")
    out = []
    for w in windows():
        if not w["shown"]:
            continue
        box = tuple(max(0, v) for v in w["rect"])
        ca, cb = ia.crop(box), ib.crop(box)
        out.append({"title": w["title"], "rect": w["rect"],
                    "mean_difference": round(sum(ImageStat.Stat(ImageChops.difference(ca, cb)).mean) / 3, 2),
                    f"brightness_{a}": round(sum(ImageStat.Stat(ca).mean) / 3, 1),
                    f"brightness_{b}": round(sum(ImageStat.Stat(cb).mean) / 3, 1)})
    return out


def midpicture(dock):
    """scene_capture runs on one thread; when the dock's window reads as let in (affinity 0), the owner's Edit key is
    pressed through act (edit mode off: the dock asks to be click-through) while the picture is still being taken.
    The dock's window is polled every 10 ms until 3 s after the picture returned."""
    title = f"Synapse HUD {dock}"
    hwnd = next(int(w["hwnd"], 16) for w in windows() if w["title"] == title)
    log, t0, box = [], time.monotonic(), {}

    def look():
        aff = wintypes.DWORD()
        user32.GetWindowDisplayAffinity(hwnd, ctypes.byref(aff))
        ex = user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)
        return aff.value, bool(ex & LAYERED), bool(ex & TRANSPARENT)

    def picture():
        box["start"] = time.monotonic() - t0
        box["reply"] = call("alpha", "scene_capture", {})
        box["end"] = time.monotonic() - t0
    th = threading.Thread(target=picture)
    th.start()
    pressed, last = None, None
    while th.is_alive() or time.monotonic() - t0 < box.get("end", 1e9) + 3:
        now = look()
        t = round(time.monotonic() - t0, 3)
        if now != last:
            log.append({"t": t, "affinity": hex(now[0]), "layered": now[1], "transparent": now[2]})
            last = now
        if pressed is None and now[0] == 0:  # Let in: the picture is being taken.
            pressed = {"t": t, "reply": call("owner", "act", {"node": "hud.control.edit", "action": "press"})}
            pressed["returned"] = round(time.monotonic() - t0, 3)
        time.sleep(0.01)
    th.join()
    status, reply = box["reply"]
    return {"picture_start": round(box["start"], 3), "picture_end": round(box["end"], 3),
            "edit_press": pressed, "scene_capture_status": status, "scene_capture_reply": reply,
            "dock_window_changes": log}


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "windows":
        print(json.dumps(windows(), indent=1))
    elif cmd == "hover":
        user32.SetCursorPos(int(sys.argv[2]), int(sys.argv[3]))
        print("cursor at", sys.argv[2], sys.argv[3])
    elif cmd == "grab":
        print(grab(sys.argv[2]))
    elif cmd == "call":  # JSON, or @FILE for JSON in a file.
        a = sys.argv[4]
        status, reply = call(sys.argv[2], sys.argv[3],
                             json.loads(Path(a[1:]).read_text(encoding="utf-8") if a.startswith("@") else a))
        print(status, json.dumps(reply, indent=1))
    elif cmd == "compare":
        print(json.dumps(compare(sys.argv[2], sys.argv[3]), indent=1))
    elif cmd == "midpicture":
        print(json.dumps(midpicture(sys.argv[2]), indent=1))
