"""Side-by-side pictures for the stack monitor parity (docs/evidence/monitor-parity): the panel cut from each program's
QEMU screendump at 1:1 device pixels, HUD on the left, overlay on the right. A side with no picture says why.
Usage: pairs.py RAW_DIR OUT_DIR."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
GAP = 24
BOX = (0, 0, 640, 740)  # the panel's corner of the 1280x800 screen in both programs

# name: (hud file or a reason, overlay file or a reason)
PAIRS = {
    "1-overview": ("hud-1-overview.png", "ov-1-overview.png"),
    "1-overview-lower": ("hud-1-overview-2.png", "ov-1-overview-2.png"),
    "2-agents": ("hud-2-agents.png", "ov-2-agents.png"),
    "2-agents-lower": ("hud-2-agents-2.png", "ov-2-agents-2.png"),
    "2-thread-detail": ("hud-2-detail.png", "ov-2-detail.png"),
    "3-services": ("hud-3-services.png", "ov-3-services.png"),
    "3-stray-processes": ("hud-3-stray.png", "ov-3-stray.png"),
    "4-resources": ("hud-4-resources.png", "ov-4-resources.png"),
    "4-resources-lower": ("hud-4-resources-2.png", "ov-4-resources-2.png"),
    "5-logs": ("hud-5-logs-vmtest.png", "ov-5-logs.png"),
    "5-logs-lines": ("hud-5-logs-filter.png", "ov-5-logs-2.png"),
    "6-alerts": ("hud-a5-alerts.png", "ov-a5-alerts.png"),
    "6-alerts-lower": ("hud-a5-alerts-2.png", "ov-a5-alerts-2.png"),
    "6-alerts-overview-tile": ("hud-a4-overview.png", "ov-a4-overview.png"),
    "6-alerts-bell-panel-shut": ("hud-a1-bell-shut.png", "ov-a1-bell-shut.png"),
    "6-alerts-bell-list": ("hud-a2-bell-list.png", "ov-a2-bell-list.png"),
    "6-alerts-bell-item": ("hud-a3-bell-item.png", "ov-a3-bell-item.png"),
    "7-connect": ("hud-6-connect.png", "Not pictured: the overlay's read token was\nsealed for this run (seal.py)."),
}


def side(what):
    if what.endswith(".png"):
        return Image.open(RAW / what).convert("RGB").crop(BOX)
    img = Image.new("RGB", (BOX[2] - BOX[0], BOX[3] - BOX[1]), (240, 240, 240))
    ImageDraw.Draw(img).multiline_text((20, 20), what, fill=(0, 0, 0), spacing=6)
    return img


for name, (h, o) in PAIRS.items():
    a, b = side(h), side(o)
    out = Image.new("RGB", (a.width + GAP + b.width, max(a.height, b.height) + 22), (255, 255, 255))
    out.paste(a, (0, 22))
    out.paste(b, (a.width + GAP, 22))
    d = ImageDraw.Draw(out)
    d.text((2, 4), "Synapse HUD (hud/monitor-parity)", fill=(0, 0, 0))
    d.text((a.width + GAP + 2, 4), "Synapse Overlay (885a329)", fill=(0, 0, 0))
    out.quantize(256).save(OUT / f"{name}-hud-left-overlay-right.png", optimize=True)
    print(name, out.size)
