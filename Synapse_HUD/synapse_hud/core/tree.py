"""The node tree and the settings cascade (ARC-0005, REQ-0002, BRN-0007, BRN-0008), on the store; no window code.

Records are stored flat with parent IDs (store.py) and the tree is read from them. Where a node may sit (its kind's
sits_under and top_level, its parent's holds) and the refusal of a parent inside the node itself are checked by the
store on every write, so a move through any path is held to the same rules; this module adds the operations:

- create(record), and create_from_template(): a copy of a template node and everything under it, with new ids.
- move(): changing the parent ID (and, if given, the order). The node keeps everything set on itself and inherits the
  rest from its new parent, because settings are only ever stored on the node that sets them.
- delete(): the node and everything under it, in one transaction.
- path(), subtree() and settings(): every declared setting resolved by cascade, with where each value came from.

The cascade: a setting's value is the nearest one set on the node or above it; where none is, the default of the kind
that declares the setting. Object values merge key by key (a dock that sets frame.opacity keeps the frame's other keys
from above), so each leaf has its own source: a node id, or the declaring kind's id for a default.
"""
from __future__ import annotations

import json

from .kinds import KIND_PREFIX
from .store import NotFound, StoreError


def _copy(value):
    return json.loads(json.dumps(value))


class Tree:
    def __init__(self, store, memo=False):
        """memo: remember each node's path and settings for this Tree's life. Only for a read that writes nothing and
        is done before the store can change under it (drawing.model builds one dock's model with one), so a dock's
        model reads each cascade once rather than once per menu that offers it (hud.control read 284 cascades).
        memo "generation": remember them while the store's generation (its committed writes) is unchanged, and read
        through while a write is open, so a read never gives what a committed write changed (the window host reads
        the same docks' settings many times for each drawing). What it gives is shared: read it, never change it."""
        self.store = store
        self._paths, self._settings = ({}, {}) if memo else (None, None)
        self._generation = None if memo == "generation" else False  # False: kept for this Tree's life.

    def _memo(self):
        """(paths, settings) to remember in now, or (None, None) to read through."""
        if self._paths is None or self._generation is False:
            return self._paths, self._settings
        if self.store.db.in_transaction:  # A write is open: what it changes is not committed yet.
            return None, None
        generation, memo = self.store.generation, (self._paths, self._settings)
        if generation != self._generation:  # A new pair: a read begun before the write can only fill the old one.
            memo = self._paths, self._settings = {}, {}
            self._generation = generation
        return memo

    # Reading.

    def path(self, node_id):
        """The node and its parents, from the top down."""
        paths, _ = self._memo()
        if paths is not None:
            if node_id not in paths:
                paths[node_id] = self._path(node_id)
            return list(paths[node_id])
        return self._path(node_id)

    def _path(self, node_id):
        out, seen, up = [], set(), node_id
        while up is not None:
            node = self.store.get(up)
            if node is None:
                raise NotFound(f"no node {up!r}")
            if up in seen:  # The store refuses loops; a damaged database still must not hang a read.
                raise StoreError(f"{up} is inside itself")
            seen.add(up)
            out.append(node)
            up = node["parent_id"]
        return out[::-1]

    def subtree(self, node_id):
        """The node and everything under it, parents before children."""
        root = self.store.get(node_id)
        if root is None:
            raise NotFound(f"no node {node_id!r}")
        out, queue = [], [root]
        while queue:
            node = queue.pop(0)
            out.append(node)
            queue += self.store.children(node["id"])
        return out

    def settings(self, node_id):
        """Every declared setting for the node: {"values": {setting: value}, "sources": {"setting[.key...]": from}}.
        from is the id of the node that set the value, or 'kind.<name>' for the declaring kind's default."""
        _, memo = self._memo()
        if memo is not None:
            if node_id not in memo:
                memo[node_id] = self._cascade(node_id)
            return memo[node_id]
        return self._cascade(node_id)

    def _cascade(self, node_id):
        flat = {k: dict(v) for k, v in _defaults(self.store.kinds).items()}  # setting -> {path: (leaf, source)}
        for node in self.path(node_id):
            for setting, value in node["settings"].items():
                _layer(flat.setdefault(setting, {}), setting, value, node["id"])
        merged = {path: got for paths in flat.values() for path, got in paths.items()}
        return {"values": _unflatten(merged), "sources": {".".join(k): src for k, (_, src) in sorted(merged.items())}}

    def locked(self, node_id):
        """Whether the node is a locked dock or sits in one (frame.locked as the cascade gives it there). A locked dock
        is not moved, resized, reset, added to, reordered or emptied (Synapse_Overlay's docks.py lock)."""
        return bool((self.settings(node_id)["values"].get("frame") or {}).get("locked"))

    def room(self, dock_id):
        """(how many more keys the dock takes, the words that refuse one past that): its keys_max setting less the
        keys (buttons) it holds, and its full_note setting with {keys_max} filled (Synapse_Overlay docks.py SLOTS_MAX
        and "The dock is full (59 apps)"). (None, None) when dock_id is not a dock or sets no limit."""
        dock = self.store.get(dock_id) if isinstance(dock_id, str) else None
        if dock is None or dock["kind"] != "dock":
            return None, None
        values = self.settings(dock_id)["values"]
        most = values.get("keys_max")
        if not isinstance(most, int) or isinstance(most, bool):
            return None, None
        held = sum(1 for c in self.store.children(dock_id) if c["kind"] == "button")
        return max(0, most - held), str(values.get("full_note") or "").replace("{keys_max}", str(most))

    # Writing.

    def create(self, record):
        return self.store.create(record)

    def create_from_template(self, template_id, new_id, parent_id, owner, label=None):
        """Copy a template (a node in the templates store) and everything under it. The copy's root gets new_id and
        sits under parent_id; each node under it gets new_id plus the part of its id after the template's id (or
        new_id.<its id> when its id does not start with the template's). A field that names a node inside the
        template names that node's copy. Each copy is owner's where the template node is Synapse's or the owner's; one
        an agent or provider added keeps its own owner, so a copy never gains rights its author lacked. Returns the new
        root."""
        if not any(n["id"] == "store.templates" for n in self.path(template_id)[:-1]):
            raise StoreError(f"{template_id} is not a template (templates sit in store.templates)")
        nodes = self.subtree(template_id)
        ids = {}
        for node in nodes:
            tail = node["id"][len(template_id):]
            ids[node["id"]] = new_id + tail if node["id"] == template_id or tail.startswith(".") \
                else f"{new_id}.{node['id']}"
        with self.store.tx():
            for node in nodes:
                copy = {k: _copy(v) for k, v in node.items() if k != "revision"}
                copy["fields"] = _repoint(copy["fields"], ids)
                copy.update(id=ids[node["id"]],
                            owner=owner if node["owner"] in ("synapse", "owner") else node["owner"],
                            parent_id=parent_id if node["id"] == template_id else ids[node["parent_id"]])
                if node["id"] == template_id and label is not None:
                    copy["label"] = label
                self.store.create(copy)
        return self.store.get(new_id)

    def move(self, node_id, parent_id, revision, order=None):
        """Put the node under parent_id (None: the top). Refused, with nothing changed, when parent_id is the node
        itself or inside it, or when the kinds do not allow the node there. A top-level dock moved under another node
        leaves the stack as a removed one does (delete): the dock beside it takes its place, so none is left beside a
        dock that may later be removed without a re-stack and its id taken by another."""
        changes = {"parent_id": parent_id}
        if order is not None:
            changes["order"] = order
        with self.store.tx():
            node = self.store.get(node_id)
            if node is not None and node["kind"] == "dock" and node["parent_id"] is None and parent_id is not None \
                    and node["revision"] == revision:
                self._restack(node_id)
            return self.store.update(node_id, changes, revision)

    def delete(self, node_id, revision):
        """Remove the node read at `revision` and everything under it. A dock that sat beside a removed top-level dock
        takes its place in the stack (Synapse_Overlay's docks.parts: each dock's place is its turn in the list, so the
        ones after a removed dock move up one): it is placed beside the dock the removed one sat beside, gap and
        direction as that one had them, or, when the removed dock sat beside none, at the removed dock's own place."""
        with self.store.tx():
            nodes = self.subtree(node_id)
            if nodes[0]["revision"] != revision:
                self.store.delete(node_id, revision)  # Raises StaleRevision with the current record.
            if nodes[0]["kind"] == "dock" and nodes[0]["parent_id"] is None:
                self._restack(node_id)
            for node in reversed(nodes):  # Children before parents.
                self.store.delete(node["id"], node["revision"])

    PLACE = ("monitor", "anchor", "region", "offset_x", "offset_y", "grid")  # A dock's own place, beside none.

    def _restack(self, dock_id):
        gone = self._cascade(dock_id)["values"].get("placement") or {}
        for other in self.store.children(None):
            if other["kind"] != "dock" or other["id"] == dock_id:
                continue
            placement = self._cascade(other["id"])["values"].get("placement") or {}
            if (placement.get("beside") or {}).get("dock") != dock_id:
                continue
            mine = _copy(other["settings"].get("placement") or {})
            if gone.get("beside"):
                mine["beside"] = _copy(gone["beside"])
            else:
                mine.update({k: _copy(gone[k]) for k in self.PLACE if k in gone}, beside=None)
            self.store.update(other["id"], {"settings": {**other["settings"], "placement": mine}}, other["revision"])


def _repoint(value, ids):
    """A copied node's fields with every reference to a node inside the template (a string that is exactly its id)
    pointed at that node's copy, so a copied button runs its own copied behaviour."""
    if isinstance(value, str):
        return ids.get(value, value)
    if isinstance(value, dict):
        return {k: _repoint(v, ids) for k, v in value.items()}
    if isinstance(value, list):
        return [_repoint(v, ids) for v in value]
    return value


def _leaves(value, path=()):
    """A setting value as (path, leaf) pairs: objects are opened key by key, anything else (an empty object too) is
    one leaf."""
    if isinstance(value, dict) and value:
        for key, sub in value.items():
            yield from _leaves(sub, path + (key,))
    else:
        yield path, value


def _defaults(kinds):
    """The declaring kinds' defaults as the cascade's first layer, worked out once per kind set (a kind record's
    change makes a new one)."""
    got = getattr(kinds, "_cascade_defaults", None)
    if got is None:
        got = {}
        for setting, kind in kinds.settings.items():
            defaults = kinds.by_name[kind]["fields"].get("default_settings") or {}
            if setting in defaults:
                _layer(got.setdefault(setting, {}), setting, defaults[setting], KIND_PREFIX + kind)
        kinds._cascade_defaults = got
    return got


def _layer(flat, setting, value, source):
    """Lay one level of the cascade over one setting's flat {path: (leaf, source)} map."""
    for path, leaf in _leaves(value, (setting,)):
        for known in [k for k in flat if k[:len(path)] == path or path[:len(k)] == k]:
            del flat[known]  # Replaces what was set at this path, below it, or as a whole above it.
        flat[path] = (leaf, source)


def _unflatten(flat):
    values = {}
    for path, (leaf, _) in sorted(flat.items()):
        here = values
        for key in path[:-1]:
            here = here.setdefault(key, {})
        here[path[-1]] = leaf if isinstance(leaf, (str, int, float, bool, type(None))) else _copy(leaf)
    return values
