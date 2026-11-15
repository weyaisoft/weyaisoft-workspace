"""TST-0009 and the TST-0016 sheet (IMP-0011): the render tool for real, through the tool server, in a throwaway Windows
VM with the WebView2 runtime (never on the owner's PC: it starts WebView2).

    python tests/visual/render_tool_vm.py OUT_DIR

A temp store from data/seed plus tests/visual/specimen.json (spec.scripts holds a button whose icon is missing, so the
problems layer has something to find), the tool server on a free loopback port and an agent token. Then, as agent
render-check, over HTTP: an asset sheet with ids, bounds, problems, wiring and sources; a storyboard; the scene at
1920x1080; render_save with a label and render_comment pinned to a button; a record change and a render compared
with the saved one (before and after); the saved render shown with its labels and comments; and the TST-0016 sheet
(the Control dock in three states across every theme, ids and bounds on, saved with a label and a comment pinned to
one button, then shown; made first, before any record is changed). Every image is copied to OUT_DIR with report.json.

While each render runs, a watcher lists every visible top-level window that touches the screen and the foreground
window: nothing new may appear and the foreground must not change (report.json "screen").
"""
import ctypes
import ctypes.wintypes as wt
import http.client
import json
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from synapse_hud.core.behaviours import Behaviours  # noqa: E402
from synapse_hud.core.capabilities import framework_registry  # noqa: E402
from synapse_hud.core.permissions import Permissions  # noqa: E402
from synapse_hud.core.programs import System  # noqa: E402
from synapse_hud.core.services import Services  # noqa: E402
from synapse_hud.core.store import Store  # noqa: E402
from synapse_hud.service import tokens  # noqa: E402
from synapse_hud.service.server import ToolServer  # noqa: E402
from synapse_hud.service.tools import Tools  # noqa: E402

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
user32 = ctypes.windll.user32
report = {"calls": [], "screen": []}


def windows_on_screen():
    """(hwnd, title) of every visible top-level window that touches the virtual screen."""
    found = []
    sx, sy = user32.GetSystemMetrics(76), user32.GetSystemMetrics(77)
    sw, sh = user32.GetSystemMetrics(78), user32.GetSystemMetrics(79)

    @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def each(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            r = wt.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            if r.right > sx and r.bottom > sy and r.left < sx + sw and r.top < sy + sh and r.right > r.left:
                buf = ctypes.create_unicode_buffer(200)
                user32.GetWindowTextW(hwnd, buf, 200)
                found.append((int(hwnd or 0), buf.value))
        return True
    user32.EnumWindows(each, 0)
    return set(found)


class Watch:
    def __init__(self):
        self.before, self.fg, self.new, self.fg_changed, self.stop = windows_on_screen(), user32.GetForegroundWindow(), set(), False, False
        self.took = set()
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def run(self):
        while not self.stop:
            self.new |= windows_on_screen() - self.before
            fg = user32.GetForegroundWindow()
            if fg != self.fg:
                self.fg_changed = True
                title, cls, pid = ctypes.create_unicode_buffer(200), ctypes.create_unicode_buffer(200), wt.DWORD()
                user32.GetWindowTextW(fg, title, 200)
                user32.GetClassNameW(fg, cls, 200)
                user32.GetWindowThreadProcessId(fg, ctypes.byref(pid))
                self.took.add(f"{title.value!r} {cls.value} pid {pid.value}")
            time.sleep(0.02)

    def done(self):
        self.stop = True
        self.thread.join()
        return {"new_windows_on_screen": sorted(t for _, t in self.new), "foreground_changed": self.fg_changed,
                "foreground_taken_by": sorted(self.took)}


def main():
    tmp = Path(tempfile.mkdtemp(prefix="hud-tst9-"))
    store = Store(tmp / "hud.db", assets=tmp / "assets")
    store.load_seed()
    for rec in json.loads((ROOT / "tests" / "visual" / "specimen.json").read_text(encoding="utf-8"))["records"]:
        if store.get(rec["id"]) is None:
            store.create({"owner": "synapse", "lifetime": None, "parent_id": None, "order": 0, "settings": {},
                          "permissions": [], "fields": {}, **rec})
    perms = Permissions(store)
    services = Services(store)
    hud = Behaviours(store, perms, framework_registry(System(), services))
    server = ToolServer(store, Tools(store, perms, hud), port=0).start()
    token = tokens.issue(store, "render-check", "agent")

    def tool(name, args, keep=None):
        conn = http.client.HTTPConnection("127.0.0.1", server.port, timeout=600)
        watch = Watch()
        started = time.time()
        conn.request("POST", f"/tools/{name}", body=json.dumps(args).encode(),
                     headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        reply = conn.getresponse()
        body = json.loads(reply.read())
        conn.close()
        screen = watch.done()
        entry = {"tool": name, "args": args, "status": reply.status, "seconds": round(time.time() - started, 1),
                 "screen": screen}
        for key in ("image", "compare_image"):
            if isinstance(body.get(key), dict) and keep:
                target = OUT / f"{keep}{'' if key == 'image' else '-compare'}.png"
                shutil.copy(body[key]["path"], target)
                entry[key] = {"file": target.name, "width": body[key]["width"], "height": body[key]["height"]}
        entry["reply"] = {k: v for k, v in body.items() if k not in ("image", "compare_image", "tiles")}
        if "tiles" in body:
            entry["reply"]["tiles"] = len(body["tiles"])
            entry["reply"]["tile_problems"] = sorted({p for t in body["tiles"] for p in t["problems"]})
        report["calls"].append(entry)
        print(name, reply.status, entry["seconds"], "s", json.dumps(screen), flush=True)
        if reply.status != 200:
            print(json.dumps(body)[:2000], flush=True)
            raise SystemExit(1)
        return body

    try:
        # TST-0016 (first, so it shows the shipped Control dock): three states across every theme, IDs and bounds
        # on, saved with a label and a comment pinned to one button, then shown.
        big = tool("render", {"nodes": ["hud.control"], "states": ["normal", "hover", "edit"], "themes": ["*"],
                              "layers": ["ids", "bounds"], "columns": 6,
                              "title": "TST-0016: the Control dock in three states across every theme"},
                   keep="tst16-sheet")
        kept = tool("render_save", {"render": big["render"], "labels": ["tst-0016", "control dock"],
                                    "label": "Control dock, three states, every theme"})
        tool("render_comment", {"render": kept["saved"], "text": "The Theme key: same size and gap in every theme.",
                                "pin": {"node": "hud.control.theme"}})
        tool("render", {"saved": kept["saved"]}, keep="tst16-saved-view")
        # TST-0009: an asset sheet with IDs, bounds and problem highlights.
        sheet = tool("render", {"nodes": ["hud.control", "spec.scripts"], "states": ["normal", "hover", "edit"],
                                "themes": ["theme.midnight", "theme.daylight"],
                                "layers": ["ids", "bounds", "problems", "wiring", "sources"],
                                "title": "TST-0009: Control and Scripts docks, three states, two themes"},
                     keep="tst9-sheet")
        assert any("no icon: spec.scripts.recorder" in p for p in sheet["problems"]), sheet["problems"]
        # Saved with a label and a comment pinned to a button.
        saved = tool("render_save", {"render": sheet["render"], "labels": ["before"],
                                     "label": "TST-0009 sheet before the change"})
        tool("render_comment", {"render": saved["saved"], "text": "Recorder has no icon: its first letter shows.",
                                "pin": {"node": "spec.scripts.recorder", "tile": 3}})
        tool("render_comment", {"render": saved["saved"], "text": "Theme key, checked in Midnight.",
                                "pin": {"node": "hud.control.theme"}})
        # A change, then before and after.
        theme_key = store.get("hud.control.theme")
        store.update("hud.control.theme", {"fields": {**theme_key["fields"], "icon": "icon.light"}},
                     theme_key["revision"])
        dock = store.get("hud.control")
        store.update("hud.control", {"settings": {**dock["settings"], "frame": {"opacity": 0.6}}}, dock["revision"])
        after = tool("render", {"nodes": ["hud.control", "spec.scripts"], "states": ["normal", "hover", "edit"],
                                "themes": ["theme.midnight", "theme.daylight"],
                                "layers": ["ids", "bounds", "problems", "wiring", "sources"],
                                "title": "TST-0009: after the change", "compare": saved["saved"]}, keep="tst9-after")
        assert after["changes"], "before and after found no change"
        tool("render_save", {"render": after["render"], "labels": ["after"], "label": "TST-0009 sheet after"})
        tool("render_label", {"render": saved["saved"], "add": ["dock v1"]})
        tool("render", {"saved": saved["saved"]}, keep="tst9-saved-view")
        # The other layers and subjects.
        tool("render", {"nodes": ["hud.programs.t3code"], "states": ["normal", "hover", "pressed", "open", "menu"],
                        "layers": ["storyboard", "ids"], "themes": ["theme.fluent-mica"],
                        "title": "Storyboard: pressing T3 Code, then its menu"}, keep="storyboard")
        tool("render", {"scene": True, "layers": ["ids", "problems"], "monitor": {"width": 1920, "height": 1080},
                        "themes": ["theme.midnight"], "title": "The whole scene at 1920 x 1080"}, keep="scene")
        tool("render", {"nodes": ["store.assets"], "themes": ["theme.midnight"], "columns": 10,
                        "title": "Every icon in store.assets"}, keep="icons")
        tool("render", {"nodes": ["spec.panel", "spec.marks"], "layers": ["bounds", "problems"],
                        "themes": ["theme.daylight"], "title": "Content and marks with bounds"}, keep="content")
    finally:
        (OUT / "report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
        server.close()
        services.close()
        store.close()
        shutil.rmtree(tmp, ignore_errors=True)
    print("done", flush=True)


if __name__ == "__main__":
    main()
