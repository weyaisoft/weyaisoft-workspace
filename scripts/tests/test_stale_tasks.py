# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Tests for scripts/stale_tasks.py, the Stop hook that has finished background tasks closed in the agents panel.

Each test writes a transcript in Claude Code's JSONL shape (a shell's result with backgroundTaskId and its output
path, a Monitor's with taskId and timeoutMs, the mod's stop calls) and real output files in a temp folder."""
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import stale_tasks  # noqa: E402

DONE = "ok\n[exited with code 0]\n"
KILLED = "\n[killed]\n"


class Session:
    """A transcript, its sub-agents' transcripts and the tasks folder, in a temp folder."""

    def __init__(self, root):
        self.root = Path(root)
        self.tasks = self.root / "tasks"
        self.tasks.mkdir()
        self.main = self.root / "session.jsonl"
        self.lines = {self.main: []}
        self.clock = 0

    def _at(self):
        self.clock += 1
        return f"2026-11-08T12:00:{self.clock:02d}.000Z"

    def _add(self, path, entry):
        self.lines.setdefault(path, []).append(entry)

    def agent(self, name):
        return self.root / "session" / "subagents" / f"{name}.jsonl"

    def shell(self, task, output=None, where=None):
        """A background shell start; output is its file's text (None: still running, no end line)."""
        path = self.tasks / f"{task}.output"
        path.write_text("working\n" if output is None else output, encoding="utf-8")
        text = f"Command running in background with ID: {task}. Output is being written to: {path}. You will be notified."
        self._add(where or self.main, {"type": "user", "timestamp": self._at(), "toolUseResult": {"backgroundTaskId": task},
                                       "message": {"content": [{"type": "tool_result", "tool_use_id": "x", "content": text}]}})

    def monitor(self, task, output):
        (self.tasks / f"{task}.output").write_text(output, encoding="utf-8")
        self._add(self.main, {"type": "user", "timestamp": self._at(), "toolUseResult": {"taskId": task, "timeoutMs": 1000},
                              "message": {"content": [{"type": "tool_result", "tool_use_id": "y", "content": "Monitor started"}]}})

    def stop(self, ids=None, every=False, where=None):
        given = {"action": "stop", **({"ids": ids} if ids else {}), **({"all": True} if every else {})}
        self._add(where or self.main, {"type": "assistant", "timestamp": self._at(), "message": {"content": [
            {"type": "tool_use", "id": "z", "name": "mcp__roadshow-progress__background", "input": given}]}})

    def stale(self):
        for path, entries in self.lines.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("".join(json.dumps(e) + "\n" for e in entries), encoding="utf-8")
        return stale_tasks.stale(str(self.main))


class StaleTasks(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.s = Session(self.dir.name)

    def tearDown(self):
        self.dir.cleanup()

    def test_an_ended_task_nobody_closed_is_listed_and_a_running_one_is_not(self):
        self.s.shell("bdone", DONE)
        self.s.shell("bkill", KILLED)
        self.s.shell("brun")
        self.assertEqual(self.s.stale(), ["bdone", "bkill"])

    def test_a_task_whose_output_file_is_gone_has_ended(self):
        self.s.shell("bgone", DONE)
        (self.s.tasks / "bgone.output").unlink()
        self.assertEqual(self.s.stale(), ["bgone"])

    def test_a_stop_through_the_mod_by_id_closes_the_task(self):
        self.s.shell("ba", DONE)
        self.s.shell("bb", DONE)
        self.s.stop(ids=["ba"])
        self.assertEqual(self.s.stale(), ["bb"])

    def test_a_stop_of_all_closes_only_tasks_started_before_it(self):
        self.s.shell("bbefore", DONE)
        self.s.stop(every=True)
        self.s.shell("bafter", DONE)
        self.assertEqual(self.s.stale(), ["bafter"])

    def test_a_monitor_writes_beside_the_shells_files(self):
        self.s.shell("bshell", "running\n")
        self.s.monitor("bwatch", KILLED)
        self.assertEqual(self.s.stale(), ["bwatch"])

    def test_sub_agents_tasks_count_and_their_stop_of_all_covers_only_their_own(self):
        agent = self.s.agent("agent-a1")
        self.s.shell("bmain", DONE)
        self.s.shell("bagent", DONE, where=agent)
        self.s.shell("bagent2", DONE, where=agent)
        self.s.stop(every=True, where=agent)
        self.assertEqual(self.s.stale(), ["bmain"])

    def test_the_main_sessions_stop_of_all_covers_sub_agents_tasks(self):
        self.s.shell("bagent", DONE, where=self.s.agent("agent-a1"))
        self.s.stop(every=True)
        self.assertEqual(self.s.stale(), [])

    def run_hook(self, given):
        out = io.StringIO()
        with patch.object(sys, "stdin", io.StringIO(given)), patch.object(sys, "stdout", out):
            self.assertEqual(stale_tasks.main(), 0)
        return out.getvalue()

    def test_the_hook_blocks_with_the_ids_to_stop(self):
        self.s.shell("bdone", DONE)
        self.s.stale()
        said = json.loads(self.run_hook(json.dumps({"transcript_path": str(self.s.main)})))
        self.assertEqual(said["decision"], "block")
        self.assertIn('["bdone"]', said["reason"])
        self.assertIn("mcp__roadshow-progress__background", said["reason"])

    def test_the_hook_lets_the_turn_end_when_nothing_is_stale_already_kept_going_or_broken(self):
        self.s.shell("brun")
        self.s.stale()
        self.assertEqual(self.run_hook(json.dumps({"transcript_path": str(self.s.main)})), "")
        self.s.shell("bdone", DONE)
        self.s.stale()
        self.assertEqual(self.run_hook(json.dumps({"transcript_path": str(self.s.main), "stop_hook_active": True})), "")
        self.assertEqual(self.run_hook("not json"), "")
        self.assertEqual(self.run_hook(json.dumps({"transcript_path": str(self.s.root / "missing.jsonl")})), "")


if __name__ == "__main__":
    unittest.main()
