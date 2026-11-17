"""Side-by-side pictures for new-dock: the same moment cut from each program's QEMU screendump, the HUD (hud/new-dock)
on the left, Synapse_Overlay (885a329) on the right. A whole screen is shown at half size, a cut-out at 1:1 device
pixels. Usage: pairs.py RAW_DIR OUT_DIR."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
GAP = 24
SCREEN = (0, 0, 1280, 740)  # Above the taskbar.

# name: ((hud file, box), (overlay file, box), scale)
PAIRS = {
    "docks-menu": (("hud-01-docks-menu.png", (494, 98, 998, 734)), ("ov-01-docks-menu.png", (584, 112, 1214, 740)), 1),
    "three-docks-made": (("hud-05-docks-made.png", SCREEN), ("ov-05-docks-made.png", SCREEN), 0.5),
    "plus-out-of-edit-mode": (("hud-06-plus-out-of-edit.png", SCREEN), ("ov-06-plus-out-of-edit.png", SCREEN), 0.5),
    "plus-in-edit-mode": (("hud-08-plus-in-edit.png", SCREEN), ("ov-08-plus-in-edit.png", SCREEN), 0.5),
    "locked-empty-dock": (("hud-20-locked-blank-hover.png", (480, 500, 1260, 610)),
                          ("ov-11-locked-hover.png", (0, 280, 720, 400)), 1),
    # Review A of PR 304, a second VM (synhud-restack), HUD at 207a7b8c.
    "restack-three-made": (("hud-21-three-made-edit.png", SCREEN), ("ov-21-three-made-edit.png", SCREEN), 0.5),
    "restack-after-removal": (("hud-22-programs-1-removed.png", SCREEN),
                              ("ov-23-restarted-after-removal.png", SCREEN), 0.5),
    "restack-closed-keeps-slot": (("hud-24-restarted-with-programs-2-closed.png", SCREEN),
                                  ("ov-24-restarted-with-programs-2-closed.png", SCREEN), 0.5),
}

OUT.mkdir(parents=True, exist_ok=True)
for name, ((hf, hb), (of, ob), scale) in PAIRS.items():
    a = Image.open(RAW / hf).convert("RGB").crop(hb)
    b = Image.open(RAW / of).convert("RGB").crop(ob)
    if scale != 1:
        a = a.resize((round(a.width * scale), round(a.height * scale)), Image.LANCZOS)
        b = b.resize((round(b.width * scale), round(b.height * scale)), Image.LANCZOS)
    w, h = a.width + GAP + b.width, max(a.height, b.height) + 22
    out = Image.new("RGB", (w, h), (255, 255, 255))
    out.paste(a, (0, 22))
    out.paste(b, (a.width + GAP, 22))
    d = ImageDraw.Draw(out)
    d.text((2, 4), "Synapse HUD (hud/new-dock)", fill=(0, 0, 0))
    d.text((a.width + GAP + 2, 4), "Synapse Overlay (885a329)", fill=(0, 0, 0))
    out.save(OUT / f"{name}-hud-left-overlay-right.png")
    print(name, out.size)
