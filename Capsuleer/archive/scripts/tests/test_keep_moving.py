# trace: BRN-0004 REQ-0004 ARC-0004 IMP-0004 TST-0004
"""Tests for scripts/keep_moving.py, the Stop hook that keeps a session building while goals remain.

Each test writes a memory.yaml in a temp folder, points CLAUDE_PROJECT_DIR at it and runs the hook with an input in
Claude Code's Stop hook shape."""
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import keep_moving  # noqa: E402


def memory(status):
    return (
        "tasks:\r\n"
        "  - id: other_task\r\n"
        "    status: open\r\n"
        "  - id: remaining_goals\r\n"
        "    outcome: \"every goal\"\r\n"
        f"    status: {status}\r\n"
        "    evidence:\r\n"
        "      - \"note\"\r\n"
        "  - id: later_task\r\n"
        "    status: done\r\n"
    )


class KeepMoving(unittest.TestCase):
    def run_hook(self, hook, text, root=None):
        if root is None:
            with tempfile.TemporaryDirectory() as fresh:
                return self.run_hook(hook, text, fresh)
        if text is not None:
            Path(root, "memory.yaml").write_text(text, encoding="utf-8", newline="")
        out = io.StringIO()
        with patch.dict(os.environ, {"CLAUDE_PROJECT_DIR": root}), \
                patch.object(sys, "stdin", io.StringIO(json.dumps(hook))), patch.object(sys, "stdout", out):
            self.assertEqual(keep_moving.main(), 0)
        return json.loads(out.getvalue()) if out.getvalue().strip() else None

    def stops(self, *hooks):
        """Each stop's decision in turn, one project's record kept between them."""
        with tempfile.TemporaryDirectory() as root:
            return [(self.run_hook(hook, memory("in_progress"), root) or {}).get("decision") for hook in hooks]

    def test_blocks_while_goals_remain_and_nothing_runs(self):
        for status in ("in_progress", "open"):
            result = self.run_hook({"background_tasks": []}, memory(status))
            self.assertEqual(result["decision"], "block", status)
            self.assertIn("next slice", result["reason"])

    def test_blocks_when_the_input_has_no_task_list(self):
        self.assertEqual(self.run_hook({}, memory("in_progress"))["decision"], "block")

    def test_lets_the_turn_end_while_work_is_in_flight(self):
        hook = {"background_tasks": [{"id": "b1", "type": "shell"}]}
        self.assertIsNone(self.run_hook(hook, memory("in_progress")))

    def test_lets_the_turn_end_while_a_wake_up_is_scheduled(self):
        hook = {"background_tasks": [], "session_crons": [{"id": "c1"}]}
        self.assertIsNone(self.run_hook(hook, memory("in_progress")))

    def test_a_status_after_the_task_is_not_its_status(self):
        text = memory("done").replace("    status: done\r\n    evidence", "    evidence")
        text = text.replace("  - id: later_task\r\n    status: done", "  - id: later_task\r\n    status: open")
        self.assertNotIn("status: done", text)
        self.assertIsNone(self.run_hook({}, text))

    def test_blocks_once_even_when_another_hook_kept_the_turn_going(self):
        # stop_hook_active is set after any Stop hook blocks (stale_tasks.py blocks most turns), so alone it frees nothing.
        hook = {"stop_hook_active": True, "session_id": "s"}
        self.assertEqual(self.run_hook(hook, memory("in_progress"))["decision"], "block")

    def test_lets_the_stop_after_its_own_block_end_then_blocks_again(self):
        again = {"stop_hook_active": True, "session_id": "s"}
        self.assertEqual(self.stops({"session_id": "s"}, again, again, {"session_id": "s"}, {"session_id": "s"}),
                         ["block", None, "block", None, "block"])

    def test_its_block_in_one_session_frees_no_other(self):
        self.assertEqual(self.stops({"session_id": "a"}, {"stop_hook_active": True, "session_id": "b"},
                                    {"stop_hook_active": True, "session_id": "a"}), ["block", "block", None])

    def test_work_in_flight_after_its_block_lets_the_turn_end_and_starts_afresh(self):
        self.assertEqual(self.stops({"session_id": "s"}, {"session_id": "s", "background_tasks": [{"id": "b1"}]},
                                    {"stop_hook_active": True, "session_id": "s"}), ["block", None, "block"])

    def test_a_marker_it_cannot_check_falls_back_to_the_flag(self):
        real = Path.stat

        def stat(path, *args, **kwargs):
            if "keep-moving" in str(path):
                raise PermissionError("denied")
            return real(path, *args, **kwargs)

        with patch.object(Path, "stat", stat):
            self.assertEqual(self.stops({"session_id": "s"}, {"stop_hook_active": True, "session_id": "s"},
                                        {"stop_hook_active": True, "session_id": "s"}), ["block", None, None])

    def test_no_usable_session_id_falls_back_to_the_flag(self):
        for session in (None, "", "../escape", 7):
            hook = {"session_id": session}
            self.assertEqual(self.stops(hook, {**hook, "stop_hook_active": True}), ["block", None], session)

    def test_sessions_keep_separate_markers(self):
        with tempfile.TemporaryDirectory() as root:
            self.run_hook({"session_id": "a"}, memory("in_progress"), root)
            self.run_hook({"session_id": "b"}, memory("in_progress"), root)
            self.assertEqual(sorted(p.name for p in Path(root, "temp", "keep-moving").iterdir()), ["a", "b"])
            self.assertIsNone(self.run_hook({"stop_hook_active": True, "session_id": "a"}, memory("in_progress"), root))
            self.assertEqual([p.name for p in Path(root, "temp", "keep-moving").iterdir()], ["b"])

    def test_without_a_record_it_falls_back_to_the_flag(self):
        with tempfile.TemporaryDirectory() as root:
            Path(root, "temp").write_text("a file where the folder would go", encoding="utf-8")
            # A marker it can't write: the flag is all that stops a loop.
            self.assertIsNone(self.run_hook({"stop_hook_active": True, "session_id": "s"}, memory("in_progress"), root))
            self.assertEqual(self.run_hook({"session_id": "s"}, memory("in_progress"), root)["decision"], "block")

    def test_a_marker_that_comes_good_between_stops_blocks_twice_then_ends(self):
        with tempfile.TemporaryDirectory() as root:
            Path(root, "temp").write_text("a file where the folder would go", encoding="utf-8")
            first = self.run_hook({"session_id": "s"}, memory("in_progress"), root)
            Path(root, "temp").unlink()
            again = {"stop_hook_active": True, "session_id": "s"}
            self.assertEqual([first["decision"], self.run_hook(again, memory("in_progress"), root)["decision"],
                              self.run_hook(again, memory("in_progress"), root)], ["block", "block", None])

    def test_lets_the_turn_end_when_the_goals_are_done(self):
        self.assertIsNone(self.run_hook({}, memory("done")))

    def test_reads_only_the_remaining_goals_task(self):
        text = memory("done").replace("  - id: later_task\r\n    status: done", "  - id: later_task\r\n    status: open")
        self.assertIsNone(self.run_hook({}, text))

    def test_lets_the_turn_end_when_it_cannot_tell(self):
        self.assertIsNone(self.run_hook({}, None))
        self.assertIsNone(self.run_hook({}, "tasks: []\n"))
        with patch.object(sys, "stdin", io.StringIO("not json")):
            self.assertEqual(keep_moving.main(), 0)


if __name__ == "__main__":
    unittest.main()
