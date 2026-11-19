"""The settings registry (REQ-0030) and what the settings window draws from it (REQ-0031), ported from Synapse_Overlay's
settings.py Registry and cog.py Drawing (docs/reference/overlay-buttons/settings.md).

The registry is records, never code: store.settings holds one setting_group node per group (title, icon, description,
in order) and under each one setting node per setting. A setting record names where its value is (target node and
dotted path) and how it is said (title, help, unit, the words for each choice, an object's or a list's fields). Its
value is a node setting like any other: checked by the schema of the kind that declares it, cascaded as every setting
is, and written through Store.update, so the window's change goes through the same checks and store as any other.
What a value's row is (toggle, slider, choice, value, object, list, secret) is read from that schema, as the
overlay's kind_of reads its registry (settings.py:1380-1402).

Only the owner's real clicks call apply() (the window host checks them, synapse_hud/host/host.py); no tool does.
Agents read the values with settings_get (Values): never a secret, with a version kept in the database.
Secrets are sealed with Windows DPAPI for this user (Synapse_Overlay settings.py:1286-1351) and only said to be set or
not set. A list's row may have secret fields (its record's field words say secret): never in the row, sealed under
<setting id>/<row label>/<field> as Synapse_Overlay's linked hosts' tokens (settings.py:2518-2694). Code may give a
list's rows a status line and controls of their own (extras and acts by setting id, Synapse_Overlay cog.extras and
cog.acts: the linked hosts' Set up, core/linked.py), and its own check on a row added, changed or removed (row_checks,
Synapse_Overlay registry.row_checks: the services runner's). A list value's row field its words say read_only is left
out of the window and refused when sent, as a records list's is; two rows with one name (an exact match, as the
overlay's) are refused; its refusals use the record's words where it has them. Code that keeps a list itself (the
cameras') writes it under the store's lock, as a row change does, so neither undoes the other.

A list may be drawn from records instead of a value (the setting record names records: the node they sit under and
their kind, docs/reference/overlay-buttons/settings-services.md): each record is a row, its kind's schema the row's;
Add creates one owned by the owner, Edit updates it, Remove deletes it, each written through the store. A field the
words say hidden is never shown or set from the window; one they say read_only is left out and refused when sent
(only its own controls set it); one they say args is a list of arguments typed on one line. A secret field's words
may name the record field (key_field) that says where it is sealed while it is set; a secret is sealed only for a
record the owner or the HUD owns (decision service-secrets).

A setting may be live (its record names live: a name, and live_words): its rows are drawn and the owner's changes made by
code registered under that name (live: name -> an object with rows(setting) and apply(setting, message), the Modes
and captures and Kept items groups, core/modes.py and core/kept.py), never read by settings_get. A registry with no
code for a name draws none of its rows (live_rows: rows the window host worked out, for a drawing made apart from it).
"""
from __future__ import annotations

import ctypes
import hashlib
import json
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

from . import hotkeys
from .permissions import OWNER
from .store import RecordInvalid, StaleRevision, StoreError
from .tree import Tree

STORE = "store.settings"
KINDS = ("setting_group", "setting")
LABEL_MAX = 80  # A list row's label as the window shows it (Synapse_Overlay protocol.LABEL_MAX).
SECRET_MAX = 2000  # Synapse_Overlay protocol.VALUE_MAX.
OPS = {"set": {"value", "field"}, "reset": set(), "secret": {"value"}, "clear": {"row", "label", "field"},
       "add": {"fields"}, "edit": {"row", "label", "fields"}, "remove": {"row", "label"},
       "run": {"row", "label", "act", "field", "text", "key", "seen"}}  # cog.py:55-59; a live row's run may name
# its field, text, key (a kept line's own identity) and seen (the ids a kept Delete covers)
GROUP_STATUS_MAX = 40
SETTING_PREFIX = "setting."  # A setting record's id; settings_get's key is what follows.
VERSION_KEY = "settings_version"  # The meta table's {version, digest} for settings_get.


class SettingsError(ValueError):
    """A change refused, in words the owner reads at the top of the window."""


def shown_label(text):
    """A list row's label as the window shows it (and as edit and remove send it back): Synapse_Overlay
    settings.shown_label."""
    text = str(text)
    return text if len(text) <= LABEL_MAX else text[:LABEL_MAX - 1] + "…"


def _copy(value):
    return json.loads(json.dumps(value))


def _at(values, dotted):
    here = values
    for part in dotted.split("."):
        if not isinstance(here, dict) or part not in here:
            return None
        here = here[part]
    return here


def _clear(settings, path):
    chain, here = [settings], settings
    for key in path[:-1]:
        here = here.get(key)
        if not isinstance(here, dict):
            return
        chain.append(here)
    here.pop(path[-1], None)
    for parent, key in zip(reversed(chain[:-1]), reversed(path[:-1])):
        if parent.get(key) == {}:
            del parent[key]


def secret_problem(text):
    """Why text cannot be a secret, never quoting it (Synapse_Overlay settings.py:1353-1359)."""
    if not isinstance(text, str) or not 0 < len(text) <= SECRET_MAX:
        return f"a secret is 1 to {SECRET_MAX} characters"
    if any(ord(c) < 32 or ord(c) == 127 for c in text):
        return "a secret has no line breaks or control characters"
    return None


class Secrets:
    """Secrets sealed for this Windows user with DPAPI, one file each (Synapse_Overlay settings.Secrets)."""

    def __init__(self, folder):
        self.folder = Path(folder)

    def _file(self, key):
        return self.folder / (re.sub(r"[^A-Za-z0-9._-]", "_", key) + ".bin")

    def set(self, key, text):
        self.folder.mkdir(parents=True, exist_ok=True)
        self._file(key).write_bytes(_dpapi(True, text.encode("utf-8"), key.encode("utf-8")))

    def has(self, key):
        return self._file(key).exists()

    def get(self, key):
        """The text sealed under key, or None when none is (for Synapse's own keys, such as the screens' page key;
        a setting's secret is never read back to a page or an agent)."""
        try:
            sealed = self._file(key).read_bytes()
        except FileNotFoundError:
            return None
        return _dpapi(False, sealed, key.encode("utf-8")).decode("utf-8")

    def delete(self, key):
        try:
            self._file(key).unlink()
        except FileNotFoundError:
            pass

    def move(self, old, new):
        """The secret sealed under old, sealed under new instead (a renamed row's); nothing when none is."""
        text = self.get(old)
        if text is None:
            return
        self.set(new, text)
        self.delete(old)


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi(protect, data, entropy):
    if sys.platform != "win32":
        raise OSError("secrets are sealed with Windows DPAPI")
    crypt = ctypes.windll.crypt32
    kernel = ctypes.windll.kernel32
    src = _Blob(len(data), ctypes.cast(ctypes.create_string_buffer(data, len(data)), ctypes.POINTER(ctypes.c_char)))
    ent = _Blob(len(entropy), ctypes.cast(ctypes.create_string_buffer(entropy, len(entropy)),
                                          ctypes.POINTER(ctypes.c_char)))
    out = _Blob()
    call = crypt.CryptProtectData if protect else crypt.CryptUnprotectData
    if not call(ctypes.byref(src), None, ctypes.byref(ent), None, None, 0x1, ctypes.byref(out)):  # UI_FORBIDDEN
        raise OSError("DPAPI refused")
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        kernel.LocalFree(out.pbData)


class Registry:
    """The registry over the store: its groups and settings as the window draws them, and the owner's changes."""

    def __init__(self, store, secrets=None, displays=None):
        self.store = store
        self.tree = Tree(store)
        self.secrets = secrets or Secrets(Path(store.path).parent / "secrets")
        self.displays = list(displays or [])  # This PC's monitors now ({name, primary}): options_live displays.
        self.speakers = lambda: []  # Windows' outputs now [(name, is the default)]: options_live speakers (REQ-0044).
        # setting id -> callable(row) -> {"status": {state, text}, "acts": [{id, label, icon}]}: a list's row, or for
        # any other setting callable(None), said under its first row (the Voice page's state, diagnostics, Play).
        self.extras = {}
        self.acts = {}  # setting id -> callable(index, label, act) -> its status words (op run; None, None for a setting)
        self.row_checks = {}  # setting id -> callable(old record or None, new fields or None) -> why not, or None
        self.typed = None  # key name -> the character it types on this PC (hotkeys.types_character; a test's own)
        self.live = {}  # live name -> its code: rows(setting) and apply(setting, message) (core/modes.py, kept.py)
        self.live_rows = None  # setting id -> its rows, as the window host worked them out (drawing.base)
        # Called with the setting's id after each change apply() made, outside the store's lock (Synapse_Overlay
        # Registry.on_change: the cameras' windows take a renamed camera's name, cameras.py setting_changed).
        self.on_change = []

    # Reading ------------------------------------------------------------------------------------------------------

    def look(self):
        """The HUD-wide values set on the registry's store (REQ-0031's look settings), as the cascade gives them."""
        return self.tree.settings(STORE)["values"] if self.store.get(STORE) else {}

    def groups(self):
        return [g for g in self.store.children(STORE) if g["kind"] == "setting_group"]

    def entries(self, group_id):
        return [s for s in self.store.children(group_id) if s["kind"] == "setting"]

    def by_path(self, path):
        """The setting record that shows the HUD-wide setting at path, or None."""
        for g in self.groups():
            for s in self.entries(g["id"]):
                if s["fields"].get("target") == STORE and s["fields"].get("path") == path:
                    return s
        return None

    def _schema(self, path):
        """The declared schema at a dotted setting path (the declaring kind's declares_settings), or None."""
        top, *rest = path.split(".")
        kind = self.store.kinds.settings.get(top)
        if kind is None:
            return None
        schema = self.store.kinds.by_name[kind]["fields"]["declares_settings"][top]
        for part in rest:
            schema = (schema.get("properties") or {}).get(part)
            if schema is None:
                return None
        return schema

    def _default(self, path):
        top, *rest = path.split(".")
        kind = self.store.kinds.settings.get(top)
        value = (self.store.kinds.by_name[kind]["fields"].get("default_settings") or {}).get(top) if kind else None
        return _at({top: value}, path) if value is not None else None

    def _setting_schema(self, f):
        """The schema of a setting's value: its declared setting's, or for a records list a list of its kind's."""
        if "records" in f:
            kind = self.store.kinds.by_name.get(f["records"]["kind"])
            return None if kind is None else {"type": "array", "items": kind["fields"]["schema"]}
        return self._schema(f["path"])

    def _records(self, f):
        """A records list's records, in their order."""
        src = f["records"]
        return [n for n in self.store.children(src["under"]) if n["kind"] == src["kind"]]

    @staticmethod
    def _record_row(f, rec):
        """A record as its list's row: its fields but nulls, an args field on one line as on a command line."""
        words, row = f.get("fields") or {}, {}
        for k, v in rec["fields"].items():
            if v is None:
                continue
            if (words.get(k) or {}).get("args") and isinstance(v, list):
                v = subprocess.list2cmdline(v)
            row[k] = v
        return row

    def problem(self, setting):
        """Why a setting record cannot be drawn or changed (its target or path not there), or None."""
        f = setting["fields"]
        if "live" in f:
            return None
        if "records" in f:
            if self.store.get(f["records"]["under"]) is None:
                return f"no node {f['records']['under']}"
            if self._setting_schema(f) is None:
                return f"no kind {f['records']['kind']}"
            return None
        if self.store.get(f["target"]) is None:
            return f"no node {f['target']}"
        if f.get("secret"):
            return None
        schema = self._schema(f["path"])
        if schema is None:
            return f"no setting {f['path']}"
        if kind_of(schema, f) == "list" and not f.get("row_label"):
            return "a list needs row_label"
        return None

    def value(self, setting):
        f = setting["fields"]
        if "live" in f:
            return None
        if "records" in f:
            return [self._record_row(f, r) for r in self._records(f)]
        return _at(self.tree.settings(f["target"])["values"], f["path"])

    def options(self, schema, f):
        """A choice's options as [{id, label}]: its enum with the record's words, or the nodes options_from names."""
        if f.get("options_live") == "displays":  # Synapse_Overlay x-options-from monitors: primary, then each one.
            words = f.get("labels") or {}
            return [{"id": None, "label": words.get("primary", "Primary")}] + [
                {"id": d["name"], "label": d["name"].removeprefix("\\\\.\\")} for d in self.displays]
        if f.get("options_live") == "speakers":  # Synapse_Overlay io-speakers: the default output, then each one.
            words = f.get("labels") or {}
            return [{"id": "pc-default", "label": words.get("pc-default", "This PC's default output")}] + [
                {"id": f"device:{name}", "label": name} for name, _ in self.speakers()]
        if f.get("options_live") == "screens":  # Send to phone through (issue 335): a screen that is Away from home.
            words = f.get("labels") or {}
            holders = sorted(self.store.nodes("screen_list"), key=lambda n: n["id"])
            rows = self.tree.settings(holders[0]["id"])["values"].get("screens") or [] if holders else []
            return [{"id": "", "label": words.get("none", "Nowhere")}] + [
                {"id": r["serial"], "label": r["name"]} for r in rows if r.get("remote")]
        if f.get("options_live") in ("io_layouts", "io_views", "io_styles"):  # The Feed's, as they are now.
            from .feed_views import options
            return options(self.store, f["options_live"])
        if "options_from" in f:
            src = f["options_from"]
            match = src.get("match") or {}
            return [dict(o) for o in src.get("first") or []] + [
                {"id": n["id"], "label": n["label"] or n["id"]}
                for n in self.store.children(src["under"]) if n["kind"] == src["kind"]
                and all(n["fields"].get(k) in allowed for k, allowed in match.items())]
        words = f.get("labels") or {}
        return [{"id": v, "label": words.get(str(v), str(v))} for v in schema.get("enum", [])]

    def rows(self, setting):
        """The setting's rows as the window draws them (cog.py _rows_of): one, an object's one per field, or a list's
        one block."""
        f = setting["fields"]
        if "live" in f:  # Drawn by its code, or as the window host worked it out.
            if self.live_rows is not None:
                return [dict(r) for r in self.live_rows.get(setting["id"]) or []]
            code = self.live.get(f["live"])
            return list(code.rows(setting)) if code is not None else []
        schema = None if f.get("secret") else self._setting_schema(f)
        base = {"setting": setting["id"], "label": f["title"]}
        if f.get("help"):
            base["help"] = f["help"]
        if f.get("secret"):
            return [{**base, "kind": "secret", "set": self.secrets.has(setting["id"])}]
        value = self.value(setting)
        kind = kind_of(schema, f)
        if kind == "object":
            group = self.store.get(setting["parent_id"])
            said = group is not None and group["fields"]["title"] == f["title"]
            out = []
            for name, sub in _ordered(schema, f):
                words = (f.get("fields") or {}).get(name) or {}
                title = words.get("title") or name
                row = self._field(sub, words, (value or {}).get(name),
                                  {"setting": setting["id"], "field": name,
                                   "label": title if said else f"{f['title']}: {title}"})
                out.append(row)
            return self._extra(setting, out)
        if kind == "list":
            shape = schema.get("items") or {}
            fields = self._list_fields(setting, shape, None)
            rows, extra = [], self.extras.get(setting["id"])
            for r in value or []:
                rf = self._list_fields(setting, shape, r)
                text = ", ".join(f"{x['label']}: {say(x)}" for x in rf if x["name"] != f["row_label"])
                rows.append({"label": self.row_name(setting, r), "fields": rf,
                             "text": _cut(text, f["text_max"]) if f.get("text_max") else text})  # cog.py:53, 275
                said = extra(r) if extra is not None else None  # cog.py:272-280, _extra
                if said and said.get("status"):
                    rows[-1]["status"] = {"state": said["status"]["state"], "text": str(said["status"]["text"])}
                if said and said.get("acts"):
                    rows[-1]["acts"] = [dict(a) for a in said["acts"]]
            return [{**base, "kind": "list", "rows": rows, "fields": fields}]
        return self._extra(setting, [self._field(schema, f, value, base)])

    def _extra(self, setting, out):
        """A setting's own status line and controls from code (extras by setting id, called with None), said under
        its first row: the Voice page's state and diagnostics, Try it's Play (Synapse_Overlay cog lives and acts)."""
        extra = self.extras.get(setting["id"])
        said = extra(None) if extra is not None and out else None
        if said and said.get("status"):
            out[0]["status"] = {"state": said["status"]["state"], "text": str(said["status"]["text"])}
        if said and said.get("acts"):
            out[0]["acts"] = [dict(a) for a in said["acts"]]
        return out

    def row_name(self, setting, row):
        """A list row's name as the window shows it (and as edit, remove and run send it back): its row_label field,
        said as that field's option when the field is a choice (a voice by its name, a speaker in words)."""
        f = setting["fields"]
        value = row.get(f["row_label"], "")
        words = (f.get("fields") or {}).get(f["row_label"]) or {}
        if words.get("options_from") or words.get("options_live"):
            schema = ((self._setting_schema(f) or {}).get("items") or {}).get("properties", {}).get(f["row_label"], {})
            value = next((o["label"] for o in self.options(schema, words) if o["id"] == value), value)
        return shown_label(value)

    @staticmethod
    def secret_fields(f):
        """A list's row fields kept sealed (their words say secret), in the words' order; never in the row's schema."""
        words = f.get("fields") or {}
        return sorted((n for n, w in words.items() if w.get("secret")), key=lambda n: (words[n].get("order", 100), n))

    @staticmethod
    def row_secret_key(setting_id, label, field):
        return f"{setting_id}/{label}/{field}"

    def _list_fields(self, setting, shape, row):
        f, out = setting["fields"], []
        secret = self.secret_fields(f)
        named = [(n, s) for n, s in _ordered(shape, f) if n not in secret] + [(n, None) for n in secret]
        for name, sub in sorted(named, key=lambda kv: (((f.get("fields") or {}).get(kv[0]) or {}).get("order", 100),
                                                       kv[0])):
            words = (f.get("fields") or {}).get(name) or {}
            if words.get("hidden") or words.get("read_only"):  # cog.py:394: only its own controls set it.
                continue
            ids = {"name": name, "label": words.get("title") or name}
            if sub is None:  # cog.py _list_fields: a secret field says whether it is set, never what it holds.
                out.append({**ids, "kind": "secret", "set": row is not None and self.secrets.has(
                    self.row_secret_key(setting["id"], row.get(f["row_label"]), name))})
                continue
            out.append(self._field(sub, words, None if row is None else row.get(name), ids))
        return out

    def secret(self, key):
        """A secret's text for Synapse's own code (never a page, a tool's reply or a log), or None when not set."""
        return self.secrets.get(key)

    def row_secret_set(self, setting_id, label, field, text):
        """Seal a row's secret field (the linked hosts' Set up keeps the token it made: Synapse_Overlay
        settings.row_secret_set). SettingsError when the setting has no such row or field."""
        node = self.store.get(setting_id)
        if node is None or node["kind"] != "setting":
            raise SettingsError("that setting is no longer here")
        f = node["fields"]
        if field not in self.secret_fields(f):
            raise SettingsError(f"{f['title']}: {str(field)[:48]} is not a secret field")
        if not any(r.get(f["row_label"]) == label for r in self.value(node) or []):
            raise SettingsError(f"{f['title']}: no row {str(label)[:60]}")
        why = secret_problem(text)
        if why:
            raise SettingsError(f"{f['title']}: {why}")
        self._seal(self.row_secret_key(setting_id, label, field), text)

    def _seal(self, key, text):
        try:
            self.secrets.set(key, text)
        except OSError as e:
            raise SettingsError(f"the secret could not be saved ({type(e).__name__})") from None

    def _field(self, schema, words, value, ids):
        """One row (or list field) of a scalar kind (cog.py _field)."""
        kind = kind_of(schema, words)
        row = {**ids, "kind": kind}
        if words.get("help") and "help" not in row:
            row["help"] = words["help"]
        if kind == "toggle":
            row["value"] = bool(value)
        elif kind == "slider":
            row.update(value=value if value is not None else schema.get("minimum", 0),
                       min=schema.get("minimum", 0), max=schema.get("maximum", 100),
                       step=schema.get("multipleOf", 1))
            if words.get("unit"):
                row["unit"] = words["unit"]
        elif kind == "choice":
            options = self.options(schema, words)
            if value is not None and value not in [o["id"] for o in options]:
                options.append({"id": value, "label": f"{value} (disconnected)"})  # cog.py:445-448
            row.update(value=value, options=options or [{"id": "none-yet", "label": "No options"}])
        else:  # value, and hotkey: a key's name (REQ-0032), drawn as a keycap that waits for the key pressed.
            row["value"] = "" if value is None else str(value)
            if words.get("placeholder"):
                row["placeholder"] = words["placeholder"]
        return row

    def page(self, notice=None, notes=None):
        """Everything the window draws: warnings (entries not valid, the last change refused) and each group with its
        rows, its one-line summary and its status chip; a group with no rows is left out (cog.py:196-243). notes:
        {group id: a line under that group} from code (the hotkeys' note when another program holds a key,
        Synapse_Overlay cog.notes). With a hotkey row, the key names, modifiers and words its keycap reads (the hotkeys
        record's)."""
        bad, groups = [], []
        if self.store.get(STORE) is None:
            return {"groups": [], "warnings": [f"no {STORE}"], "settings": []}
        drawn = []
        for g in self.groups():
            rows = []
            for s in self.entries(g["id"]):
                why = self.problem(s)
                if why:
                    bad.append(f"{s['fields']['title']} ({why})")
                    continue
                rows += self.rows(s)
                drawn.append(s["id"])
            if not rows:
                continue
            gf = g["fields"]
            group = {"id": g["id"], "label": gf["title"], "icon": gf["icon"], "description": gf.get("description"),
                     "rows": rows, "summary": _cut(" · ".join(f"{r['label']}: {say(r)}" for r in rows), 300),
                     "status": group_status(rows)}
            if gf.get("reset"):
                group["reset"] = {"label": gf["reset"]["label"],
                                  "tip": gf["reset"]["tip"].replace("{group}", gf["title"])}
                drawn.append(g["id"])
            if (notes or {}).get(g["id"]):
                group["note"] = str(notes[g["id"]])
            groups.append(group)
        warnings = []
        if bad:
            warnings.append({"kind": "bad", "reasons": "; ".join(bad)})
        if notice:
            warnings.append({"kind": "refused", "reason": notice})
        out = {"groups": groups, "warnings": warnings, "settings": drawn}
        if any(r["kind"] == "hotkey" for g in groups for r in g["rows"]):
            rules = hotkeys.Rules.load(self.store)
            if rules is not None:
                out["hotkeys"] = {"codes": dict(rules.codes), "modifiers": [list(m) for m in rules.events],
                                  "needs": [m for m in rules.modifiers if m in rules.needs],
                                  "words": {k: rules.words[k] for k in ("press", "not_supported", "add_modifier")}}
        return out

    def hotkey_problem(self, setting, value):
        """Why value cannot be what a setting with hotkey fields holds, or None: the hotkeys record's rules
        (Synapse_Overlay Registry.problem, settings.py:2303-2309), keys typed on this PC's layouts included."""
        f = setting["fields"]
        if not any((w or {}).get("hotkey") for w in (f.get("fields") or {}).values()):
            return None
        rules = hotkeys.Rules.load(self.store)
        if rules is None or rules.setting != setting["id"]:
            return None
        return rules.problem(value, hotkeys.dock_keys(self.store, rules), typed=self.typed)

    # the owner's changes ---------------------------------------------------------------------------------------------

    def apply(self, setting_id, message):
        """One change from the owner's click in the window (cog.py _apply): op set, reset, secret, clear, add, edit or
        remove on a setting, or reset on a group (its foot's Back to the defaults). Each op takes only its own keys.
        Refused with SettingsError (nothing stored); else written through Store.update, then on_change is told."""
        out = self._apply(setting_id, message)
        for call in list(self.on_change):
            call(setting_id)
        return out

    def _apply(self, setting_id, message):
        op = message.get("op")
        allowed = OPS.get(op)
        if allowed is None:
            raise SettingsError(f"a change is op {', '.join(OPS)}")
        extra = sorted(k for k in message if k != "op" and k not in allowed)
        if extra:
            raise SettingsError(f"{op} takes {', '.join(sorted(allowed)) or 'nothing'}, not {', '.join(extra)}")
        node = self.store.get(setting_id) if isinstance(setting_id, str) else None
        if node is None or node["kind"] not in KINDS or not any(p["id"] == STORE for p in self.tree.path(node["id"])):
            raise SettingsError("that setting is no longer here")
        if node["kind"] == "setting_group":
            if op != "reset" or not node["fields"].get("reset"):
                raise SettingsError(f"{node['fields']['title']}: only reset applies to a group")
            entries = [s for s in self.entries(node["id"]) if not self.problem(s) and not s["fields"].get("secret")
                       and kind_of(self._setting_schema(s["fields"]), s["fields"]) != "list"]
            for s in entries:  # Every default checked before any is written (the overlay's reset goes through _check).
                why = self.hotkey_problem(s, self._default(s["fields"]["path"]))
                if why:
                    raise SettingsError(f"{s['fields']['title']}: {why}")
            for s in entries:
                self._write(s, None, clear=True)
            return "saved"
        why = self.problem(node)
        title = node["fields"]["title"]
        if why:
            raise SettingsError(f"{title}: {why}")
        f = node["fields"]
        if "live" in f:  # Its code checks and makes the change; its refusal is said as any other.
            code = self.live.get(f["live"])
            if code is None:
                raise SettingsError("that setting is no longer here")
            try:
                return code.apply(node, message)
            except ValueError as e:
                raise SettingsError(str(e)[:600]) from None
        if f.get("secret"):
            if op == "clear" and any(k in message for k in ("row", "label", "field")):
                raise SettingsError(f"{title} has no rows or fields")
            return self._secret(node, op, message)
        schema = self._setting_schema(f)
        kind = kind_of(schema, f)
        if op == "run" and kind != "list":  # A setting's own control (the Voice page's Play): its code says what.
            act = self.acts.get(node["id"])
            if act is None or "row" in message or "label" in message:
                raise SettingsError(f"{title} has no controls")
            return act(None, None, message.get("act"))
        if op in ("clear", "run"):
            if kind != "list":
                raise SettingsError(f"{title} is not " + ("a secret" if op == "clear" else "a list"))
            rows = self._row_at(node, message)
            if op == "run":  # A row's own control (cog.py:660-669): the code that drew it says what it does.
                act = self.acts.get(node["id"])
                if act is None:
                    raise SettingsError(f"{title}: its rows have no controls")
                return act(message["row"], message["label"], message.get("act"))
            field = message.get("field")  # settings.py secret_clear: a row's secret field, asked once on its form.
            if field not in self.secret_fields(f):
                raise SettingsError(f"{title}: no secret field {str(field)[:48]}")
            try:
                self.secrets.delete(self.row_secret_key(node["id"], rows[message["row"]][f["row_label"]], field))
            except OSError as e:
                raise SettingsError(f"the secret could not be cleared ({type(e).__name__})") from None
            key_field = ((f.get("fields") or {}).get(field) or {}).get("key_field")
            if "records" in f and key_field:  # The record no longer names a sealed secret.
                rec = self._records(f)[message["row"]]
                if rec["fields"].get(key_field) is not None:
                    self._record_write(node, rec, {**rec["fields"], key_field: None})
            self._drawn_again()
            return "saved"
        if op == "set":
            if kind in ("list",):
                raise SettingsError(f"{title} is changed row by row")
            field = message.get("field")
            if (field is not None) != (kind == "object"):
                raise SettingsError(f"{title}: " + ("name the field to set" if field is None else "has no fields"))
            sub, words, dotted = schema, f, f["path"]
            if field is not None:
                if field not in (schema.get("properties") or {}):
                    raise SettingsError(f"{title} has no field {str(field)[:48]}")
                sub, words, dotted = schema["properties"][field], (f.get("fields") or {}).get(field) or {}, \
                    f"{f['path']}.{field}"
            value = message.get("value")
            if words.get("hotkey"):  # The whole set of keys as it would be, held to the hotkeys record's rules.
                why = self.hotkey_problem(node, {**(self.value(node) or {}), field: value})
                if why:
                    raise SettingsError(f"{title}: {why}")
            if ("options_from" in words or "options_live" in words) and                     value not in [o["id"] for o in self.options(sub, words)]:
                raise SettingsError(f"{words.get('title') or title}: {str(value)[:64]} is not one of its options now")
            self._write(node, value, path=dotted)
        elif op == "reset":
            if kind == "list":
                raise SettingsError(f"{title} has no default to go back to")
            why = self.hotkey_problem(node, self._default(f["path"]))
            if why:
                raise SettingsError(f"{title}: {why}")
            self._write(node, None, clear=True)
        elif op in ("add", "edit", "remove"):
            if kind != "list":
                raise SettingsError(f"{title} is not a list")
            self._row_op(node, schema, op, message)
        else:
            raise SettingsError(f"{title} is not a secret")
        return "saved"

    def _secret(self, node, op, message):
        title = node["fields"]["title"]
        if op == "secret":
            why = secret_problem(message.get("value"))
            if why:
                raise SettingsError(f"{title}: {why}")
            try:
                self.secrets.set(node["id"], message["value"])
            except OSError as e:
                raise SettingsError(f"the secret could not be saved ({type(e).__name__})") from None
        elif op == "clear":
            self.secrets.delete(node["id"])
        else:
            raise SettingsError(f"{title} is set by replacing it")
        self._drawn_again()
        return "saved"

    def _drawn_again(self):
        for listener in list(self.store.listeners):  # Drawn again: the row says set or not set now.
            listener()

    def _row_at(self, node, message):
        """The list's rows, once the message's row (index) and label still name one of them as the window drew it."""
        f, title = node["fields"], node["fields"]["title"]
        rows = [dict(r) for r in (self.value(node) or [])]
        index, label = message.get("row"), message.get("label")
        if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(rows):
            raise SettingsError(f"{title} has no row {str(index)[:12]}")
        if self.row_name(node, rows[index]) != label:
            raise SettingsError(f"{title}: row {index + 1} is not {str(label)[:60]} now (the list changed since "
                                f"the window was drawn); nothing changed")
        return rows

    def _row_op(self, node, schema, op, message):
        f = node["fields"]
        if "records" in f:
            return self._record_op(node, schema, op, message)
        with self.store.lock:  # Read, changed and written as one: code that keeps the list too (the cameras' finding,
            self._list_op(node, schema, op, message)  # cameras.py refresh) cannot write between and undo either.

    def _list_op(self, node, schema, op, message):
        """Add, Edit or Remove on a list setting's value (Synapse_Overlay settings.py row_add, row_edit, row_remove).
        Its refusals are the record's words where it has them ({title}, {field}, {name}), else the overlay's own."""
        f, title = node["fields"], node["fields"]["title"]
        say, names = f.get("words") or {}, f.get("fields") or {}

        def refuse(key, plain, **values):
            raise SettingsError(_fill(say[key], title=title, **values) if key in say else plain)
        rows = self._row_at(node, message) if op in ("edit", "remove") else \
            [dict(r) for r in (self.value(node) or [])]
        secret_names, secrets, was = self.secret_fields(f), {}, None
        if op == "remove":
            was = rows.pop(message["row"]).get(f["row_label"])
        else:
            fields = message.get("fields")
            props = (schema.get("items") or {}).get("properties") or {}
            if not isinstance(fields, dict):
                refuse("not_object", f"{title}: a row is an object of its fields")
            unknown = sorted(set(fields) - set(props) - set(secret_names))
            if unknown:
                refuse("no_field", f"{title}: no field {str(unknown[0])[:48]}", field=shown_label(unknown[0]))
            fixed = sorted(k for k in fields if (names.get(k) or {}).get("read_only"))
            if fixed:  # settings.py:2561-2564: only its own controls set it (a camera's id, device, kind, ...).
                said = (names.get(fixed[0]) or {}).get("title") or fixed[0]
                refuse("read_only", f"{title}: {said} is changed only by its own controls", field=said)
            row = dict(rows[message["row"]]) if op == "edit" else {}
            was = row.get(f["row_label"])
            for k, v in fields.items():
                if k in secret_names:  # settings.py _row: a secret left empty keeps what it holds.
                    if v not in ("", None):
                        why = secret_problem(v)
                        if why:
                            words = (f.get("fields") or {}).get(k) or {}
                            raise SettingsError(f"{title}: {words.get('title') or k}: {why}")
                        secrets[k] = v
                elif v == "" and op == "edit":
                    row.pop(k, None)  # Emptied on an edit: cleared, not kept (panel.html:2107).
                elif v not in ("", None):
                    row[k] = v
            if op == "edit":
                rows[message["row"]] = row
            else:
                rows.append(row)
            labels = [r.get(f["row_label"]) for r in rows]  # An exact match, as the overlay's (settings.py:1601-1603).
            dup = next((x for x in labels if labels.count(x) > 1), None)
            if dup is not None:
                refuse("two_rows", f"{title}: two rows are named {str(dup)[:LABEL_MAX]}", name=shown_label(dup))
        own = f.get("target") == STORE and f.get("path") in ("io_my_views", "io_my_layouts")
        if own:  # My views and My screen layouts: ids made from names, the whole file checked first (feed_views).
            from . import feed_views
            if op != "remove":
                at = message["row"] if op == "edit" else len(rows) - 1
                rows[at] = row = feed_views.row_fill(self.store, f["path"], rows[:at] + rows[at + 1:], rows[at])
            why = feed_views.list_problem(self.store, f["path"], rows)
            if why:
                raise SettingsError(f"{title}: {why}")
        self._write(node, rows)
        self._row_secrets(node, op, was, None if op == "remove" else row.get(f["row_label"]), secrets)
        if own:
            feed_views.write_own(self.store)  # the owner's own layout file follows his lists.

    def _record_op(self, node, schema, op, message):
        """Add, Edit or Remove on a records list (Synapse_Overlay settings.py row_add, row_edit, row_remove): the
        record is created (owned by the owner), updated or deleted through the store, which checks it by its kind's
        schema; the setting's row check (row_checks) first; then its sealed fields as a list row's."""
        from .services import SECRET_OWNERS  # Who may hold a secret: fixed principals (decision service-secrets).
        f, title, label = node["fields"], node["fields"]["title"], node["fields"]["row_label"]
        words, say = f.get("fields") or {}, f["words"]

        def refuse(key, **values):
            raise SettingsError(_fill(say[key], title=title, **values))
        records = self._records(f)
        if op in ("edit", "remove"):
            self._row_at(node, message)  # The index and label still name the row drawn there.
        old = records[message["row"]] if op in ("edit", "remove") else None
        check = self.row_checks.get(node["id"])
        if op == "remove":
            why = check(old, None) if check else None
            if why:
                raise SettingsError(f"{title}: {why}")
            try:
                self.store.delete(old["id"], old["revision"])
            except StaleRevision:
                refuse("stale")
            except StoreError as e:
                raise SettingsError(f"{title}: {e}") from None
            self._row_secrets(node, op, old["fields"].get(label), None, {})
            return
        fields = message.get("fields")
        props = (schema.get("items") or {}).get("properties") or {}
        secret_names = self.secret_fields(f)
        if not isinstance(fields, dict):
            refuse("not_object")
        unknown = sorted(k for k in fields if (k not in props and k not in secret_names)
                         or (words.get(k) or {}).get("hidden"))
        if unknown:
            refuse("no_field", field=shown_label(unknown[0]))
        fixed = sorted(k for k in fields if (words.get(k) or {}).get("read_only"))
        if fixed:  # settings.py:2561-2564.
            refuse("read_only", field=(words.get(fixed[0]) or {}).get("title") or fixed[0])
        new, secrets = dict(old["fields"]) if old else {}, {}
        for k, v in fields.items():
            if k in secret_names:  # A secret left empty keeps what it holds.
                if v not in ("", None):
                    why = secret_problem(v)
                    if why:
                        refuse("refused", field=(words.get(k) or {}).get("title") or k, reason=why)
                    secrets[k] = v
            elif v in ("", None):
                new.pop(k, None)  # Emptied: cleared, not kept.
            elif (words.get(k) or {}).get("args") and isinstance(v, str):
                try:
                    new[k] = split_args(v)
                except (OSError, ValueError):
                    refuse("args", field=(words.get(k) or {}).get("title") or k)
                if not new[k]:
                    new.pop(k)
            else:
                new[k] = v
        item = schema.get("items") or {}
        for k in item.get("required", []):  # A required field that may be null is null when not given.
            if k not in new and _nullable(props.get(k) or {}):
                new[k] = None
        name = new.get(label)
        if any(r["fields"].get(label) == name for r in records if old is None or r["id"] != old["id"]):
            refuse("two_rows", name=shown_label(name))
        owner = old["owner"] if old else OWNER
        if secrets and owner not in SECRET_OWNERS:
            refuse("no_secret", name=shown_label(name), owner=shown_label(owner))
        was = old["fields"].get(label) if old else None
        for k in secret_names:  # Where each sealed field will be, once the row is written, or null.
            key_field = (words.get(k) or {}).get("key_field")
            if key_field:
                kept = old is not None and self.secrets.has(self.row_secret_key(node["id"], was, k))
                new[key_field] = self.row_secret_key(node["id"], name, k) if (k in secrets or kept) else None
        why = check(old, new) if check else None
        if why:
            raise SettingsError(f"{title}: {why}")
        self._record_write(node, old, new)
        self._row_secrets(node, op, was, name, secrets)

    def _record_write(self, node, old, fields):
        """A records list's row written: a new record (the owner's) or old updated, checked by the store."""
        f, title = node["fields"], node["fields"]["title"]
        say = f["words"]
        src, name = f["records"], str(fields.get(f["row_label"]))
        try:
            if old is None:
                rid, n = f"{src['kind']}.{name}", 2
                while self.store.get(rid) is not None:
                    rid, n = f"{src['kind']}.{name}.{n}", n + 1
                last = max([r["order"] for r in self._records(f)] or [-1])  # Added at the end, as a list row is.
                self.store.create({"id": rid, "parent_id": src["under"], "kind": src["kind"], "label": name,
                                   "description": _fill(say["added"], title=title), "owner": OWNER, "lifetime": None,
                                   "order": last + 1,
                                   "fields": fields, "settings": {}, "permissions": []})
            else:
                self.store.update(old["id"], {"fields": fields, "label": name}, old["revision"])
        except RecordInvalid as e:
            where, why = _record_reason(e.errors, f)
            raise SettingsError(_fill(say["refused"], title=title, field=where, reason=why)) from None
        except StaleRevision:
            raise SettingsError(_fill(say["stale"], title=title)) from None

    def _row_secrets(self, node, op, was, now, secrets):
        """The row's sealed fields after its row was written (settings.py row_add, row_edit, row_remove): typed ones
        sealed under its name; a new row holds only those typed into it; a rename moves the rest; a removed row's go."""
        for name in self.secret_fields(node["fields"]):
            old = self.row_secret_key(node["id"], was, name) if was is not None else None
            new = self.row_secret_key(node["id"], now, name) if now is not None else None
            try:
                if op == "remove":
                    self.secrets.delete(old)
                elif name in secrets:
                    self._seal(new, secrets[name])
                    if old is not None and old != new:
                        self.secrets.delete(old)
                elif op == "add":
                    self.secrets.delete(new)
                elif old != new:
                    self.secrets.move(old, new)
            except OSError as e:
                raise SettingsError(f"the secret could not be saved ({type(e).__name__})") from None

    def _write(self, node, value, path=None, clear=False):
        """Write one value (or clear it, so the default applies) on the setting's target node, checked by the store
        against the declaring kind's schema; a refusal is said as the overlay says it: '<title>: <reason>'."""
        f, title = node["fields"], node["fields"]["title"]
        dotted = (path or f["path"]).split(".")
        for _ in range(3):
            target = self.store.get(f["target"])
            settings = _copy(target["settings"])
            if clear:
                _clear(settings, dotted)
            else:
                here = settings
                for key in dotted[:-1]:
                    here = here.setdefault(key, {})
                    if not isinstance(here, dict):
                        raise SettingsError(f"{title}: {'.'.join(dotted)} is not inside an object setting")
                here[dotted[-1]] = value
                if len(dotted) > 1:  # An object setting set field by field keeps every field (each is required).
                    top = dotted[0]
                    whole = self.tree.settings(f["target"])["values"].get(top)
                    if isinstance(whole, dict):
                        settings[top] = {**_at({top: whole}, top), **settings[top]}
            if settings == target["settings"]:
                return
            try:
                self.store.update(f["target"], {"settings": settings}, target["revision"])
                return
            except StaleRevision:
                continue
            except RecordInvalid as e:
                raise SettingsError(f"{title}: {_reason(e.errors, dotted)}") from None
        raise SettingsError(f"{title}: it kept changing; nothing changed")


class Values:
    """What settings_get reads (REQ-0030, Synapse_Overlay settings.py Values.get, docs/reference/overlay-buttons/
    settings-get.md): each setting's value as the window shows it, keyed by its record's id after "setting.", never a
    secret, with a version kept in the database's meta table. The version is raised when those values differ from
    the last ones read, checked on each read and, while a call waits for a newer one, after each store commit."""

    def __init__(self, store, registry=None):
        self.store = store
        self.registry = registry or Registry(store)
        self.changed = threading.Condition()
        store.listeners.append(self._wake)

    def _wake(self):
        with self.changed:
            self.changed.notify_all()

    def settings(self):
        """{key: setting record} for every setting in the registry, in its order (groups, then their settings)."""
        out = {}
        for g in self.registry.groups():
            for s in self.registry.entries(g["id"]):
                if s["id"].startswith(SETTING_PREFIX) and "live" not in s["fields"]:
                    out.setdefault(s["id"][len(SETTING_PREFIX):], s)
        return out

    def readable(self, setting):
        """Whether settings_get answers this setting: not a secret, not live (the modes' state is mode_active's), and
        one Synapse can draw."""
        return (not setting["fields"].get("secret") and "live" not in setting["fields"]
                and self.registry.problem(setting) is None)

    def nodes(self, setting):
        """The nodes its value is read from: its target, or a records list's holder and each of its records."""
        f = setting["fields"]
        if "records" in f:
            return [f["records"]["under"], *(r["id"] for r in self.registry._records(f))]
        return [f["target"]]

    def value(self, setting):
        """Its value as the window shows it; from a list's rows, fields its words call secret or hidden and fields its
        records' kind marks writeOnly are left out."""
        f = setting["fields"]
        value = _copy(self.registry.value(setting))
        words = f.get("fields") or {}
        drop = {n for n, w in words.items() if w.get("secret") or w.get("hidden")}
        if "records" in f:
            kind = self.store.kinds.by_name.get(f["records"]["kind"]) or {}
            props = ((kind.get("fields") or {}).get("schema") or {}).get("properties") or {}
            drop |= {n for n, p in props.items() if isinstance(p, dict) and p.get("writeOnly")}
        if drop and isinstance(value, list):
            value = [{k: v for k, v in r.items() if k not in drop} if isinstance(r, dict) else r for r in value]
        return value

    def read(self):
        """(version, {key: value} for every readable setting, {key: the node ids its value was read from}), the
        version raised when the values changed."""
        with self.store.lock:
            readable = {k: s for k, s in self.settings().items() if self.readable(s)}
            values = {k: self.value(s) for k, s in readable.items()}
            sources = {k: self.nodes(s) for k, s in readable.items()}
            digest = hashlib.sha256(json.dumps(values, sort_keys=True, ensure_ascii=False,
                                               separators=(",", ":")).encode("utf-8")).hexdigest()
            try:
                kept = json.loads(self.store.meta(VERSION_KEY) or "null")
                version = int(kept["version"]) if kept["digest"] == digest else int(kept["version"]) + 1
            except (TypeError, KeyError, ValueError):
                kept, version = None, 0
            if kept is None or kept.get("digest") != digest:
                self.store.set_meta(VERSION_KEY, json.dumps({"version": version, "digest": digest}))
            return version, values, sources

    def get(self, keys, after_version=None, timeout_s=0):
        """{version, values, nodes} for keys (nodes: the node ids each value was read from, for the caller's check);
        with after_version, waits up to timeout_s for the version to pass it, then answers with what is there."""
        deadline = time.monotonic() + (timeout_s if after_version is not None else 0)
        while True:
            seen = self.store.generation
            version, values, sources = self.read()
            left = deadline - time.monotonic()
            if after_version is None or version > after_version or left <= 0:
                return {"version": version, "values": {k: values[k] for k in keys if k in values},
                        "nodes": {k: sources[k] for k in keys if k in values}}
            with self.changed:
                if self.store.generation == seen:  # Else a commit came while reading: look again now.
                    self.changed.wait(min(left, 1.0))


def _ordered(schema, f):
    """An object's or a list row's fields in the order their words give (the overlay schema's property order)."""
    words = f.get("fields") or {}
    props = (schema.get("properties") or {}).items()
    return sorted(props, key=lambda kv: ((words.get(kv[0]) or {}).get("order", 100), kv[0]))


def _nullable(schema):
    return schema.get("type") == "null" or any(b.get("type") == "null" for b in schema.get("anyOf") or [])


def _fill(text, **values):
    for k, v in values.items():
        text = text.replace("{" + k + "}", str(v))
    return text


def _record_reason(errors, f):
    """(where, why) of the store's first refusal of a records list's row, its field named as the window names it."""
    words = f.get("fields") or {}
    where, _, why = errors[0].partition(": ")
    if where.startswith("fields/"):
        name = where[len("fields/"):].split("/")[0]
        return (words.get(name) or {}).get("title") or name, why
    return where, why


def split_args(line):
    """A command line's arguments as Windows splits them (CommandLineToArgvW); list2cmdline gives them back."""
    if sys.platform != "win32":
        import shlex
        return shlex.split(line)
    shell32 = ctypes.windll.shell32
    shell32.CommandLineToArgvW.restype = ctypes.POINTER(ctypes.c_wchar_p)
    shell32.CommandLineToArgvW.argtypes = [ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_int)]
    count = ctypes.c_int()
    argv = shell32.CommandLineToArgvW("x " + line, ctypes.byref(count))  # x: the program, split by its own rule.
    if not argv:
        raise OSError("CommandLineToArgvW failed")
    try:
        return [argv[i] for i in range(1, count.value)]
    finally:
        ctypes.windll.kernel32.LocalFree(argv)


def _reason(errors, dotted):
    """The store's refusal for this setting, without the record path in front (settings/<path>: ...)."""
    prefix = "settings/" + "/".join(dotted[:1])
    for e in errors:
        if e.startswith(prefix):
            where, _, why = e.partition(": ")
            sub = where[len(prefix):].strip("/")
            return (f"{sub.replace('/', '.')}: " if sub else "") + why[:300]
    return "; ".join(errors)[:300]


def kind_of(schema, words=None):
    """A value's row kind from its schema (Synapse_Overlay cog._kind and settings.kind_of)."""
    words = words or {}
    if words.get("secret"):
        return "secret"
    if words.get("args"):
        return "value"
    if words.get("hotkey"):
        return "hotkey"
    if words.get("options_from") or words.get("options_live"):
        return "choice"
    t = schema.get("type")
    if t == "boolean":
        return "toggle"
    if t in ("integer", "number"):
        return "slider"
    if "enum" in schema:
        return "choice"
    if t == "object" and schema.get("properties"):
        return "object"
    if t == "array":
        return "list"
    return "value"


def say(row):
    """A row's value in words, for the group's summary and a list row's line (cog.py _say)."""
    kind = row["kind"]
    if kind == "toggle":
        return "on" if row["value"] else "off"
    if kind == "secret":
        return "set" if row["set"] else "not set"
    if kind == "list":
        n = len(row["rows"])
        return f"{n} " + ("row" if n == 1 else "rows")
    if kind == "items":  # A live list: the line marked current (the active mode), else how many lines.
        current = next((i["label"] for i in row["items"] if i.get("current")), None)
        n = len(row["items"])
        return current or f"{n} " + ("line" if n == 1 else "lines")
    if kind == "slider":
        unit = row.get("unit", "")
        v = row["value"]
        num = f"{v:g}" if isinstance(v, (int, float)) else str(v)
        return num + (unit if unit in ("%", "") else f" {unit}")
    if kind == "choice":
        return next((o["label"] for o in row["options"] if o["id"] == row["value"]), "none")
    return row.get("value") or "none"


def group_status(rows):
    """A group's status chip (cog.py:821-855): how many switches are on (a lone one by its short name), how many
    lines its lists hold, else a lone choice's value or a tally of choices, else how many settings."""
    parts, toggles = [], [r for r in rows if r["kind"] == "toggle"]
    if len(toggles) == 1:
        name = toggles[0]["label"].split(":")[0].removesuffix(" on")
        parts.append(f"{name} {'on' if toggles[0]['value'] else 'off'}")
    elif toggles:
        parts.append(f"{sum(1 for r in toggles if r['value'])} of {len(toggles)} on")
    lines = sum(len(r["rows"]) for r in rows if r["kind"] == "list")
    lines += sum(len(r["items"]) for r in rows if r["kind"] == "items" and not any(i.get("current") for i in r["items"]))
    if lines:
        parts.append(f"{lines} " + ("line" if lines == 1 else "lines"))
    choices = [r for r in rows if r["kind"] == "choice"]
    counts = {}
    for r in choices:
        counts[say(r)] = counts.get(say(r), 0) + 1
    tally = " · ".join(f"{n} {v}" for v, n in counts.items())
    if parts:
        pass
    elif rows[0]["kind"] in ("list", "items"):
        current = next((i["label"] for r in rows if r["kind"] == "items" for i in r["items"] if i.get("current")),
                       None)
        parts.append(current or "None")
    elif len(choices) == 1 and len(f"{choices[0]['label']}: {say(choices[0])}") <= GROUP_STATUS_MAX:
        parts.append(f"{choices[0]['label']}: {say(choices[0])}")
    elif len(choices) > 1 and len(tally) <= GROUP_STATUS_MAX:
        parts.append(tally)
    else:
        parts.append(f"{len(rows)} " + ("setting" if len(rows) == 1 else "settings"))
    return _cut(" · ".join(parts), GROUP_STATUS_MAX)


def _cut(text, most):
    return text if len(text) <= most else text[:most - 1] + "…"
