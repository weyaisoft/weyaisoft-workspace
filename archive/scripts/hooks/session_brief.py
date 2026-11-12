#!/usr/bin/env python3
# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Print a session-start brief of Capsuleer's records for Claude Code's SessionStart hook.

Usage: python scripts/session_brief.py [--root PATH]
Standard library only, so it runs without the validation venv. Reads memory.yaml, decisions.yaml and patterns.yaml
line by line (they keep a fixed two-space layout) and prints one JSON object whose additionalContext lists the
active tasks, open questions, accepted decisions and recorded patterns, with the instruction to read the ones that
bear on the work and to record new lessons. Read-only; a missing file is reported, never fatal.
"""
import argparse
import json
from pathlib import Path
import re

ITEM = re.compile(r"^  - id: (\S+)\s*$")
FIELD = re.compile(r"^    (\w+): (.*)$")


def entries(path, section):
    """The `- id:` entries under a top-level `section:` key, each as a dict of its one-line fields."""
    if not path.is_file():
        return None
    found, inside, current = [], False, None
    for line in path.read_text(encoding="utf-8").splitlines():
        if re.match(r"^\S", line):
            inside = line.startswith(f"{section}:")
            continue
        if not inside:
            continue
        item = ITEM.match(line)
        if item:
            current = {"id": item.group(1)}
            found.append(current)
            continue
        field = FIELD.match(line)
        if field and current is not None and field.group(1) not in current:
            current[field.group(1)] = field.group(2).strip().strip('"')
    return found


def brief(root):
    root = Path(root)
    lines = ["Capsuleer records (from scripts/session_brief.py). Read the entries that bear on this session's work "
             "before starting it; when something fails in a way that will recur, add or extend a patterns.yaml entry "
             "(capsuleer-records skill)."]
    sources = [("Active tasks", "memory.yaml", "active_tasks", lambda e: f"{e['id']} [{e.get('status', '?')}]"),
               ("Open questions", "memory.yaml", "open_questions", lambda e: e["id"]),
               ("Decisions", "decisions.yaml", "decisions", lambda e: f"{e['id']}: {e.get('title', '')}"),
               ("Patterns", "patterns.yaml", "patterns", lambda e: f"{e['id']}: {e.get('name', '')}")]
    for label, name, section, show in sources:
        found = entries(root / name, section)
        if found is None:
            lines.append(f"{label}: {name} not found.")
            continue
        if label == "Decisions":
            found = [e for e in found if e.get("status", "accepted") == "accepted"]
        lines.append(f"{label} ({len(found)}):" + "".join(f"\n- {show(e)}" for e in found) if found else f"{label}: none.")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "SessionStart",
                                             "additionalContext": brief(args.root)}}))


if __name__ == "__main__":
    main()
