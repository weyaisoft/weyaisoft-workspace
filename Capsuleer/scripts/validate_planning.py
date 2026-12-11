#!/usr/bin/env python3
"""Validate the PRD planning records (brainstorm, prd, architecture, implementation); see PRD/README.md.

Read-only. Requires scripts/requirements.txt. --base compares against a Git
commit; --impact lists the items that depend on one item, allowing stale upstream
reviews. No commands from planning records are executed.
"""
from __future__ import annotations

import argparse
import copy
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

import yaml
from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError

from record_io import load_json, resolve_record


class RecordError(ValueError):
    """A record invariant failed."""

class UniqueLoader(yaml.SafeLoader):
    """Reject duplicate keys instead of silently discarding their first value."""

def unique_mapping(loader, node, deep=False):
    result = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        try:
            if key in result:
                raise RecordError(f"Duplicate YAML key: {key!r}")
            result[key] = loader.construct_object(value_node, deep=deep)
        except TypeError as exc:
            raise RecordError("YAML mapping keys must be scalar") from exc
    return result


UniqueLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, unique_mapping)

DOCUMENTS = {
    "PRD/brainstorm.yaml": ("brainstorm", {"BRN"}),
    "PRD/prd.yaml": ("product_requirements", {"REQ"}),
    "PRD/architecture.yaml": ("architecture", {"ARC"}),
    "PRD/implementation.yaml": ("implementation_plan", {"IMP", "TST"}),
}
# "traceability" is the retired trace record; older projects may still hold it, unused.
RECORD_NAMES = {"brainstorm", "prd", "architecture", "implementation", "traceability", "adoption"}
MOCKUP = re.compile(r"PRD/mockups/(REQ-[0-9]{4,})\.html")
RELATIONS = {
    "derives_from": {"BRN": {"BRN"}, "REQ": {"BRN", "REQ"}},
    "implements": {"ARC": {"REQ"}, "IMP": {"REQ", "ARC"}},
    "verifies": {"TST": {"REQ"}},
    "depends_on": {"BRN": {"BRN"}, "REQ": {"REQ"}, "ARC": {"ARC"}, "IMP": {"IMP"}, "TST": {"IMP", "TST"}},
    "supersedes": {p: {p} for p in ("BRN", "REQ", "ARC", "IMP", "TST")},
}


def require(condition, message):
    if not condition:
        raise RecordError(message)


HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, creationflags=HIDDEN)
    if result.returncode:
        raise RecordError(f"Git {' '.join(args[:2])} failed: {result.stderr.decode('utf-8', errors='replace').strip()}")
    return result.stdout.decode("utf-8")


def load_yaml(text, label):
    if str(label).endswith('.json'):
        try:
            return load_json(text)
        except ValueError as exc:
            raise RecordError(f'{label}: invalid JSON: {exc}') from exc
    try:
        return yaml.load(text, Loader=UniqueLoader)
    except yaml.YAMLError as exc:
        raise RecordError(f"{label}: invalid YAML: {exc}") from exc


# Records about to be written, by resolved path: scripts/records.py validates a change here before it writes it.
PENDING = {}


def read_yaml(path):
    path = resolve_record(path)
    if path.resolve() in PENDING:
        return copy.deepcopy(PENDING[path.resolve()])
    return load_yaml(path.read_text(encoding="utf-8"), str(path))


def schema_check(root, schema_name, data, label):
    schema = json.loads((root / "templates/schemas" / schema_name).read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    error = next(Draft202012Validator(schema).iter_errors(data), None)
    if error:
        location = ".".join(map(str, error.absolute_path)) or "<root>"
        raise RecordError(f"{label}:{location}: {error.message}")


def safe_path(root, value):
    path = PurePosixPath(value)
    require(value and "\\" not in value and not path.is_absolute() and ".." not in path.parts and ":" not in value,
            f"Unsafe repository path: {value}")
    require(str(path) == value and value != ".", f"Noncanonical repository path: {value}")
    actual = root / value
    require(actual.resolve().is_relative_to(root.resolve()), f"Path escapes repository: {value}")
    require(not actual.is_symlink(), f"Symlink is not an inspectable artifact: {value}")
    require(actual.is_file(), f"Missing file: {value}")
    return actual


def prefix(identity):
    return identity.split("-", 1)[0]


def repository_files(root):
    # Include new, nonignored files before staging; Git internals and temp stay out.
    inventory = set(git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z").split("\0")) - {""}
    return {path for path in inventory if (root / path).exists() or (root / path).is_symlink()}


def read_records(root):
    documents, items, records = {}, {}, {}
    for path, (kind, prefixes) in DOCUMENTS.items():
        path = resolve_record(root / path).relative_to(root).as_posix()
        document = read_yaml(root / path)
        schema_check(root, "planning.schema.json", document, path)
        require(document["document"] == kind, f"{path}: wrong document type")
        require(document["id"] not in records, f"Duplicate ID: {document['id']}")
        records[document["id"]] = document
        documents[path] = document
        for item in document["items"]:
            identity = item["id"]
            require(prefix(identity) in prefixes, f"{path}: misplaced item {identity}")
            require(identity not in records, f"Duplicate ID: {identity}")
            records[identity] = items[identity] = item
            revisions = [entry["revision"] for entry in item["history"]]
            require(revisions == list(range(1, item["revision"] + 1)), f"{identity}: history must cover revisions 1 through {item['revision']}")
    return documents, items, records


def graph_for(items):
    graph = {identity: [] for identity in items}
    for identity, item in items.items():
        seen = set()
        for link in item["links"]:
            target = link["id"]
            require(target in items, f"{identity}: unknown linked item {target}")
            require((target, link["relation"]) not in seen, f"{identity}: duplicate link to {target}")
            seen.add((target, link["relation"]))
            require(prefix(target) in RELATIONS[link["relation"]].get(prefix(identity), set()), f"{identity}: invalid {link['relation']} link to {target}")
            if link["relation"] != "supersedes":
                graph[identity].append(target)
            else:
                require(items[target]["status"] == "retired", f"{identity}: superseded item {target} must be retired")
            require(identity != target, f"{identity}: self-link is not allowed")
    visiting, visited = set(), set()

    def visit(identity):
        require(identity not in visiting, f"Dependency cycle involving {identity}")
        if identity in visited:
            return
        visiting.add(identity)
        for target in graph[identity]:
            visit(target)
        visiting.remove(identity)
        visited.add(identity)

    for identity in graph:
        visit(identity)
    return graph


def ancestors(identity, graph):
    result, pending = set(), list(graph[identity])
    while pending:
        target = pending.pop()
        if target not in result:
            result.add(target)
            pending.extend(graph[target])
    return result


def affected(identity, graph):
    result = {identity}
    while True:
        added = {node for node, parents in graph.items() if set(parents) & result} - result
        if not added:
            return sorted(result)
        result.update(added)


def review_link(link, records, owner, graph, strict):
    target = records[link["id"]]
    require(link["reviewed_revision"] <= target["revision"], f"{owner}: review refers to a future revision of {link['id']}")
    if strict and link["reviewed_revision"] != target["revision"]:
        impact = ", ".join(affected(link["id"], graph))
        raise RecordError(f"{owner}: stale review of {link['id']} (reviewed {link['reviewed_revision']}, current {target['revision']}); affected items: {impact}")


def validate_items(root, items, graph, strict):
    for identity, item in items.items():
        roots = set(item["origin_ids"])
        for origin in roots:
            require(origin in items and prefix(origin) == "BRN", f"{identity}: unknown brainstorm origin {origin}")
        lineage = ancestors(identity, graph)
        actual_roots = {node for node in lineage | {identity} if prefix(node) == "BRN"}
        require(roots == actual_roots, f"{identity}: origin_ids must match reachable brainstorm items {sorted(actual_roots)}")
        live = item["status"] != "retired"
        for link in item["links"]:
            if live:
                if link["relation"] != "supersedes":
                    require(items[link["id"]]["status"] != "retired", f"{identity}: active dependency {link['id']} is retired")
            review_link(link, items, identity, graph, strict and live)
        kinds = {(link["relation"], prefix(link["id"])) for link in item["links"]}
        if live:
            needed = {"ARC": {("implements", "REQ")}, "IMP": {("implements", "REQ"), ("implements", "ARC")}, "TST": {("verifies", "REQ")}}.get(prefix(identity), set())
            require(needed <= kinds, f"{identity}: missing required upstream links {sorted(needed - kinds)}")
            if prefix(identity) == "REQ":
                require(any(relation == "derives_from" for relation, _ in kinds), f"{identity}: requirement needs a derives_from link")
            if prefix(identity) == "IMP":
                requirements = {link["id"] for link in item["links"] if link["relation"] == "implements" and prefix(link["id"]) == "REQ"}
                architectures = {link["id"] for link in item["links"] if link["relation"] == "implements" and prefix(link["id"]) == "ARC"}
                for requirement in requirements:
                    require(any(requirement in ancestors(component, graph) for component in architectures), f"{identity}: linked architecture does not support requirement {requirement}")
        if item["status"] == "verified":
            require(bool(item["evidence"]), f"{identity}: verified item needs evidence")
        for evidence in item["evidence"]:
            safe_path(root, evidence["path"])


def validate_places(root, items, inventory):
    """Each PRD file has one place: a record, the README, or a requirement's mockup."""
    adoption_path = resolve_record(root / "PRD/adoption.yaml")
    legacy = set(read_yaml(adoption_path).get("legacy_files", [])) if adoption_path.is_file() else set()
    for path in sorted(legacy):
        require(path in inventory, f"PRD/adoption: legacy file {path} no longer exists; remove it from legacy_files")
    mocked = {}
    for identity, item in items.items():
        if "mockup" not in item:
            continue
        mockup = item["mockup"]
        require(mockup["path"] == f"PRD/mockups/{identity}.html", f"{identity}: mockup must be PRD/mockups/{identity}.html")
        safe_path(root, mockup["path"])
        mocked[mockup["path"]] = identity
        if item["status"] != "draft" and item["status"] != "retired":
            require(mockup["approval"]["state"] == "approved", f"{identity}: an {item['status']} requirement needs its mockup approved")
    for path in sorted(inventory):
        if not path.startswith("PRD/") or path in legacy:
            continue
        name = PurePosixPath(path)
        if len(name.parts) == 2 and (name.name == "README.md" or (name.stem in RECORD_NAMES and name.suffix in {".yaml", ".json"})):
            continue
        match = MOCKUP.fullmatch(path)
        require(match is not None, f"{path}: PRD holds only the records, README.md and PRD/mockups/REQ-NNNN.html; "
                                   "move it to its place (evidence/ for evidence, a record for facts)")
        require(path in mocked, f"{path}: no requirement names this mockup; set {match.group(1)}.mockup")


def validate_completion(items, inventory):
    for identity, item in items.items():
        for evidence in item["evidence"]:
            require(evidence["path"] in inventory, f"{identity}: evidence must be a file kept in Git: {evidence['path']}")

    def linked(child, parent, relation):
        return any(link["id"] == parent and link["relation"] == relation for link in child["links"])

    for identity, item in items.items():
        if prefix(identity) != "REQ" or item["status"] not in {"implemented", "verified"}:
            continue
        architectures = [node for node in items.values() if prefix(node["id"]) == "ARC" and node["status"] != "retired" and linked(node, identity, "implements")]
        implementations = [node for node in items.values() if prefix(node["id"]) == "IMP" and node["status"] in {"implemented", "verified"} and linked(node, identity, "implements")]
        require(architectures and implementations, f"{identity}: implemented requirement needs architecture and completed implementation")
        if item["status"] == "verified":
            tests = [node for node in items.values() if prefix(node["id"]) == "TST" and node["status"] == "verified" and linked(node, identity, "verifies")]
            require(tests, f"{identity}: verified requirement needs a verified acceptance test")


def semantic_item(item):
    result = copy.deepcopy(item)
    result.pop("revision")
    result.pop("history")
    # Acknowledging an upstream review does not itself change this item's contract.
    for link in result["links"]:
        link.pop("reviewed_revision")
        link.pop("review_note")
    return result


def validate_history(root, base, documents, items):
    commit = git(root, "rev-parse", "--verify", f"{base}^{{commit}}").strip()
    for path, current in documents.items():
        existing = set(git(root, "ls-tree", "-r", "--name-only", commit).splitlines())
        if path not in existing:
            continue  # First adoption introduces this document; no prior identity exists.
        # ./ reads from this folder, which is the repository's root or a project folder inside a larger repository.
        old = load_yaml(git(root, "show", f"{commit}:./{path}"), f"{commit}:{path}")
        if not isinstance(old, dict) or "schema_version" not in old:
            continue  # One-time migration from the original empty starters.
        require(current["id"] == old["id"], f"{path}: document ID changed")
        require(current["revision"] >= old["revision"], f"{path}: revision decreased")
        before, after = copy.deepcopy(old), copy.deepcopy(current)
        before.pop("revision")
        after.pop("revision")
        require(before == after or current["revision"] > old["revision"], f"{path}: document changed without a revision bump")
        for previous in old["items"]:
            identity = previous["id"]
            require(identity in items, f"{identity}: ID removed; retain a retired record")
            current_item = items[identity]
            require(current_item["revision"] >= previous["revision"], f"{identity}: revision decreased")
            require(current_item["history"][:len(previous["history"])] == previous["history"], f"{identity}: revision history was rewritten")
            require(semantic_item(previous) == semantic_item(current_item) or current_item["revision"] > previous["revision"], f"{identity}: content changed without a revision bump")
            require(previous["status"] != "retired" or current_item["status"] == "retired", f"{identity}: retired IDs cannot be reused")


def validate(root, base=None, impact=None, strict=None):
    """Check the planning records. Stale upstream reviews fail unless `strict` is False (the default
    when `impact` is given)."""
    root = Path(root).resolve()
    strict = impact is None if strict is None else strict
    documents, items, records = read_records(root)
    graph = graph_for(items)
    validate_items(root, items, graph, strict)
    inventory = repository_files(root)
    validate_places(root, items, inventory)
    if impact:
        require(impact in items, f"Unknown impact ID: {impact}")
        return {"mode": "impact_only", "items": affected(impact, graph)}
    validate_completion(items, inventory)
    if base:
        validate_history(root, base, documents, items)
    return {"mode": "validation", "items": len(items), "history_base": base}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--base", help="Git commit to compare against for revision and ID-retention checks")
    parser.add_argument("--impact", help="List the items that depend on this ID; stale reviews are allowed in this mode")
    args = parser.parse_args()
    try:
        result = validate(args.root, args.base, args.impact)
    except (RecordError, OSError, ValueError, RecursionError, SchemaError) as exc:
        print(f"Planning records failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
