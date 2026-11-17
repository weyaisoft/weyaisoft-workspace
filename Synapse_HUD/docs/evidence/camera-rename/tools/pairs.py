"""Side-by-side pictures for camera-rename: the same part cut from each program's QEMU screendump at 1:1 device
pixels, the HUD (hud/camera-rename) on the left, Synapse_Overlay on the right. Usage: pairs.py RAW_DIR OUT_DIR."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
GAP = 24

# name: ((hud file, hud box), (overlay file, overlay box)), boxes (left, top, right, bottom) in device pixels.
PAIRS = {
    "rows": (("hud-04-cameras.png", (332, 150, 1258, 620)), ("ov-04-cameras.png", (346, 88, 1262, 545))),
    "edit-form": (("hud-05-edit.png", (332, 290, 1236, 525)), ("ov-05-edit.png", (346, 250, 1262, 710))),
    "refusal": (("hud-07-refused.png", (332, 150, 1258, 620)), ("ov-06-refused.png", (346, 88, 1262, 560))),
    "renamed": (("hud-10-renamed.png", (332, 150, 1258, 620)), ("ov-10-renamed.png", (346, 88, 1262, 545))),
    "cameras-panel": (("hud-11-panel.png", (376, 336, 1022, 662)), ("ov-11-panel.png", (392, 324, 1022, 740))),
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
    d.text((2, 4), "Synapse HUD (hud/camera-rename)", fill=(0, 0, 0))
    d.text((a.width + GAP + 2, 4), "Synapse Overlay (885a329)", fill=(0, 0, 0))
    out.save(OUT / f"{name}-hud-left-overlay-right.png")
