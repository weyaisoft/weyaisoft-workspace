"""The node and record store (ARC-0003, REQ-0002, REQ-0011): one SQLite database, WAL, one connection per Store.

Every node is one row of the nodes table: the envelope as columns (id, parent_id, kind, label, description, order,
owner, revision, lifetime) and a JSON body with its fields, setting overrides and permissions. Kinds, stores, assets,
tools, providers, principals, renders and comments are nodes too, so adding to the HUD is adding records.

- Every write is checked against the kinds (kinds.py) in the same transaction, where it sits included (its kind's
  sits_under and top_level, its parent's holds) and a parent inside the node itself refused in plain words (ARC-0005);
  a refused write changes nothing. A write to a kind record re-checks every node, so a kind can never be changed under
  nodes it would break.
- Edits carry the revision they read; a stale one is refused with the current record (StaleRevision).
- MIGRATIONS only move forward; a database written by a later build is refused (NewerDatabase), left as it was.
- load_seed() loads data/seed (one record per file) on first start and whenever the shipped set changes. A shipped
  record is added when new and updated when it changed and the owner has not changed it since. One he has changed takes
  the shipped change key by key (_merge, through fields and settings): a key he never changed takes the new shipped
  value, a key the seed adds is added, a key the seed drops goes, and a key he changed keeps his value; a dock's
  placement is one unit (his whole if he changed any of it, else the shipped one). A merge its kind refuses leaves
  his record as it was and is named in the report's kept_whole (and host.log); the load carries on. One he
  deleted is not brought back; one no longer shipped is removed if he has not changed it and it holds nothing, and
  its id stays reserved until a seed ships it again (seed_removed). A shipped id an agent's or provider's own row
  holds goes to the shipped record: their rows in its subtree are removed and named in the report's replaced (and
  host.log); the owner's and Synapse's rows under it stay. Each
  row keeps the shipped record it was last loaded from (seed_body) and its hash (seed_hash). Copies of a shipped
  template (a dock fill's program buttons) follow a change to it the same way (_upgrade_copies).
- Asset files sit in the assets folder named by the SHA-256 of their content (add_file()).
"""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from .kinds import KIND_ID, Kinds

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = ROOT / "runtime"
DB_PATH = RUNTIME / "hud.db"
ASSETS = RUNTIME / "assets"
SEED = ROOT / "data" / "seed"

ENVELOPE = ("id", "parent_id", "kind", "label", "description", "order", "owner", "lifetime")
BODY = ("fields", "settings", "permissions")
DEFAULTS = {"parent_id": None, "label": "", "order": 0, "lifetime": None, "fields": {}, "settings": {},
            "permissions": []}

MIGRATIONS = [  # MIGRATIONS[n] takes the schema from version n to n + 1. Append only; never edit a shipped step.
    """
    CREATE TABLE nodes (id TEXT PRIMARY KEY,
                        parent_id TEXT REFERENCES nodes (id) DEFERRABLE INITIALLY DEFERRED,
                        kind TEXT NOT NULL, label TEXT NOT NULL, description TEXT NOT NULL, "order" INTEGER NOT NULL,
                        owner TEXT NOT NULL, revision INTEGER NOT NULL, lifetime TEXT, body TEXT NOT NULL,
                        seed_hash TEXT, created REAL NOT NULL, updated REAL NOT NULL);
    CREATE INDEX nodes_by_parent ON nodes (parent_id, "order");
    CREATE INDEX nodes_by_kind ON nodes (kind);
    CREATE TABLE seed_removed (id TEXT PRIMARY KEY);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    """,
    # seed_body: the shipped record (normalise()d, as JSON) a row was last loaded from, so a shipped change can be
    # merged key by key into the owner's changed copy. NULL on rows from before this step until load_seed fills it.
    "ALTER TABLE nodes ADD COLUMN seed_body TEXT",
    # retired: 1 when the seed stopped shipping the record (_drop_unshipped), 0 when the owner removed it. Either way its
    # id stays reserved (shipped_removed); a retired one is loaded again if a later seed ships it again.
    "ALTER TABLE seed_removed ADD COLUMN retired INTEGER NOT NULL DEFAULT 0",
]


class StoreError(RuntimeError):
    pass


class NewerDatabase(StoreError):
    pass


class RecordInvalid(StoreError):
    def __init__(self, errors):
        self.errors = list(errors)
        super().__init__("; ".join(self.errors))


class StaleRevision(StoreError):
    def __init__(self, current):
        self.current = current
        super().__init__(f"{current['id']} is at revision {current['revision']}; reread it and try again")


class NotFound(StoreError):
    pass


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False)


def normalise(record):
    """A record with every envelope and body key present (defaults filled), revision dropped."""
    rec = {k: v for k, v in record.items() if k != "revision"}
    for key, default in DEFAULTS.items():
        rec.setdefault(key, json.loads(json.dumps(default)))
    return rec


def content_hash(record):
    rec = normalise(record)
    return hashlib.sha256(dumps({k: rec.get(k) for k in ENVELOPE + BODY}).encode("utf-8")).hexdigest()


def _row_record(row):
    body = json.loads(row["body"])
    rec = {k: row[k] for k in ENVELOPE}
    rec["lifetime"] = json.loads(row["lifetime"]) if row["lifetime"] is not None else None
    rec.update({k: body[k] for k in BODY})
    rec["revision"] = row["revision"]
    return rec


def _columns(rec):
    return (rec["parent_id"], rec["kind"], rec["label"], rec["description"], rec["order"], rec["owner"],
            None if rec["lifetime"] is None else dumps(rec["lifetime"]), dumps({k: rec[k] for k in BODY}))


MISSING = object()
MERGED = ("fields", "settings")  # The body keys merged key by key at every depth; other keys are merged whole.
# Merged whole even so: a placement is one unit (placement.beside counts the offsets from the other dock, so the owner's
# offsets and a shipped beside must not mix). One he changed at all stays his whole; else the shipped one is taken.
WHOLE = (("settings", "placement"),)
SHOWN_OVER = "settings/show/over_everything: only a dock Synapse ships with it (the launcher) shows over everything"


def _over_everything(rec):
    """Whether a record's own settings set show.over_everything: shown through Hide everything, full-screen video and
    held_hidden (host.py why_not)."""
    show = (rec.get("settings") or {}).get("show")
    return isinstance(show, dict) and bool(show.get("over_everything"))


def _merge(mine, old, new, path=()):
    """the owner's copy `mine` of a record shipped as `old`, with the shipped change to `new` applied key by key: a key
    he left as shipped takes the new value (or goes, when `new` drops it), a key `new` adds is added, a key he
    changed keeps his value, and objects under fields and settings (not WHOLE ones) are merged the same way inside.
    With `old` None
    (what shipped before is not known: a store from before seed_body) every key he has stays his and only keys he
    lacks are added."""
    out = dict(mine)
    for key in (set() if old is None else set(old)) | set(new):
        m, n = mine.get(key, MISSING), new.get(key, MISSING)
        o = MISSING if old is None else old.get(key, MISSING)
        if (old is not None and m == o) or (old is None and m is MISSING):
            if n is MISSING:
                out.pop(key, None)
            else:
                out[key] = n
        elif (path or key in MERGED) and (*path, key) not in WHOLE and isinstance(m, dict) and \
                isinstance(n, dict) and (o is MISSING or isinstance(o, dict)):
            out[key] = _merge(m, None if old is None else ({} if o is MISSING else o), n, (*path, key))
    return out


def _upgrade_copies(db, records, was, added, now, undo):
    """Copies of a shipped template (tree.create_from_template, then "{name}" filled with the copy's label: a dock
    fill's program buttons) follow a change to the template as a shipped record does. In each copied node, its label,
    description, order, permissions, fields and settings take the template's change key by key (_merge): a key the
    copy still has as the template made it takes the template's new value; one the owner changed keeps his. A node added
    to the template is added to each copy. A copy is a node no seed loaded whose subtree has, at the same places and
    of the same kinds, every node the template had before this load. Returns the copied nodes changed or added; each
    changed one's row as it was goes in undo (load_seed puts it back if the merge fails its kind)."""
    from .tree import _repoint  # As create_from_template points a copy's references at the copy's own nodes.

    def root_of(node_id):
        seen, up = set(), node_id
        while up in records and up not in seen:
            seen.add(up)
            if records[up]["parent_id"] == "store.templates":
                return up
            up = records[up]["parent_id"]
        return None

    roots = {}
    for node_id in [*was, *added]:
        root = root_of(node_id)
        if root is not None and root not in added:  # A template that is new has no copies yet.
            roots.setdefault(root, [n for n in records if root_of(n) == root])
    out = []
    for root, nodes in roots.items():
        before = [n for n in nodes if n != root and n not in added]
        if not before:
            continue
        kind_was = {n: (was.get(n) or records[n])["kind"] for n in before}
        for cand in db.execute("SELECT * FROM nodes WHERE seed_hash IS NULL AND kind = ?",
                               (records[root]["kind"],)).fetchall():
            copy_id = cand["id"]
            ids = {n: copy_id + n[len(root):] if n == root or n[len(root):].startswith(".") else f"{copy_id}.{n}"
                   for n in nodes}
            rows = {n: db.execute("SELECT * FROM nodes WHERE id = ?", (ids[n],)).fetchone() for n in before}
            if any(r is None or r["kind"] != kind_was[n] for n, r in rows.items()):
                continue
            name = cand["label"]

            def filled(rec):
                return _fill_name(_repoint(normalise(rec), ids), name)

            for n in nodes:
                if n in was:
                    row = db.execute("SELECT * FROM nodes WHERE id = ?", (ids[n],)).fetchone()
                    if row is None:
                        continue  # the owner removed it from his copy.
                    mine, old, new = _row_record(row), filled(was[n]), filled(records[n])
                    keys = ("label", "description", "order", "permissions", *MERGED)
                    merged = _merge({k: mine[k] for k in keys}, {k: old[k] for k in keys},
                                    {k: new[k] for k in keys})
                    rec = {**mine, **merged}
                    if content_hash(rec) != content_hash(mine):
                        db.execute('UPDATE nodes SET label = ?, description = ?, "order" = ?, body = ?, '
                                   'revision = revision + 1, updated = ? WHERE id = ?',
                                   (rec["label"], rec["description"], rec["order"],
                                    dumps({k: rec[k] for k in BODY}), now, ids[n]))
                        undo.setdefault(ids[n], dict(row))
                        out.append(ids[n])
            for n in sorted((n for n in nodes if n in added), key=lambda n: n.count(".")):  # Parents first.
                parent = ids.get(records[n]["parent_id"])
                if db.execute("SELECT 1 FROM nodes WHERE id = ?", (ids[n],)).fetchone() or \
                        not db.execute("SELECT 1 FROM nodes WHERE id = ?", (parent,)).fetchone():
                    continue
                rec = {**filled(records[n]), "id": ids[n], "parent_id": parent,
                       "owner": cand["owner"] if records[n]["owner"] in ("synapse", "owner") else records[n]["owner"]}
                db.execute('INSERT INTO nodes (id, parent_id, kind, label, description, "order", owner, lifetime, '
                           'body, revision, seed_hash, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, '
                           '?, ?)', (rec["id"], *_columns(rec), now, now))
                out.append(ids[n])
    return sorted(out)


def _fill_name(value, name):
    """As the dock fill fills "{name}" in a copy's text (apps._fill_text)."""
    if isinstance(value, str):
        return value.replace("{name}", name)
    if isinstance(value, dict):
        return {k: _fill_name(v, name) for k, v in value.items()}
    if isinstance(value, list):
        return [_fill_name(v, name) for v in value]
    return value


def seed_errors(records):
    """Every error in a set of shipped records on its own, before any of it is loaded."""
    records = [normalise(r) for r in records]
    return Kinds([r for r in records if r.get("kind") == "kind"]).check_all(records)


class Store:
    def __init__(self, path=DB_PATH, assets=ASSETS):
        self.path, self.assets = Path(path), Path(assets)
        self.seed = SEED  # The shipped records last loaded (load_seed): what a dock's Reset goes back to.
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(self.path), check_same_thread=False, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        self.listeners = []  # Called with no arguments after each committed write (the window host redraws).
        self.generation = 0  # Counts committed writes: a model built at one generation holds while it is unchanged.
        try:
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("PRAGMA foreign_keys=ON")
            self._migrate()
            self.kinds = self._load_kinds(self.db)
        except BaseException:
            self.db.close()  # A refused database is left as it was, and not held open.
            raise

    def close(self):
        with self.lock:
            self.db.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    @contextmanager
    def tx(self):
        """One transaction: committed when the block ends, rolled back if it raises. Nested use joins the outer one.
        A write that also sets self.kinds holds self.lock around both, so a concurrent write never sees or leaves an
        older kind set."""
        with self.lock:
            if self.db.in_transaction:
                yield self.db
                return
            self.db.execute("BEGIN IMMEDIATE")
            try:
                yield self.db
            except BaseException:
                self.db.execute("ROLLBACK")
                raise
            try:
                self.db.execute("COMMIT")
            except sqlite3.IntegrityError as exc:  # A deferred foreign key: a parent that is missing or still held.
                self.db.execute("ROLLBACK")
                raise StoreError(f"refused: {exc}") from exc
            self.generation += 1
            for listener in list(self.listeners):
                listener()

    def _migrate(self):
        with self.tx() as db:
            db.execute("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)")
            row = db.execute("SELECT version FROM schema_version").fetchone()
            current = row["version"] if row else 0
            if current > len(MIGRATIONS):
                raise NewerDatabase(f"{self.path} is at schema version {current}; this build knows up to "
                                    f"{len(MIGRATIONS)}")
            for step in MIGRATIONS[current:]:
                for statement in step.split(";"):
                    if statement.strip():
                        db.execute(statement)
            if row is None:
                db.execute("INSERT INTO schema_version (version) VALUES (?)", (len(MIGRATIONS),))
            else:
                db.execute("UPDATE schema_version SET version = ?", (len(MIGRATIONS),))

    def schema_version(self):
        with self.lock:
            return self.db.execute("SELECT version FROM schema_version").fetchone()["version"]

    def meta(self, key):
        """A value kept in the meta table (the seed's digest, the settings version), or None."""
        with self.lock:
            row = self.db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
            return None if row is None else row["value"]

    def set_meta(self, key, value):
        """Keep value under key in the meta table. Not a node write: no listener is called and generation stays, so
        no model built from the nodes goes out of date."""
        with self.lock:
            self.db.execute("INSERT INTO meta (key, value) VALUES (?, ?) "
                            "ON CONFLICT (key) DO UPDATE SET value = excluded.value", (key, value))

    # Reading.

    def get(self, node_id):
        with self.lock:
            row = self.db.execute("SELECT * FROM nodes WHERE id = ?", (node_id,)).fetchone()
            return _row_record(row) if row else None

    def shipped_removed(self, node_id):
        """Whether node_id is a shipped record the owner removed, or one the seed no longer ships (seed_removed): its id
        stays reserved, so no tool call can take it and stand in where code or his records still name it."""
        with self.lock:
            return self.db.execute("SELECT 1 FROM seed_removed WHERE id = ?", (node_id,)).fetchone() is not None

    def from_seed(self, node_id):
        """Whether node_id's row was loaded from data/seed (a built-in record, with any change the owner made to it): a
        row a tool call made never is."""
        with self.lock:
            row = self.db.execute("SELECT seed_hash FROM nodes WHERE id = ?", (node_id,)).fetchone()
            return row is not None and row["seed_hash"] is not None

    def children(self, parent_id):
        with self.lock:
            rows = self.db.execute('SELECT * FROM nodes WHERE parent_id IS ? ORDER BY "order", id', (parent_id,))
            return [_row_record(r) for r in rows]

    def nodes(self, kind=None):
        with self.lock:
            if kind is None:
                rows = self.db.execute("SELECT * FROM nodes ORDER BY id")
            else:
                rows = self.db.execute("SELECT * FROM nodes WHERE kind = ? ORDER BY id", (kind,))
            return [_row_record(r) for r in rows]

    def kind(self, name):
        return self.get("kind." + name)

    def check(self):
        """Every error in the store as it stands; [] when every record is valid."""
        with self.lock:
            records = [_row_record(r) for r in self.db.execute("SELECT * FROM nodes")]
            return Kinds([r for r in records if r["kind"] == "kind"]).check_all(records)

    # Writing.

    def create(self, record):
        """Add a new node at revision 1; returns it as stored."""
        rec = normalise(record)
        with self.lock:
            with self.tx() as db:
                if db.execute("SELECT 1 FROM nodes WHERE id = ?", (rec.get("id"),)).fetchone():
                    raise StoreError(f"{rec['id']} already exists")
                kinds = self._checked(db, rec, adding=True)
                now = time.time()
                db.execute('INSERT INTO nodes (id, parent_id, kind, label, description, "order", owner, lifetime, '
                           'body, revision, seed_hash, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, '
                           '?, ?)',
                           (rec["id"], *_columns(rec), now, now))
                kinds = self._recheck_kinds(db, rec, kinds)
            self.kinds = kinds
            return self.get(rec["id"])

    def update(self, node_id, changes, revision):
        """Change a node read at `revision`; changes replace whole keys (fields, settings and so on)."""
        if "id" in changes and changes["id"] != node_id:
            raise StoreError("a node's id cannot change")
        with self.lock:
            with self.tx() as db:
                current = self._current(db, node_id, revision)
                rec = normalise({**current, **changes})
                kinds = self._checked(db, rec)
                db.execute('UPDATE nodes SET parent_id = ?, kind = ?, label = ?, description = ?, "order" = ?, '
                           'owner = ?, lifetime = ?, body = ?, revision = revision + 1, updated = ? WHERE id = ? AND '
                           'revision = ?',
                           (*_columns(rec), time.time(), node_id, revision))
                kinds = self._recheck_kinds(db, rec, kinds, was_kind=current["kind"] == "kind")
            self.kinds = kinds
            return self.get(node_id)

    def delete(self, node_id, revision):
        """Remove a node read at `revision`. Refused while it has children or, for a kind, nodes of that kind."""
        with self.lock:
            with self.tx() as db:
                current = self._current(db, node_id, revision)
                if db.execute("SELECT 1 FROM nodes WHERE parent_id = ?", (node_id,)).fetchone():
                    raise StoreError(f"{node_id} still holds other nodes")
                if current["kind"] == "kind" and db.execute("SELECT 1 FROM nodes WHERE kind = ?",
                                                            (node_id[len("kind."):],)).fetchone():
                    raise StoreError(f"{node_id} still has nodes of its kind")
                if db.execute("SELECT seed_hash FROM nodes WHERE id = ?", (node_id,)).fetchone()["seed_hash"]:
                    db.execute("INSERT OR IGNORE INTO seed_removed (id) VALUES (?)", (node_id,))
                db.execute("DELETE FROM nodes WHERE id = ?", (node_id,))
                kinds = self._recheck_kinds(db, current, self.kinds)  # A kind others refer to cannot go.
            self.kinds = kinds

    def check_write(self, record, adding=False):
        """Raise what create (adding) or update would raise for this whole record (schema, a loop, placement),
        writing nothing: the tools ask the owner only about a write the store would take."""
        with self.lock:
            self._checked(self.db, normalise(record), adding=adding)

    def _current(self, db, node_id, revision):
        row = db.execute("SELECT * FROM nodes WHERE id = ?", (node_id,)).fetchone()
        if row is None:
            raise NotFound(f"no node {node_id!r}")
        if row["revision"] != revision:
            raise StaleRevision(_row_record(row))
        return _row_record(row)

    def _checked(self, db, rec, adding=False):
        """Check one record before it is written; a kind record is checked against the kind set it would make."""
        kinds = self.kinds
        if rec.get("kind") == "kind":
            others = [r for r in self._kind_records(db) if r["id"] != rec.get("id")]
            kinds = Kinds(others + [rec])
        errors = kinds.errors(rec)
        if errors:
            raise RecordInvalid(errors)
        if _over_everything(rec):  # Only on a row the seed loaded with it: never a record an agent or the owner writes.
            row = db.execute("SELECT seed_body FROM nodes WHERE id = ?", (rec["id"],)).fetchone()
            if adding or row is None or row["seed_body"] is None or not _over_everything(json.loads(row["seed_body"])):
                raise RecordInvalid([SHOWN_OVER])
        parent = None
        if rec["parent_id"] is not None:
            row = db.execute("SELECT * FROM nodes WHERE id = ?", (rec["parent_id"],)).fetchone()
            if row is None:
                raise RecordInvalid([f"parent_id: no node {rec['parent_id']!r}"])
            parent = _row_record(row)
            loop = self._loop(db, rec["id"], parent["id"])
            if loop:
                raise RecordInvalid([loop])
        errors = kinds.placement_errors(rec, parent)
        if not adding:
            was = db.execute("SELECT kind FROM nodes WHERE id = ?", (rec["id"],)).fetchone()
            if was is not None and was["kind"] != rec["kind"]:  # Its children must still fit under its new kind.
                for row in db.execute("SELECT * FROM nodes WHERE parent_id = ?", (rec["id"],)):
                    child = _row_record(row)
                    errors += [f"{child['id']}: {e}" for e in kinds.placement_errors(child, rec)]
        if errors:
            raise RecordInvalid(errors)
        return kinds

    @staticmethod
    def _loop(db, node_id, parent_id):
        """Why putting node_id under parent_id would make a loop, in plain words; '' when it would not."""
        if parent_id == node_id:
            return f"{node_id} cannot go inside itself; nothing was changed"
        inside = db.execute("WITH RECURSIVE up (id, parent_id) AS (SELECT id, parent_id FROM nodes WHERE id = ? "
                            "UNION SELECT n.id, n.parent_id FROM nodes n JOIN up ON n.id = up.parent_id) "
                            "SELECT 1 FROM up WHERE id = ?", (parent_id, node_id)).fetchone()
        if inside:
            return f"{node_id} cannot go inside {parent_id}, which is inside {node_id}; nothing was changed"
        return ""

    def _recheck_kinds(self, db, rec, kinds, was_kind=False):
        """After a kind record changes, every node must still fit; otherwise the write is refused."""
        if rec["kind"] != "kind" and not was_kind:
            return kinds
        kinds = self._load_kinds(db)
        errors = kinds.check_all([_row_record(r) for r in db.execute("SELECT * FROM nodes")])
        if errors:
            raise RecordInvalid(errors)
        return kinds

    def _kind_records(self, db):
        return [_row_record(r) for r in db.execute("SELECT * FROM nodes WHERE kind = 'kind'")]

    def _load_kinds(self, db):
        return Kinds(self._kind_records(db))

    # Shipped records.

    def load_seed(self, seed=SEED):
        """Load data/seed when it changed since the last load. Returns what happened to each record."""
        seed = Path(seed)
        self.seed = seed
        files = sorted(seed.rglob("*.json"))
        digest = hashlib.sha256()
        records = {}
        for f in files:
            raw = f.read_bytes()
            digest.update(f.relative_to(seed).as_posix().encode("utf-8") + b"\0" + raw + b"\0")
            rec = normalise(json.loads(raw.decode("utf-8")))
            if rec.get("id") in records:
                raise RecordInvalid([f"{f.relative_to(seed).as_posix()}: id {rec.get('id')!r} shipped twice"])
            records[rec.get("id")] = rec
        report = {"added": [], "updated": [], "merged": [], "kept": [], "unchanged": [], "removed": [], "copies": [],
                  "kept_whole": {}, "replaced": []}
        with self.lock:
            with self.tx() as db:
                self._fill_seed_bodies(db, records)
                known = db.execute("SELECT value FROM meta WHERE key = 'seed_digest'").fetchone()
                if known and known["value"] == digest.hexdigest():
                    # The same shipped set as the last load, which passed every check below before its digest was
                    # kept: it is not validated again (that took about 6 s of every start, audit item 6).
                    return report
                errors = seed_errors(records.values())  # A changed set is checked whole before any of it is loaded;
                if errors:                              # refused, nothing of this load is kept (the tx rolls back).
                    raise RecordInvalid(errors)
                report["replaced"] = self._drop_held_by_agents(db, records)
                removed = {r["id"]: r["retired"] for r in db.execute("SELECT id, retired FROM seed_removed")}
                now, was = time.time(), {}  # was: each updated record as it stood before (copies follow it).
                after = dict(records)  # Each record as it now stands where a merge kept the owner's keys.
                undo = {}  # Each merged row as it was, put back whole if the merge fails its kind.
                for node_id, rec in records.items():
                    shipped = content_hash(rec)
                    row = db.execute("SELECT * FROM nodes WHERE id = ?", (node_id,)).fetchone()
                    if row is None:
                        if node_id in removed and not removed[node_id]:  # the owner removed it: not brought back.
                            report["kept"].append(node_id)
                            continue
                        if node_id in removed:  # Retired by an earlier seed and shipped again: loaded as new.
                            db.execute("DELETE FROM seed_removed WHERE id = ?", (node_id,))
                        db.execute('INSERT INTO nodes (id, parent_id, kind, label, description, "order", owner, '
                                   'lifetime, body, revision, seed_hash, seed_body, created, updated) VALUES (?, ?, '
                                   '?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)',
                                   (node_id, *_columns(rec), shipped, dumps(rec), now, now))
                        report["added"].append(node_id)
                    elif row["seed_hash"] == shipped:
                        report["unchanged"].append(node_id)
                    elif row["seed_hash"] is None:
                        report["kept"].append(node_id)  # the owner made his own with this id: his wins.
                    else:
                        mine = _row_record(row)
                        was[node_id] = mine
                        if content_hash(mine) == row["seed_hash"]:
                            out, outcome = rec, "updated"
                        else:  # the owner changed it: the shipped change reaches the keys he left as shipped.
                            old = None if row["seed_body"] is None else json.loads(row["seed_body"])
                            keys = ENVELOPE[1:] + BODY
                            out = normalise({"id": node_id, **_merge(
                                {k: mine[k] for k in keys}, None if old is None else {k: old[k] for k in keys},
                                {k: rec[k] for k in keys})})
                            outcome = "kept" if content_hash(out) == content_hash(mine) else "merged"
                            after[node_id] = out
                            if outcome == "merged":
                                undo[node_id] = dict(row)
                        db.execute('UPDATE nodes SET parent_id = ?, kind = ?, label = ?, description = ?, '
                                   '"order" = ?, owner = ?, lifetime = ?, body = ?, revision = revision + ?, '
                                   'seed_hash = ?, seed_body = ?, updated = ? WHERE id = ?',
                                   (*_columns(out), int(outcome != "kept"), shipped, dumps(rec), now, node_id))
                        report[outcome].append(node_id)
                report["removed"] = self._drop_unshipped(db, records)
                report["copies"] = _upgrade_copies(db, after, was, set(report["added"]), now, undo)
                while True:
                    kinds = self._load_kinds(db)
                    errors = kinds.check_all([_row_record(r) for r in db.execute("SELECT * FROM nodes")])
                    # A merged record its kind refuses (the owner's keys and the seed's together break a rule neither
                    # broke alone) goes back to his record as it was, untouched, and is named; the load carries on.
                    bad = {i: [e for e in errors if e.startswith(f"{i}: ")] for i in undo}
                    bad = {i: e for i, e in bad.items() if e}
                    if not bad:
                        break
                    for node_id, why in bad.items():
                        row = undo.pop(node_id)
                        cols = [c for c in row if c != "id"]
                        sets = ", ".join('"' + c + '" = ?' for c in cols)
                        db.execute(f"UPDATE nodes SET {sets} WHERE id = ?", (*(row[c] for c in cols), node_id))
                        for key in ("merged", "copies"):
                            if node_id in report[key]:
                                report[key].remove(node_id)
                        report["kept_whole"][node_id] = why
                if errors:
                    raise RecordInvalid(errors)
                db.execute("INSERT INTO meta (key, value) VALUES ('seed_digest', ?) "
                           "ON CONFLICT (key) DO UPDATE SET value = excluded.value", (digest.hexdigest(),))
            self.kinds = kinds
            return report

    @staticmethod
    def _fill_seed_bodies(db, records):
        """A row from before seed_body learns the shipped record it was loaded from where that is still known: the
        record shipped now when its hash matches, or the row itself when the owner has not changed it. Otherwise it stays
        NULL and the next shipped change is merged without it (_merge with old None)."""
        for row in db.execute("SELECT * FROM nodes WHERE seed_body IS NULL AND seed_hash IS NOT NULL").fetchall():
            mine = normalise(_row_record(row))
            if row["id"] in records and content_hash(records[row["id"]]) == row["seed_hash"]:
                body = records[row["id"]]
            elif content_hash(mine) == row["seed_hash"]:
                body = mine
            else:
                continue
            db.execute("UPDATE nodes SET seed_body = ? WHERE id = ?", (dumps(body), row["id"]))

    @staticmethod
    def _drop_held_by_agents(db, records):
        """A shipped id held by an agent's or provider's own row (made before the create tool refused shipped ids, or
        before the record shipped) goes to the shipped record: their row and the agents' and providers' rows under it
        are removed, and the loop then loads the shipped record as any other. A row the owner or Synapse made with the
        id stays (kept). A row of the owner's or Synapse's under theirs stays: under the shipped record, which takes the
        same id (also where its parent was another of theirs holding a shipped id), or, where its parent was one of
        theirs, under its nearest ancestor that stays (revision bumped). If
        its kind may not sit there, the load's final check refuses the whole load with the reason, as for any record
        a load leaves broken. Anything else of theirs that names a removed id is left as it is. Returns the ids
        removed."""
        agents = ("agent:", "provider:")
        # A shipped record takes its id back unless the owner removed it (then it is not brought back): the row's own id
        # and any other shipped id in its subtree, so a row under one of those stays under it.
        held = {r["id"] for r in db.execute("SELECT id FROM seed_removed WHERE retired = 0")}
        back = set(records) - held
        gone = []
        for node_id in records:
            row = db.execute("SELECT owner, seed_hash FROM nodes WHERE id = ?", (node_id,)).fetchone()
            if row is None or row["seed_hash"] is not None or not row["owner"].startswith(agents):
                continue
            rows = db.execute(
                "WITH RECURSIVE down (id, parent_id, owner, depth) AS (SELECT id, parent_id, owner, 0 FROM nodes "
                "WHERE id = ? UNION ALL SELECT n.id, n.parent_id, n.owner, down.depth + 1 FROM nodes n JOIN down ON "
                "n.parent_id = down.id) SELECT * FROM down ORDER BY depth DESC", (node_id,)).fetchall()
            parent = {r["id"]: r["parent_id"] for r in rows}
            drop = [r["id"] for r in rows if r["owner"].startswith(agents)]
            lost = set(drop) - back
            for r in rows:
                if r["id"] not in drop and r["parent_id"] in lost:
                    up = r["parent_id"]
                    while up in lost:
                        up = parent[up]
                    db.execute("UPDATE nodes SET parent_id = ?, revision = revision + 1, updated = ? WHERE id = ?",
                               (up, time.time(), r["id"]))
            for i in drop:  # Children first.
                db.execute("DELETE FROM nodes WHERE id = ?", (i,))
            gone += drop
        return sorted(gone)

    @staticmethod
    def _drop_unshipped(db, records):
        """Shipped records no longer shipped go, so a retired menu entry or behaviour is not left behind: each one
        the owner has not changed since it was loaded and that holds nothing (children first). One he changed stays.
        Each id removed stays reserved (seed_removed, retired) until a later seed ships it again."""
        gone = []
        while True:
            rows = [r for r in db.execute("SELECT * FROM nodes WHERE seed_hash IS NOT NULL").fetchall()
                    if r["id"] not in records and content_hash(_row_record(r)) == r["seed_hash"]
                    and not db.execute("SELECT 1 FROM nodes WHERE parent_id = ?", (r["id"],)).fetchone()]
            if not rows:
                return sorted(gone)
            for r in rows:
                db.execute("DELETE FROM nodes WHERE id = ?", (r["id"],))
                db.execute("INSERT OR IGNORE INTO seed_removed (id, retired) VALUES (?, 1)", (r["id"],))
                gone.append(r["id"])

    def shipped(self, node_id):
        """The record data/seed ships as node_id (the folder last loaded), or None."""
        for f in sorted(Path(self.seed).rglob("*.json")):
            try:
                rec = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(rec, dict) and rec.get("id") == node_id:
                return normalise(rec)
        return None

    # Asset files.

    def add_file(self, data):
        """Keep an asset file's bytes in the assets folder under the SHA-256 of its content; returns the hash."""
        sha = hashlib.sha256(data).hexdigest()
        target = self.assets / sha
        if not target.exists():
            self.assets.mkdir(parents=True, exist_ok=True)
            part = target.with_name(f"{sha}.{os.getpid()}.part")
            part.write_bytes(data)
            os.replace(part, target)
        return sha

    def file_path(self, sha):
        if len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
            raise StoreError(f"not a SHA-256: {sha!r}")
        return self.assets / sha

    def files_in_use(self):
        """The asset files some asset record names (fields.source.file); asset records are what hold files."""
        return {(a["fields"].get("source") or {}).get("file") for a in self.nodes("asset")} - {None}

    def drop_unused_files(self):
        """Delete what in the assets folder no asset record names: the image of a render never saved when the service
        stopped, the file of an asset since deleted, a write cut short. Run once at start, before anything adds a file;
        returns how many went."""
        if not self.assets.is_dir():
            return 0
        used, gone = self.files_in_use(), 0
        for path in self.assets.iterdir():
            if path.is_file() and path.name not in used:
                try:
                    path.unlink()
                    gone += 1
                except OSError:
                    pass
        return gone


__all__ = ["Store", "StoreError", "NewerDatabase", "RecordInvalid", "StaleRevision", "NotFound", "KIND_ID",
           "content_hash", "normalise", "seed_errors"]
