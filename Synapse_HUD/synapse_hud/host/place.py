"""Where a dock's window goes and how big it is, from the dock's settings (REQ-0004, ARC-0011). Pure functions, no
window code: rects are [x, y, width, height] in device pixels, sizes from the page in page pixels times the scale.

- The area: the monitor the placement names (by device name, any case; else the primary), its work area, narrowed to
  the placement's region when it has one (fractions of the work area).
- The dock: put at the anchor inside the area, plus the offsets (page pixels). 'full' fills the area.
- Its size: what the page drew (fit), or for a resizable dock the size the owner gave it (sizing.size), within the
  frame's minimum and maximum.
- The layout grid: a dock with placement.grid sits on the grid the grid setting gives (on_grid), as Synapse_Overlay's
  layout places the control dock and the bell.
- Edit mode: a dock of buttons keeps its row where it was and its title bar goes above it (with_bar).
- A move: the dock follows the cursor within the screen under it (monitor_at); let go, it is kept from the edge whose
  outer part of the work area holds its centre, else from the middle (dropped).
- The page: told the work area and where the dock sits in it (frame), so it opens a menu (or places a tooltip, which
  the tooltip window shows) where there is room; the window is then the box the page reports (from_page), inside the
  work area. The dock never moves for it.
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


def monitor_at(x, y, monitors):
    """The monitor under the point (device px), else the nearest one, as Windows' MonitorFromPoint with
    MONITOR_DEFAULTTONEAREST (Synapse_Overlay host.py _work_area); None with no monitors."""
    def away(m):
        mx, my, mw, mh = m["rect"]
        return max(mx - x, 0, x - (mx + mw - 1)) ** 2 + max(my - y, 0, y - (my + mh - 1)) ** 2
    return min(monitors, key=away) if monitors else None


def on_grid(placement, grid):
    """A placement on the layout grid (placement.grid {at, row, span}) as an anchor and offsets, as Synapse_Overlay's
    layout.region and hub.region_rect place a group part: a cell is grid.cell plus grid.frame wide, cells grid.gap
    apart; the part's region starts grid.inset plus at (row) cells and gaps in from grid.corner and is span cells and the
    gaps between them wide, one cell high. A dock sits in its region's corner (host.py fit keeps that corner), so it is
    grid.corner with those insets as offsets (page px), plus its own offsets. Not on the grid (or no grid): as it is."""
    placement = placement or {}
    slot = placement.get("grid")
    if not slot or not grid:
        return placement
    step = grid["cell"] + grid["frame"] + grid["gap"]
    dx, dy = grid["inset"] + slot.get("at", 0) * step, grid["inset"] + slot.get("row", 0) * step
    corner = grid["corner"]
    return {**{k: v for k, v in placement.items() if k != "grid"}, "anchor": corner,
            "offset_x": placement.get("offset_x", 0) + (-dx if corner.endswith("right") else dx),
            "offset_y": placement.get("offset_y", 0) + (-dy if corner.startswith("bottom") else dy)}


def anchor_of(placement, grid=None):
    """The anchor a dock is placed from: its own when it sits beside another, else the layout grid's (on_grid)."""
    placement = placement or {}
    return (placement if placement.get("beside") else on_grid(placement, grid)).get("anchor", "top_right")


def dock_rect(placement, where, dock_size, scale=1.0, beside=None, grid=None, beside_anchor=None):
    """The dock's rect at its anchor in the area `where`, plus its offsets (page pixels, so times the scale). With
    placement.beside and that dock's rect (beside, device px), it sits next to that dock instead, gap apart, and the
    offsets then move it from there. In a row (beside.direction row, the default): on that dock's far side from the
    anchor (right anchors to its left, left anchors to its right), lined up with its top, bottom or middle as the anchor
    says. In a column: below that dock, or above it when that dock's anchor (beside_anchor, anchor_of) is at the bottom
    of the screen, lined up with its right edge, left edge or middle as that anchor says, as Synapse_Overlay places
    Settings under the control dock (cog.py: below the dock, above it in a bottom corner; layouts/desk.json
    settings-window in the cog group's corner, row 1). On the layout grid (placement.grid and the grid setting) its
    anchor and offsets are the grid's (on_grid)."""
    placement = placement or {}
    if not (placement.get("beside") and beside):
        placement = on_grid(placement, grid)
    ax, ay, aw, ah = where
    w, h = dock_size
    anchor = placement.get("anchor", "top_right")
    if placement.get("beside") and beside:
        bx, by, bw, bh = beside
        gap = round((placement["beside"].get("gap") or 0) * scale)
        if placement["beside"].get("direction") == "column":
            v, s = SIDES.get(beside_anchor or "top_right", ("top", "right"))
            x = bx + bw - w if s == "right" else bx if s == "left" else bx + (bw - w) // 2
            y = by - gap - h if v == "bottom" else by + bh + gap
        else:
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


def frame(dock, work, scale, sizing, size, least=None, side=None, most=None):
    """What the page is told (view.frame, page pixels): its monitor's work area and where the dock sits in it, plus the
    kept size of a resizable dock, the side its row keeps while its edit-mode title bar makes it wider (side: 'left' or
    'right', with_bar), and the least size it is drawn at (least: [w, h], limits' minimum), so a dock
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
    if side:
        out["side"] = side
    return out


def room(rect, work, scale, placement, beside_anchor=None):
    """How tall (page px) a dock may grow where its placement puts it (rect, before inside() keeps it on screen): down
    to the work area's bottom from its top, or, when it grows upward (placed above a dock at the bottom of the screen,
    or anchored at the bottom itself), up to the work area's top from its bottom. A panel taller than that scrolls
    instead of being pushed over the dock it sits beside."""
    placement = placement or {}
    if placement.get("beside") and beside_anchor is not None:
        up = (placement["beside"].get("direction") == "column" and str(beside_anchor).startswith("bottom")) or \
            (placement["beside"].get("direction", "row") == "row" and str(placement.get("anchor", "")).startswith("bottom"))
    else:
        up = str(placement.get("anchor", "")).startswith("bottom")
    px = (rect[1] + rect[3] - work[1]) if up else (work[1] + work[3] - rect[1])
    return max(1, round(px / scale))


def _exact(v):
    """A page-pixel value as an int when it is whole, else as it is."""
    return int(v) if float(v).is_integer() else v


def from_page(drawn, work, scale, dock=None):
    """The window: the box the page reports (dock with its menu, or a tooltip; page pixels in the work area), in device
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


def dropped(placement, dock, dx, dy, work, scale, parts):
    """The placement after the owner dragged the dock (its own rect before, device px: its row, never its edit-mode title
    bar) by dx, dy and let go, kept as Synapse_Overlay keeps a part's place (style.frame_region): the dock, put back
    inside its own screen's work area (work) if it was let go past it, is kept on each axis from the edge whose outer
    1/parts of the work area holds its centre (its gap to that edge), else from the middle (its centre's offset from
    the work area's), so it stays there at another size or resolution. The anchor names those edges and the offsets
    those gaps (page px); a dock on the layout grid or in a region leaves it, its place now its own. A dock placed
    beside another in a row keeps its anchor and its offsets carry the move; one in a column (Settings under the control
    dock) leaves that dock, its place now its own, as Synapse_Overlay keeps a moved panel's place; one filling its
    area keeps its anchor."""
    out = moved_offsets(placement, dx, dy, scale)
    anchor = out.get("anchor", "top_right")
    if (out.get("beside") or {}).get("direction") == "column":
        out["beside"] = None
    elif out.get("beside") or anchor not in SIDES:
        return out
    x, y, w, h = inside([dock[0] + dx, dock[1] + dy, dock[2], dock[3]], work)
    wx, wy, ww, wh = work

    def axis(start, size, a0, length, names):
        centre = start + size / 2
        if centre < a0 + length / parts:
            return names[0], round((start - a0) / scale)
        if centre > a0 + length * (parts - 1) / parts:
            return names[2], round((start + size - a0 - length) / scale)
        return names[1], round((centre - (a0 + length / 2)) / scale)
    s, out["offset_x"] = axis(x, w, wx, ww, ("left", "centre", "right"))
    v, out["offset_y"] = axis(y, h, wy, wh, ("top", "middle", "bottom"))
    out["anchor"] = ANCHOR[(v, s)]
    out["grid"] = out["region"] = None
    return out


def with_bar(row, size, bar, work, anchor):
    """A dock of buttons showing its edit-mode title bar, as Synapse_Overlay's host.py fit grows a dock's window for its
    toolbar: its row stays where it is (row, device px) and the bar (bar device px high) goes above it; with no room for
    the bar above it in the work area, the row moves down by it. Wider than its row for the bar (size: the dock's whole
    size), it grows away from its anchored side, so a right-anchored row keeps its right edge."""
    x, y, w, h = row
    nw, nh = size
    nx = x - (nw - w) if anchor in ("top_right", "right", "bottom_right") else x
    ny = y if y - bar < work[1] else y - bar
    return inside([nx, ny, nw, nh], work)
