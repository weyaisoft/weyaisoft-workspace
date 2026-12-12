import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sieve_harness.contracts import Contracts, strict_json


CONTRACT = "urn:sieve-harness:feature-variants:1"
DEFAULT_FILE = "feature-variants.json"
RECORD_FILES = ("PRD/brainstorm.json", "PRD/prd.json", "PRD/architecture.json", "PRD/implementation.json")
VERSIONED = ("variants", "decisions", "approvals", "comparisons")
COLLECTIONS = ("features",) + VERSIONED
UNKNOWN_ACTOR = {"kind": "unknown", "id": "unattributed"}


def read_document(path):
    if not path.is_file():
        raise ValueError("Feature-variants file does not exist")
    try:
        return strict_json(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError):
        raise ValueError("Cannot read a valid feature-variants file") from None


def planning_revisions(root):
    revisions = {}
    for name in RECORD_FILES:
        document = strict_json((root / name).read_text(encoding="utf-8"))
        for item in document["items"]:
            allowed = {entry["revision"] for entry in item.get("history", [])}
            allowed.add(item["revision"])
            revisions[item["id"]] = allowed
    return revisions


def check_planning_ref(revisions, ref):
    if ref["revision"] not in revisions.get(ref["id"], ()):
        raise ValueError("Unknown planning reference")


def check_evidence(root, evidence):
    path = (root / evidence["path"]).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError("Evidence path must resolve inside the project and exist")


def validate_document(root, data):
    Contracts().validate(CONTRACT, data)
    revisions = planning_revisions(root)
    feature_ids = set()
    for feature in data["features"]:
        if feature["id"] in feature_ids:
            raise ValueError("Duplicate feature identity")
        feature_ids.add(feature["id"])
        for ref in feature["requirement_refs"]:
            check_planning_ref(revisions, ref)
    variants = {}
    for variant in data["variants"]:
        identity = (variant["id"], variant["revision"])
        if identity in variants:
            raise ValueError("Duplicate variant revision")
        variants[identity] = variant
        if variant["feature_id"] not in feature_ids:
            raise ValueError("Unknown feature reference")
        for ref in variant["source_refs"]:
            check_planning_ref(revisions, ref)
    decisions = {}
    makers = {}
    for decision in data["decisions"]:
        identity = (decision["id"], decision["revision"])
        if identity in decisions:
            raise ValueError("Duplicate decision revision")
        decisions[identity] = decision
        maker = json.dumps(decision["decided_by"], sort_keys=True)
        if decision["id"] in makers and makers[decision["id"]] != maker:
            raise ValueError("Decision revisions must keep the same decided_by")
        makers[decision["id"]] = maker
        for ref in decision["variant_refs"]:
            if (ref["id"], ref["revision"]) not in variants:
                raise ValueError("Unknown variant reference")
        for ref in decision["source_refs"]:
            check_planning_ref(revisions, ref)
        for evidence in decision["evidence_refs"]:
            check_evidence(root, evidence)
    approvals = set()
    for approval in data["approvals"]:
        identity = (approval["id"], approval["revision"])
        if identity in approvals:
            raise ValueError("Duplicate approval revision")
        approvals.add(identity)
        if (approval["decision_ref"]["id"], approval["decision_ref"]["revision"]) not in decisions:
            raise ValueError("Unknown decision reference")
        check_planning_ref(revisions, approval["source_ref"])
    comparisons = set()
    for comparison in data["comparisons"]:
        identity = (comparison["id"], comparison["revision"])
        if identity in comparisons:
            raise ValueError("Duplicate comparison revision")
        comparisons.add(identity)
        if comparison["feature_id"] not in feature_ids:
            raise ValueError("Unknown feature reference")
        arms = [(arm["variant_ref"]["id"], arm["variant_ref"]["revision"]) for arm in comparison["arms"]]
        if len({arm["label"] for arm in comparison["arms"]}) != len(arms):
            raise ValueError("Comparison arm labels must be distinct")
        if len(set(arms)) != len(arms):
            raise ValueError("Comparison arms must be distinct")
        if len(arms) < 2:
            raise ValueError("Comparison requires at least two variants")
        for ref in arms:
            if ref not in variants:
                raise ValueError("Unknown variant reference")
            if variants[ref]["feature_id"] != comparison["feature_id"]:
                raise ValueError("Comparison arms must belong to the stated feature")
        if comparison["selection_ref"] is not None:
            selection = comparison["selection_ref"]
            if (selection["id"], selection["revision"]) not in decisions:
                raise ValueError("Unknown decision reference")
            selected = decisions[(selection["id"], selection["revision"])]["variant_refs"]
            if not selected or any((ref["id"], ref["revision"]) not in arms for ref in selected):
                raise ValueError("Selection must reference compared variant revisions")
        for ref in comparison["source_refs"]:
            check_planning_ref(revisions, ref)
        for evidence in comparison["evidence_refs"]:
            check_evidence(root, evidence)
    return data


def write_document(root, path, document):
    if not path.is_relative_to(root):
        raise ValueError("Writes must remain inside the project root")
    content = json.dumps(document, indent=2) + "\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(content)
        os.replace(temporary, path)
    except OSError:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise ValueError("Cannot write the feature-variants file") from None


def append_record(root, path, collection, input_path):
    try:
        record = strict_json(Path(input_path).read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError):
        raise ValueError("Cannot read a valid append input") from None
    if not isinstance(record, dict):
        raise ValueError("Append input must be a single record object")
    if path.is_file():
        document = read_document(path)
    else:
        document = {"schema_version": 1, "recorded_by": dict(UNKNOWN_ACTOR),
                    "features": [], "variants": [], "decisions": [],
                    "approvals": [], "comparisons": []}
    existing = document.get(collection)
    if not isinstance(existing, list):
        raise ValueError("Target collection must be a list")
    record_id = record.get("id")
    revision = record.get("revision")
    if collection == "features":
        if not isinstance(record_id, str) or any(item.get("id") == record_id for item in existing):
            raise ValueError("Duplicate or invalid feature identity")
    elif not isinstance(record_id, str) or not isinstance(revision, int) or isinstance(revision, bool):
        raise ValueError("Append record requires an id and revision")
    same_id = [item for item in existing if isinstance(item, dict) and item.get("id") == record_id]
    if collection == "features":
        pass
    elif any(item.get("revision") == revision for item in same_id):
        raise ValueError("Duplicate record revision")
    elif same_id:
        if revision != max(item["revision"] for item in same_id) + 1:
            raise ValueError("Revisions must be consecutive")
        if collection == "decisions":
            makers = {json.dumps(item.get("decided_by"), sort_keys=True) for item in same_id}
            if json.dumps(record.get("decided_by"), sort_keys=True) not in makers:
                raise ValueError("Decision revisions must keep the same decided_by")
    elif revision != 1:
        raise ValueError("A new record identity requires revision 1")
    candidate = {**document, collection: existing + [record]}
    validate_document(root, candidate)
    write_document(root, path, candidate)


def show(root, path, feature):
    document = validate_document(root, read_document(path))
    if feature is None:
        result = document
    else:
        variant_ids = {variant["id"] for variant in document["variants"] if variant["feature_id"] == feature}
        decisions = [decision for decision in document["decisions"]
                     if any(ref["id"] in variant_ids for ref in decision["variant_refs"])]
        kept = {(decision["id"], decision["revision"]) for decision in decisions}
        variant_ids.update(ref["id"] for decision in decisions for ref in decision["variant_refs"])
        variants = [item for item in document["variants"] if item["id"] in variant_ids]
        feature_ids = {item["feature_id"] for item in variants} | {feature}
        result = {
            "schema_version": document["schema_version"],
            "recorded_by": document["recorded_by"],
            "features": [item for item in document["features"] if item["id"] in feature_ids],
            "variants": variants,
            "decisions": decisions,
            "approvals": [item for item in document["approvals"]
                          if (item["decision_ref"]["id"], item["decision_ref"]["revision"]) in kept],
            "comparisons": [item for item in document["comparisons"] if item["feature_id"] == feature],
        }
    print(json.dumps(result, indent=2))


def main(argv=None):
    parser = argparse.ArgumentParser(description="Validate, show and append feature-variant planning records.")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--file", default=DEFAULT_FILE)
    commands = parser.add_subparsers(dest="command", required=True)
    validate_parser = commands.add_parser("validate")
    show_parser = commands.add_parser("show")
    show_parser.add_argument("--feature")
    append_parser = commands.add_parser("append")
    append_parser.add_argument("--collection", required=True, choices=COLLECTIONS)
    append_parser.add_argument("--input", required=True)
    for command in (validate_parser, show_parser, append_parser):
        command.add_argument("--file", default=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    root = args.root.resolve()
    path = (root / args.file).resolve()
    try:
        if args.command == "validate":
            validate_document(root, read_document(path))
            print("valid")
        elif args.command == "show":
            show(root, path, args.feature)
        else:
            append_record(root, path, args.collection, Path(args.input))
    except ValueError as exc:
        parser.exit(2, f"error: {exc}\n")
    except (OSError, UnicodeError, KeyError, TypeError):
        parser.exit(2, "error: Required planning or variant records could not be read\n")


if __name__ == "__main__":
    main()
