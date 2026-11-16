"""measure.py SHOT X Y W H [T]: the glyphs inside a dock's rect on a QEMU screendump (device px).

The key fill is the most common colour in the rect; a glyph pixel differs from it by more than T (sum of channel
differences). Glyphs are split on empty columns; each is reported with its bbox width x height and its most common
strong colour (the pixels furthest from the fill)."""
import sys
from collections import Counter
from PIL import Image

path, x, y, w, h = sys.argv[1], *map(int, sys.argv[2:6])
T = int(sys.argv[6]) if len(sys.argv) > 6 else 120
im = Image.open(path).convert("RGB").crop((x, y, x + w, y + h))
px = im.load()
# Each column's own fill (the dock lets the desktop show through, so it varies across a dock): the most common colour
# of its top and bottom 4 rows, inside the keys and clear of the glyphs.
fills = [Counter([px[i, j] for j in (*range(4), *range(h - 4, h))]).most_common(1)[0][0] for i in range(w)]
fill = Counter(fills).most_common(1)[0][0]
dd = lambda c, f: sum(abs(a - b) for a, b in zip(c, f))
d = lambda c: dd(c, fill)
hit = [[dd(px[i, j], fills[i]) > T for j in range(h)] for i in range(w)]
cols = [any(c) for c in hit]
runs, start = [], None
for i, on in enumerate(cols + [False]):
    if on and start is None:
        start = i
    elif not on and start is not None:
        runs.append((start, i - 1)); start = None
print(f"fill {fill}")
for a, b in runs:
    ys = [j for i in range(a, b + 1) for j in range(h) if hit[i][j]]
    pts = [px[i, j] for i in range(a, b + 1) for j in range(h) if hit[i][j]]
    strong = sorted(pts, key=d, reverse=True)[: max(1, len(pts) // 4)]
    col = Counter(strong).most_common(1)[0][0]
    print(f"glyph x {x + a}-{x + b}  {b - a + 1} x {max(ys) - min(ys) + 1} px  colour #{col[0]:02x}{col[1]:02x}{col[2]:02x}"
          f"  pixels {len(pts)}")
