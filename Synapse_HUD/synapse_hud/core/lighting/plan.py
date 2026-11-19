"""What the PC's lights show, worked out without touching a device: Synapse_Overlay's lighting/plan.py (the theme's
colours, the alerts over them, brightness, lights off and reduce motion; docs/reference/overlay-buttons/lights.md).

The theme gives a colour per zone: its lighting block (the theme kind's lighting field: each zone a palette name, looked
up in the palette as the skin's panel part changes it, or #rrggbb), and every zone it leaves out, or every zone of a
theme without one, takes the accent. Its effect is static or breathe (the light list's lighting_breathe: one breath
every period_s, from low to full).

An alert replaces every zone. The open attention items the owner has not seen (core/attention.py alerting) are each of one
type: a notify item by its urgency (fyi, needs_you, urgent), an ask or review by its kind. A type whose lighting_alerts
effect is not off lights in its colour from the theme's palette (lighting_alert_look colours); of two, the more urgent
shows (lighting_alert_look rank: the item's urgency, then its kind, then the newest). Blink is blink_s on and off;
breathe one breath every breathe.period_s from breathe.low to full.

Reduce motion makes blink breathe and the theme's breathe static. Brightness scales every colour; lights off paints
every zone black, alerts included.
"""
from __future__ import annotations

import math

# The zones the theme kind's lighting block names (overlay-theme.v2, carried whole) and the lighting state's zones.
ZONES = ("keyboard", "keyboard_accent", "case", "gpu", "headset", "mouse")
BLACK = (0, 0, 0)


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


def alert_type(item):
    """An item's alert type: a notify item's urgency, else its kind (ask or review)."""
    return item["urgency"] if item["kind"] == "notify" else item["kind"]


def alert(items, effects, look):
    """(effect, colour name) for the alert to show, or None. items: the open items not yet seen, each {"kind",
    "urgency", "created"}; effects: lighting_alerts ({type: off, breathe or blink}); look: lighting_alert_look."""
    lit = [i for i in items if effects.get(alert_type(i), "off") != "off"]
    if not lit:
        return None
    urgency, kind = look["rank"]["urgency"], look["rank"]["kind"]
    top = min(lit, key=lambda i: (urgency.index(i["urgency"]), kind.index(i["kind"]), -i["created"]))
    shown = alert_type(top)
    return effects[shown], look["colours"][shown]


def describe(source, shown_alert, brightness, off, reduce):
    """({zone: (r, g, b)}, pattern) as the lighting state file says it: each zone's colour at the set brightness before
    any breathe or blink, and the pattern that moves it (static, breathe, blink or off)."""
    if off:
        return dict.fromkeys(ZONES, BLACK), "off"
    if shown_alert is not None:
        effect, colour = shown_alert
        return (dict.fromkeys(ZONES, scale(rgb(source["palette"][colour]), brightness)),
                "breathe" if reduce else effect)
    zones, effect = theme_zones(source)
    return {z: scale(c, brightness) for z, c in zones.items()}, "static" if reduce else effect


def hex_colour(c):
    return "#%02x%02x%02x" % tuple(c)


def frame(source, shown_alert, brightness, off, reduce, now, breathe, look):
    """({zone: (r, g, b)}, moving): the colours at time now (seconds) and whether they change over time.
    source: as theme_zones takes; shown_alert: alert()'s answer; brightness: 0.05 to 1; breathe: lighting_breathe
    ({period_s, low}); look: lighting_alert_look."""
    if off:
        return dict.fromkeys(ZONES, BLACK), False
    if shown_alert is not None:
        effect, colour = shown_alert
        base = rgb(source["palette"][colour])
        if effect == "blink" and not reduce:
            k = 1.0 if int(now / look["blink_s"]) % 2 == 0 else 0.0
        else:
            k = _breathe(now, look["breathe"]["period_s"], look["breathe"]["low"])
        return dict.fromkeys(ZONES, scale(base, k * brightness)), True
    zones, effect = theme_zones(source)
    moving = effect == "breathe" and not reduce
    k = brightness * (_breathe(now, breathe["period_s"], breathe["low"]) if moving else 1.0)
    return {z: scale(c, k) for z, c in zones.items()}, moving
