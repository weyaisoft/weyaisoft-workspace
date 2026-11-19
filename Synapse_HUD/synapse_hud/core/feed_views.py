"""The Feed's views, screen layouts and view styles (REQ-0043; docs/reference/overlay-buttons/feed.md, Screen layouts
and view styles), ported from Synapse_Overlay's feed.py: everything here is read from config.feed (kind feed), the
runtime folder and the owner's settings, never from constants in code.

View styles: config.feed's styles list, each a template and a stylesheet in synapse_hud/pages/views (served at
/screen/views/<file>). A listed file that is missing, or a template without its pane and entry parts or holding a
script, a style attribute or an event handler, refuses the list; its last good copy stays in use (styles()).

Layouts (io-layouts.v1, config.feed's $defs.layouts): the shipped set is config.feed's shipped, the owner's own are the
files in <runtime>/<own.folder> (Library), each read again when it changes. A file that fails its schema or the checks
a schema cannot say (a style not listed, a pane naming no view of its own file or a shipped one, a split without two
panes, a default naming no layout) is refused with its first reason, and its last good copy (<runtime>/<own.last>)
stays in use. A view or layout id already shipped is the shipped one. pick() gives a screen its layout: the one its
row names, else the default for its kind, with the page's note saying why.

My views and My screen layouts (the io_my_views and io_my_layouts lists, Synapse_Overlay CogLibrary): each row is a
view or a layout; the whole file the lists would make is checked as an own file is before a change is stored, so a
change that would be refused is refused with the reason (list_problem), a view still in one of his layouts cannot be
removed, a new row's id is made from its name and kept when renamed (row_fill), and the lists are written to
<own.folder>/<own.file> (write_own) whenever they change. Built-in views and layouts are read-only lines with
Duplicate, which adds a copy to his list under a free name (LibraryPage); Screen layouts is a pick per screen
(ScreenLayoutsPage)."""
from __future__ import annotations

import itertools
import json
import os
import re
import threading
from pathlib import Path
from urllib.parse import urlsplit

from .kinds import rule

CONFIG = "config.feed"
PAGES = Path(__file__).resolve().parents[1] / "pages" / "views"
UNSAFE = re.compile(r"<script|\sstyle\s*=|\son[a-z]+\s*=", re.IGNORECASE)  # What a template may not hold.
ID = re.compile(r"[a-z][a-z0-9-]{1,39}")
KINDS = ("tablet", "phone", "tv", "pc")
MY_VIEWS, MY_LAYOUTS = "io_my_views", "io_my_layouts"  # The settings paths of the owner's own lists.


def config(store):
    """config.feed's fields, or None without it."""
    node = store.get(CONFIG)
    return node["fields"] if node is not None and node["kind"] == "feed" else None


def fill(text, **values):
    out = str(text)
    for k, v in values.items():
        out = out.replace("{" + k + "}", str(v))
    return out


def web(url):
    """Whether url may be drawn as a link: http or https with a host (an entry's links take any text)."""
    try:
        parts = urlsplit(str(url))
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and bool(parts.netloc)


def view_schema(store):
    """config.feed's $defs.view (the defaults a view leaves out come from it)."""
    return store.kinds.by_name["feed"]["fields"]["schema"]["$defs"]["view"]


def defaults(store):
    """({field: default} of a view, {field: default} of its show)."""
    props = view_schema(store)["properties"]
    return ({k: v["default"] for k, v in props.items() if "default" in v},
            {k: v["default"] for k, v in props["show"]["properties"].items()})


def full_view(store, view):
    """A view with the schema's defaults filled in."""
    base, show = defaults(store)
    return {**base, **view, "show": {**show, **(view.get("show") or {})}}


# View styles ----------------------------------------------------------------------------------------------------------
_last_styles = {}  # The last good styles list, by config record's styles (refused: this copy stays).
_lock = threading.Lock()


def style_problems(cfg, folder=PAGES):
    """Why config.feed's styles list (and Full text's files) cannot be used, [] when they can."""
    out, ids = [], set()
    for style in cfg["styles"]:
        if style["id"] in ids:
            out.append(f"styles/{style['id']}: listed twice")
        ids.add(style["id"])
        for key in ("template", "css"):
            out += _file_problems(folder, style[key], f"styles/{style['id']}/{key}", key == "template", ("pane",
                                                                                                         "entry"))
    out += _file_problems(folder, cfg["full"]["template"], "full/template", True, ("full", "toc", "here"))
    out += _file_problems(folder, cfg["full"]["css"], "full/css", False, ())
    return out


def _file_problems(folder, name, where, template, parts):
    path = Path(folder) / name
    if not path.is_file():
        return [f"{where}: no file {name}"]
    if not template:
        return []
    text = path.read_text(encoding="utf-8")
    out = [f"{where}: {name} needs its {part} part" for part in parts if f'data-part="{part}"' not in text]
    if UNSAFE.search(text):
        out.append(f"{where}: {name} holds a script, style or event handler")
    return out


def styles(store, folder=PAGES):
    """({style id: style}, note or None): the styles list in use; refused, its last good copy and why."""
    cfg = config(store)
    if cfg is None:
        return {}, None
    problems = style_problems(cfg, folder)
    key = str(folder)
    with _lock:
        if not problems:
            _last_styles[key] = {s["id"]: dict(s) for s in cfg["styles"]}
            return dict(_last_styles[key]), None
        note = fill(cfg["words"]["styles_refused"], why=problems[0])
        return dict(_last_styles.get(key, {})), note


def served(store):
    """The view files a screen page may fetch (/screen/views/<file>): the styles' and Full text's, as listed."""
    cfg = config(store)
    if cfg is None:
        return set()
    names = {s[k] for s in cfg["styles"] for k in ("template", "css")}
    return names | {cfg["full"]["template"], cfg["full"]["css"]}


# Layouts --------------------------------------------------------------------------------------------------------------
class Library:
    """The views and screen layouts the owner can pick: config.feed's shipped set and his own files in the runtime
    folder, each read again when it changes, a refused one's last good copy kept beside them."""

    def __init__(self, store):
        self.store = store
        self.lock = threading.Lock()
        self.files = {}  # path -> {"stamp", "doc" (in use, or None), "reason"}
        self._check = None

    def runtime(self):
        return Path(self.store.path).parent

    def folders(self):
        own = config(self.store)["own"]
        return self.runtime() / own["folder"], self.runtime() / own["last"]

    def shipped(self):
        cfg = config(self.store)
        return cfg["shipped"] if cfg else {"schema_version": 1, "views": [], "screen_layouts": []}

    def _validator(self):
        if self._check is None:
            self._check = self.store.kinds._validator({"$ref": "urn:synapse-hud:kind:feed#/$defs/layouts"})
        return self._check

    def problems(self, doc):
        """Why doc (an io-layouts.v1 file of the owner's) would be refused, [] when it would not."""
        try:
            errors = sorted(self._validator().iter_errors(doc), key=lambda e: list(map(str, e.absolute_path)))
        except Exception:  # noqa: BLE001 - an unresolvable schema refuses the file.
            return ["its schema could not be read"]
        if errors:
            e = errors[0]
            return ["/".join(map(str, e.absolute_path)) + f": {rule(e)}" if e.absolute_path else rule(e)]
        out = []
        known, _ = styles(self.store)
        shipped = self.shipped()
        shipped_views = {v["id"] for v in shipped["views"]}
        shipped_lays = {s["id"] for s in shipped["screen_layouts"]}
        views = [v["id"] for v in doc["views"]]
        lays = [s["id"] for s in doc["screen_layouts"]]
        out += [f"views/{i}: used twice" for i in sorted({i for i in views if views.count(i) > 1})]
        out += [f"screen_layouts/{i}: used twice" for i in sorted({i for i in lays if lays.count(i) > 1})]
        out += [f"views/{v['id']}/style: no view style {v['style']}" for v in doc["views"] if v["style"] not in known]
        for s in doc["screen_layouts"]:
            want = 1 if s["arrangement"] == "full" else 2
            if len(s["panes"]) != want:
                out.append(f"screen_layouts/{s['id']}/panes: {s['arrangement']} takes {want}")
            out += [f"screen_layouts/{s['id']}/panes/{n}/view: no view {p['view']}" for n, p in enumerate(s["panes"])
                    if p["view"] not in set(views) | shipped_views]
        out += [f"defaults/{kind}: no screen layout {i}" for kind, i in (doc.get("defaults") or {}).items()
                if i not in set(lays) | shipped_lays]
        return out

    def _own(self):
        """[(file name, doc or None, reason or None)] of the owner's own files, each read again when it changed."""
        folder, last = self.folders()
        try:
            paths = sorted(folder.glob("*.json")) if folder.is_dir() else []
        except OSError:
            paths = []
        out = []
        with self.lock:
            for path in paths:
                try:
                    st = path.stat()
                    stamp = (st.st_mtime_ns, st.st_size)
                except OSError:
                    continue
                held = self.files.get(path)
                if held is None or held["stamp"] != stamp:
                    held = self.files[path] = {"stamp": stamp, **self._read(path, last)}
                out.append((path.name, held["doc"], held["reason"]))
            for gone in [p for p in self.files if p not in paths]:
                del self.files[gone]
        return out

    def _read(self, path, last):
        """A file read now: in use when it passes (and kept as its last good copy), else its last good copy."""
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
            reason = (self.problems(doc) or [None])[0]
        except (OSError, ValueError, RecursionError) as e:
            doc, reason = None, f"it could not be read ({type(e).__name__})"
        if reason is None:
            try:
                last.mkdir(parents=True, exist_ok=True)
                _write_text(last / path.name, json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
            except OSError:
                pass
            return {"doc": doc, "reason": None}
        try:
            kept = json.loads((last / path.name).read_text(encoding="utf-8"))
            kept = None if self.problems(kept) else kept
        except (OSError, ValueError, RecursionError):
            kept = None
        return {"doc": kept, "reason": reason}

    def merged(self):
        """({view id: view}, {layout id: layout}, {kind: layout id}, [why a file of his was refused])."""
        shipped = self.shipped()
        views = {v["id"]: v for v in shipped["views"]}
        lays = {s["id"]: s for s in shipped["screen_layouts"]}
        defaults_, own_defaults, refused = dict(shipped.get("defaults") or {}), {}, []
        words = config(self.store)["words"]
        for name, doc, reason in self._own():
            if reason:
                refused.append(fill(words["file_refused"], file=name, why=reason))
            if doc is None:
                continue
            for v in doc["views"]:
                views.setdefault(v["id"], v)
            for s in doc["screen_layouts"]:
                lays.setdefault(s["id"], s)
            own_defaults.update(doc.get("defaults") or {})
        defaults_.update(own_defaults)
        return views, lays, defaults_, refused

    def choices(self):
        """[(layout id, label)] of every usable screen layout, the shipped ones first."""
        return [(i, s["label"]) for i, s in self.merged()[1].items()]

    def pick(self, layout_id, kind):
        """(screen layout or None, {view id: view}, note or None) for a place of kind whose row names layout_id."""
        views, lays, defaults_, refused = self.merged()
        cfg = config(self.store)
        notes = list(refused)
        chosen = lays.get(layout_id) if layout_id else None
        if layout_id and chosen is None:
            notes.append(fill(cfg["words"]["no_layout"], id=layout_id, kind=kind or "tablet"))
        if chosen is None:
            chosen = lays.get(defaults_.get(kind or "tablet")) or lays.get(defaults_.get("tablet")) or next(
                iter(lays.values()), None)
        note = "; ".join(notes)[:cfg["limits"]["note_most"]] or None
        return chosen, views, note


_libraries = {}


def library(store):
    """The one Library of a store (its files' last reads are shared by every reader)."""
    with _lock:
        lib = _libraries.get(id(store))
        if lib is None or lib.store is not store:
            lib = _libraries[id(store)] = Library(store)
        return lib


def options(store, which):
    """A choice's options for options_live io_layouts, io_views or io_styles: [{id, label}]."""
    if which == "io_styles":
        known, _ = styles(store)
        return [{"id": i, "label": s["label"]} for i, s in known.items()]
    views, lays, _, _ = library(store).merged()
    source = lays if which == "io_layouts" else views
    return [{"id": i, "label": v["label"]} for i, v in source.items()]


# the owner's own lists ---------------------------------------------------------------------------------------------------
def view_of(store, row):
    """A My views row as an io-layouts.v1 view."""
    base, show = defaults(store)
    out = {"id": row["id"], "label": row["label"], "stream": row.get("stream", "output"),
           "style": row.get("style", "cards"), "text_role": row.get("text_role", base["text_role"]),
           "show": {k: row.get(f"show_{k}", show[k]) for k in show}}
    out.update({k: row.get(k, base[k]) for k in ("karaoke", "summary_over", "keep", "follow")})
    return out


def layout_of(row):
    """A My screen layouts row as a screen layout: one pane for full, two for a split (pane 2 the rest of pane 1's
    share); a pane with kinds picked shows only those."""
    def pane(n, share=None):
        kinds = [k for k in str(row.get(f"pane{n}_kinds") or "").split(",") if k]
        out = {"view": row.get(f"pane{n}_view") or ""}
        if share is not None:
            out["share"] = share
        if kinds:
            out["filter"] = {"kind": kinds}
        return out
    first = int(row.get("pane1_share", 40))
    panes = [pane(1)] if row["arrangement"] == "full" else [pane(1, first), pane(2, 100 - first)]
    return {"id": row["id"], "label": row["label"], "arrangement": row["arrangement"], "panes": panes,
            "now_speaking": "bar" if row.get("now_speaking", True) else "none"}


def row_of_view(store, v):
    """A view (a shipped one being duplicated) as a My views row's fields, without its id or name."""
    v = full_view(store, v)
    return {"stream": v["stream"], "style": v["style"], "text_role": v["text_role"],
            **{f"show_{k}": v["show"][k] for k in v["show"]},
            **{k: v[k] for k in ("karaoke", "keep", "follow")},
            "summary_over": min(5000, round(v["summary_over"] / 50) * 50)}


def row_of_layout(s):
    """A screen layout (a shipped one being duplicated) as a My screen layouts row's fields, without its id or name."""
    out = {"arrangement": s["arrangement"], "now_speaking": s.get("now_speaking", "bar") == "bar"}
    for n, p in enumerate(s["panes"][:2], 1):
        out[f"pane{n}_view"] = p["view"]
        kinds = ",".join((p.get("filter") or {}).get("kind", []))
        if kinds:
            out[f"pane{n}_kinds"] = kinds
    if s["arrangement"] != "full":
        out["pane1_share"] = max(20, min(80, round(s["panes"][0].get("share", 50) / 5) * 5))
    return out


def _values(store):
    from .tree import Tree
    return Tree(store).settings("store.settings")["values"]


def own_doc(store, views=None, layouts=None):
    """The io-layouts.v1 file My views and My screen layouts make (the lists as they are, or as given)."""
    values = _values(store)
    views = values.get(MY_VIEWS) or [] if views is None else views
    layouts = values.get(MY_LAYOUTS) or [] if layouts is None else layouts
    return {"schema_version": 1, "views": [view_of(store, r) for r in views if "id" in r],
            "screen_layouts": [layout_of(r) for r in layouts if "id" in r]}


def list_problem(store, path, rows):
    """Why rows, as the list at path (io_my_views or io_my_layouts), would make a file that is refused, in the
    Settings window's words; None when they would not."""
    words = config(store)["words"]
    values = _values(store)
    views = rows if path == MY_VIEWS else values.get(MY_VIEWS) or []
    layouts = rows if path == MY_LAYOUTS else values.get(MY_LAYOUTS) or []
    known = {r["id"] for r in views if "id" in r} | {v["id"] for v in library(store).shipped()["views"]}
    named = {r["id"]: r["label"] for r in values.get(MY_VIEWS) or [] if "id" in r}
    for lay in layouts:
        if lay["arrangement"] != "full" and not lay.get("pane2_view"):
            return fill(words["split_needs"], layout=lay["label"])
        for n in (1, 2) if lay["arrangement"] != "full" else (1,):
            gone = lay.get(f"pane{n}_view")
            if gone not in known:
                return (fill(words["in_use"], view=named[gone], layout=lay["label"]) if gone in named
                        else fill(words["pane_needs"], layout=lay["label"], n=n))
    problems = library(store).problems(own_doc(store, views, layouts))
    return fill(words["not_saved"], why=problems[0])[:300] if problems else None


def row_fill(store, path, rows, row):
    """row with its id: kept when it has one, else made from its name, unlike any view (io_my_views) or layout
    (io_my_layouts) shipped, of his or in rows."""
    if row.get("id"):
        return row
    views, lays, _, _ = library(store).merged()
    taken = set(views if path == MY_VIEWS else lays) | {r.get("id") for r in rows}
    base = re.sub(r"[^a-z0-9]+", "-", str(row.get("label", "")).lower()).strip("-")[:36].strip("-")
    if not ID.fullmatch(base or ""):
        base = ("view" if path == MY_VIEWS else "layout") + (f"-{base}" if base else "")
    made = next(c for c in itertools.chain([base], (f"{base[:36]}-{n}" for n in itertools.count(2)))
                if c not in taken)
    return {**row, "id": made}


def write_own(store):
    """My views and My screen layouts written to <own.folder>/<own.file> when they pass and differ from what is on
    disk; a file that would be refused never replaces the last good copy. Whether it was written."""
    lib = library(store)
    doc = own_doc(store)
    if lib.problems(doc):
        return False
    folder, _ = lib.folders()
    path = folder / config(store)["own"]["file"]
    text = json.dumps(doc, indent=1, ensure_ascii=False) + "\n"
    try:
        if path.is_file() and path.read_text(encoding="utf-8") == text:
            return False
        folder.mkdir(parents=True, exist_ok=True)
        _write_text(path, text)
    except OSError:
        return False
    return True


def _write_text(path, text):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def free_label(rows, label):
    """label, or label 2, 3, ... when a row already has it."""
    have = {r.get("label") for r in rows}
    return next(c for c in itertools.chain([label], (f"{label} {n}" for n in itertools.count(2))) if c not in have)


# Settings, Input and output: the live rows ---------------------------------------------------------------------------
class LibraryPage:
    """Built-in screen layouts and Built-in views (live io_shipped_layouts, io_shipped_views): each shipped one a
    read-only line, its arrangement and panes (or stream and style) in words, with Duplicate (op run, act copy), which
    adds its copy to My screen layouts or My views under a free name. Only the owner's real click reaches apply()."""

    def __init__(self, store, which):
        self.store, self.which = store, which  # which: "views" or "layouts"

    def _items(self):
        shipped = library(self.store).shipped()
        return shipped["views"] if self.which == "views" else shipped["screen_layouts"]

    def rows(self, setting):
        cfg = config(self.store)
        if cfg is None:
            return []
        w = cfg["words"]
        views = {v["id"]: v for v in library(self.store).shipped()["views"]}
        known, _ = styles(self.store)
        act = {"id": "copy", "label": w["duplicate"], "icon": w["icon_duplicate"]}
        items = []
        for i, item in enumerate(self._items()):
            if self.which == "views":
                text = fill(w["view_line"], stream=w.get("stream_" + item["stream"], item["stream"]),
                            style=(known.get(item["style"]) or {}).get("label", item["style"]))
            else:
                full = item["arrangement"] == "full"
                panes = " | ".join(views.get(p["view"], {}).get("label", p["view"]) +
                                   ("" if full else f" {p.get('share', 50)}%") for p in item["panes"])
                text = fill(w["layout_line"], arrangement=w.get("arr_" + item["arrangement"], item["arrangement"]),
                            panes=panes)
            items.append({"label": item["label"], "text": text, "key": i, "acts": [dict(act)]})
        return [{"setting": setting["id"], "label": setting["fields"]["title"], "kind": "items", "items": items,
                 "help": setting["fields"]["live_words"]["note"]}]

    def apply(self, setting, message):
        from .settings import Registry, SettingsError
        w = config(self.store)["words"]
        if message.get("op") != "run" or message.get("act") != "copy":
            raise ValueError(w["not_offered"])
        items, index = self._items(), message.get("row")
        if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(items) \
                or items[index]["label"] != message.get("label"):
            raise ValueError(w["shipped_gone"])
        item = items[index]
        path = MY_VIEWS if self.which == "views" else MY_LAYOUTS
        made = row_of_view(self.store, item) if self.which == "views" else row_of_layout(item)
        name = free_label(_values(self.store).get(path) or [], item["label"])
        target = next(s for s in self.store.nodes("setting") if s["fields"].get("path") == path)
        try:
            Registry(self.store).apply(target["id"], {"op": "add", "fields": {"label": name, **made}})
        except SettingsError as e:
            raise ValueError(str(e)) from None
        return "saved"


class ScreenLayoutsPage:
    """Screen layouts (live io_screen_layouts): a choice per screen in the screens list, its layout or the default
    for its kind (Synapse_Overlay's Screen layouts tab); op set with the screen's serial as field."""

    def __init__(self, store, screens_of):
        self.store, self.screens_of = store, screens_of  # -> the running Screens, or None

    def rows(self, setting):
        cfg = config(self.store)
        screens = self.screens_of()
        if cfg is None:
            return []
        w = cfg["words"]
        base = {"setting": setting["id"], "help": setting["fields"]["live_words"]["note"]}
        if screens is None or not screens.rows():
            return [{**base, "label": setting["fields"]["title"], "kind": "items", "items": [],
                     "status": {"state": "stopped", "text": w["no_screens"]}}]
        choices = [{"id": "", "label": w["default_for"]}] + [{"id": i, "label": label}
                                                               for i, label in library(self.store).choices()]
        out = []
        for row in screens.rows():
            value = row.get("io_layout") or ""
            options = list(choices)
            if value and value not in [o["id"] for o in options]:
                options.append({"id": value, "label": fill(w["layout_gone"], id=value)})
            out.append({**base, "field": row["serial"], "label": row["name"], "kind": "choice", "value": value,
                        "options": options})
        return out

    def apply(self, setting, message):
        w = config(self.store)["words"]
        screens = self.screens_of()
        if screens is None or message.get("op") != "set" or not isinstance(message.get("field"), str):
            raise ValueError(w["not_offered"])
        row = next((r for r in screens.rows() if r["serial"] == message["field"]), None)
        if row is None:
            raise ValueError(w["screen_gone"])
        screens.set_layout(row["name"], message.get("value") or None)
        return "saved"
