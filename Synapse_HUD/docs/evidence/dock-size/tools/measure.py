"""Measure issue 171's captures (QEMU screendumps, device pixels): the ink box of a piece of text or an icon inside a
crop, found by colour. Usage: measure.py RAW_DIR. Prints one line per item; the crops are the README's."""
import sys
from pathlib import Path

from PIL import Image

RAW = Path(sys.argv[1])

# name: (file, (left, top, right, bottom), test). test(r, g, b) -> True for the pixels that belong to the ink.
LIGHT = lambda r, g, b: min(r, g, b) > 170 and max(r, g, b) - min(r, g, b) < 40   # white-ish text on a dark panel
BLUE = lambda r, g, b: b > 200 and r < 140 and g > 120                             # the docks' blue icon strokes
DARK = lambda r, g, b: max(r, g, b) < 110                                          # dark text on a light tooltip
ITEMS = {
    "hud tooltip 'Lights'": ("hud-tooltip-lights.png", (862, 100, 930, 128), LIGHT),
    "ov tooltip 'Lights'": ("ov-tooltip.png", (1172, 82, 1238, 110), DARK),
    "hud menu 'Bring to front'": ("hud-menu.png", (780, 345, 1000, 380), LIGHT),
    "ov menu 'Bring to front'": ("ov-menu.png", (140, 128, 320, 168), LIGHT),
    "hud menu 'Close'": ("hud-menu.png", (780, 390, 900, 423), LIGHT),
    "ov menu 'Close'": ("ov-menu.png", (140, 186, 260, 222), LIGHT),
    "hud menu 'Restart'": ("hud-menu.png", (780, 435, 900, 468), LIGHT),
    "ov menu 'Restart'": ("ov-menu.png", (140, 240, 260, 278), LIGHT),
    "hud settings nav 'Hotkeys'": ("hud-settings.png", (75, 203, 200, 236), LIGHT),
    "ov settings nav 'Hotkeys'": ("ov-settings.png", (62, 320, 200, 360), LIGHT),
    "hud settings nav 'Motion'": ("hud-settings.png", (75, 244, 200, 276), LIGHT),
    "ov settings nav 'Motion'": ("ov-settings.png", (62, 372, 200, 410), LIGHT),
    "hud settings nav 'Look'": ("hud-settings.png", (75, 163, 200, 194), LIGHT),
    "ov settings nav 'Look'": ("ov-settings.png", (62, 270, 200, 308), LIGHT),
    "hud control cog icon": ("hud-docks.png", (1205, 26, 1254, 75), BLUE),
    "ov control cog icon": ("ov-docks.png", (1205, 26, 1254, 75), BLUE),
    "hud control palette icon": ("hud-docks.png", (737, 26, 786, 75), BLUE),
    "ov control palette icon": ("ov-docks.png", (737, 26, 786, 75), BLUE),
}


def ink(path, box, test):
    img = Image.open(path).convert("RGB").crop(box)
    w, h = img.size
    px = img.load()
    xs, ys = [], []
    for y in range(h):
        for x in range(w):
            if test(*px[x, y]):
                xs.append(x)
                ys.append(y)
    if not xs:
        return None
    return box[0] + min(xs), box[1] + min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1


for name, (file, box, test) in ITEMS.items():
    found = ink(RAW / file, box, test)
    print(f"{name}: " + ("no ink" if found is None else "at ({}, {}) size {}x{}".format(*found)))
