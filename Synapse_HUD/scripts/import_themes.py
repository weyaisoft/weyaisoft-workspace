"""Import Synapse_Overlay's themes and skins as seed records (IMP-0008, ARC-0013, REQ-0016). Reads the old overlay's
files and schemas (read only, never run) and writes under data/seed: the theme and skin kind records (their schema is the
overlay's overlay-theme.v2 and overlay-skin.v1 schema carried over whole), the themes store, one theme record per theme
file and one skin record per skin file. Same source in, same files out, so it can be run again.

    python scripts/import_themes.py [--source D:/Projects/Synapse_Overlay] [--seed data/seed] [--check]

--check writes nothing: it lists every difference between data/seed and what the source would produce and exits 1 if
there is one.

A theme file the overlay holds as overlay-theme.v1 (colours, font, radius, edge) is imported as the overlay itself reads
it, as a v2 theme (style.as_v2 there, reproduced in as_v2 here): every v2 group is filled from the v1 values. The one
v1 colour v2 has no group for, `code`, is kept in the record's source.unmapped, so nothing in a file is dropped. Every
record keeps where it came from (source.file and the SHA-256 of the file) so a later --check sees drift.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
SEED = ROOT / "data" / "seed"
DEFAULT_SOURCE = Path("D:/Projects/Synapse_Overlay")
THEMES_DIR = Path("synapse_overlay/skins/themes")
SKINS_DIR = Path("synapse_overlay/skins/skins")
SCHEMAS = {"theme2": "overlay-theme.v2.schema.json", "theme1": "overlay-theme.v1.schema.json",
           "skin": "overlay-skin.v1.schema.json"}
EXPECTED = 21  # REQ-0016: the old overlay's themes, and a skin for each.
HEX = "^#[0-9a-fA-F]{6}$"
THEME_REF = {"$ref": "urn:synapse-hud:node#/$defs/id", "pattern": "^theme\\."}
LIGHTS_THEME = {  # Synapse_Overlay's lights_skin (program_layouts.py, style.py), held as a setting of the themes store.
    "type": "object", "additionalProperties": False, "required": ["theme", "while"],
    "properties": {"theme": THEME_REF, "while": THEME_REF},
    "description": "The theme whose colours the PC's lights keep (theme) while another is in use (while): "
                   "Synapse_Overlay's lights_skin, REQ-0027. Set when one of the owner's layouts brings in its theme "
                   "without its lights switch; it holds only while the theme it was kept for is the one in use, so "
                   "any other theme switch (the Settings window, a layout with its lights switch on) has the lights "
                   "follow the theme in use again, as the overlay's set_skin does; removed when that switch is turned "
                   "on for the layout in use. Not set: the lights follow the theme in use."}
STORE_ID = "store.themes"
DEFAULT_THEME = "theme.fluent-mica"  # The overlay's own default skin (style.DEFAULT_SKIN) points at this theme.
TOOLS = ["describe", "find", "act", "create", "move", "delete"]
SOURCE_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["file", "schema_version", "sha256"],
    "description": "Where an imported record came from, so a later import can see the source moved on.",
    "properties": {
        "file": {"type": "string", "minLength": 1, "maxLength": 300},
        "schema_version": {"type": "integer", "minimum": 1},
        "sha256": {"type": "string", "pattern": "^[0-9a-f]{64}$"},
        "unmapped": {"type": "object", "additionalProperties": {"type": "string", "pattern": HEX},
                     "description": "Colours of an older file that no group of this kind has."}}}


# ----- reading the source

def read_json(path):
    raw = Path(path).read_bytes()
    return json.loads(raw.decode("utf-8")), hashlib.sha256(raw).hexdigest()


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


# ----- the records

def slug_ok(name):
    return name.replace("-", "").replace("_", "").isalnum() and name == name.lower()


def kind_record(name, order, description, schema, sits_under, declares=None, default=None):
    return {"id": f"kind.{name}", "parent_id": "store.kinds", "kind": "kind", "label": name, "description": description,
            "order": order, "owner": "synapse", "lifetime": None,
            "fields": {"schema": schema, "declares_settings": declares or {}, "default_settings": default or {},
                       "sits_under": sits_under, "top_level": False, "holds": [], "default_menu": None, "actions": [],
                       "inputs": [], "outputs": [], "tools": TOOLS, "capabilities": [], "render": None},
            "settings": {}, "permissions": []}


def carried(schema, drop, extra_properties, extra_required=()):
    """The overlay's schema as a kind's field schema: its properties and $defs whole, minus the keys the envelope
    holds (the record's id and label, and the format version the kind itself stands for)."""
    out = copy.deepcopy({k: v for k, v in schema.items() if k not in ("$schema", "$id", "title")})
    out["properties"] = {k: v for k, v in out["properties"].items() if k not in drop}
    out["properties"].update(extra_properties)
    out["required"] = [k for k in out["required"] if k not in drop] + list(extra_required)
    return out


def kind_records(schemas):
    theme = carried(schemas["theme2"], {"schema_version", "theme_id", "label"}, {"source": SOURCE_SCHEMA})
    theme["description"] = ("The whole look of the HUD as values (REQ-0016): palette, categories, material, shape, "
                            "depth, type, controls, density, effects and optionally lighting, space and components. "
                            "No CSS, HTML, script or address. Carried from overlay-theme.v2.")
    skin = carried(schemas["skin"], {"schema_version", "skin_id", "label", "theme_id"}, {"theme": THEME_REF}, ["theme"])
    skin["description"] = ("A theme plus changes per part kind (REQ-0016). Carried from overlay-skin.v1; `theme` is "
                           "the theme record it points at.")
    return [
        kind_record("theme", 27, "A theme: every token the HUD is drawn from. A new theme is a new record.", theme,
                    ["store"], declares={"theme": {**THEME_REF, "description": "The theme record in use (REQ-0016): "
                                                   "switching theme is changing this one setting."},
                                         "lights_theme": LIGHTS_THEME},
                    default={"theme": DEFAULT_THEME}),
        kind_record("skin", 28, "A skin: a theme with changes for some parts. It points at a theme record.", skin,
                    ["store"])]


def store_record():
    return {"id": STORE_ID, "parent_id": None, "kind": "store", "label": "Themes",
            "description": "The theme tokens: every theme and skin. Its theme setting is the theme in use.",
            "order": 10, "owner": "synapse", "lifetime": None,
            "fields": {"entry_kinds": ["theme", "skin"], "fallback": DEFAULT_THEME, "sealed": False},
            "settings": {}, "permissions": []}


def theme_record(doc, sha, rel, order):
    v2 = as_v2(without_size(doc))
    fields = {k: v for k, v in v2.items() if k not in ("schema_version", "theme_id", "label")}
    src = {"file": rel, "schema_version": doc["schema_version"], "sha256": sha}
    if doc["schema_version"] == 1:
        src["unmapped"] = {"code": doc["tokens"]["code"]}
    fields["source"] = src
    note = v2.get("inspired_by") or ("imported from the old overlay's v1 theme" if doc["schema_version"] == 1 else "")
    return {"id": f"theme.{v2['theme_id']}", "parent_id": STORE_ID, "kind": "theme", "label": v2["label"],
            "description": f"The {v2['label']} theme" + (f": {note}." if note else "."), "order": order,
            "owner": "synapse", "lifetime": None, "fields": fields, "settings": {}, "permissions": []}


def skin_record(doc, order):
    fields = {k: v for k, v in doc.items() if k not in ("schema_version", "skin_id", "label", "theme_id")}
    fields["theme"] = f"theme.{doc['theme_id']}"
    return {"id": f"skin.{doc['skin_id']}", "parent_id": STORE_ID, "kind": "skin", "label": doc["label"],
            "description": f"The {doc['label']} skin: the {doc['theme_id']} theme"
                           + (" with changes for some parts." if "parts" in doc else "."),
            "order": order, "owner": "synapse", "lifetime": None, "fields": fields, "settings": {}, "permissions": []}


def build(source):
    """Every seed file the source produces, as {path under data/seed: record}, plus the counts to report."""
    source = Path(source)
    schemas = {k: json.loads((source / "schemas" / v).read_text(encoding="utf-8")) for k, v in SCHEMAS.items()}
    checks = {k: Draft202012Validator(s) for k, s in schemas.items()}
    out = {f"kinds/{r['id'][5:]}.json": r for r in kind_records(schemas)}
    out["stores/themes.json"] = store_record()
    counts = {"v1": 0, "v2": 0}
    theme_files = sorted((source / THEMES_DIR).glob("*.json"))
    skin_files = sorted((source / SKINS_DIR).glob("*.json"))
    if len(theme_files) != EXPECTED or len(skin_files) != EXPECTED:
        raise SystemExit(f"expected {EXPECTED} themes and {EXPECTED} skins, found {len(theme_files)} and "
                         f"{len(skin_files)} under {source}")
    theme_ids = set()
    for order, path in enumerate(theme_files):
        doc, sha = read_json(path)
        version = doc.get("schema_version")
        if version not in (1, 2):
            raise SystemExit(f"{path.name}: schema_version {version!r} is not 1 or 2")
        problems = [e.message for e in checks[f"theme{version}"].iter_errors(without_size(doc))]
        if problems or doc["theme_id"] != path.stem or not slug_ok(doc["theme_id"]):
            raise SystemExit(f"{path.name}: not a valid overlay-theme.v{version} named for its file: {problems[:3]}")
        counts[f"v{version}"] += 1
        theme_ids.add(doc["theme_id"])
        out[f"themes/{path.stem}.json"] = theme_record(doc, sha, f"{THEMES_DIR.as_posix()}/{path.name}", order)
    for order, path in enumerate(skin_files):
        doc, _ = read_json(path)
        problems = [e.message for e in checks["skin"].iter_errors(without_size_skin(doc))]
        if problems or doc["skin_id"] != path.stem or doc["theme_id"] not in theme_ids:
            raise SystemExit(f"{path.name}: not a valid overlay-skin.v1 naming a theme of the set: {problems[:3]}")
        out[f"skins/{path.stem}.json"] = skin_record(without_size_skin(doc), order)
    return out, counts


def without_size_skin(doc):
    """A skin part's older per-part scale is never used by the overlay (its style.without_size)."""
    if isinstance(doc.get("parts"), dict):
        parts = {p: ({k: v for k, v in o.items() if k != "scale"} if isinstance(o, dict) else o)
                 for p, o in doc["parts"].items()}
        doc = {**doc, "parts": parts}
    return doc


def render(record):
    return json.dumps(record, indent=2, ensure_ascii=False) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--source", default=str(DEFAULT_SOURCE), help="Synapse_Overlay checkout (read only)")
    ap.add_argument("--seed", default=str(SEED), help="seed folder to write (default data/seed)")
    ap.add_argument("--check", action="store_true", help="write nothing; exit 1 if the seed differs from the source")
    args = ap.parse_args(argv)
    files, counts = build(args.source)
    seed = Path(args.seed)
    differences = []
    for rel, record in sorted(files.items()):
        path = seed / rel
        text = render(record)
        if not path.exists() or path.read_bytes().decode("utf-8").replace("\r\n", "\n") != text:
            differences.append(rel)
            if not args.check:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(text.encode("utf-8"))
    themes = sum(1 for r in files if r.startswith("themes/"))
    skins = sum(1 for r in files if r.startswith("skins/"))
    print(f"source: {themes} themes ({counts['v2']} v2, {counts['v1']} v1 read as v2), {skins} skins; "
          f"seed files {'differing' if args.check else 'written'}: {len(differences)} of {len(files)}")
    for rel in differences:
        print(f"  {rel}")
    return 1 if args.check and differences else 0


if __name__ == "__main__":
    sys.exit(main())
