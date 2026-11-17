"""Kinds and their schemas (ARC-0004, REQ-0003, BRN-0006, BRN-0010): checking a record against the kinds.

A kind is a node of kind "kind" whose id is "kind.<name>". Its fields (checked by the "kind" kind's own schema, so the
"kind" kind describes itself) hold the JSON Schema (2020-12) for its nodes' fields, the settings it declares, its
default settings, the kinds it may sit under and hold, its default menu, actions, inputs, outputs, tools and
capabilities. Each kind's schema is registered as urn:synapse-hud:kind:<name>, so one kind's schema can use another's
$defs (the content kinds share the button's face); the node envelope is urn:synapse-hud:node (data/schemas). Nothing
is ever fetched from outside.

Kinds is built from a set of kind records and answers errors() for one record, placement_errors() for where it sits
(ARC-0005: its kind must list the parent's kind in sits_under, the parent's kind must list its kind in holds, and a
node with no parent must be of a top_level kind; * is any) and check_all() for a whole store, loops included. Errors
are 'path: message' strings.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from jsonschema import Draft202012Validator, validators
from jsonschema.exceptions import ValidationError, best_match
from jsonschema_specifications import REGISTRY as SPECIFICATIONS  # The meta-schemas jsonschema itself resolves.
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

def _multiple_of(validator, step, instance, schema):
    """multipleOf read as a step in decimals: jsonschema divides in binary floating point, so 1.15 and 0.7 fail a step
    of 0.05 (the voice's speed and pauses, REQ-0044); a quotient within a millionth of a whole number passes."""
    if not validator.is_type(instance, "number") or isinstance(instance, bool):
        return
    if isinstance(step, float) or isinstance(instance, float):
        quotient = instance / step
        if abs(quotient - round(quotient)) > 1e-6:
            yield ValidationError(f"{instance!r} is not a multiple of {step}")
    elif instance % step:
        yield ValidationError(f"{instance!r} is not a multiple of {step}")


Validator = validators.extend(Draft202012Validator, {"multipleOf": _multiple_of})

ROOT = Path(__file__).resolve().parents[2]
ENVELOPE_PATH = ROOT / "data" / "schemas" / "node.v1.schema.json"
ENVELOPE_ID = "urn:synapse-hud:node"
KIND_PREFIX = "kind."
KIND_ID = re.compile(r"^kind\.[a-z][a-z0-9_]{0,63}$")
ANY = "*"
KIND_URN = "urn:synapse-hud:kind:"


def kind_urn(name):
    return f"urn:synapse-hud:kind:{name}"


def kind_name(kind_id):
    return kind_id[len(KIND_PREFIX):]


def load_envelope(path=ENVELOPE_PATH):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _path(error, prefix=""):
    tail = "/".join(map(str, error.absolute_path))
    return (prefix + tail).rstrip("/") or "(root)"


def rule(error):
    """What error breaks, from the schema alone: its rule and the rule's value, never the value checked (REQ-0052)."""
    return f"does not meet the rule {error.validator} {json.dumps(error.validator_value, default=str)[:200]}"


def _errors(validator, doc, prefix="", quote=True):
    try:
        found = sorted(validator.iter_errors(doc), key=lambda e: list(map(str, e.absolute_path)))
    except Exception as exc:  # An unresolvable $ref (a kind that refers to one not in the store) is a record error.
        return [f"{prefix.rstrip('/') or '(root)'}: {exc if quote else 'a schema it uses could not be resolved'}"]
    out = []
    for e in found:
        chosen = best_match(e.context) if e.context else e
        out.append(f"{_path(chosen, prefix)}: {chosen.message if quote else rule(chosen)}")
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
        for name, rec in sorted(self.by_name.items()):  # A kind whose schema uses another kind's needs that kind.
            for ref in sorted(_kind_refs((rec.get("fields") or {}).get("schema"))):
                if ref not in self.by_name:
                    self.problems.append(f"{rec['id']}: fields/schema: refers to kind {ref!r}, which is not there")
        self.registry = Registry().with_resources(resources)
        self.settings = {key: name for key, (name, _) in catalogue.items()}  # setting -> kind that declares it
        self._settings = self._validator({"type": "object", "additionalProperties": False,
                                          "properties": {k: d for k, (_, d) in catalogue.items()}})
        self._envelope = self._validator({"$ref": ENVELOPE_ID})
        self._fields = {}

    def _validator(self, schema):
        return Validator({"$schema": "https://json-schema.org/draft/2020-12/schema", **schema}, registry=self.registry)

    def fields_validator(self, name):
        if name not in self._fields:
            self._fields[name] = self._validator({"$ref": kind_urn(name)})
        return self._fields[name]

    def errors(self, rec, quote=True):
        """Everything wrong with one record against these kinds; [] when it may be written. revision is the store's.
        quote=False names each field and the rule it breaks without quoting the value (for answers to a client)."""
        rec = {k: v for k, v in rec.items() if k != "revision"}
        out = _errors(self._envelope, rec, quote=quote)
        if out:
            return out
        name = rec["kind"]
        if name not in self.by_name:
            return [f"kind: unknown kind {name!r}"]
        out += _errors(self.fields_validator(name), rec["fields"], "fields/", quote)
        out += _errors(self._settings, rec["settings"], "settings/", quote)
        if rec["permissions"]:
            if "permission" not in self.by_name:
                out.append("permissions: there is no permission kind")
            else:
                for i, perm in enumerate(rec["permissions"]):
                    out += _errors(self.fields_validator("permission"), perm, f"permissions/{i}/", quote)
        if name == "kind":
            out += self._kind_errors(rec)
        elif rec["id"].startswith(KIND_PREFIX):
            out.append(f"id: ids starting {KIND_PREFIX!r} are kept for kind records")
        return out

    def settings_errors(self, settings, prefix="settings/"):
        """What is wrong with a settings object against every declared setting (as a node's settings are checked):
        a layout's place for a dock (layouts.py)."""
        return _errors(self._settings, settings, prefix, quote=False)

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
        resolver = self.registry.combine(SPECIFICATIONS).resolver(base_uri=kind_urn(kind_name(rec["id"])))
        for ref in sorted(set(_refs(fields.get("schema")))):  # A kind another kind's schema uses cannot go.
            try:
                resolver.lookup(ref)
            except Exception:
                out.append(f"fields/schema: {ref} refers to a kind or definition that is not in the store")
        return out

    def placement_errors(self, rec, parent):
        """Whether a node of rec's kind may sit where rec puts it: under parent (a record, or None for the top)."""
        kind = self.by_name.get(rec.get("kind"))
        if kind is None:
            return []  # errors() reports the unknown kind.
        fields, name = kind["fields"], rec["kind"]
        if parent is None:
            return [] if fields.get("top_level") else [f"parent_id: a {name} cannot sit at the top; it goes under "
                                                       f"{_names(fields.get('sits_under'))}"]
        out = []
        under = fields.get("sits_under") or []
        if ANY not in under and parent["kind"] not in under:
            out.append(f"parent_id: a {name} cannot sit under {parent['id']} (a {parent['kind']}); it goes under "
                       f"{_names(under)}")
        holder = self.by_name.get(parent["kind"])
        holds = (holder["fields"].get("holds") or []) if holder else []
        if ANY not in holds and name not in holds:
            out.append(f"parent_id: {parent['id']} (a {parent['kind']}) cannot hold a {name}; it holds "
                       f"{_names(holds)}")
        return out

    def check_all(self, records):
        """Every error in a whole set of records: the kind set's own problems, each record, missing parents,
        placement and loops."""
        by_id = {r.get("id"): r for r in records}
        out = list(self.problems)
        for rec in records:
            out += [f"{rec.get('id')}: {e}" for e in self.errors(rec)]
            parent_id = rec.get("parent_id")
            if parent_id is not None and parent_id not in by_id:
                out.append(f"{rec.get('id')}: parent_id: no node {parent_id!r}")
                continue
            out += [f"{rec.get('id')}: {e}" for e in self.placement_errors(rec, by_id.get(parent_id))]
            seen, up = {rec.get("id")}, parent_id
            while up is not None and up in by_id:
                if up in seen:
                    out.append(f"{rec.get('id')}: parent_id: {up} is inside itself")
                    break
                seen.add(up)
                up = by_id[up].get("parent_id")
        return out


def _kind_refs(value):
    """The kind names a schema's $refs point at (urn:synapse-hud:kind:<name>)."""
    if isinstance(value, dict):
        ref = value.get("$ref")
        found = {ref[len(KIND_URN):].split("#", 1)[0]} if isinstance(ref, str) and ref.startswith(KIND_URN) else set()
        return found.union(*(_kind_refs(v) for v in value.values()))
    if isinstance(value, list):
        return set().union(*(_kind_refs(v) for v in value))
    return set()


def _refs(schema):
    """Every $ref in a schema."""
    if isinstance(schema, dict):
        for key, value in schema.items():
            if key == "$ref" and isinstance(value, str):
                yield value
            else:
                yield from _refs(value)
    elif isinstance(schema, list):
        for value in schema:
            yield from _refs(value)


def _names(kinds):
    kinds = list(kinds or [])
    if not kinds:
        return "nothing"
    if ANY in kinds:
        return "anything"
    return kinds[0] if len(kinds) == 1 else ", ".join(kinds[:-1]) + " or " + kinds[-1]
