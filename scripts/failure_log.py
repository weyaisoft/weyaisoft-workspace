#!/usr/bin/env python3
# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039 REQ-0023 REQ-0024 REQ-0027 ARC-0009 IMP-0013
"""Check packages/cas/failures.yaml, the log of schema gaps and compiler faults found while building CAS.

Usage: python -B scripts/failure_log.py

The log must match templates/schemas/failure-log.schema.json, with unique ids and real dates. A closed entry must
name a test that exists: its file in the repository and its name in that file. Stops at the first problem.
Requires scripts/requirements.txt.
"""
from datetime import date
from pathlib import Path
import re
import sys

from validate_traceability import TraceError, load_yaml, require, safe_path, schema_check

LOG = "packages/cas/failures.yaml"


def check(root, text):
    """The number of entries and of closed ones; raises TraceError at the first problem."""
    data = load_yaml(text, LOG)
    # YAML reads an unquoted 2026-10-28 as a date; the schema checks its ISO text.
    failures = data.get("failures") if isinstance(data, dict) else None
    for entry in failures if isinstance(failures, list) else []:
        if isinstance(entry, dict) and isinstance(entry.get("date"), date):
            entry["date"] = entry["date"].isoformat()
    schema_check(root, "failure-log.schema.json", data, LOG)
    seen, closed = set(), 0
    for entry in data["failures"]:
        label = f"{LOG}: {entry['id']}"
        require(entry["id"] not in seen, f"{label}: duplicate id")
        seen.add(entry["id"])
        try:
            date.fromisoformat(entry["date"])
        except ValueError:
            raise TraceError(f"{label}: {entry['date']} is not a real date") from None
        if entry["status"] == "closed":
            closed += 1
            test = entry["test"]
            try:
                source = safe_path(root, test["file"])
            except TraceError as exc:
                raise TraceError(f"{label}: its test file isn't in the repository: {exc}") from None
            found = re.search(rf"(?<!\w){re.escape(test['name'])}(?!\w)", source.read_text(encoding="utf-8", errors="replace"))
            require(found, f"{label}: test {test['name']} isn't in {test['file']}")
    return len(data["failures"]), closed


def main(argv=None):
    if sys.argv[1:] if argv is None else argv:
        print(__doc__)
        return 2
    root = Path(__file__).resolve().parents[1]
    try:
        require((root / LOG).is_file(), f"{LOG} is missing")
        entries, closed = check(root, (root / LOG).read_text(encoding="utf-8"))
    except TraceError as exc:
        print(f"failure_log: {exc}")
        return 1
    print(f"failure_log: {entries} entries, {closed} closed, each closed one naming an existing test")
    return 0


if __name__ == "__main__":
    sys.exit(main())
