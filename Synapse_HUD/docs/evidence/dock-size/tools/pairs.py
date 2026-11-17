"""Side-by-side pictures for issue 171: the same item cut from each program's screendump at 1:1 device pixels, HUD on
the left, overlay on the right. Usage: pairs.py RAW_DIR OUT_DIR."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
GAP = 24

# name: ((hud file, hud box), (overlay file, overlay box)), boxes (left, top, right, bottom) in device pixels.
PAIRS = {
    "control-dock": (("hud-docks.png", (480, 6, 1272, 96)), ("ov-docks.png", (480, 6, 1272, 96))),
    "notifications-dock": (("hud-docks.png", (248, 6, 494, 96)), ("ov-docks.png", (248, 6, 494, 96))),
    "programs-dock": (("hud-docks.png", (478, 626, 802, 716)), ("ov-docks-programs.png", (0, 0, 236, 78))),
    "menu": (("hud-menu.png", (715, 230, 1140, 634)), ("ov-menu.png", (0, 0, 344, 304))),
    "settings": (("hud-settings.png", (18, 96, 1262, 722)), ("ov-settings.png", (0, 0, 1280, 740))),
    "tooltip": (("hud-tooltip-lights.png", (840, 20, 1280, 200)), ("ov-tooltip.png", (1100, 20, 1280, 200))),
}

for name, ((hf, hb), (of, ob)) in PAIRS.items():
    a = Image.open(RAW / hf).convert("RGB").crop(hb)
    b = Image.open(RAW / of).convert("RGB").crop(ob)
    w, h = a.width + GAP + b.width, max(a.height, b.height) + 22
    out = Image.new("RGB", (w, h), (255, 255, 255))
    out.paste(a, (0, 22))
    out.paste(b, (a.width + GAP, 22))
    d = ImageDraw.Draw(out)
    d.text((2, 4), "Synapse HUD (main)", fill=(0, 0, 0))
    d.text((a.width + GAP + 2, 4), "Synapse Overlay", fill=(0, 0, 0))
    out.save(OUT / f"{name}-hud-left-overlay-right.png", optimize=True)
    print(name, out.size)
