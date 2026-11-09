# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Claude Code Stop hook: refuse to end a turn while goal work remains and nothing is running to bring the session back.

owner wants the goals in PRD/goals.md built without pauses: when a slice's gate passes it lands, and the next slice
starts in the same turn. A turn may end while a background task (a gate, a build, a reviewer) is still in flight,
because its end re-invokes the session. It may not end with nothing in flight while memory.yaml's remaining_goals
task is still open or in progress.

What's in flight comes from the hook input's background_tasks, Claude Code's list of work still running, and its
session_crons, the wake-ups scheduled for the session. When the input has neither, nothing is taken to be running.

If the turn was already kept going once (stop_hook_active), it lets the turn end, so it can never trap a session and
a real blocker that needs owner can still be reported. Any failure of its own (unreadable input or memory.yaml) lets
the turn end.

    python -B scripts/keep_moving.py < hook.json
"""
import json
import os
import re
import sys
from pathlib import Path

TASK = re.compile(r"^  - id: remaining_goals\s*$(.*?)(?=^  - id: |\Z)", re.M | re.S)
STATUS = re.compile(r"^    status: *([\w-]+)", re.M)
LIVE = ("open", "in_progress")


def goals_left(memory):
    """True when memory.yaml's remaining_goals task is open or in progress."""
    task = TASK.search(memory)
    status = STATUS.search(task.group(1)) if task else None
    return bool(status) and status.group(1) in LIVE


def running(hook):
    """True when the hook input lists background work still in flight or a scheduled wake-up (session_crons)."""
    return any(isinstance(tasks, list) and any(isinstance(t, dict) for t in tasks)
               for tasks in (hook.get("background_tasks"), hook.get("session_crons")))


def main():
    try:
        hook = json.load(sys.stdin)
        if hook.get("stop_hook_active") or running(hook):
            return 0
        root = Path(os.environ.get("CLAUDE_PROJECT_DIR") or hook.get("cwd") or ".")
        if not goals_left((root / "memory.yaml").read_text(encoding="utf-8")):
            return 0
    except Exception:  # the hook keeps work moving; it never blocks by breaking
        return 0
    print(json.dumps({"decision": "block", "reason": (
        "Goal work remains (memory.yaml remaining_goals is still open) and nothing is running in the background to "
        "bring this session back. Don't end the turn: land whatever has passed its gates and start the next slice in "
        "PRD/goals.md order. End only to report a blocker that is owner's to decide, saying what it is.")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
