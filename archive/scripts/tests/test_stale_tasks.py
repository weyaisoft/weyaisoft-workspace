# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Tests for scripts/stale_tasks.py, the Stop hook that has finished background tasks closed in the agents panel.

Each test writes a transcript in Claude Code's JSONL shape (a Bash, PowerShell or Monitor call and its result's text,
the mod's stop calls), as main sessions and sub-agents write them, and the output files in a temp folder."""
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

    def call(self, tool, text, where=None, blob=False):
        """A tool call and its result's text, as a sub-agent's transcript holds them (no toolUseResult)."""
        where = where or self.main
        use = f"use{self.clock}"
        self._add(where, {"type": "assistant", "timestamp": self._at(), "message": {"content": [
            {"type": "tool_use", "id": use, "name": tool, "input": {}}]}})
        result = {"type": "user", "timestamp": self._at(), "message": {"content": [
            {"type": "tool_result", "tool_use_id": use, "content": [{"type": "text", "text": text}]}]}}
        self._add(where, result)
        if blob:  # the request copy Claude Code also writes, which holds the same text
            self._add(where, {"type": "api-request-blob", "message": result["message"]})

    def shell(self, task, output=None, where=None, tool="Bash", blob=False):
        """A background shell start; output is its file's text (None: still running, no end line)."""
        path = self.tasks / f"{task}.output"
        path.write_text("working\n" if output is None else output, encoding="utf-8")
        self.call(tool, f"Command running in background with ID: {task}. Output is being written to: {path}. "
                  "You will be notified.", where, blob)

    def stop(self, ids=None, every=False, where=None):
        given = {"action": "stop", **({"ids": ids} if ids else {}), **({"all": True} if every else {})}
        self._add(where or self.main, {"type": "assistant", "timestamp": self._at(), "message": {"content": [
            {"type": "tool_use", "id": "z", "name": "mcp__roadshow-progress__background", "input": given}]}})

    def write(self):
        for path, entries in self.lines.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("".join(json.dumps(e) + "\n" for e in entries), encoding="utf-8")

    def stale(self, live=None):
        self.write()
        return stale_tasks.stale(str(self.main), live)


class StaleTasks(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.s = Session(self.dir.name)

    def tearDown(self):
        self.dir.cleanup()

    def test_a_started_task_not_in_flight_has_ended_and_one_in_flight_is_never_named(self):
        self.s.shell("bdone", DONE)
        self.s.shell("brun", DONE)  # its file says it ended, but Claude Code still lists it: it is left alone
        self.s.shell("bquiet")
        self.assertEqual(self.s.stale(live={"brun"}), ["bdone", "bquiet"])

    def test_every_start_wording_counts_from_the_result_text_alone(self):
        self.s.shell("bbash")
        self.s.shell("bpower", tool="mcp__x__PowerShell")
        self.s.call("Bash", "Command did not complete within its 120s timeout and was moved to the background (ID: bmoved).")
        self.s.call("Bash", "Command was moved to the background (ID: bheard) so that a message can reach you.")
        self.s.call("Monitor", "Monitor started (task bwatch, timeout 300000ms). You will be notified.")
        self.s.call("Bash", "OK\nCommand did not complete within its 120s timeout and was moved to the background "
                    "(ID: bprinted). Output is being written to: C:\\x\\tasks\\bprinted.output.")
        self.assertEqual(self.s.stale(live=set()), ["bbash", "bpower", "bmoved", "bheard", "bwatch", "bprinted"])

    def test_start_words_in_another_tools_result_or_inside_a_shown_file_are_not_a_start(self):
        self.s.call("Read", "Command running in background with ID: bquoted. Output is being written to: x.output")
        self.s.call("Bash", 'notes: ids taken from "Command running in background with ID: X" and "Monitor started (task Y"')
        self.s.call("Bash", "log:\nCommand was moved to the background (ID: bshown). Output is being written to: "
                    "C:\\x\\tasks\\bother.output.")
        self.s.call("Bash", "log:\nCommand was moved to the background (ID: bbare) so that a message can reach you.")
        self.s.call("Bash", "log:\nCommand was moved to the background (ID: ake). Output is being written to: "
                    "C:\\x\\tasks\\bfake.output.")
        self.assertEqual(self.s.stale(live=set()), [])

    def test_a_timeout_notice_after_printed_words_or_an_old_notice_is_the_last_one(self):
        self.s.call("Bash", "saw: Output is being written to: C:\\x\\tasks\\bold.output\n"
                    "Command did not complete within its 120s timeout and was moved to the background (ID: bnew). "
                    "Output is being written to: C:\\x\\tasks\\bnew.output.")
        self.s.call("Bash", "Command was moved to the background (ID: bolder). Output is being written to: "
                    "C:\\x\\tasks\\bolder.output.\nCommand did not complete within its 120s timeout and was moved to "
                    "the background (ID: blast). Output is being written to: C:\\x\\tasks\\blast.output.")
        self.assertEqual(self.s.stale(live=set()), ["bnew", "blast"])

    def test_a_request_blob_copy_counts_once_and_is_not_read(self):
        self.s.shell("bonce", blob=True)
        self.assertEqual(self.s.stale(live=set()), ["bonce"])
        self.s.lines[self.s.main] = [e for e in self.s.lines[self.s.main] if e["type"] == "api-request-blob"]
        self.assertEqual(self.s.stale(live=set()), [])

    def test_a_stop_through_the_mod_by_id_closes_the_task(self):
        self.s.shell("ba")
        self.s.shell("bb")
        self.s.stop(ids=["ba"])
        self.assertEqual(self.s.stale(live=set()), ["bb"])

    def test_a_stop_of_all_closes_only_tasks_started_before_it(self):
        self.s.shell("bbefore")
        self.s.stop(every=True)
        self.s.shell("bafter")
        self.assertEqual(self.s.stale(live=set()), ["bafter"])

    def test_sub_agents_tasks_count_monitors_too_and_their_stop_of_all_covers_only_their_own(self):
        agent = self.s.agent("agent-a1")
        self.s.shell("bmain")
        self.s.shell("bagent", where=agent)
        self.s.call("Monitor", "Monitor started (task bagentwatch, timeout 1000ms).", where=agent)
        self.assertEqual(self.s.stale(live=set()), ["bmain", "bagent", "bagentwatch"])
        self.s.stop(every=True, where=agent)
        self.assertEqual(self.s.stale(live=set()), ["bmain"])

    def test_the_main_sessions_stop_of_all_covers_sub_agents_tasks(self):
        self.s.shell("bagent", where=self.s.agent("agent-a1"))
        self.s.stop(every=True)
        self.assertEqual(self.s.stale(live=set()), [])

    def test_without_a_live_list_only_an_output_file_with_the_end_line_has_ended(self):
        self.s.shell("bdone", DONE)
        self.s.shell("bkill", KILLED)
        self.s.shell("brun")
        self.s.shell("bgone", DONE)
        (self.s.tasks / "bgone.output").unlink()
        self.s.call("Monitor", "Monitor started (task bwatch, timeout 1000ms).")
        self.assertEqual(self.s.stale(), ["bdone", "bkill"])

    def run_hook(self, given):
        out = io.StringIO()
        with patch.object(sys, "stdin", io.StringIO(given)), patch.object(sys, "stdout", out):
            self.assertEqual(stale_tasks.main(), 0)
        return out.getvalue()

    def test_the_hook_blocks_with_the_ids_to_stop_and_reads_background_tasks(self):
        self.s.shell("bdone")
        self.s.shell("brun")
        self.s.write()
        live = [{"id": "brun", "type": "shell", "status": "running", "description": "a build"}]
        said = json.loads(self.run_hook(json.dumps({"transcript_path": str(self.s.main), "background_tasks": live})))
        self.assertEqual(said["decision"], "block")
        self.assertIn('["bdone"]', said["reason"])
        self.assertIn("mcp__roadshow-progress__background", said["reason"])

    def test_the_hook_lets_the_turn_end_when_nothing_is_stale_already_kept_going_or_broken(self):
        self.s.shell("brun")
        self.s.write()
        live = [{"id": "brun", "type": "shell", "status": "running", "description": "a build"}]
        self.assertEqual(self.run_hook(json.dumps({"transcript_path": str(self.s.main), "background_tasks": live})), "")
        self.assertEqual(self.run_hook(json.dumps({"transcript_path": str(self.s.main), "background_tasks": [],
                                                   "stop_hook_active": True})), "")
        self.assertEqual(self.run_hook("not json"), "")
        self.assertEqual(self.run_hook(json.dumps({"transcript_path": str(self.s.root / "missing.jsonl"),
                                                   "background_tasks": []})), "")


if __name__ == "__main__":
    unittest.main()
