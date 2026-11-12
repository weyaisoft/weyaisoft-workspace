# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004
"""Claude Code Stop hook: refuse to end a turn while goal work remains and nothing is running to bring the session back.

owner wants the goals in PRD/goals.md built without pauses: when a slice's gate passes it lands, and the next slice
starts in the same turn. A turn may end while a background task (a gate, a build, a reviewer) is still in flight,
because its end re-invokes the session. It may not end with nothing in flight while memory.yaml's remaining_goals
task is still open or in progress.

What's in flight comes from the hook input's background_tasks, Claude Code's list of work still running, and its
session_crons, the wake-ups scheduled for the session. When the input has neither, nothing is taken to be running.

It blocks a session's stops at most twice in a row, twice only when the marker's state changes between them (a write
that failed then works), so it never traps a session and a real blocker that needs owner can still be reported. Its block leaves a marker, temp/keep-moving/<session_id>, and the session's next stop finds it,
removes it and ends. It doesn't take the input's stop_hook_active for that: the flag is set after any Stop hook blocks,
and stale_tasks.py blocks most turns, so trusting it let turns end idle with goals left. One file per session means
sessions stopping at once never share a record. When it can't tell whether it blocked last (no usable session_id, a
marker it can't check or can't write), it falls back to stop_hook_active. Any other failure of its own (unreadable
input or memory.yaml) lets the turn end.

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
SESSION = re.compile(r"[A-Za-z0-9_-]{1,128}")


def goals_left(memory):
    """True when memory.yaml's remaining_goals task is open or in progress."""
    task = TASK.search(memory)
    status = STATUS.search(task.group(1)) if task else None
    return bool(status) and status.group(1) in LIVE


def running(hook):
    """True when the hook input lists background work still in flight or a scheduled wake-up (session_crons)."""
    return any(isinstance(tasks, list) and any(isinstance(t, dict) for t in tasks)
               for tasks in (hook.get("background_tasks"), hook.get("session_crons")))


def marker(root, hook):
    """The session's marker path, or None when the input has no session_id fit for a file name."""
    session = hook.get("session_id")
    return root / "temp" / "keep-moving" / session if isinstance(session, str) and SESSION.fullmatch(session) else None


def blocked_before(mark):
    """True when this hook's own block was the session's last stop, False when it wasn't, None when it can't tell."""
    if mark is None:
        return None
    try:
        mark.stat()
        return True
    except FileNotFoundError:
        return False
    except OSError:
        return None


def record(mark):
    """Leave the marker; False when it can't."""
    try:
        mark.parent.mkdir(parents=True, exist_ok=True)
        mark.write_bytes(b"")
        return True
    except OSError:
        return False


def main():
    try:
        hook = json.load(sys.stdin)
        root = Path(os.environ.get("CLAUDE_PROJECT_DIR") or hook.get("cwd") or ".")
        mark = marker(root, hook)
        before = blocked_before(mark)
        if before or running(hook) or not goals_left((root / "memory.yaml").read_text(encoding="utf-8")):
            if before:
                try:
                    mark.unlink()
                except OSError:  # a marker it can't remove lets every stop through: it fails open, never traps
                    pass
            return 0
        if (before is None or not record(mark)) and hook.get("stop_hook_active"):
            return 0  # no record of its own block: the flag is all it has against a loop
    except Exception:  # the hook keeps work moving; it never blocks by breaking
        return 0
    print(json.dumps({"decision": "block", "reason": (
        "Goal work remains (memory.yaml remaining_goals is still open) and nothing is running in the background to "
        "bring this session back. Don't end the turn: land whatever has passed its gates and start the next slice in "
        "PRD/goals.md order. End only to report a blocker that is owner's to decide, saying what it is.")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
