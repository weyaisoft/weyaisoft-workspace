import asyncio
import fnmatch
import os

from ...privacy import canonical


async def execute(tools, arguments, started):
    await started()
    matches, scanned, partial = [], 0, False
    for base, directories, files in os.walk(tools.workspace, followlinks=False):
        directories.sort()
        for filename in sorted(files):
            await asyncio.sleep(0)
            relative = os.path.relpath(os.path.join(base, filename), tools.workspace)
            if scanned >= tools.config["max_search_files"]:
                partial = True
                break
            scanned += 1
            if not fnmatch.fnmatch(relative, arguments["glob"]):
                continue
            try:
                found = await tools.snapshot(tools.path(relative))
            except (OSError, UnicodeError, ValueError):
                partial = True
                continue
            partial |= found["next_offset"] is not None
            query = arguments.get("query")
            if query is None or query in found["text"]:
                matches.append({"path": relative, "sha256": found["sha256"],
                                "excerpt": found["text"] if query is not None else ""})
            if len(canonical(matches).encode()) > tools.config["max_output_bytes"]:
                matches.pop()
                partial = True
                break
        else:
            continue
        break
    result = {"matches": matches, "scanned_files": scanned, "coverage": "partial" if partial else "complete"}
    tools.evidence["paths"] = [match["path"] for match in matches]
    return "completed", canonical(result), None, partial
