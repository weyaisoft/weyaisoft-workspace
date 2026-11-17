"""Measure issue 171's text-size captures (QEMU screendumps, device pixels): the ink box of a word inside a fixed crop,
found by colour, as docs/evidence/dock-size/tools/measure.py does. Usage: measure.py RAW_DIR. One line per item."""
import sys
from pathlib import Path

from PIL import Image

RAW = Path(sys.argv[1])

LIGHT = lambda r, g, b: min(r, g, b) > 170 and max(r, g, b) - min(r, g, b) < 40   # white-ish text on a dark panel
DARK = lambda r, g, b: max(r, g, b) < 110                                          # dark text on a light tooltip
BLUE = lambda r, g, b: b > 180 and r < 140 and g > 120                             # a panel's accent title
MUTED = lambda r, g, b: min(r, g, b) > 120 and max(r, g, b) - min(r, g, b) < 40    # grey text on a dark panel
ITEMS = {  # name: (file, (left, top, right, bottom), test)
    "hud menu 'Bring to front'": ("hud-menu.png", (775, 312, 1000, 348), LIGHT),
    "ov menu 'Bring to front'": ("ov-menu-full.png", (140, 128, 320, 168), LIGHT),
    "hud menu 'Close'": ("hud-menu.png", (775, 362, 900, 397), LIGHT),
    "ov menu 'Close'": ("ov-menu-full.png", (140, 186, 260, 222), LIGHT),
    "hud menu 'Restart'": ("hud-menu.png", (775, 412, 900, 447), LIGHT),
    "ov menu 'Restart'": ("ov-menu-full.png", (140, 240, 260, 278), LIGHT),
    "hud settings nav 'Look'": ("hud-settings.png", (75, 166, 200, 200), LIGHT),
    "ov settings nav 'Look'": ("ov-settings.png", (62, 272, 200, 306), LIGHT),
    "hud settings nav 'Hotkeys'": ("hud-settings.png", (75, 218, 200, 254), LIGHT),
    "ov settings nav 'Hotkeys'": ("ov-settings.png", (62, 322, 200, 358), LIGHT),
    "hud settings nav 'Motion'": ("hud-settings.png", (75, 270, 200, 306), LIGHT),
    "ov settings nav 'Motion'": ("ov-settings.png", (62, 374, 200, 408), LIGHT),
    "hud tooltip 'Lights'": ("hud-tooltip-lights.png", (862, 100, 930, 132), LIGHT),
    "ov tooltip 'Lights'": ("ov-tooltip.png", (1172, 82, 1238, 110), DARK),
    "hud Services panel title 'Services'": ("hud-services.png", (438, 298, 545, 330), BLUE),
    "ov Services panel title 'Services'": ("ov-services.png", (455, 300, 570, 330), BLUE),
    "hud Services panel 'No services yet. ...'": ("hud-services.png", (440, 398, 975, 432), MUTED),
    "ov Services panel 'No services yet. ...'": ("ov-services.png", (455, 470, 1000, 506), MUTED),
    "hud menu 'Bring to front' at text size 100%": ("hud100-menu.png", (775, 332, 1000, 366), LIGHT),
    "ov menu 'Bring to front' at text size 100%": ("ov100-menu.png", (130, 125, 300, 158), LIGHT),
    "hud menu 'Close' at text size 100%": ("hud100-menu.png", (775, 380, 900, 410), LIGHT),
    "ov menu 'Close' at text size 100%": ("ov100-menu.png", (130, 176, 240, 206), LIGHT),
    "hud menu 'Restart' at text size 100%": ("hud100-menu.png", (775, 427, 900, 457), LIGHT),
    "ov menu 'Restart' at text size 100%": ("ov100-menu.png", (130, 226, 240, 256), LIGHT),
}


def ink(path, box, test):
    img = Image.open(path).convert("RGB").crop(box)
    px, xs, ys = img.load(), [], []
    for y in range(img.height):
        for x in range(img.width):
            if test(*px[x, y]):
                xs.append(x)
                ys.append(y)
    if not xs:
        return None
    return box[0] + min(xs), box[1] + min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1


for name, (file, box, test) in ITEMS.items():
    found = ink(RAW / file, box, test)
    print(f"{name}: " + ("no ink" if found is None else "at ({}, {}) size {}x{}".format(*found)))
