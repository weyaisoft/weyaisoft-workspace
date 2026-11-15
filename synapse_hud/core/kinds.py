"""Kinds and their schemas (ARC-0004, REQ-0003, BRN-0006, BRN-0010): checking a record against the kinds.

A kind is a node of kind "kind" whose id is "kind.<name>". Its fields (checked by the "kind" kind's own schema, so the
"kind" kind describes itself) hold the JSON Schema (2020-12) for its nodes' fields, the settings it declares, its
default settings, the kinds it may sit under and hold, its default menu, actions, inputs, outputs, tools and
capabilities. Each kind's schema is registered as urn:synapse-hud:kind:<name>, so one kind's schema can use another's
$defs (the content kinds share the button's face); the node envelope is urn:synapse-hud:node (data/schemas). Nothing
is ever fetched from outside.

Kinds is built from a set of kind records and answers errors() for one record and check_all() for a whole store.
Errors are 'path: message' strings. Placement (sits_under, holds), loops and cascade are the tree engine's (ARC-0005).
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from jsonschema import Draft202012Validator
from jsonschema.exceptions import best_match
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).resolve().parents[2]
ENVELOPE_PATH = ROOT / "data" / "schemas" / "node.v1.schema.json"
ENVELOPE_ID = "urn:synapse-hud:node"
KIND_PREFIX = "kind."
KIND_ID = re.compile(r"^kind\.[a-z][a-z0-9_]{0,63}$")
ANY = "*"


def kind_urn(name):
    return f"urn:synapse-hud:kind:{name}"


def kind_name(kind_id):
    return kind_id[len(KIND_PREFIX):]


def load_envelope(path=ENVELOPE_PATH):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _path(error, prefix=""):
    tail = "/".join(map(str, error.absolute_path))
    return (prefix + tail).rstrip("/") or "(root)"


def _errors(validator, doc, prefix=""):
    try:
        found = sorted(validator.iter_errors(doc), key=lambda e: list(map(str, e.absolute_path)))
    except Exception as exc:  # An unresolvable $ref (a kind that refers to one not in the store) is a record error.
        return [f"{prefix.rstrip('/') or '(root)'}: {exc}"]
    out = []
    for e in found:
        chosen = best_match(e.context) if e.context else e
        out.append(f"{_path(chosen, prefix)}: {chosen.message}")
    return out


class Kinds:
    """The checks one set of kind records makes."""

    def __init__(self, kind_records, envelope=None):
        envelope = envelope or load_envelope()
        self.by_name = {kind_name(r["id"]): r for r in kind_records if KIND_ID.match(r.get("id", ""))}
        resources = [(ENVELOPE_ID, Resource.from_contents(envelope, default_specification=DRAFT202012))]
        self.problems = []  # Errors in the kind set as a whole, reported against every check.
        catalogue = {}
        for name, rec in sorted(self.by_name.items()):
            fields = rec.get("fields") or {}
            schema = fields.get("schema")
            if isinstance(schema, dict):
                schema = {**schema, "$id": kind_urn(name)}
                resources.append((kind_urn(name), Resource.from_contents(schema, default_specification=DRAFT202012)))
            for key, declared in (fields.get("declares_settings") or {}).items():
                if key in catalogue:
                    self.problems.append(f"{rec['id']}: fields/declares_settings/{key}: setting already declared by "
                                         f"kind.{catalogue[key][0]}")
                else:
                    catalogue[key] = (name, declared)
        self.registry = Registry().with_resources(resources)
        self.settings = {key: name for key, (name, _) in catalogue.items()}  # setting -> kind that declares it
        self._settings = self._validator({"type": "object", "additionalProperties": False,
                                          "properties": {k: d for k, (_, d) in catalogue.items()}})
        self._envelope = self._validator({"$ref": ENVELOPE_ID})
        self._fields = {}

    def _validator(self, schema):
        return Draft202012Validator({"$schema": "https://json-schema.org/draft/2020-12/schema", **schema},
                                    registry=self.registry)

    def fields_validator(self, name):
        if name not in self._fields:
            self._fields[name] = self._validator({"$ref": kind_urn(name)})
        return self._fields[name]

    def errors(self, rec):
        """Everything wrong with one record against these kinds; [] when it may be written. revision is the store's."""
        rec = {k: v for k, v in rec.items() if k != "revision"}
        out = _errors(self._envelope, rec)
        if out:
            return out
        name = rec["kind"]
        if name not in self.by_name:
            return [f"kind: unknown kind {name!r}"]
        out += _errors(self.fields_validator(name), rec["fields"], "fields/")
        out += _errors(self._settings, rec["settings"], "settings/")
        if rec["permissions"]:
            if "permission" not in self.by_name:
                out.append("permissions: there is no permission kind")
            else:
                for i, perm in enumerate(rec["permissions"]):
                    out += _errors(self.fields_validator("permission"), perm, f"permissions/{i}/")
        if name == "kind":
            out += self._kind_errors(rec)
        elif rec["id"].startswith(KIND_PREFIX):
            out.append(f"id: ids starting {KIND_PREFIX!r} are kept for kind records")
        return out

    def _kind_errors(self, rec):
        out = []
        if not KIND_ID.match(rec["id"]):
            out.append("id: a kind's id is 'kind.' and its name (lower case, digits, underscores)")
        fields = rec["fields"]
        out += _errors(self._settings, fields.get("default_settings", {}), "fields/default_settings/")
        for key in ("sits_under", "holds"):
            for i, name in enumerate(fields.get(key, [])):
                if name != ANY and name not in self.by_name:
                    out.append(f"fields/{key}/{i}: unknown kind {name!r}")
        return out

    def check_all(self, records):
        """Every error in a whole set of records: the kind set's own problems, each record, and missing parents."""
        ids = {r.get("id") for r in records}
        out = list(self.problems)
        for rec in records:
            out += [f"{rec.get('id')}: {e}" for e in self.errors(rec)]
            if rec.get("parent_id") is not None and rec["parent_id"] not in ids:
                out.append(f"{rec.get('id')}: parent_id: no node {rec['parent_id']!r}")
        return out
