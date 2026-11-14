#!/usr/bin/env python3
# trace: BRN-0001 REQ-0001 ARC-0001 IMP-0001
"""Record file hashes AFTER reviewing trace links; never update revision reviews.

Usage: python scripts/update_trace_hashes.py [--root PATH] [--paths PATH ...] [--paths-from FILE]
With --paths or --paths-from (one path per line, '-' for stdin), only those mapped artifacts are
refreshed; use this so unrelated edits, such as another person's uncommitted files, are not marked
as reviewed. A path inside a vendored directory selects that directory's entry. Without them,
every mapped artifact is refreshed.
Requires scripts/requirements.txt. Rewrites only PRD/traceability.yaml; this is
an explicit review-recording action, not a repair command for unknown failures.
"""
import argparse
from pathlib import Path
import sys

from validate_traceability import ANNOTATION, entry_hash, read_yaml, repository_files, schema_check
from record_io import dump_record, resolve_record


def selected_entries(entries, paths):
    """Entries named by paths; refuses unmapped paths rather than silently skipping them."""
    if paths is None:
        return entries
    wanted = {Path(value).as_posix().removeprefix("./") for value in paths if value.strip()}
    vendored = [entry["path"] for entry in entries if entry["mode"] == "vendored"]
    chosen = set()
    unknown = []
    by_path = {entry["path"]: entry for entry in entries}
    for path in sorted(wanted):
        if path in by_path:
            chosen.add(path)
            continue
        owner = next((directory for directory in vendored if path.startswith(directory + "/")), None)
        if owner is None:
            unknown.append(path)
        else:
            chosen.add(owner)
    if unknown:
        raise ValueError("Not mapped in PRD/traceability; map them first (map_new_files.py): " + ", ".join(unknown))
    return [entry for entry in entries if entry["path"] in chosen]


def refresh(root, paths=None):
    root = Path(root).resolve()
    manifest_path = resolve_record(root / "PRD/traceability.yaml")
    manifest = read_yaml(manifest_path)
    schema_check(root, "traceability.schema.json", manifest, "PRD/traceability.yaml")
    inventory = repository_files(root)
    changed = []
    for entry in selected_entries(manifest["files"], paths):
        digest = None if entry["path"] == manifest_path.relative_to(root).as_posix() else entry_hash(root, entry, inventory)
        if entry["reviewed_sha256"] != digest:
            entry["reviewed_sha256"] = digest
            changed.append(entry["path"])
    annotations = [line for line in manifest_path.read_text(encoding="utf-8").splitlines() if ANNOTATION.fullmatch(line)]
    header = "\n".join(annotations) + "\n"
    if changed:
        manifest_path.write_text(dump_record(manifest_path, manifest, header), encoding="utf-8", newline="\n")
    return changed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--paths", nargs="+", metavar="PATH", help="refresh only these mapped artifacts")
    parser.add_argument("--paths-from", metavar="FILE", help="read paths to refresh, one per line ('-' for stdin)")
    args = parser.parse_args()
    paths = None
    if args.paths or args.paths_from:
        paths = list(args.paths or [])
        if args.paths_from:
            text = sys.stdin.read() if args.paths_from == "-" else Path(args.paths_from).read_text(encoding="utf-8")
            paths += text.splitlines()
    try:
        changed = refresh(args.root, paths)
    except ValueError as exc:
        print(f"Hash refresh refused: {exc}", file=sys.stderr)
        raise SystemExit(1)
    for path in changed:
        print(f"Recorded reviewed content: {path}")
