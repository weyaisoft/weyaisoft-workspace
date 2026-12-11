#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Record file hashes AFTER reviewing trace links; never update revision reviews.

Usage: python scripts/update_trace_hashes.py [--root PATH]
Requires scripts/requirements.txt. Rewrites only the stale reviewed_sha256 lines of
PRD/traceability.yaml and keeps every other byte, line endings included; this is
an explicit review-recording action, not a repair command for unknown failures.
"""
import argparse
from pathlib import Path

import yaml

from validate_traceability import entry_hash, load_yaml, read_yaml, repository_files, require, schema_check

PATH, HASH = b"- path: ", b"  reviewed_sha256: "


def set_hashes(data, digests):
    """data with each named entry's reviewed_sha256 line set in place. Entries aren't in strict path order, so each
    is found by its own `- path:` line; a stale entry without exactly one hash line is refused."""
    lines, current, found = data.splitlines(keepends=True), None, {}
    for index, line in enumerate(lines):
        body = line.rstrip(b"\r\n")
        if body.startswith(PATH):
            current = yaml.safe_load(body[len(PATH):].decode("utf-8"))
        elif body.startswith(HASH) and current in digests:
            found.setdefault(current, []).append(index)
    for path, digest in digests.items():
        indexes = found.get(path, [])
        require(len(indexes) == 1, f"{path}: expected one reviewed_sha256 line in PRD/traceability.yaml, found {len(indexes)}")
        line = lines[indexes[0]]
        ending = line[len(line.rstrip(b"\r\n")):]
        lines[indexes[0]] = HASH + (b"null" if digest is None else digest.encode("utf-8")) + ending
    return b"".join(lines)


def refresh(root):
    root = Path(root).resolve()
    manifest_path = root / "PRD/traceability.yaml"
    manifest = read_yaml(manifest_path)
    schema_check(root, "traceability.schema.json", manifest, "PRD/traceability.yaml")
    inventory = repository_files(root)
    digests = {}
    for entry in manifest["files"]:
        digest = None if entry["path"] == "PRD/traceability.yaml" else entry_hash(root, entry, inventory)
        if entry["reviewed_sha256"] != digest:
            digests[entry["path"]] = digest
    if digests:
        data = set_hashes(manifest_path.read_bytes(), digests)
        # Fail closed: the rewritten manifest must read back as the old one with only these hashes changed.
        for entry in manifest["files"]:
            entry["reviewed_sha256"] = digests.get(entry["path"], entry["reviewed_sha256"])
        require(load_yaml(data.decode("utf-8"), "PRD/traceability.yaml") == manifest,
                "PRD/traceability.yaml: the in-place hash update changed more than the stale hashes")
        manifest_path.write_bytes(data)
    return list(digests)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    for path in refresh(args.root):
        print(f"Recorded reviewed content: {path}")
