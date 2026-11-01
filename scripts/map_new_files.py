#!/usr/bin/env python3
# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Add PRD/traceability.yaml entries for files that have none; report stale reviews. Never edits existing entries.

Files under a directory mapped with mode `vendored` are covered by that entry and are skipped.

Usage: python scripts/map_new_files.py [--root PATH] [--role PATH=ROLE ...] [--manifest PATH=REASON ...] [--dry-run]

A new file's references are the IDs in its trace comment, each at that item's current revision. Its role defaults to
`test` under scripts/tests/ or a skill's evals/, otherwise `implementation` if it cites an IMP item, else `support`;
--role overrides that. A file that can't hold a trace comment needs --manifest with the reason and is then given the
IDs that every file must cite: pass them with --ids. New entries get reviewed_sha256 null, so run
update_trace_hashes.py after reviewing them. Stale reviews (a reference older than the item's current revision) are
only listed: advancing one means inspecting the upstream change first (PRD/README.md).

Requires scripts/requirements.txt. Inserts only new entries in PRD/traceability.yaml, preserving existing bytes
and line endings, and writes nothing with --dry-run or if the serialized result fails its read-back check.
"""
import argparse
from pathlib import Path
import subprocess
import sys

import yaml

from update_trace_hashes import PATH
from validate_traceability import ANNOTATION, ID, INLINE_SUFFIXES, load_yaml, read_records, read_yaml, require, schema_check

MAP = "PRD/traceability.yaml"
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows


def pairs(values, flag):
    result = {}
    for value in values:
        path, sep, rest = value.partition("=")
        if not sep or not rest:
            raise SystemExit(f"{flag} needs PATH=VALUE, got {value!r}")
        result[path] = rest
    return result


def repo_files(root):
    # -z: NUL-separated and unquoted, so names with spaces or non-ASCII characters come back as they are.
    listed = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=root,
                            capture_output=True, check=True, creationflags=HIDDEN).stdout.decode("utf-8").split("\0")
    return sorted({path for path in listed if path and (root / path).is_file()} | {MAP})


def trace_ids(path):
    """The IDs in the file's trace comments; None if the file isn't UTF-8 text (it needs a manifest entry)."""
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return None
    ids = []
    for match in ANNOTATION.findall(text):
        ids += [identity for identity in ID.findall(match) if identity not in ids]
    return ids


def default_role(path, ids):
    if path.startswith("scripts/tests/") or "/evals/" in path:
        return "test"
    return "implementation" if any(identity.startswith("IMP-") for identity in ids) else "support"


def plan(root, roles, manifests, manifest_ids):
    documents, items, _ = read_records(root)
    revisions = {identity: item["revision"] for identity, item in items.items()}
    revisions.update({document["id"]: document["revision"] for document in documents.values()})
    manifest = read_yaml(root / MAP)
    mapped = {entry["path"] for entry in manifest["files"]}
    # trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
    # Files under a vendored directory are covered by its entry and never get one of their own.
    vendored = tuple(entry["path"] + "/" for entry in manifest["files"] if entry["mode"] == "vendored")
    added, problems = [], []
    for path in repo_files(root):
        if path in mapped or path.startswith(vendored):
            continue
        if path in manifests:
            ids, mode, reason = manifest_ids, "manifest", manifests[path]
            if not ids:
                problems.append(f"{path}: --manifest needs --ids for its references")
                continue
        else:
            ids, mode = trace_ids(root / path), "inline"
            if ids is None:
                problems.append(f"{path}: not text; pass --manifest PATH=REASON with --ids")
                continue
            if not ids:
                hint = "" if Path(path).suffix in INLINE_SUFFIXES else " or pass --manifest PATH=REASON"
                problems.append(f"{path}: no trace comment; add one{hint}")
                continue
            reason = f"Mapped from its trace comment ({' '.join(ids)})."
        unknown = [identity for identity in ids if identity not in revisions]
        if unknown:
            problems.append(f"{path}: unknown IDs {unknown}")
            continue
        added.append({"path": path, "role": roles.get(path, default_role(path, ids)), "mode": mode, "reason": reason,
                      "references": [{"id": identity, "reviewed_revision": revisions[identity],
                                      "review_note": f"Mapped when the file was added; reviewed against revision "
                                                     f"{revisions[identity]}."} for identity in ids],
                      "reviewed_sha256": None})
    stale = [f"{entry['path']}: {ref['id']} reviewed at {ref['reviewed_revision']}, now {revisions[ref['id']]}"
             for entry in manifest["files"] for ref in entry["references"]
             if ref["id"] in revisions and ref["reviewed_revision"] < revisions[ref["id"]]]
    return manifest, added, problems, stale


def write(root, manifest, added):
    path = root / MAP
    lines = path.read_bytes().splitlines(keepends=True)
    newline = next((line[len(line.rstrip(b"\r\n")):] for line in lines if line.endswith((b"\r", b"\n"))), b"\n")
    starts = [i for i, line in enumerate(lines) if line.startswith(PATH)]
    require(len(starts) == len(manifest["files"]), f"{MAP}: could not locate every entry's path line")
    # Path scalars can span lines. Pair their text boundaries with the complete values already read by the loader.
    boundaries = [(entry["path"], i) for entry, i in zip(manifest["files"], starts)]
    end = next((i for i, line in enumerate(lines) if line.split(b"#", 1)[0].rstrip() == b"..."), len(lines))
    insertions, files = {}, list(manifest["files"])
    for entry in sorted(added, key=lambda entry: entry["path"]):
        # Compare paths in their existing order. Sorted additions sharing a boundary stay together in path order.
        at = next((i for old, i in boundaries if old > entry["path"]), end)
        text = yaml.safe_dump([entry], sort_keys=False, width=100).encode("utf-8").replace(b"\n", newline)
        insertions.setdefault(at, []).append(text)
        files.insert(next((i for i, old in enumerate(files) if old["path"] > entry["path"]), len(files)), entry)
    expected = {**manifest, "files": files}
    schema_check(root, "traceability.schema.json", expected, MAP)
    data = b"".join(b"".join(insertions.get(i, [])) + line for i, line in enumerate(lines))
    if len(lines) in insertions:
        if data and not data.endswith((b"\r", b"\n")):
            data += newline  # Separate an appended entry without changing the preceding unterminated line.
        data += b"".join(insertions[len(lines)])
    require(load_yaml(data.decode("utf-8"), MAP) == expected,
            f"{MAP}: the in-place insertion changed more than the new entries")
    path.write_bytes(data)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--role", action="append", default=[], help="PATH=ROLE for a new file")
    parser.add_argument("--manifest", action="append", default=[], help="PATH=REASON for a file without a trace comment")
    parser.add_argument("--ids", default="", help="IDs for --manifest files, space-separated")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()
    manifest, added, problems, stale = plan(root, pairs(args.role, "--role"), pairs(args.manifest, "--manifest"),
                                            args.ids.split())
    for entry in added:
        print(f"{'Would map' if args.dry_run else 'Mapped'}: {entry['path']} ({entry['role']}, "
              f"{' '.join(ref['id'] for ref in entry['references'])})")
    for line in stale:
        print(f"Stale review (inspect, then update by hand): {line}")
    for line in problems:
        print(f"Not mapped: {line}", file=sys.stderr)
    if added and not args.dry_run:
        write(root, manifest, added)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
