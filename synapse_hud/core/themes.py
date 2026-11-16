"""The theme in use (REQ-0016, ARC-0013): a record, never code. The themes store's `theme` setting names the theme record
in use; nothing is set until the owner picks one, so the theme kind's default applies. Switching is one write to that record
and nothing else changes, but the theme a layout kept for the PC's lights (lights_theme, core/lighting) is let go. Drawing from a theme's tokens is the render layer's (IMP-0009), not here."""
from __future__ import annotations

from .store import NotFound, RecordInvalid

STORE_ID = "store.themes"


def theme_in_use(store):
    """The theme node in use: the store's own setting, else the theme kind's default, else the store's fallback (when
    the record named is gone)."""
    home = store.get(STORE_ID)
    if home is None:
        raise NotFound(f"no node {STORE_ID!r}")
    named = home["settings"].get("theme") or store.kind("theme")["fields"]["default_settings"].get("theme")
    for node_id in (named, home["fields"]["fallback"]):
        node = store.get(node_id) if node_id else None
        if node is not None and node["kind"] == "theme":
            return node
    raise NotFound("no theme record to use")


def use_theme(store, theme_id):
    """Make theme_id the theme in use by changing the themes store's record; refused if it is not a theme record. The
    PC's lights follow it: a theme a layout kept for them (lights_theme) is let go in the same write, as the old
    overlay's set_skin does unless a layout keeps the lights' colours."""
    node = store.get(theme_id)
    if node is None or node["kind"] != "theme":
        raise RecordInvalid([f"settings/theme: {theme_id!r} is not a theme record"])
    home = store.get(STORE_ID)
    if home is None:
        raise NotFound(f"no node {STORE_ID!r}")
    settings = {k: v for k, v in home["settings"].items() if k != "lights_theme"}
    return store.update(STORE_ID, {"settings": {**settings, "theme": theme_id}}, home["revision"])
