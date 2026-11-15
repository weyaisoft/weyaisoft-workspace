"""Renders the TST-0006 sheets in a Windows VM through pywebview and WebView2 (IMP-0009). Runs only inside the
throwaway VM, never on the owner's PC: it opens real windows.

    python render_vm.py OUT_DIR

Beside this file: sheet.html, sheet.js, sheet.css, sheet_data.js (from build_frames.py) and pages/ (the HUD's own
drawing engine and live page). For each sheet the page draws every frame with SynapseDraw and reports its problems;
the screen is captured to OUT_DIR/<sheet>.png. Then the live page, pages/hud.html, is opened for each shipped dock and
handed its model as the window host will hand it (window.synapseHud.draw), and captured to OUT_DIR/live-<dock>.png;
the page's messages (ready, drawn) are logged. A JSON report goes to OUT_DIR/report.json.
"""
import json
import sys
import time
from pathlib import Path

import webview
from PIL import Image, ImageGrab

HERE = Path(__file__).resolve().parent
OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
report = {"sheets": {}, "live": {}, "messages": []}


class Api:
    def page_message(self, msg):
        report["messages"].append(msg)


def wait_for(win, expr, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if win.evaluate_js(expr):
                return True
        except Exception:
            pass
        time.sleep(0.2)
    return False


def capture(path, box=None):
    time.sleep(0.6)
    ImageGrab.grab(bbox=box).save(path)


def run(sheet_win):
    import ctypes
    ctypes.windll.user32.SetCursorPos(1279, 799)
    wait_for(sheet_win, "typeof window.showSheet === 'function'")
    count = sheet_win.evaluate_js("window.sheetCount()")
    for i in range(count):
        sid = sheet_win.evaluate_js(f"window.SHEETS[{i}].id")
        found = json.loads(sheet_win.evaluate_js(f"JSON.stringify(window.showSheet({i}))"))
        report["sheets"][sid] = found["problems"]
        view = sheet_win.evaluate_js("[window.innerWidth, window.innerHeight]")
        capture(OUT / f"{sid}.png", (0, 0, view[0], view[1]))
        shot = Image.open(OUT / f"{sid}.png")
        (OUT / "zoom").mkdir(exist_ok=True)
        for n, (l, t, r, b) in enumerate(found["frames"]):  # Each frame at twice the size, to inspect.
            part = shot.crop((max(0, l - 8), max(0, t - 8), min(view[0], r + 8), min(view[1], b + 8)))
            part.resize((part.width * 2, part.height * 2), Image.LANCZOS).save(OUT / "zoom" / f"{sid}-{n:02d}.png")
    models = sheet_win.evaluate_js(
        "JSON.stringify(window.SHEETS.filter(s => s.id === 'scene-fluent-mica')[0].frames.map(f => f.model))")
    sheet_win.hide()
    for model in json.loads(models):
        root = model["root"]
        win = webview.create_window(f"live {root}", url=str(HERE / "pages" / "hud.html"), js_api=Api(), x=0, y=0,
                                    width=560, height=440, background_color="#1b2842", frameless=True, on_top=True)
        win.events.loaded.wait(20)
        wait_for(win, "typeof window.synapseHud === 'object'")
        drawn = win.evaluate_js(f"window.synapseHud.draw({json.dumps(model)})")
        size = win.evaluate_js("JSON.stringify((() => { const r = document.getElementById('hud')"
                               ".getBoundingClientRect(); return {w: r.width, h: r.height}; })())")
        report["live"][root] = {"drawn": drawn, "size": json.loads(size)}
        time.sleep(1.0)  # The page's queued messages reach page_message once pywebview is ready.
        report["live"][root]["after"] = win.evaluate_js(  # What the page holds: class, top, height, visibility.
            "JSON.stringify(Array.from(document.querySelectorAll('#hud > *')).map(e => [e.className,"
            " Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().height),"
            " getComputedStyle(e).visibility]))")
        capture(OUT / f"live-{root}.png", (0, 0, 560, 440))
        win.destroy()
    (OUT / "report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    sheet_win.destroy()


if __name__ == "__main__":
    w = webview.create_window("TST-0006 sheets", url=str(HERE / "sheet.html"), x=0, y=0, width=1280, height=760,
                              frameless=True, on_top=True)
    webview.start(run, w)
    print(json.dumps({k: len(v) for k, v in report["sheets"].items()}))
    print("live:", json.dumps(report["live"]))
    print("messages:", json.dumps(report["messages"]))
