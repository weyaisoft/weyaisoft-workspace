"""The theme in use (REQ-0016, ARC-0013): a record, never code. The themes store's `theme` setting names the theme record
in use; nothing is set until the owner picks one, so the theme kind's default applies. Switching is one write to that record
and nothing else changes. Drawing from a theme's tokens is the render layer's (IMP-0009), not here."""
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
    """Make theme_id the theme in use by changing the themes store's record; refused if it is not a theme record."""
    node = store.get(theme_id)
    if node is None or node["kind"] != "theme":
        raise RecordInvalid([f"settings/theme: {theme_id!r} is not a theme record"])
    home = store.get(STORE_ID)
    if home is None:
        raise NotFound(f"no node {STORE_ID!r}")
    return store.update(STORE_ID, {"settings": {**home["settings"], "theme": theme_id}}, home["revision"])


# Themes and skins as Synapse_Overlay's files hold them (overlay-theme.v2, TA's overlay-theme.v1, overlay-skin.v1): what
# scripts/import_themes.py imports and theme_save and skin_save save (Synapse_Overlay style.py as_v2, without_size).

def _light(hex_):
    n = int(hex_[1:], 16)
    r, g, b = n >> 16, (n >> 8) & 255, n & 255
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5


def as_v2(doc):
    """A theme as v2: a v2 doc as it is, a v1 doc as the solid theme the overlay builds from its colours, font, radius
    and edge (Synapse_Overlay synapse_overlay/style.py as_v2)."""
    if doc["schema_version"] == 2:
        return doc
    t = doc["tokens"]
    return {
        "schema_version": 2, "theme_id": doc["theme_id"], "label": doc["label"], "light": _light(t["paper"]),
        "palette": {"surface": t["paper"], "raised": t["soft"], "ink": t["ink"], "muted": t["muted"], "line": t["line"],
                    "accent": t["accent"], "accent_2": t["accent"], "on_accent": t["paper"], "ok": t["ok"],
                    "warn": t["alert"], "bad": t["alert"], "info": t["accent"]},
        "categories": dict(doc.get("categories") or {}),
        "material": {"kind": "solid", "opacity": 1, "blur": 0, "highlight": 0},
        "shape": {"radius": doc["radius"], "control_radius": min(16, round(doc["radius"] * 0.6, 1)),
                  "border": min(3, doc["edge"]), "border_style": "solid" if doc["edge"] else "none", "corner": "round"},
        "depth": {"shadow": "none", "glow": 0},
        "type": {"ui": doc["font"], "heading": doc["font"], "mono": "Consolas", "heading_case": "none",
                 "heading_tracking": 0, "heading_weight": 700, "label_style": "plain"},
        "controls": {"button": "soft", "active": "fill"}, "density": 1,
        "effects": {"scanlines": False, "grid": False, "text_glow": 0, "gradient_header": False}}


def without_size(doc):
    """The overlay never reads a theme's text size (its style.without_size): an older file's size is left out."""
    if doc.get("schema_version") == 1 and "scale" in doc:
        doc = {k: v for k, v in doc.items() if k != "scale"}
    elif isinstance(doc.get("type"), dict) and "size" in doc["type"]:
        doc = {**doc, "type": {k: v for k, v in doc["type"].items() if k != "size"}}
    return doc


def without_size_skin(doc):
    """A skin part's older per-part scale is never used by the overlay (its style.without_size)."""
    if isinstance(doc.get("parts"), dict):
        parts = {p: ({k: v for k, v in o.items() if k != "scale"} if isinstance(o, dict) else o)
                 for p, o in doc["parts"].items()}
        doc = {**doc, "parts": parts}
    return doc


def theme_fields(doc):
    """A theme file's record fields (the v2 groups), its size left out."""
    v2 = as_v2(without_size(doc))
    return v2, {k: v for k, v in v2.items() if k not in ("schema_version", "theme_id", "label")}


def skin_fields(doc):
    """A skin file's record fields: its parts, and theme naming the theme record."""
    doc = without_size_skin(doc)
    fields = {k: v for k, v in doc.items() if k not in ("schema_version", "skin_id", "label", "theme_id")}
    fields["theme"] = f"theme.{doc['theme_id']}"
    return fields


# The style tools (Synapse_Overlay's skins_list, skin_set, theme_save, skin_save; theme.md): a skin is a theme with
# changes for some parts, so the skin in use is the one whose theme is in use.

def active_skin(store):
    theme = theme_in_use(store)
    return next((s for s in store.nodes("skin") if s["fields"].get("theme") == theme["id"]), None)


def built_in(store, record_id):
    """A shipped theme or skin (data/seed), or one whose id the seed keeps reserved: never one an agent may save over."""
    return store.from_seed(record_id) or store.shipped_removed(record_id)


def trusted_look(store):
    """(theme, skin) the trusted ask surface is drawn in: built-in records only, so no theme or skin an agent saved
    (theme_save, skin_save, then skin_set) changes how it looks. The theme in use when it is built in, else the themes
    store's fallback; its first built-in skin, or none."""
    theme = theme_in_use(store)
    if not store.from_seed(theme["id"]):
        fallback = store.get(store.get(STORE_ID)["fields"]["fallback"] or "")
        if fallback is None or fallback["kind"] != "theme" or not store.from_seed(fallback["id"]):
            raise NotFound("no built-in theme to draw the ask in")
        theme = fallback
    skin = next((s for s in store.nodes("skin") if s["fields"].get("theme") == theme["id"]
                 and store.from_seed(s["id"])), None)
    return theme, skin


def listing(store):
    """The skins and themes, built-in and the owner's own, and the skin and theme in use. Every record is checked by its
    kind when written, so none is refused here (the overlay's refused files)."""
    skin, theme = active_skin(store), theme_in_use(store)
    return {"skins": [{"skin_id": s["id"].removeprefix("skin."), "label": s["label"],
                       "theme_id": s["fields"]["theme"].removeprefix("theme."), "own": s["owner"] == "owner"}
                      for s in store.nodes("skin")],
            "themes": [{"theme_id": t["id"].removeprefix("theme."), "label": t["label"], "own": t["owner"] == "owner"}
                       for t in store.nodes("theme")],
            "active_skin": skin["id"].removeprefix("skin.") if skin else None,
            "active_theme": theme["id"].removeprefix("theme."), "refused": []}


def use_skin(store, skin_id):
    """Use a skin for every part: its theme becomes the theme in use (kept across restarts)."""
    node = store.get(f"skin.{skin_id}")
    if node is None or node["kind"] != "skin":
        raise NotFound(skin_id)
    use_theme(store, node["fields"]["theme"])
    return node


def save(store, kind, record_id, label, fields, description):
    """A theme or skin saved as the owner's own: a new record, or the one of that id written again (the same id as a
    built-in replaces it). The kind checks it."""
    with store.tx():
        current = store.get(record_id)
        if current is None:
            return store.create({"id": record_id, "parent_id": STORE_ID, "kind": kind, "label": label,
                                 "description": description, "order": 100, "owner": "owner", "lifetime": None,
                                 "fields": fields, "settings": {}, "permissions": []})
        if current["kind"] != kind:
            raise RecordInvalid([f"{record_id} is not a {kind}"])
        return store.update(record_id, {"label": label, "fields": fields, "owner": "owner",
                                         "description": description}, current["revision"])
