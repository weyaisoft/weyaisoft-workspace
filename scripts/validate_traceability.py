#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Validate PRD records and tracked-file coverage; see PRD/README.md for usage.

Read-only. Requires scripts/requirements.txt. --base compares against a Git
commit; --impact prints affected items/files without attesting that links are
current. No commands from planning records are executed.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

import yaml
from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError

from record_io import load_json, resolve_record


class TraceError(ValueError):
    """A traceability invariant failed."""


class UniqueLoader(yaml.SafeLoader):
    """Reject duplicate keys instead of silently discarding their first value."""


def unique_mapping(loader, node, deep=False):
    result = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        try:
            if key in result:
                raise TraceError(f"Duplicate YAML key: {key!r}")
            result[key] = loader.construct_object(value_node, deep=deep)
        except TypeError as exc:
            raise TraceError("YAML mapping keys must be scalar") from exc
    return result


UniqueLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, unique_mapping)

DOCUMENTS = {
    "PRD/brainstorm.yaml": ("brainstorm", {"BRN"}),
    "PRD/prd.yaml": ("product_requirements", {"REQ"}),
    "PRD/architecture.yaml": ("architecture", {"ARC"}),
    "PRD/implementation.yaml": ("implementation_plan", {"IMP", "TST"}),
}
TRACKING_RECORDS = ("memory.yaml", "decisions.yaml", "patterns.yaml", "changelog.yaml")
ID = re.compile(r"(?:BRN|REQ|ARC|IMP|TST|DOC)-[0-9]{4,}")
ANNOTATION = re.compile(r"^\s*(?:#|//|<!--|/\*|\*|;)\s*trace:\s*(.*?)\s*(?:-->|\*/)?\s*$", re.M)
RECORD_NAMES = {"brainstorm", "prd", "architecture", "implementation", "traceability", "adoption"}
MOCKUP = re.compile(r"PRD/mockups/(REQ-[0-9]{4,})\.html")
INLINE_SUFFIXES = {".py", ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs", ".css", ".scss", ".html", ".md", ".yaml", ".yml", ".toml", ".sh", ".ps1", ".rs", ".go", ".java", ".c", ".h", ".cpp", ".cs", ".sql"}
RELATIONS = {
    "derives_from": {"BRN": {"BRN"}, "REQ": {"BRN", "REQ"}},
    "implements": {"ARC": {"REQ"}, "IMP": {"REQ", "ARC"}},
    "verifies": {"TST": {"REQ"}},
    "depends_on": {"BRN": {"BRN"}, "REQ": {"REQ"}, "ARC": {"ARC"}, "IMP": {"IMP"}, "TST": {"IMP", "TST"}},
    "supersedes": {p: {p} for p in ("BRN", "REQ", "ARC", "IMP", "TST")},
}


def require(condition, message):
    if not condition:
        raise TraceError(message)


HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, creationflags=HIDDEN)
    if result.returncode:
        raise TraceError(f"Git {' '.join(args[:2])} failed: {result.stderr.decode('utf-8', errors='replace').strip()}")
    return result.stdout.decode("utf-8")


def load_yaml(text, label):
    if str(label).endswith('.json'):
        try:
            return load_json(text)
        except ValueError as exc:
            raise TraceError(f'{label}: invalid JSON: {exc}') from exc
    try:
        return yaml.load(text, Loader=UniqueLoader)
    except yaml.YAMLError as exc:
        raise TraceError(f"{label}: invalid YAML: {exc}") from exc


def read_yaml(path):
    path = resolve_record(path)
    return load_yaml(path.read_text(encoding="utf-8"), str(path))


def schema_check(root, schema_name, data, label):
    schema = json.loads((root / "templates/schemas" / schema_name).read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    error = next(Draft202012Validator(schema).iter_errors(data), None)
    if error:
        location = ".".join(map(str, error.absolute_path)) or "<root>"
        raise TraceError(f"{label}:{location}: {error.message}")


def safe_path(root, value, directory=False):
    path = PurePosixPath(value)
    require(value and "\\" not in value and not path.is_absolute() and ".." not in path.parts and ":" not in value,
            f"Unsafe repository path: {value}")
    require(str(path) == value and value != ".", f"Noncanonical repository path: {value}")
    actual = root / value
    require(actual.resolve().is_relative_to(root.resolve()), f"Path escapes repository: {value}")
    require(not actual.is_symlink(), f"Symlink is not an inspectable artifact: {value}")
    if directory:
        require(actual.is_dir(), f"Missing vendored directory: {value}")
    else:
        require(actual.is_file(), f"Missing artifact: {value}")
    return actual


def prefix(identity):
    return identity.split("-", 1)[0]


def artifact_hash(path):
    data = path.read_bytes()
    try:
        data = data.decode("utf-8").replace("\r\n", "\n").encode("utf-8")
    except UnicodeDecodeError:
        pass
    return hashlib.sha256(data).hexdigest()


def repository_files(root):
    # Include new, nonignored files before staging; Git internals and temp stay out.
    inventory = set(git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z").split("\0")) - {""}
    return {path for path in inventory if (root / path).exists() or (root / path).is_symlink()}


def vendored_files(root, entry, inventory):
    """The tracked files under a vendored entry's directory, in path order."""
    safe_path(root, entry["path"], directory=True)
    members = sorted(path for path in inventory if path.startswith(entry["path"] + "/"))
    require(members, f"{entry['path']}: vendored directory has no tracked files")
    return members


def entry_hash(root, entry, inventory):
    if entry["mode"] != "vendored":
        return artifact_hash(safe_path(root, entry["path"]))
    # One digest over every file's path and content, so an edit, addition, removal or rename anywhere changes it.
    digest = hashlib.sha256()
    for path in vendored_files(root, entry, inventory):
        digest.update(f"{path}\0{artifact_hash(safe_path(root, path))}\0".encode("utf-8"))
    return digest.hexdigest()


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
        raise TraceError(f"{owner}: stale review of {link['id']} (reviewed {link['reviewed_revision']}, current {target['revision']}); affected items: {impact}")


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


def validate_rules(items):
    """Every accepted standing rule reaches every active delivery task through its origins."""
    rules = sorted(identity for identity, item in items.items()
                   if item["kind"] == "standing_rule" and item["status"] == "accepted")
    for identity, item in items.items():
        if prefix(identity) == "IMP" and item["status"] != "retired" and item["kind"] != "method":
            missing = [rule for rule in rules if rule not in item["origin_ids"]]
            require(not missing, f"{identity}: does not derive from standing rule(s) {missing}; "
                                 "link one of its requirements to them with derives_from")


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


def validate_files(root, manifest, records, items, graph, strict):
    files = manifest["files"]
    paths = [entry["path"] for entry in files]
    require(len(paths) == len(set(paths)), "Duplicate artifact path")
    inventory = repository_files(root)
    # A vendored entry covers every tracked file under its directory; nothing inside it is mapped separately.
    vendored = sorted(entry["path"] for entry in files if entry["mode"] == "vendored")
    for path in paths:
        for directory in vendored:
            if path.startswith(directory + "/"):
                require(path not in vendored, f"{path}: vendored directory is nested inside vendored directory {directory}")
                raise TraceError(f"{path}: covered by vendored directory {directory}; remove its own mapping")
    covered = {path for path in inventory if any(path.startswith(directory + "/") for directory in vendored)}
    expected = inventory - covered
    mapped = set(paths) - set(vendored)
    require(mapped == expected, f"Artifact coverage mismatch; unmapped: {sorted(expected - mapped)}; obsolete: {sorted(mapped - expected)}")
    for entry in files:
        path = entry["path"]
        if entry["mode"] == "vendored":
            vendored_files(root, entry, inventory)
            for label, source in (("licence file", entry["licence"]), ("lock file", entry["provenance"].get("lock_file"))):
                if source is not None:
                    require(source in inventory, f"{path}: {label} {source} is not a tracked file")
                    safe_path(root, source)
        else:
            require("provenance" not in entry and "licence" not in entry, f"{path}: only vendored entries take provenance and licence")
            actual = safe_path(root, path)
        if path == resolve_record(root / 'PRD/traceability.yaml').relative_to(root).as_posix():
            require(entry["reviewed_sha256"] is None, "The artifact map must not hash itself")
        elif strict:
            require(entry["reviewed_sha256"] == entry_hash(root, entry, inventory), f"{path}: content changed since its recorded review; review its trace links and refresh its hash")
        refs = entry["references"]
        ids = [ref["id"] for ref in refs]
        require(len(ids) == len(set(ids)), f"{path}: duplicate reference")
        for ref in refs:
            require(ref["id"] in records, f"{path}: unknown ID {ref['id']}")
            require(records[ref["id"]]["status"] != "retired", f"{path}: reference to retired ID {ref['id']}")
            review_link(ref, records, path, graph, strict)
        require(any(prefix(identity) == "BRN" for identity in ids), f"{path}: missing brainstorm origin")
        require(any(prefix(identity) == "REQ" for identity in ids), f"{path}: missing requirement reference")
        required_kind = {"implementation": "IMP", "test": "TST"}.get(entry["role"])
        if required_kind:
            require(any(prefix(identity) == required_kind for identity in ids), f"{path}: {entry['role']} artifact needs a {required_kind} reference")
        for identity in ids:
            if identity in items:
                require(set(items[identity]["origin_ids"]) <= set(ids), f"{path}: missing origin annotation for {identity}")
                relation = {"IMP": "implements", "TST": "verifies"}.get(prefix(identity))
                if relation:
                    for link in items[identity]["links"]:
                        if link["relation"] == relation and prefix(link["id"]) == "REQ":
                            require(link["id"] in ids, f"{path}: missing requirement reference {link['id']} for {identity}")
        if entry["mode"] == "inline":
            text = actual.read_text(encoding="utf-8")
            annotations = set()
            for payload in ANNOTATION.findall(text):
                tokens = payload.split()
                require(tokens and all(ID.fullmatch(token) for token in tokens), f"{path}: malformed trace annotation")
                annotations.update(tokens)
            require(annotations == set(ids), f"{path}: inline IDs differ from artifact mapping")
        elif entry["mode"] == "manifest":
            require(actual.suffix not in INLINE_SUFFIXES and actual.name not in {".gitignore", "Dockerfile"}, f"{path}: comment-capable files require inline annotations")
        if entry["mode"] == "generated":
            require(entry.get("generated_from"), f"{path}: generated artifact needs source paths")
            for source in entry["generated_from"]:
                require(source in paths and source != path, f"{path}: invalid generated source {source}")
                safe_path(root, source)
    generated = {entry["path"]: entry.get("generated_from", []) for entry in files}
    visited, pending = set(), set()

    def visit(path):
        require(path not in pending, f"Generated artifact cycle involving {path}")
        if path in visited:
            return
        pending.add(path)
        for source in generated[path]:
            visit(source)
        pending.remove(path)
        visited.add(path)

    for path in generated:
        visit(path)
    return files


def validate_completion(items, files):
    mapped_paths = {entry["path"] for entry in files}
    for identity, item in items.items():
        for evidence in item["evidence"]:
            require(evidence["path"] in mapped_paths, f"{identity}: evidence must be a mapped durable artifact: {evidence['path']}")

    def linked(child, parent, relation):
        return any(link["id"] == parent and link["relation"] == relation for link in child["links"])

    for identity, item in items.items():
        if prefix(identity) != "REQ" or item["status"] not in {"implemented", "verified"}:
            continue
        architectures = [node for node in items.values() if prefix(node["id"]) == "ARC" and node["status"] != "retired" and linked(node, identity, "implements")]
        implementations = [node for node in items.values() if prefix(node["id"]) == "IMP" and node["status"] in {"implemented", "verified"} and linked(node, identity, "implements")]
        require(architectures and implementations, f"{identity}: implemented requirement needs architecture and completed implementation")
        for implementation in implementations:
            require(any(entry["role"] == "implementation" and implementation["id"] in {ref["id"] for ref in entry["references"]} for entry in files), f"{identity}: implementation has no mapped artifact")
        if item["status"] == "verified":
            tests = [node for node in items.values() if prefix(node["id"]) == "TST" and node["status"] == "verified" and linked(node, identity, "verifies")]
            require(tests, f"{identity}: verified requirement needs a verified acceptance test")
            for test in tests:
                require(any(entry["role"] == "test" and test["id"] in {ref["id"] for ref in entry["references"]} for entry in files), f"{identity}: acceptance test has no mapped test artifact")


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
        old = load_yaml(git(root, "show", f"{commit}:{path}"), f"{commit}:{path}")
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


def validate(root, base=None, impact=None):
    root = Path(root).resolve()
    documents, items, records = read_records(root)
    manifest_path = resolve_record(root / 'PRD/traceability.yaml')
    manifest = read_yaml(manifest_path)
    schema_check(root, "traceability.schema.json", manifest, "PRD/traceability.yaml")
    # Root tracking records are hashed like any artifact; parse them too so invalid YAML cannot be committed.
    for path in TRACKING_RECORDS:
        if resolve_record(root / path).is_file():
            read_yaml(root / path)
    if (root / 'templates/schemas/memory.schema.json').is_file():
        from validate_records import validate as validate_tracking
        validate_tracking(root)
    graph = graph_for(items)
    validate_items(root, items, graph, strict=impact is None)
    files = validate_files(root, manifest, records, items, graph, strict=impact is None)
    validate_places(root, items, repository_files(root))
    if impact:
        require(impact in items, f"Unknown impact ID: {impact}")
        affected_ids = affected(impact, graph)
        affected_files = sorted(entry["path"] for entry in files if {ref["id"] for ref in entry["references"]} & set(affected_ids))
        inventory = repository_files(root)
        unreviewed = sorted(entry["path"] for entry in files if entry["path"] != manifest_path.relative_to(root).as_posix() and entry["reviewed_sha256"] != entry_hash(root, entry, inventory))
        return {"mode": "impact_only", "items": affected_ids, "files": affected_files, "unreviewed_files": unreviewed}
    validate_completion(items, files)
    validate_rules(items)
    if base:
        validate_history(root, base, documents, items)
    return {"mode": "validation", "items": len(items), "files": len(files), "history_base": base}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--base", help="Git baseline for revision and ID-retention checks; required in CI")
    parser.add_argument("--impact", help="Show downstream items/files; stale reviews are allowed in this analysis mode")
    args = parser.parse_args()
    try:
        result = validate(args.root, args.base, args.impact)
    except (TraceError, OSError, ValueError, RecursionError, SchemaError) as exc:
        print(f"Traceability failed: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    if not args.base and not args.impact:
        print("History comparison not run; use --base before publishing.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
