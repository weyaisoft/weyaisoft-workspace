"""What the PC's lights show, worked out without touching a device: Synapse_Overlay's lighting/plan.py (the theme's
colours, brightness, lights off and reduce motion; docs/reference/overlay-buttons/lights.md).

The theme gives a colour per zone: its lighting block (the theme kind's lighting field: each zone a palette name, looked
up in the palette as the skin's panel part changes it, or #rrggbb), and every zone it leaves out, or every zone of a
theme without one, takes the accent. Its effect is static or breathe (THEME_BREATHE_S, from THEME_LOW to full). Reduce
motion makes the theme's breathe static. Brightness scales every colour; lights off paints every zone black.

The overlay's alert colours (lighting-alerts, from its attention items) are not here: the HUD has no attention items
yet (lights.md section 4).
"""
from __future__ import annotations

import math

ZONES = ("keyboard", "keyboard_accent", "case", "gpu", "headset", "mouse")
BLACK = (0, 0, 0)
THEME_BREATHE_S, THEME_LOW = 6.0, 0.35


def rgb(colour):
    """#rrggbb as (r, g, b)."""
    return tuple(int(colour[i:i + 2], 16) for i in (1, 3, 5))


def scale(c, k):
    return tuple(max(0, min(255, round(x * k))) for x in c)


def theme_zones(source):
    """({zone: (r, g, b)}, effect) from source {"palette": the theme's palette, "lighting": its block or None}."""
    palette, block = source["palette"], source.get("lighting") or {}
    given = block.get("zones", {})
    return ({z: rgb(palette.get(given.get(z, "accent"), given.get(z))) for z in ZONES},
            block.get("effect", "static"))


def _breathe(now, period, low):
    return low + (1 - low) * (0.5 - 0.5 * math.cos(2 * math.pi * now / period))


def describe(source, brightness, off, reduce):
    """({zone: (r, g, b)}, pattern) as the lighting state file says it: each zone's colour at the set brightness before
    any breathe, and the pattern that moves it (static, breathe or off)."""
    if off:
        return dict.fromkeys(ZONES, BLACK), "off"
    zones, effect = theme_zones(source)
    return {z: scale(c, brightness) for z, c in zones.items()}, "static" if reduce else effect


def hex_colour(c):
    return "#%02x%02x%02x" % tuple(c)


def frame(source, brightness, off, reduce, now):
    """({zone: (r, g, b)}, moving): the colours at time now (seconds) and whether they change over time.
    source: as theme_zones takes; brightness: 0.05 to 1."""
    if off:
        return dict.fromkeys(ZONES, BLACK), False
    zones, effect = theme_zones(source)
    moving = effect == "breathe" and not reduce
    k = brightness * (_breathe(now, THEME_BREATHE_S, THEME_LOW) if moving else 1.0)
    return {z: scale(c, k) for z, c in zones.items()}, moving
