"""Where a dock's window goes and how big it is, from the dock's settings (REQ-0004, ARC-0011). Pure functions, no
window code: rects are [x, y, width, height] in device pixels, sizes from the page in page pixels times the scale.

- The area: the monitor the placement names (by device name, any case; else the primary), its work area, narrowed to
  the placement's region when it has one (fractions of the work area).
- The dock: put at the anchor inside the area, plus the offsets (page pixels). 'full' fills the area.
- Its size: what the page drew (fit), or for a resizable dock the size the owner gave it (sizing.size), within the
  frame's minimum and maximum.
- The window: the dock's place, as big as the page needs with an open menu or tooltip, moved back inside the monitor's
  work area so nothing is lost off the screen.
"""
from __future__ import annotations


def area(placement, monitors):
    if not monitors:
        return [0, 0, 1280, 800]
    name = (placement or {}).get("monitor")
    monitor = next((m for m in monitors if name and m["name"].lower() == name.lower()), None) \
        or next((m for m in monitors if m["primary"]), monitors[0])
    x, y, w, h = monitor["work"]
    region = (placement or {}).get("region")
    if region:
        return [x + round(region["x"] * w), y + round(region["y"] * h),
                max(1, round(region["width"] * w)), max(1, round(region["height"] * h))]
    return [x, y, w, h]


def work(placement, monitors):
    """The whole work area of the placement's monitor (a region does not narrow it)."""
    return area({k: v for k, v in (placement or {}).items() if k != "region"}, monitors)


def size(settings, drawn, scale):
    """The dock's size in device pixels: drawn (page pixels, [w, h]) or the kept size, within the frame's limits."""
    sizing, frame = settings.get("sizing") or {}, settings.get("frame") or {}
    kept = sizing.get("size") if sizing.get("mode") == "resizable" else None
    w, h = (kept["width"], kept["height"]) if kept else drawn
    w = min(max(w, frame.get("min_width", 1)), frame.get("max_width", 20000))
    h = min(max(h, frame.get("min_height", 1)), frame.get("max_height", 20000))
    return [max(1, round(w * scale)), max(1, round(h * scale))]


def dock_rect(placement, where, dock_size, scale=1.0):
    """The dock's rect at its anchor in the area `where`, plus its offsets (page pixels, so times the scale)."""
    placement = placement or {}
    ax, ay, aw, ah = where
    w, h = dock_size
    anchor = placement.get("anchor", "top_right")
    if anchor == "full":
        x, y, w, h = ax, ay, aw, ah
    else:
        x = {"left": ax, "top_left": ax, "bottom_left": ax, "right": ax + aw - w, "top_right": ax + aw - w,
             "bottom_right": ax + aw - w}.get(anchor, ax + (aw - w) // 2)
        y = {"top": ay, "top_left": ay, "top_right": ay, "bottom": ay + ah - h, "bottom_left": ay + ah - h,
             "bottom_right": ay + ah - h}.get(anchor, ay + (ah - h) // 2)
    return [x + round(placement.get("offset_x", 0) * scale), y + round(placement.get("offset_y", 0) * scale), w, h]


def inside(rect, bounds):
    """rect moved (not resized, unless bigger than bounds) so it lies inside bounds."""
    x, y, w, h = rect
    bx, by, bw, bh = bounds
    w, h = min(w, bw), min(h, bh)
    return [min(max(x, bx), bx + bw - w), min(max(y, by), by + bh - h), w, h]


def window_rect(dock, extent, bounds):
    """The window: at the dock's place, as big as extent (with an open menu or tooltip), kept inside bounds."""
    return inside([dock[0], dock[1], max(dock[2], extent[0]), max(dock[3], extent[1])], bounds)


def moved_offsets(placement, dx, dy, scale=1.0):
    """The placement after the owner dragged the dock by dx, dy device pixels: its offsets (page pixels) carry the move,
    so the anchor and the rest of the placement stay his."""
    placement = dict(placement or {})
    placement["offset_x"] = max(-20000, min(20000, placement.get("offset_x", 0) + round(dx / scale)))
    placement["offset_y"] = max(-20000, min(20000, placement.get("offset_y", 0) + round(dy / scale)))
    return placement
