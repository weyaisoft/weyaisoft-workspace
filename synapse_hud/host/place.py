"""Where a dock's window goes and how big it is, from the dock's settings (REQ-0004, ARC-0011). Pure functions, no
window code: rects are [x, y, width, height] in device pixels, sizes from the page in page pixels times the scale.

- The area: the monitor the placement names (by device name, any case; else the primary), its work area, narrowed to
  the placement's region when it has one (fractions of the work area).
- The dock: put at the anchor inside the area, plus the offsets (page pixels). 'full' fills the area.
- Its size: what the page drew (fit), or for a resizable dock the size the owner gave it (sizing.size), within the
  frame's minimum and maximum.
- The page: told the work area and where the dock sits in it (frame), so it opens a menu or tooltip where there is
  room; the window is then the box the page reports (from_page), inside the work area. The dock never moves for it.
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


def resizable(settings):
    """Whether the owner may resize the dock (sizing.resizable): a dock of buttons may not, as in Synapse_Overlay."""
    return bool((settings.get("sizing") or {}).get("resizable"))


def limits(settings, bar):
    """(min w, min h, max w, max h) in page pixels. A resizable dock keeps its frame's limits (as Synapse_Overlay's
    _corner_limits); any dock is never narrower than bar_min_width while its title bar shows (bar), so the title and
    its controls fit. A dock that is not resizable is otherwise exactly the size it draws at."""
    frame = settings.get("frame") or {}
    sized = resizable(settings)
    lo_w = max(frame.get("min_width", 1) if sized else 1, frame.get("bar_min_width", 1) if bar else 1)
    lo_h = frame.get("min_height", 1) if sized else 1
    hi_w, hi_h = (frame.get("max_width", 20000), frame.get("max_height", 20000)) if sized else (20000, 20000)
    return lo_w, lo_h, hi_w, hi_h


def bar_shows(settings, edit):
    """Whether the dock's title bar shows: its title_bar setting, always or in edit mode."""
    return settings.get("title_bar") == "always" or (settings.get("title_bar") == "edit_mode" and bool(edit))


def size(settings, drawn, scale, bar=False):
    """The dock's size in device pixels: drawn (page pixels, [w, h]) or the kept size, within its limits."""
    sizing = settings.get("sizing") or {}
    kept = sizing.get("size") if sizing.get("mode") == "resizable" and resizable(settings) else None
    w, h = (kept["width"], kept["height"]) if kept else drawn
    lo_w, lo_h, hi_w, hi_h = limits(settings, bar)
    w, h = min(max(w, lo_w), max(lo_w, hi_w)), min(max(h, lo_h), max(lo_h, hi_h))
    return [max(1, round(w * scale)), max(1, round(h * scale))]


def dock_rect(placement, where, dock_size, scale=1.0, beside=None):
    """The dock's rect at its anchor in the area `where`, plus its offsets (page pixels, so times the scale). With
    placement.beside and that dock's rect (beside, device px), it sits next to that dock instead: on its far side from
    the anchor (right anchors to its left, left anchors to its right), lined up with its top, bottom or middle as the
    anchor says, gap apart; the offsets then move it from there."""
    placement = placement or {}
    ax, ay, aw, ah = where
    w, h = dock_size
    anchor = placement.get("anchor", "top_right")
    if placement.get("beside") and beside:
        bx, by, bw, bh = beside
        gap = round((placement["beside"].get("gap") or 0) * scale)
        x = bx + bw + gap if "left" in anchor else bx - gap - w
        y = by if "top" in anchor else by + bh - h if "bottom" in anchor else by + (bh - h) // 2
    elif anchor == "full":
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


def frame(dock, work, scale, sizing, size, least=None, most=None):
    """What the page is told (view.frame, page pixels): its monitor's work area and where the dock sits in it, plus the
    kept size of a resizable dock, and the least size it is drawn at (least: [w, h], limits' minimum), so a dock
    drawn smaller than its limits allow is drawn at them and sits where its placement put it; and the most (most:
    limits' maximum, when one is set), so a panel holding more than fits scrolls inside it (the Services panel's
    640 px). Where the dock sits is
    exact, a whole number of device pixels (at 150% a dock at x 493 is 328.67 page px): rounded to whole page px it was
    half a device pixel off, and the page's app icons were drawn blurred across two device pixels."""
    out = {"width": round(work[2] / scale), "height": round(work[3] / scale),
           "x": _exact((dock[0] - work[0]) / scale), "y": _exact((dock[1] - work[1]) / scale)}
    if sizing.get("mode") == "resizable" and sizing.get("size") and sizing.get("resizable"):
        out["size"] = {"width": round(size[0] / scale), "height": round(size[1] / scale)}
    if least:
        out["min"] = {"width": least[0], "height": least[1]}
    if most and (most[0] < 20000 or most[1] < 20000):
        out["max"] = {"width": most[0], "height": most[1]}
    return out


def _exact(v):
    """A page-pixel value as an int when it is whole, else as it is."""
    return int(v) if float(v).is_integer() else v


def from_page(drawn, work, scale, dock=None):
    """The window: the box the page reports (dock with its menu or tooltip, page pixels in the work area), in device
    pixels, kept inside the work area. Given the dock's rect (device px) and drawn for its frame, the box is put where
    it reaches from the dock, so the dock sits exactly at its rect (its frame is in whole page px)."""
    f = drawn.get("frame") if dock else None
    x, y = (dock[0] + round((drawn["x"] - f["x"]) * scale), dock[1] + round((drawn["y"] - f["y"]) * scale)) if f \
        else (work[0] + round(drawn["x"] * scale), work[1] + round(drawn["y"] * scale))
    return inside([x, y, max(1, round(drawn["width"] * scale)), max(1, round(drawn["height"] * scale))], work)


def moved_offsets(placement, dx, dy, scale=1.0):
    """The placement after the owner dragged the dock by dx, dy device pixels: its offsets (page pixels) carry the move,
    so the anchor and the rest of the placement stay his."""
    placement = dict(placement or {})
    placement["offset_x"] = max(-20000, min(20000, placement.get("offset_x", 0) + round(dx / scale)))
    placement["offset_y"] = max(-20000, min(20000, placement.get("offset_y", 0) + round(dy / scale)))
    return placement


# An anchor as its two sides (vertical, horizontal) and back.
SIDES = {"top_left": ("top", "left"), "top": ("top", "centre"), "top_right": ("top", "right"),
         "left": ("middle", "left"), "centre": ("middle", "centre"), "right": ("middle", "right"),
         "bottom_left": ("bottom", "left"), "bottom": ("bottom", "centre"), "bottom_right": ("bottom", "right")}
ANCHOR = {sides: anchor for anchor, sides in SIDES.items()}


def dropped(placement, dock, dx, dy, where, work, scale=1.0):
    """The placement after the owner dragged the dock (its rect before, device px) by dx, dy and let go: the offsets carry
    the move (moved_offsets). On each axis where the dropped dock lies flush against one edge of the work area, the
    anchor takes that edge and the offset is its distance from it, so the dock stays flush there when its size changes
    (the edit-mode title bar comes and goes: a bottom-anchored dock let go at the top dropped by the bar's height).
    A dock placed beside another, or filling its area, keeps its anchor."""
    out = moved_offsets(placement, dx, dy, scale)
    anchor = out.get("anchor", "top_right")
    if out.get("beside") or anchor not in SIDES:
        return out
    x, y, w, h = dock[0] + dx, dock[1] + dy, dock[2], dock[3]
    ax, ay, aw, ah = where
    wx, wy, ww, wh = work
    v, s = SIDES[anchor]
    if (y <= wy) != (y + h >= wy + wh):
        v, out["offset_y"] = ("top", round((y - ay) / scale)) if y <= wy else ("bottom", round((y + h - ay - ah) / scale))
    if (x <= wx) != (x + w >= wx + ww):
        s, out["offset_x"] = ("left", round((x - ax) / scale)) if x <= wx else ("right", round((x + w - ax - aw) / scale))
    out["anchor"] = ANCHOR[(v, s)]
    return out
