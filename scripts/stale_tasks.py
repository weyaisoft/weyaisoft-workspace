# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Claude Code Stop hook: refuse to end a turn while the agents panel may still show a finished background task.

The roadshow-progress panel lists the session's background shells and watchers. It can keep showing a task as
running after the task has ended, and only a stop through the mod (mcp__roadshow-progress__background) closes that
row. This hook reads the session's transcript, and its sub-agents' transcripts, for:

1. background starts: a shell's result carries backgroundTaskId and its output file's path; a Monitor's carries
   taskId and timeoutMs, and writes beside the shells' files;
2. stops through the mod: action "stop" with ids closes those tasks; with all: true it closes every task started
   before it (from a sub-agent, only that sub-agent's own).

A task has ended when its output file ends with the engine's end line ("[exited with code N]" or "[killed]") or the
file is gone. Every ended task that no stop through the mod has closed is listed, and the hook prints
{"decision": "block", "reason": ...} naming the ids to stop. Stopping a task that has already ended only closes its
row. Tasks still running are left alone.

If the turn was already kept going once (stop_hook_active), it lets the turn end, so it can never trap a session. Any
failure of its own (unreadable input or transcript) lets the turn end.

    python -B scripts/stale_tasks.py < hook.json
"""
import json
import os
import re
import sys
from pathlib import Path

END = re.compile(rb"\[(exited with code -?\d+|killed)\]\s*$")
WRITTEN = re.compile(r"Output is being written to: (.+?\.output)")
STOP_TOOL = "roadshow-progress__background"
TAIL = 200


def entries(path):
    """The transcript entries that can start or stop a background task, in file order."""
    with open(path, "rb") as f:
        for line in f:
            if b"backgroundTaskId" in line or b'"timeoutMs"' in line or STOP_TOOL.encode() in line:
                try:
                    yield json.loads(line)
                except ValueError:
                    continue


def text_of(content):
    """A tool result's content as one string."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(part.get("text", "") for part in content if isinstance(part, dict))
    return ""


def read(path, owner):
    """(starts, stops) from one transcript. A start is {id, owner, at, output}; a stop is {ids, all, owner, at}."""
    starts, stops, folder = [], [], None
    for entry in entries(path):
        at = entry.get("timestamp", "")
        result = entry.get("toolUseResult")
        content = (entry.get("message") or {}).get("content")
        blocks = content if isinstance(content, list) else []
        if isinstance(result, dict) and result.get("backgroundTaskId"):
            written = next((WRITTEN.search(text_of(b.get("content"))) for b in blocks
                            if b.get("type") == "tool_result"), None)
            output = written.group(1) if written else None
            if output:
                folder = os.path.dirname(output)
            starts.append({"id": result["backgroundTaskId"], "owner": owner, "at": at, "output": output})
        elif isinstance(result, dict) and result.get("taskId") and "timeoutMs" in result:
            starts.append({"id": result["taskId"], "owner": owner, "at": at, "output": None})
        for block in blocks:
            if block.get("type") == "tool_use" and STOP_TOOL in block.get("name", ""):
                given = block.get("input") or {}
                if given.get("action") == "stop":
                    stops.append({"ids": set(given.get("ids") or []), "all": given.get("all") is True,
                                  "owner": owner, "at": at})
    for start in starts:
        if not start["output"] and folder:
            start["output"] = os.path.join(folder, f"{start['id']}.output")
    return starts, stops


def ended(output):
    """Whether a task's output file says it has ended (or is gone). None when where it writes is unknown."""
    if not output:
        return None
    try:
        with open(output, "rb") as f:
            f.seek(max(0, os.path.getsize(output) - TAIL))
            return bool(END.search(f.read()))
    except FileNotFoundError:
        return True
    except OSError:
        return None


def stale(transcript):
    """The ids of ended tasks that no stop through the mod has closed, in start order."""
    main = Path(transcript)
    files = [(main, "main")]
    agents = main.with_suffix("") / "subagents"
    if agents.is_dir():
        files += [(p, p.stem) for p in sorted(agents.glob("*.jsonl"))]
    starts, stops = [], []
    for path, owner in files:
        more_starts, more_stops = read(path, owner)
        starts += more_starts
        stops += more_stops
    left = []
    for start in starts:
        closed = any(start["id"] in stop["ids"] or
                     (stop["all"] and stop["at"] >= start["at"] and stop["owner"] in ("main", start["owner"]))
                     for stop in stops)
        if not closed and ended(start["output"]) and start["id"] not in left:
            left.append(start["id"])
    return left


def main():
    try:
        hook = json.load(sys.stdin)
        if hook.get("stop_hook_active"):
            return 0
        left = stale(hook["transcript_path"])
    except Exception:  # the hook keeps the panel tidy; it never blocks work by breaking
        return 0
    if left:
        print(json.dumps({"decision": "block", "reason": (
            f"The agents panel may still show {len(left)} finished background task(s) as running. Close them now: "
            f"call mcp__roadshow-progress__background with action \"stop\" and ids {json.dumps(left)}. "
            "They have ended, so this only closes their rows.")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
