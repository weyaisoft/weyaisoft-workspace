"""Builds the TST-0006 render sheets as data (IMP-0009): models from synapse_hud/core/drawing.py for the shipped scene,
every button state, both default menus, every content kind and every mark kind, in the default theme, the two themes
the approved REQ-0014 mockup shows (midnight, daylight), a strip of all 21 themes and the themes whose effects
draw (edit mode and a menu open), three to a sheet.

    .venv/Scripts/python.exe tests/visual/build_frames.py OUT_DIR

Writes OUT_DIR/sheet_data.js (window.SHEETS) and copies the sheet page and the drawing engine beside it, ready for
render_vm.py to draw in a Windows VM through pywebview/WebView2. The store is a temporary database in OUT_DIR loaded
from data/seed plus tests/visual/specimen.json; nothing else is written. Run it on the PC (no window); render in the VM.
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from synapse_hud.core import drawing, themes  # noqa: E402
from synapse_hud.core.store import Store  # noqa: E402
from synapse_hud.pages import HUD_PAGE, PAGES  # noqa: E402

HERE = Path(__file__).resolve().parent


def store_in(folder):
    store = Store(folder / "frames.db", folder / "assets")
    store.load_seed()
    for rec in json.loads((HERE / "specimen.json").read_text(encoding="utf-8"))["records"]:
        if store.get(rec["id"]) is None:
            store.create({"owner": "synapse", "lifetime": None, "parent_id": None, "order": 0, "settings": {},
                          "permissions": [], "fields": {}, **rec})
    return store


def only(model, dock_id, keep):
    """The dock drawn with only the children named (a specimen of one state); the records are untouched."""
    model["nodes"][dock_id]["children"] = list(keep)
    return model


def frame(caption, model, note=None, **place):
    return {"caption": caption, "note": note, "model": model, **place}


def scene(store, theme_label):
    live = {"hud.notifications.voice": "on", "hud.notifications.bell": "waiting", "hud.control.edit": "off",
            "hud.programs.t3code": "open"}
    view = {"states": live, "values": {"hud.notifications.bell": 3}, "still": True}
    return {"id": "scene", "title": f"The shipped scene in {theme_label}",
            "note": "The three shipped docks drawn from data/seed: the Notifications dock with three items waiting, "
                    "the Control dock with its tooltip on Theme, and the Program dock with T3 Code open and its "
                    "right-click menu open.",
            "layout": "desk", "frames": [
                frame("Notifications dock", drawing.model(store, "hud.notifications", view), "3 items waiting",
                      anchor="top_right", right=420, top=96),
                frame("Control dock", drawing.model(store, "hud.control", {**view, "tooltip": "hud.control.theme"}),
                      "Tooltip on Theme", anchor="top_right", right=24, top=96),
                frame("Program dock", drawing.model(store, "hud.programs", {**view, "menu": "hud.programs.t3code"}),
                      "T3 Code open, right-click menu open", anchor="bottom", bottom=360),
            ]}


def states(store, theme_label):
    items = [("Normal", "hud.control", "hud.control.layout", None, None, None),
             ("Hover", "hud.control", "hud.control.layout", None, "hover", None),
             ("Pressed", "hud.control", "hud.control.layout", None, "pressed", None),
             ("On", "hud.notifications", "hud.notifications.voice", "on", None, None),
             ("Off", "hud.notifications", "hud.notifications.voice", "off", None, None),
             ("Program idle", "hud.programs", "hud.programs.t3code", "idle", None, None),
             ("Program open", "hud.programs", "hud.programs.t3code", "open", None, None),
             ("Running", "spec.scripts", "spec.scripts.backup", "running", None, None),
             ("Done", "spec.scripts", "spec.scripts.build", "done", None, None),
             ("Failed", "spec.scripts", "spec.scripts.sync", "failed", None, None),
             ("Waiting", "hud.notifications", "hud.notifications.bell", "waiting", None, 3),
             ("No icon", "spec.scripts", "spec.scripts.recorder", None, None, None)]
    frames = []
    for caption, dock, button, state, force, value in items:
        view = {"states": {button: state} if state else {}, "force": {button: force} if force else {},
                "values": {button: value} if value is not None else {}, "still": True}
        model = only(drawing.model(store, dock, view), dock, [button])
        label = (store.get(button)["fields"].get("states") or {}).get(state, {}).get("label") \
            or store.get(button)["fields"]["label"]
        frames.append(frame(caption, model, label.replace("{value}", str(value or ""))))
    run = {"states": {"spec.scripts.backup": "running", "spec.scripts.sync": "failed", "spec.scripts.build": "done"},
           "still": True}
    frames += [
        frame("Out of edit mode", drawing.model(store, "spec.scripts", run), "A dock is its buttons only", span=2),
        frame("In edit mode", drawing.model(store, "spec.scripts", {**run, "edit": True}),
              "Title, padlock, menu, close and the resize corner", span=2),
        frame("Buttons as labels", drawing.model(store, "spec.labels", {"still": True}), "item_style: labels", span=2),
        frame("Buttons as icon and label", drawing.model(store, "spec.both", {"still": True}), "item_style: both",
              span=2),
        frame("A dock's menu", drawing.model(store, "hud.notifications", {"menu": "hud.notifications", "still": True}),
              "The dock kind's default menu", span=4, tall=True),
    ]
    return {"id": "states", "title": f"Every button state in {theme_label}",
            "note": "Each key is a button record drawn in one state from the button style's looks.",
            "layout": "grid", "columns": 12, "frames": frames}


def content(store, theme_label):
    return {"id": "content", "title": f"Content and marks in {theme_label}",
            "note": "A panel dock holding every content kind, and a see-through marks layer holding every mark kind "
                    "over an app window.",
            "layout": "desk", "frames": [
                frame("Every content kind", drawing.model(store, "spec.panel", {"still": True}),
                      "Heading, text, list, code, status, toggle, choice, inputs", anchor="left", left=32, top=104),
                frame("Every mark kind", drawing.model(store, "spec.marks", {"still": True}),
                      "Box, arrow, label and spot over an app window, each in its tone", anchor="app", left=420,
                      top=104),
            ]}


def all_themes(store, part, picked):
    frames = []
    view = {"states": {"hud.notifications.bell": "waiting", "hud.notifications.voice": "on"},
            "values": {"hud.notifications.bell": 3}, "still": True}
    for theme in picked:
        themes.use_theme(store, theme["id"])
        frames.append(frame(theme["label"], drawing.model(store, "hud.control", view), theme["id"], span=6,
                            extra=drawing.model(store, "hud.notifications", view)))
    return {"id": f"themes-{part}", "title": f"The Control and Notifications docks in all 21 themes ({part} of 2)",
            "note": "Switching the theme record redraws every dock from the new tokens alone.",
            "layout": "grid", "columns": 12, "frames": frames}


EFFECT_THEMES = ("theme.jarvis-hud", "theme.synthwave", "theme.gruvbox", "theme.terminal-crt", "theme.acrylic-night",
                 "theme.rose-pine-dawn", "theme.soft-clay", "theme.ember", "theme.tokyo-night", "theme.high-contrast")
EFFECT_SHEETS = -(-len(EFFECT_THEMES) // 3)


def effects(store, part, picked):
    """The themes whose effects draw (border styles, notched corner, scanlines, grid, gradient header, text glow,
    heading case and tracking, label style, active style, bevel and neu keys, depth glow, highlight and grain), three
    to a sheet: a dock in edit mode with its title bar, and a program dock with its key's menu open."""
    frames = []
    run = {"states": {"spec.scripts.backup": "running", "spec.scripts.sync": "failed"}, "still": True}
    menu = {"states": {"hud.programs.t3code": "open"}, "menu": "hud.programs.t3code", "still": True}
    for i, theme_id in enumerate(picked):
        themes.use_theme(store, theme_id)
        theme = store.get(theme_id)
        left = 32 + i * 410
        frames.append(frame(theme["label"], drawing.model(store, "spec.scripts", {**run, "edit": True}),
                            "Edit mode: title bar and the theme's border", anchor="left", left=left, top=104))
        frames.append(frame(f"{theme['label']}: menu", drawing.model(store, "hud.programs", menu),
                            "A key's menu open", anchor="left", left=left, top=236))
    return {"id": f"effects-{part}", "title": f"Theme effects ({part} of {EFFECT_SHEETS})",
            "note": "Border styles, corner, scanlines, grid, gradient header, text glow, heading and label type, the "
                    "chosen option, key style, depth glow, highlight and grain, drawn from each theme's tokens.",
            "layout": "desk", "frames": frames}


def main(out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    store = store_in(out)
    sheets = []
    try:
        for theme_id in ("theme.fluent-mica", "theme.midnight", "theme.daylight"):
            themes.use_theme(store, theme_id)
            label = store.get(theme_id)["label"]
            light = bool(store.get(theme_id)["fields"].get("light"))
            for make in (scene, states, content):
                sheet = make(store, label)
                sheet.update(id=f"{sheet['id']}-{theme_id[6:]}", light=light)
                sheets.append(sheet)
        every = sorted(store.nodes("theme"), key=lambda t: t["id"])
        for part, picked in ((1, every[:12]), (2, every[12:])):
            sheet = all_themes(store, part, picked)
            sheet["light"] = False
            sheets.append(sheet)
        for part in range(1, EFFECT_SHEETS + 1):
            picked = EFFECT_THEMES[(part - 1) * 3:part * 3]
            sheet = effects(store, part, picked)
            sheet["light"] = False
            sheets.append(sheet)
        problems = sorted({p for s in sheets for f in s["frames"] for p in f["model"]["problems"]})
    finally:
        store.close()
    (out / "sheet_data.js").write_text("window.SHEETS = " + json.dumps(sheets, ensure_ascii=False) + ";\n",
                                       encoding="utf-8")
    for name in ("sheet.html", "sheet.js", "sheet.css", "render_vm.py"):
        shutil.copy(HERE / name, out / name)
    pages = out / "pages"
    pages.mkdir(exist_ok=True)
    for name in ("draw.js", "draw.css", "hud.js", "hud.css", HUD_PAGE.name):
        shutil.copy(PAGES / name, pages / name)
    print(f"{len(sheets)} sheets, {sum(len(s['frames']) for s in sheets)} frames -> {out}")
    print("model problems:", problems or "none")


if __name__ == "__main__":
    main(sys.argv[1])
