#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Record file hashes AFTER reviewing trace links; never update revision reviews.

Usage: python scripts/update_trace_hashes.py [--root PATH]
Requires scripts/requirements.txt. Rewrites only PRD/traceability.yaml; this is
an explicit review-recording action, not a repair command for unknown failures.
"""
import argparse
from pathlib import Path

import yaml

from validate_traceability import ANNOTATION, entry_hash, read_yaml, repository_files, schema_check


def refresh(root):
    root = Path(root).resolve()
    manifest_path = root / "PRD/traceability.yaml"
    manifest = read_yaml(manifest_path)
    schema_check(root, "traceability.schema.json", manifest, "PRD/traceability.yaml")
    inventory = repository_files(root)
    changed = []
    for entry in manifest["files"]:
        digest = None if entry["path"] == "PRD/traceability.yaml" else entry_hash(root, entry, inventory)
        if entry["reviewed_sha256"] != digest:
            entry["reviewed_sha256"] = digest
            changed.append(entry["path"])
    annotations = [line for line in manifest_path.read_text(encoding="utf-8").splitlines() if ANNOTATION.fullmatch(line)]
    header = "\n".join(annotations) + "\n"
    if changed:
        manifest_path.write_text(header + yaml.safe_dump(manifest, sort_keys=False, width=100), encoding="utf-8", newline="\n")
    return changed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    for path in refresh(args.root):
        print(f"Recorded reviewed content: {path}")
