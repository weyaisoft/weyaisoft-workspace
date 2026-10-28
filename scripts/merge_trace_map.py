#!/usr/bin/env python3
# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Git merge driver for PRD/traceability.yaml: merges the file map entry by entry, keyed by path.

Usage (Git fills in the placeholders; PRD/README.md shows the registration):
  python -B scripts/merge_trace_map.py %O %A %B      base, ours (the result is written here), theirs

An entry changed, added or deleted on one side only takes that side, and the same change on both sides is taken once.
If both sides changed an entry, everything but reviewed_sha256 is merged the same way, and a reviewed_sha256 that both
sides changed differently becomes null, which update_trace_hashes.py fills in after the merge (the validator refuses
the null until then). Any other difference between the sides, a deletion against a change, or different text above or
below the files list (schema_version, other top-level keys) is a conflict: that block alone gets standard conflict
markers and the driver exits 1.

Entries are copied byte for byte in ours' order, and theirs' new entries go after the entry that precedes them on
their side, so nothing untouched is re-wrapped or moved. Input that can't be split into entries is refused with a
message, and Git's ordinary line merge (git merge-file) is left in the file instead, exiting 1.
"""
from pathlib import Path
import subprocess
import sys

import yaml

from validate_traceability import HIDDEN, TraceError, load_yaml, require

HASH = "reviewed_sha256"


def ended(text):
    return text if not text or text.endswith("\n") else text + "\n"


def split(text, label):
    """(head through the `files:` line, [(path, chunk text, entry)] in file order, tail after the list)."""
    if not text:
        return "", [], ""  # Git passes an empty base when both sides added the map
    lines = text.splitlines(keepends=True)
    start = next((i for i, line in enumerate(lines) if line.rstrip("\r\n") == "files:"), None)
    require(start is not None, f"{label}: no top-level `files:` list")
    chunks, end = [], len(lines)
    for index in range(start + 1, len(lines)):
        line = lines[index]
        if line.startswith("- "):
            chunks.append([line])
        elif chunks and (line.startswith(" ") or not line.strip()):
            chunks[-1].append(line)
        else:
            end = index
            break
    entries = []
    for chunk in chunks:
        chunk = "".join(chunk)
        parsed = load_yaml(chunk, label)
        require(isinstance(parsed, list) and len(parsed) == 1 and isinstance(parsed[0], dict)
                and isinstance(parsed[0].get("path"), str), f"{label}: an entry has no path:\n{chunk}")
        entries.append((parsed[0]["path"], chunk, parsed[0]))
    whole = load_yaml(text, label)
    # The split must account for the whole list, or entries outside the chunks would be lost.
    require(isinstance(whole, dict) and whole.get("files") == [entry for _, _, entry in entries],
            f"{label}: the files list isn't one `- path:` block per entry")
    paths = [path for path, _, _ in entries]
    require(len(paths) == len(set(paths)), f"{label}: duplicate artifact path")
    return "".join(lines[:start + 1]), entries, "".join(lines[end:])


def conflict(ours, theirs):
    return f"<<<<<<< ours\n{ended(ours)}=======\n{ended(theirs)}>>>>>>> theirs\n"


def pick(base, ours, theirs):
    """Three-way choice of one value: (value, conflicted)."""
    if ours == theirs or theirs == base:
        return ours, False
    if ours == base:
        return theirs, False
    return None, True


def block(base, ours, theirs):
    """Three-way merge of a top-level block's text: (text, conflicted)."""
    text, conflicted = pick(base, ours, theirs)
    return (conflict(ours, theirs), True) if conflicted else (text, False)


def entry(base, ours, theirs):
    """Three-way merge of one entry; each side is (chunk text, entry) or None. Returns (text or None, state)."""
    b, o, t = (side and side[1] for side in (base, ours, theirs))
    if o == t or t == b:
        return ours and ours[0], "clean"  # copied verbatim, so an untouched entry is never re-wrapped
    if o == b:
        return theirs and theirs[0], "clean"
    if o and t:
        # Both changed it: everything but the hash must merge, and a hash both sides changed is left for the refresh.
        content, conflicted = pick(b and {**b, HASH: None}, {**o, HASH: None}, {**t, HASH: None})
        if not conflicted:
            digest, stale = pick(b and b.get(HASH), o.get(HASH), t.get(HASH))
            merged = {**content, HASH: digest}
            text = yaml.safe_dump([merged], sort_keys=False, width=100)
            return text, "hash" if stale else "clean"
    return conflict(ours[0] if ours else "", theirs[0] if theirs else ""), "conflict"


def merge(base_text, ours_text, theirs_text):
    """The merged map text, the paths in conflict (`<top level>` for the blocks around the list), and the paths whose
    reviewed_sha256 was cleared."""
    (b_head, b_entries, b_tail), (o_head, o_entries, o_tail), (t_head, t_entries, t_tail) = (
        split(text, label) for text, label in ((base_text, "base"), (ours_text, "ours"), (theirs_text, "theirs")))
    sides = [{path: (chunk, data) for path, chunk, data in entries} for entries in (b_entries, o_entries, t_entries)]
    order = [path for path, _, _ in o_entries]
    placed, previous = set(order), None
    for path, _, _ in t_entries:
        if path not in placed:
            order.insert(order.index(previous) + 1 if previous else 0, path)
            placed.add(path)
        previous = path
    conflicts, cleared, body = [], [], []
    for path in order:
        text, state = entry(*(side.get(path) for side in sides))
        if text:
            body.append(text)
        if state == "conflict":
            conflicts.append(path)
        elif state == "hash":
            cleared.append(path)
    head, head_conflict = block(b_head, o_head, t_head)
    tail, tail_conflict = block(b_tail, o_tail, t_tail)
    if head_conflict or tail_conflict:
        conflicts.insert(0, "<top level>")
    return ended(head) + "".join(ended(text) for text in body) + tail, conflicts, cleared


def read(path):
    with open(path, encoding="utf-8", newline="") as handle:
        return handle.read()


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    base, ours, theirs = (Path(arg) for arg in argv)
    try:
        merged, conflicts, cleared = merge(read(base), read(ours), read(theirs))
    except (TraceError, UnicodeDecodeError) as exc:
        print(f"merge_trace_map: can't merge PRD/traceability.yaml entry by entry: {exc}\n"
              "Left Git's line merge in the file instead; resolve it by hand.", file=sys.stderr)
        subprocess.run(["git", "merge-file", "-L", "ours", "-L", "base", "-L", "theirs", str(ours), str(base),
                        str(theirs)], capture_output=True, creationflags=HIDDEN)
        return 1
    # Disable platform translation; chunks already carry their original line endings.
    with open(ours, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(merged)
    for path in cleared:
        print(f"merge_trace_map: {path}: both sides changed reviewed_sha256, now null; run "
              "scripts/update_trace_hashes.py after the merge", file=sys.stderr)
    for path in conflicts:
        print(f"merge_trace_map: {path}: changed differently on both sides; resolve the marked block",
              file=sys.stderr)
    return 1 if conflicts else 0


if __name__ == "__main__":
    sys.exit(main())
