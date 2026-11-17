"""Side-by-side pictures for dock-menus: the same menu cut from each program's QEMU screendump at 1:1 device pixels,
the HUD (hud/dock-menus) on the left, Synapse_Overlay on the right. Usage: pairs.py RAW_DIR OUT_DIR."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
GAP = 24

# name: ((hud file, hud box), (overlay file, overlay box)), boxes (left, top, right, bottom) in device pixels.
PAIRS = {
    "dock-menu": (("hud-03-programs-menu.png", (484, 6, 962, 706)), ("ov-04-dock-menu.png", (0, 0, 402, 262))),
    "add-an-app": (("hud-06-add-list.png", (484, 6, 1066, 706)), ("ov-05-picker.png", (0, 0, 512, 732))),
    "control-menu": (("hud-21-control-menu.png", (486, 14, 1264, 484)), ("ov-06-control-menu.png", (494, 14, 1264, 224))),
    "settings-menu": (("hud-24-settings-menu.png", (10, 96, 1262, 442)), ("ov-09-settings-menu.png", (660, 0, 1280, 206))),
}

OUT.mkdir(parents=True, exist_ok=True)
for name, ((hf, hb), (of, ob)) in PAIRS.items():
    a = Image.open(RAW / hf).convert("RGB").crop(hb)
    b = Image.open(RAW / of).convert("RGB").crop(ob)
    w, h = a.width + GAP + b.width, max(a.height, b.height) + 22
    out = Image.new("RGB", (w, h), (255, 255, 255))
    out.paste(a, (0, 22))
    out.paste(b, (a.width + GAP, 22))
    d = ImageDraw.Draw(out)
    d.text((2, 4), "Synapse HUD (hud/dock-menus)", fill=(0, 0, 0))
    d.text((a.width + GAP + 2, 4), "Synapse Overlay (885a329)", fill=(0, 0, 0))
    out.save(OUT / f"{name}-hud-left-overlay-right.png")
    print(name, out.size)
