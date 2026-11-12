# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Claude Code Stop hook: refuse to end a turn while the agents panel may still show a finished background task.

The roadshow-progress panel lists the session's background shells and watchers. It can keep showing a task as
running after the task has ended, and only a stop through the mod (mcp__roadshow-progress__background) closes that
row. The panel's own state can't be read, so the hook names every task that has ended without such a stop: it
blocks after most finished tasks, whether or not the panel still shows them.

It reads the session's transcript, and its sub-agents' transcripts, for:

1. background starts: the result of a Bash, PowerShell or Monitor call (paired with its call by tool_use_id) that
   begins "Command running in background with ID: X", "Command ... was moved to the background (ID: X)" or
   "Monitor started (task X", or has a line beginning "Command ... was moved to the background (ID: X)" followed
   by its output file, X.output (a command that printed before it timed out);
2. stops through the mod: action "stop" with ids closes those tasks; with all: true it closes every task started
   before it (from a sub-agent, only that sub-agent's own).

Which tasks have ended comes from the hook input's background_tasks, Claude Code's list of work still in flight: a
task started and not stopped through the mod that isn't on it has ended. A task on it is never named. When the input
has no such list (an older Claude Code), a task has ended only when its output file, named in its start, ends with
the engine's end line ("[exited with code N]" or "[killed]").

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
# A background start's or a watcher's result begins with one of these.
STARTED = re.compile(r"Command running in background with ID: (\w+)|Monitor started \(task (\w+)")
# A command moved to the background has this notice after whatever it printed, so the last notice in the result is
# the real one: it either begins the result or is followed by the task's own output file. The same words anywhere
# else (a file or log being shown) are not a start.
MOVED = re.compile(r"^Command [^\n]{0,160}?was moved to the background \(ID: (\w+)\)", re.M)
WRITTEN = re.compile(r"Output is being written to: (.+?\.output)")
STARTERS = ("Bash", "PowerShell", "Monitor")
STOP_TOOL = "roadshow-progress__background"
# Only lines that can hold one of these are parsed; the transcript's api-request-blob entries are skipped.
WANTED = (b'"tool_use"', b'"tool_result"')
BLOB = b'"api-request-blob"'
TAIL = 200


def entries(path):
    """The transcript's tool calls and results, in file order."""
    with open(path, "rb") as f:
        for line in f:
            if BLOB in line[:200] or not any(w in line for w in WANTED):
                continue
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            if entry.get("type") != "api-request-blob":
                yield entry


def text_of(content):
    """A tool result's content as one string."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(part.get("text", "") for part in content if isinstance(part, dict))
    return ""


def read(path, owner):
    """(starts, stops) from one transcript. A start is {id, owner, at, output}; a stop is {ids, all, owner, at}."""
    starts, stops, calls, seen = [], [], set(), set()
    for entry in entries(path):
        at = entry.get("timestamp", "")
        content = (entry.get("message") or {}).get("content")
        for block in content if isinstance(content, list) else []:
            if not isinstance(block, dict):
                continue
            if block.get("type") == "tool_use":
                name = block.get("name", "")
                if name.endswith(STARTERS):
                    calls.add(block.get("id"))
                if STOP_TOOL in name and (block.get("input") or {}).get("action") == "stop":
                    given = block["input"]
                    stops.append({"ids": set(given.get("ids") or []), "all": given.get("all") is True,
                                  "owner": owner, "at": at})
            elif block.get("type") == "tool_result" and block.get("tool_use_id") in calls:
                text = text_of(block.get("content")).lstrip()
                moved = list(MOVED.finditer(text))[-1:]
                if moved:
                    task = moved[0].group(1)
                    written = WRITTEN.search(text, moved[0].end())
                    own = written and re.split(r"[\\/]", written.group(1))[-1] == f"{task}.output"
                    if not (own or moved[0].start() == 0):
                        continue
                else:
                    started = STARTED.match(text)
                    if not started:
                        continue
                    task = next(group for group in started.groups() if group)
                    written = WRITTEN.search(text)
                if task in seen:
                    continue
                seen.add(task)
                starts.append({"id": task, "owner": owner, "at": at, "output": written.group(1) if written else None})
    return starts, stops


def ended(output):
    """Whether a task's output file ends with the end line. None when where it writes is unknown or unreadable."""
    if not output:
        return None
    try:
        with open(output, "rb") as f:
            f.seek(max(0, os.path.getsize(output) - TAIL))
            return bool(END.search(f.read()))
    except OSError:
        return None


def stale(transcript, live=None):
    """The ids of ended tasks that no stop through the mod has closed, in start order. live is the ids still in
    flight (the hook input's background_tasks), or None when the input has no such list."""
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
        finished = start["id"] not in live if live is not None else ended(start["output"])
        if not closed and finished and start["id"] not in left:
            left.append(start["id"])
    return left


def in_flight(hook):
    """The ids on the hook input's background_tasks, or None when it has no such list."""
    tasks = hook.get("background_tasks")
    if not isinstance(tasks, list):
        return None
    return {task["id"] for task in tasks if isinstance(task, dict) and isinstance(task.get("id"), str)}


def main():
    try:
        hook = json.load(sys.stdin)
        if hook.get("stop_hook_active"):
            return 0
        left = stale(hook["transcript_path"], in_flight(hook))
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
